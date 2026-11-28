// OPERATION CHEM — explicit backend selection, capability discovery and
// mechanism/resource compatibility checks for the unified thermochemistry API.
//
// This module is pure orchestration infrastructure.  It does NOT implement any
// scientific algorithm and it does NOT advertise a capability that
// pxw_chemistry_contract.js has not already verified.  Concrete engines register
// adapters here; a profile resolves only when a registered adapter is both
// discoverable in the current environment and verified for the canonical
// backend it targets.
//
// Invariants enforced here (section 10 of the mission):
//   1. An adapter may never advertise caps outside PXW_CHEM_VERIFIED_CAPS[backend].
//   2. An explicit profile request never silently falls back: if the named
//      profile is unavailable or cannot satisfy requirements, selection throws
//      a structured diagnostic.
//   3. AUTO may choose any available adapter, but the selection result always
//      names the exact backend that was chosen (inspectable, no GPU->CPU lies).
//   4. Mechanism identity (name + digest), cell budget and required caps are
//      checked before a backend is returned.

import * as contract from "./pxw_chemistry_contract.js";

const {
  PXW_CHEM_CAPS,
  PXW_CHEM_BACKEND,
  PXW_CHEM_VERIFIED_CAPS,
} = contract;

/**
 * Execution profiles.  These are descriptive selectors, not capability claims.
 * Naming follows the existing PhysX-Web convention (lower-kebab identifiers,
 * mirroring M30's GRAPHICS/DETAILED_CPU/DETAILED_GPU profiles).
 */
export const PXW_CHEM_PROFILE = Object.freeze({
  AUTO: "auto",
  CANTERA_NATIVE_CPU: "cantera-native-cpu",
  CANTERA_WASM_CPU: "cantera-wasm-cpu",
  TCHEM_NATIVE_CPU: "tchem-native-cpu",
  TCHEM_NATIVE_GPU: "tchem-native-gpu",
  WEBGPU_CHEMISTRY: "webgpu-chemistry",
  GRAPHICS_COMBUSTION: "graphics-combustion",
  /** Real Cantera 3.2.0 oracle (advanced thermo/kinetics/reactors), backend 4. */
  CANTERA_ORACLE: "cantera-oracle",
});

/** Deterministic preference order for AUTO (highest capability first). */
const AUTO_PRIORITY = Object.freeze([
  PXW_CHEM_PROFILE.TCHEM_NATIVE_GPU,
  PXW_CHEM_PROFILE.WEBGPU_CHEMISTRY,
  PXW_CHEM_PROFILE.TCHEM_NATIVE_CPU,
  PXW_CHEM_PROFILE.CANTERA_NATIVE_CPU,
  PXW_CHEM_PROFILE.CANTERA_WASM_CPU,
  PXW_CHEM_PROFILE.GRAPHICS_COMBUSTION,
  // The oracle is host-only (a real Cantera subprocess). It is last so AUTO
  // keeps preferring the fast gas paths, but it is still reachable for requests
  // that need advanced caps (JACOBIAN / reactors / sensitivity) or library=cantera.
  PXW_CHEM_PROFILE.CANTERA_ORACLE,
]);

/** Structured diagnostic thrown on any failed selection. */
export class PxwChemistryBackendError extends Error {
  constructor(code, message, detail = {}) {
    super(message);
    this.name = "PxwChemistryBackendError";
    this.code = code; // CAPABILITY | BACKEND | MECHANISM | RESOURCE | DEVICE | PROFILE
    this.detail = Object.freeze({ ...detail });
  }
}

/** Registered adapters, keyed by profile name. */
const adapters = new Map();

/**
 * Register a concrete engine adapter.
 *
 * descriptor fields:
 *   backend        canonical PXW_CHEM_BACKEND id (required)
 *   library        "cantera" | "tchem" | "generated" | "graphics" (informational)
 *   caps           requested capability mask; intersected with the verified
 *                  backend mask, never widened beyond it
 *   mechanisms     array of { name, digest } the engine can execute
 *   maxCells       maximum simultaneous chemistry cells (-1 = unbounded)
 *   discover       () => boolean | { ok, reason }  environment probe
 *   factory        concrete creation function (passed through to caller)
 *
 * Registration is idempotent for a profile id; re-registering with different
 * data throws so a stale adapter cannot be silently replaced.
 */
export function pxwChemRegisterAdapter(profile, descriptor) {
  if (!Object.values(PXW_CHEM_PROFILE).includes(profile) || profile === PXW_CHEM_PROFILE.AUTO) {
    throw new PxwChemistryBackendError("PROFILE", `pxwChemRegisterAdapter: invalid profile ${profile}`, { profile });
  }
  if (!descriptor || !Number.isInteger(descriptor.backend)) {
    throw new PxwChemistryBackendError("BACKEND", "pxwChemRegisterAdapter: canonical backend id required", { profile });
  }
  const verified = PXW_CHEM_VERIFIED_CAPS[descriptor.backend] ?? 0;
  const requested = descriptor.caps ?? 0;
  const effectiveCaps = requested & verified;
  if ((requested & ~verified) !== 0) {
    // Refuse to advertise an unverified capability for this backend. The adapter
    // is still registered but clamped; diagnostics report the clamp explicitly.
    descriptor = { ...descriptor, capsClampedFrom: requested, caps: effectiveCaps };
  }
  if (adapters.has(profile)) {
    const existing = adapters.get(profile);
    if (existing.backend !== descriptor.backend || existing.caps !== effectiveCaps) {
      throw new PxwChemistryBackendError(
        "PROFILE",
        `pxwChemRegisterAdapter: profile ${profile} already registered with a different backend/cap set`,
        { profile },
      );
    }
    return existing;
  }
  const adapter = Object.freeze({
    profile,
    backend: descriptor.backend,
    library: descriptor.library ?? "unspecified",
    caps: effectiveCaps,
    mechanisms: Object.freeze((descriptor.mechanisms ?? []).map((m) => Object.freeze({ ...m }))),
    maxCells: descriptor.maxCells ?? -1,
    discover: descriptor.discover ?? (() => true),
    factory: descriptor.factory ?? null,
    capsClampedFrom: descriptor.capsClampedFrom ?? null,
  });
  adapters.set(profile, adapter);
  return adapter;
}

/** Result of probing one adapter in the current environment. */
function probe(adapter) {
  let result;
  try {
    result = adapter.discover();
  } catch (error) {
    return { ok: false, reason: `discovery threw: ${error?.message ?? error}` };
  }
  if (result === true) return { ok: true };
  if (result === false) return { ok: false, reason: "adapter reports unavailable" };
  if (result && typeof result === "object") {
    return { ok: result.ok === true, reason: result.reason ?? (result.ok ? "" : "unavailable") };
  }
  return { ok: false, reason: "invalid discovery result" };
}

function mechanismMatches(adapter, mechanism) {
  if (!mechanism) return true;
  const name = mechanism.name ?? null;
  const digest = mechanism.digest ?? null;
  if (!name && !digest) return true;
  return adapter.mechanisms.some((m) =>
    (name === null || m.name === null || m.name === name) &&
    (digest === null || m.digest === null || m.digest === digest));
}

function explain(adapter, requirements) {
  const problems = [];
  const requiredCaps = requirements.caps ?? 0;
  if ((adapter.caps & requiredCaps) !== requiredCaps) {
    problems.push(
      `caps 0x${adapter.caps.toString(16)} do not cover required 0x${requiredCaps.toString(16)}`,
    );
  }
  if (!mechanismMatches(adapter, requirements.mechanism)) {
    problems.push(`mechanism ${requirements.mechanism?.name ?? "?"} (digest ${requirements.mechanism?.digest ?? "?"}) unsupported`);
  }
  const cells = requirements.cells;
  if (Number.isInteger(cells) && cells >= 0 && adapter.maxCells >= 0 && cells > adapter.maxCells) {
    problems.push(`cell budget ${cells} exceeds adapter limit ${adapter.maxCells}`);
  }
  return problems;
}

/**
 * Resolve an execution profile to a concrete, verified adapter.
 *
 * request:      { profile, library }  — profile defaults to AUTO.
 * requirements: { caps, mechanism: {name,digest}, cells }
 *
 * Returns { profile, backend, library, caps, adapter, diagnostics }.
 * Throws PxwChemistryBackendError on failure (no silent downgrade).
 */
export function pxwChemSelectBackend(request = {}, requirements = {}) {
  const requestedProfile = request.profile ?? PXW_CHEM_PROFILE.AUTO;

  if (requestedProfile !== PXW_CHEM_PROFILE.AUTO) {
    const adapter = adapters.get(requestedProfile);
    if (!adapter) {
      throw new PxwChemistryBackendError(
        "PROFILE",
        `profile ${requestedProfile} is not registered (no verified adapter)`,
        { profile: requestedProfile },
      );
    }
    if (request.library && adapter.library !== request.library) {
      throw new PxwChemistryBackendError(
        "BACKEND",
        `profile ${requestedProfile} uses library ${adapter.library}, not requested ${request.library}`,
        { profile: requestedProfile, library: adapter.library },
      );
    }
    const env = probe(adapter);
    if (!env.ok) {
      throw new PxwChemistryBackendError("DEVICE", `profile ${requestedProfile} unavailable: ${env.reason}`, {
        profile: requestedProfile, backend: adapter.backend, reason: env.reason,
      });
    }
    const problems = explain(adapter, requirements);
    if (problems.length) {
      const code = problems[0].startsWith("caps") ? "CAPABILITY"
        : problems[0].startsWith("mechanism") ? "MECHANISM" : "RESOURCE";
      throw new PxwChemistryBackendError(code, `profile ${requestedProfile} rejected: ${problems.join("; ")}`, {
        profile: requestedProfile, backend: adapter.backend, problems,
      });
    }
    return {
      profile: adapter.profile,
      backend: adapter.backend,
      library: adapter.library,
      caps: adapter.caps,
      adapter,
      diagnostics: `explicit ${adapter.profile} -> backend ${adapter.backend} (${adapter.library})`,
    };
  }

  // AUTO: deterministic priority, skipping unavailable/incompatible adapters.
  const diagnostics = [];
  for (const profile of AUTO_PRIORITY) {
    const adapter = adapters.get(profile);
    if (!adapter) {
      diagnostics.push(`${profile}: not registered`);
      continue;
    }
    if (request.library && adapter.library !== request.library) {
      diagnostics.push(`${profile}: library ${adapter.library} != requested ${request.library}`);
      continue;
    }
    const env = probe(adapter);
    if (!env.ok) {
      diagnostics.push(`${profile}: unavailable (${env.reason})`);
      continue;
    }
    const problems = explain(adapter, requirements);
    if (problems.length) {
      diagnostics.push(`${profile}: ${problems.join("; ")}`);
      continue;
    }
    return {
      profile: adapter.profile,
      backend: adapter.backend,
      library: adapter.library,
      caps: adapter.caps,
      adapter,
      diagnostics: `AUTO selected ${adapter.profile} -> backend ${adapter.backend} (${adapter.library}); ` +
        diagnostics.join(" | "),
    };
  }
  throw new PxwChemistryBackendError(
    "BACKEND",
    `AUTO: no verified adapter satisfies requirements. ${diagnostics.join(" | ")}`,
    { diagnostics },
  );
}

/** Human-readable capability/backend matrix for diagnostics and the lab UI. */
export function pxwChemBackendMatrix() {
  return Object.values(PXW_CHEM_PROFILE)
    .filter((p) => p !== PXW_CHEM_PROFILE.AUTO)
    .map((profile) => {
      const adapter = adapters.get(profile);
      if (!adapter) return `${profile}: NOT REGISTERED`;
      const env = probe(adapter);
      const verified = PXW_CHEM_VERIFIED_CAPS[adapter.backend] ?? 0;
      return `${profile}: backend=${adapter.backend} library=${adapter.library} ` +
        `caps=0x${adapter.caps.toString(16)} verified=0x${verified.toString(16)} ` +
        `available=${env.ok} mechanisms=${adapter.mechanisms.map((m) => m.name).join(",") || "-"}` +
        (adapter.capsClampedFrom !== null
          ? ` CLAMPED from 0x${adapter.capsClampedFrom.toString(16)}` : "");
    });
}

export function pxwChemListProfiles() {
  return Object.values(PXW_CHEM_PROFILE);
}

export function pxwChemForgetAdaptersForTest() {
  adapters.clear();
}
