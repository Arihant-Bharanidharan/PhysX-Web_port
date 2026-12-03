// Functional test of the OPERATION CHEM backend-selection/capability-discovery
// infrastructure. This is NOT a chemistry-solver gate: it verifies that profile
// resolution, capability clamping, mechanism compatibility, resource limits
// and no-silent-downgrade guarantees actually execute. The solver gates emit
// their own PHYSX_* markers from real chemistry runs.
//
// Usage: node --experimental-default-type=module scripts/test_chemistry_backend_selection.mjs
// (the repo has no package.json, so Node otherwise treats .js modules as CJS)

import * as contract from "../platform/web/pxw_chemistry_contract.js";
import {
  PXW_CHEM_PROFILE,
  PxwChemistryBackendError,
  pxwChemRegisterAdapter,
  pxwChemSelectBackend,
  pxwChemBackendMatrix,
  pxwChemForgetAdaptersForTest,
} from "../platform/web/pxw_chemistry_backend.js";

const { PXW_CHEM_BACKEND, PXW_CHEM_CAPS } = contract;
const GAS_CAPS = contract.PXW_CHEM_VERIFIED_CAPS[PXW_CHEM_BACKEND.NATIVE_CPU]; // 0x180f
const GPU_CAPS = contract.PXW_CHEM_VERIFIED_CAPS[PXW_CHEM_BACKEND.NATIVE_GPU]; // 0x280d
const ORACLE_CAPS = contract.PXW_CHEM_VERIFIED_CAPS[PXW_CHEM_BACKEND.CANTERA_ORACLE]; // 0x1fdf
const GRI = { name: "GRI-Mech 3.0", digest: "0123bcaa6f1a8e2fe4769797a807e1164411a73c6396cfa295375b736179d8f7" };

let checks = 0;
function check(condition, label) {
  checks++;
  if (!condition) throw new Error(`CHECK FAILED: ${label}`);
  console.log(`  ok ${checks}: ${label}`);
}
async function expectThrows(code, fn, label) {
  checks++;
  try {
    await fn();
  } catch (error) {
    check(error instanceof PxwChemistryBackendError, `${label}: structured error`);
    check(error.code === code, `${label}: code ${code} (got ${error.code})`);
    return;
  }
  throw new Error(`CHECK FAILED: ${label} did not throw`);
}

console.log("== backend selection functional test ==");
pxwChemForgetAdaptersForTest();

// Register adapters that reflect CURRENT verified reality only. NATIVE_GPU
// advertises the 0x280d kinetic/device-buffer subset verified on a real CUDA device, but the
// device is unavailable in this environment; no capability is faked.
pxwChemRegisterAdapter(PXW_CHEM_PROFILE.TCHEM_NATIVE_CPU, {
  backend: PXW_CHEM_BACKEND.NATIVE_CPU, library: "tchem", caps: GAS_CAPS,
  mechanisms: [GRI], maxCells: 4096,
});
pxwChemRegisterAdapter(PXW_CHEM_PROFILE.TCHEM_NATIVE_GPU, {
  backend: PXW_CHEM_BACKEND.NATIVE_GPU, library: "tchem", caps: GPU_CAPS,
  mechanisms: [GRI], maxCells: 8192,
  discover: () => ({ ok: false, reason: "no native GPU device in this environment" }),
});
pxwChemRegisterAdapter(PXW_CHEM_PROFILE.WEBGPU_CHEMISTRY, {
  backend: PXW_CHEM_BACKEND.BROWSER_GPU, library: "generated", caps: GAS_CAPS,
  mechanisms: [GRI], maxCells: 2048,
});
pxwChemRegisterAdapter(PXW_CHEM_PROFILE.CANTERA_NATIVE_CPU, {
  backend: PXW_CHEM_BACKEND.NATIVE_CPU, library: "cantera", caps: 0,
  mechanisms: [GRI], maxCells: 1024,
  discover: () => ({ ok: false, reason: "Cantera native adapter not yet verified" }),
});
// This adapter incorrectly requests unverified bits; registration must clamp
// them to the WASM_HOST verified mask (0x180f) and record the clamp.
const clamped = pxwChemRegisterAdapter(PXW_CHEM_PROFILE.CANTERA_WASM_CPU, {
  backend: PXW_CHEM_BACKEND.WASM_HOST, library: "cantera",
  caps: GAS_CAPS | PXW_CHEM_CAPS.SENSITIVITY | PXW_CHEM_CAPS.JACOBIAN,
  mechanisms: [], discover: () => false,
});
check(clamped.caps === GAS_CAPS, "adapter caps clamped to verified backend mask");
check(clamped.capsClampedFrom !== null, "clamp is reported in adapter diagnostics");
pxwChemRegisterAdapter(PXW_CHEM_PROFILE.GRAPHICS_COMBUSTION, {
  backend: PXW_CHEM_BACKEND.NATIVE_CPU, library: "graphics", caps: GAS_CAPS,
  mechanisms: [GRI], maxCells: 512,
});
// The CANTERA_ORACLE adapter is the only verified source of JACOBIAN/reactors.
// It over-claims SURFACE_KINETICS (0x20), which MUST be clamped to the verified
// backend mask 0x1fdf at registration time (no unverified bit is reachable).
const oracle = pxwChemRegisterAdapter(PXW_CHEM_PROFILE.CANTERA_ORACLE, {
  backend: PXW_CHEM_BACKEND.CANTERA_ORACLE, library: "cantera",
  caps: ORACLE_CAPS | PXW_CHEM_CAPS.SURFACE_KINETICS,
  mechanisms: [GRI], maxCells: 4096,
});
check(ORACLE_CAPS === 0x1fdf, "CANTERA_ORACLE verified mask is exactly 0x1fdf");
check(oracle.caps === ORACLE_CAPS && oracle.capsClampedFrom !== null,
  "CANTERA_ORACLE adapter clamps 0x20 SURFACE_KINETICS to its verified mask");

// 1. Explicit profile resolves to its exact backend (no silent substitution).
const cpu = pxwChemSelectBackend(
  { profile: PXW_CHEM_PROFILE.TCHEM_NATIVE_CPU },
  { caps: GAS_CAPS, mechanism: GRI, cells: 64 },
);
check(cpu.backend === PXW_CHEM_BACKEND.NATIVE_CPU, "explicit TCHEM_NATIVE_CPU -> NATIVE_CPU");
check(cpu.library === "tchem", "explicit profile keeps library identity");
check((cpu.caps & GAS_CAPS) === GAS_CAPS, "explicit profile exposes verified caps");

// 2. Explicit unavailable profile throws DEVICE, never downgrades to CPU.
await expectThrows("DEVICE", () => pxwChemSelectBackend(
  { profile: PXW_CHEM_PROFILE.TCHEM_NATIVE_GPU },
  { caps: GAS_CAPS, mechanism: GRI, cells: 8 },
), "explicit GPU request does not silently downgrade");

// 3. Unverifiable capability request is refused even for an available adapter.
await expectThrows("CAPABILITY", () => pxwChemSelectBackend(
  { profile: PXW_CHEM_PROFILE.WEBGPU_CHEMISTRY },
  { caps: GAS_CAPS | PXW_CHEM_CAPS.JACOBIAN, mechanism: GRI },
), "unverified JACOBIAN request refused on the gas backends");

// 4. The same JACOBIAN request IS satisfied on the verified CANTERA_ORACLE,
//    and an unverified SURFACE_KINETICS request is refused there too.
const advanced = pxwChemSelectBackend(
  { profile: PXW_CHEM_PROFILE.CANTERA_ORACLE },
  { caps: ORACLE_CAPS, mechanism: GRI, cells: 8 },
);
check(advanced.backend === PXW_CHEM_BACKEND.CANTERA_ORACLE &&
      advanced.library === "cantera" && advanced.caps === ORACLE_CAPS,
  "explicit cantera-oracle -> backend 4 with exact 0x1fdf caps");
await expectThrows("CAPABILITY", () => pxwChemSelectBackend(
  { profile: PXW_CHEM_PROFILE.CANTERA_ORACLE },
  { caps: ORACLE_CAPS | PXW_CHEM_CAPS.SURFACE_KINETICS, mechanism: GRI },
), "SURFACE_KINETICS refused on the oracle (unverified bit)");

// 5. Mechanism mismatch and cell budget rejection.
await expectThrows("MECHANISM", () => pxwChemSelectBackend(
  { profile: PXW_CHEM_PROFILE.WEBGPU_CHEMISTRY },
  { caps: GAS_CAPS, mechanism: { name: "unknown", digest: "deadbeef" } },
), "unknown mechanism rejected");
await expectThrows("RESOURCE", () => pxwChemSelectBackend(
  { profile: PXW_CHEM_PROFILE.WEBGPU_CHEMISTRY },
  { caps: GAS_CAPS, mechanism: GRI, cells: 99999 },
), "excessive cell budget rejected");

// 6. AUTO skips unavailable adapters and names the exact chosen backend.
const auto = pxwChemSelectBackend({}, { caps: GAS_CAPS, mechanism: GRI, cells: 16 });
check(auto.backend === PXW_CHEM_BACKEND.BROWSER_GPU, "AUTO skips unavailable native GPU/Cantera adapters");
check(/AUTO selected/.test(auto.diagnostics), "AUTO diagnostics name the chosen profile");

// 7. AUTO with a library constraint cannot silently substitute tchem for
//    Cantera; with the oracle verified it selects backend 4.
const cantera = pxwChemSelectBackend(
  { library: "cantera" },
  { caps: GAS_CAPS, mechanism: GRI, cells: 8 },
);
check(cantera.backend === PXW_CHEM_BACKEND.CANTERA_ORACLE && cantera.library === "cantera",
  "AUTO library=cantera selects the oracle, never tchem");
check(pxwChemSelectBackend({}, { caps: ORACLE_CAPS, mechanism: GRI }).backend === PXW_CHEM_BACKEND.CANTERA_ORACLE,
  "AUTO reaches the oracle when only advanced caps satisfy the request");

// 8. Matrix is human-readable and does not claim unverified caps.
const matrix = pxwChemBackendMatrix().join("\n");
check(/tchem-native-gpu/.test(matrix), "matrix includes native GPU profile");
check(/tchem-native-gpu:.*caps=0x280d/.test(matrix),
  "matrix reports the native GPU 0x280d kinetic/device-buffer subset");
check(/tchem-native-gpu:.*caps=0x0\b/.test(matrix) === false,
  "matrix no longer reports native GPU caps as zero");
check(/cantera-oracle:.*caps=0x1fdf/.test(matrix), "matrix reports the oracle's exact 0x1fdf caps");
check(/cantera-oracle:.*CLAMPED from 0x1fff/.test(matrix), "matrix reports the oracle SURFACE_KINETICS clamp (0x1fff -> 0x1fdf)");
check(/caps=0x1fff/.test(matrix) === false, "matrix never advertises SURFACE_KINETICS (0x20) as effective caps");

console.log(pxwChemBackendMatrix().map((l) => `  ${l}`).join("\n"));
console.log(`checks=${checks}`);
console.log("PXW_CHEM_BACKEND_SELECTION_PASS");
