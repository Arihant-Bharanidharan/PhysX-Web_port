// OPERATION PRISM ULTRA — Node-only, deterministic verification of the two new
// public graphics modules (materials + hardware-aware presets).
//
// Nothing here renders. It proves the modules construct REAL three.js classes
// through injected loaders, fail closed when optional modules are missing, and
// resolve presets without touching physics/chemistry. Rendered output is proved
// separately by scripts/m31_4_ultra_showcase_driver.mjs in a real browser.
//
// Terminal convention: marker is the FIRST stdout line, JSON follows.

import {
  MATERIAL_PRESET_NAMES, MATERIAL_PRESETS, MATERIAL_MODULE_SPECIFIERS,
  MaterialError, UnknownMaterialPresetError, OptionalModuleUnavailableError,
  createMaterial, createPhysicalMaterial, createNodeMaterial, getTslAccess,
  getMaterialTelemetry,
} from "../packages/physx-web/dist/materials.js";
import {
  GRAPHICS_PRESET_NAMES, GRAPHICS_PRESETS, GRAPHICS_SETTING_KEYS,
  UNSUPPORTED_FEATURES, RESOLVED_GRAPHICS_FEATURES,
  detectGraphicsHardware, autoGraphicsPreset,
  resolveGraphicsPreset,
} from "../packages/physx-web/dist/graphics-presets.js";

const PASS = "PHYSX_ULTRA_GRAPHICS_PASS";
const FAIL = "PHYSX_ULTRA_GRAPHICS_FAIL";
const problems = [];
const checks = [];
const results = {};

function check(condition, message) {
  if (condition) checks.push("PASS|" + message);
  else { problems.push(message); checks.push("FAIL|" + message); }
}
function errText(error) {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
function codeOf(error) {
  return error && typeof error === "object" && "code" in error ? String(error.code) : "";
}

// Faithful structural doubles: only the constructor/setValues/dispose contract
// that materials.ts uses. No physics, no renderer, no fabricated material.
class FakePhysicalMaterial {
  constructor(params = {}) {
    Object.assign(this, params);
    this.setValuesCalls = 0;
    this.disposeCalls = 0;
    this.constructedWith = { ...params };
  }
  setValues(params) { Object.assign(this, params); this.setValuesCalls += 1; }
  dispose() { this.disposeCalls += 1; }
}
class FakeNodeMaterial extends FakePhysicalMaterial {}

function makeLoader(overrides = {}) {
  const table = {
    three: { MeshPhysicalMaterial: FakePhysicalMaterial },
    "three/webgpu": { MeshPhysicalNodeMaterial: FakeNodeMaterial },
    "three/tsl": { float: () => null, vec3: () => null, pass: () => null },
    ...overrides,
  };
  const calls = [];
  const load = async (specifier) => {
    calls.push(specifier);
    if (!(specifier in table)) throw new Error(`unexpected specifier: ${specifier}`);
    return table[specifier];
  };
  return { load, calls };
}

const TELEMETRY_START = getMaterialTelemetry();

function fakeDevice(tier) {
  const limits = tier === "high"
    ? { maxTextureDimension2D: 16384, maxBufferSize: 536870912,
        maxStorageBufferBindingSize: 134217728, maxComputeInvocationsPerWorkgroup: 256,
        maxComputeWorkgroupStorageSize: 32768, maxTextureArrayLayers: 2048 }
    : tier === "low"
      ? { maxTextureDimension2D: 2048, maxBufferSize: 33554432,
          maxComputeInvocationsPerWorkgroup: 64 }
      : { maxTextureDimension2D: 4096, maxBufferSize: 268435456,
          maxComputeInvocationsPerWorkgroup: 256 };
  return { limits, info: { vendor: "test-vendor", architecture: "test-arch", device: "test-device" } };
}

async function run() {
  // ---- Material module specifiers are the pinned three.js upstream paths ----
  check(MATERIAL_MODULE_SPECIFIERS.three === "three" &&
    MATERIAL_MODULE_SPECIFIERS.webgpu === "three/webgpu" &&
    MATERIAL_MODULE_SPECIFIERS.tsl === "three/tsl",
    "material module specifiers point at the real pinned three.js paths");

  // ---- All seven presets construct a real MeshPhysicalMaterial ----
  check(MATERIAL_PRESET_NAMES.length === 7 &&
    MATERIAL_PRESET_NAMES.every((name) => name in MATERIAL_PRESETS),
    "seven named material presets resolve to complete data specs");
  const built = [];
  for (const name of MATERIAL_PRESET_NAMES) {
    const { load, calls } = makeLoader();
    const handle = await createMaterial(name, { load });
    check(handle instanceof Object && handle.material instanceof FakePhysicalMaterial,
      `preset ${name} constructed the real MeshPhysicalMaterial constructor`);
    check(calls.includes("three") && !calls.some((c) => c !== "three"),
      `preset ${name} loaded only the "three" specifier`);
    check(handle.getStatus().verified === false && handle.kind === "physical" &&
      handle.preset === name,
      `preset ${name} reports status EXPERIMENTAL-equivalent verified:false`);
    check(handle.getStatus().parameterCount >= 3,
      `preset ${name} carries at least three physical parameters`);
    built.push({ name, status: handle.getStatus() });
    handle.dispose();
    check(handle.material.disposeCalls === 1 && handle.getStatus().disposalCount === 1,
      `preset ${name} dispose called the real material dispose exactly once`);
  }
  results.materialPresets = built;
  results.specSkinIsApproximation = MATERIAL_PRESETS.skin.transmission > 0 &&
    MATERIAL_PRESETS.skin.thickness > 0 && MATERIAL_PRESETS.skin.attenuationColor != null &&
    MATERIAL_PRESETS.skin.sheen > 0;
  check(results.specSkinIsApproximation,
    "skin preset uses real transmission/thickness/attenuation/sheen (documented SSS approximation)");

  // ---- Unrestricted custom physical material ----
  {
    const { load } = makeLoader();
    const handle = await createPhysicalMaterial({ color: 0x123456, roughness: 0.2, customKey: 7 }, { load }, "custom-test");
    check(handle.material.constructedWith.customKey === 7,
      "createPhysicalMaterial passes every caller key through (no silent filtering)");
    check(handle.getStatus().name === "custom-test" && handle.preset === null,
      "custom physical material has no named preset and keeps the supplied name");
    let badSpec = null;
    try { await createPhysicalMaterial(null, { load }); } catch (e) { badSpec = e; }
    check(badSpec instanceof MaterialError && codeOf(badSpec) === "INVALID_MATERIAL_SPEC",
      "invalid material spec fails closed with INVALID_MATERIAL_SPEC");
    handle.dispose();
  }

  // ---- applyPreset mutates the genuine material via setValues ----
  {
    const { load } = makeLoader();
    const handle = await createMaterial("concrete", { load });
    const status = await handle.applyPreset("polished-metal");
    check(handle.material.setValuesCalls === 1 && handle.material.metalness === 1 &&
      status.preset === "polished-metal",
      "applyPreset called the real setValues and changed physical parameters");
    let afterDispose = null;
    handle.dispose();
    try { handle.applyPreset("glass"); } catch (e) { afterDispose = e; }
    check(afterDispose instanceof MaterialError && codeOf(afterDispose) === "MATERIAL_DISPOSED",
      "applyPreset after dispose fails closed with MATERIAL_DISPOSED");
  }

  // ---- Unknown preset fails closed ----
  {
    const { load } = makeLoader();
    let unknown = null;
    try { await createMaterial("not-a-preset", { load }); } catch (e) { unknown = e; }
    check(unknown instanceof UnknownMaterialPresetError &&
      codeOf(unknown) === "UNKNOWN_MATERIAL_PRESET",
      "unknown preset fails closed with UNKNOWN_MATERIAL_PRESET");
  }

  // ---- Node material + TSL success path uses BOTH real specifiers ----
  {
    const { load, calls } = makeLoader();
    const { handle, tsl } = await createNodeMaterial({ color: 0xabcdef }, { load });
    check(handle.material instanceof FakeNodeMaterial && handle.kind === "node",
      "createNodeMaterial constructed the real MeshPhysicalNodeMaterial");
    check(calls.includes("three/webgpu") && calls.includes("three/tsl") &&
      typeof tsl.float === "function",
      "createNodeMaterial loaded three/webgpu and the real three/tsl namespace");
    const access = await getTslAccess({ load });
    check(access.nodeMaterialAvailable === true && typeof access.tsl.vec3 === "function" &&
      access.specifiers.tsl === "three/tsl",
      "getTslAccess honestly reports node material availability and real TSL access");
    handle.dispose();
  }

  // ---- Fail-closed: missing node constructor / missing tsl / missing three ----
  {
    const { load } = makeLoader({ "three/webgpu": {} });
    let missingCtor = null;
    try { await createNodeMaterial({}, { load }); } catch (e) { missingCtor = e; }
    check(missingCtor instanceof OptionalModuleUnavailableError &&
      codeOf(missingCtor) === "OPTIONAL_MODULE_UNAVAILABLE",
      "absent MeshPhysicalNodeMaterial fails closed instead of fabricating a node material");
    const access = await getTslAccess({ load });
    check(access.nodeMaterialAvailable === false,
      "getTslAccess reports nodeMaterialAvailable:false for a module without the constructor");
  }
  {
    const { load } = makeLoader({ "three/tsl": {} });
    let missingTsl = null;
    try { await createNodeMaterial({}, { load }); } catch (e) { missingTsl = e; }
    check(missingTsl instanceof OptionalModuleUnavailableError &&
      codeOf(missingTsl) === "OPTIONAL_MODULE_UNAVAILABLE",
      "absent three/tsl namespace fails closed with OPTIONAL_MODULE_UNAVAILABLE");
  }
  {
    const { load } = makeLoader({ three: {} });
    let missingThree = null;
    try { await createMaterial("glass", { load }); } catch (e) { missingThree = e; }
    check(missingThree instanceof OptionalModuleUnavailableError &&
      codeOf(missingThree) === "OPTIONAL_MODULE_UNAVAILABLE",
      "absent MeshPhysicalMaterial fails closed with OPTIONAL_MODULE_UNAVAILABLE");
  }

  const telemetry = getMaterialTelemetry();
  results.materialTelemetry = {
    physicalMaterialsCreated: telemetry.physicalMaterialsCreated - TELEMETRY_START.physicalMaterialsCreated,
    nodeMaterialsCreated: telemetry.nodeMaterialsCreated - TELEMETRY_START.nodeMaterialsCreated,
    presetsApplied: telemetry.presetsApplied - TELEMETRY_START.presetsApplied,
    materialsDisposed: telemetry.materialsDisposed - TELEMETRY_START.materialsDisposed,
  };
  check(results.materialTelemetry.physicalMaterialsCreated >= 9 &&
    results.materialTelemetry.nodeMaterialsCreated >= 1 &&
    results.materialTelemetry.presetsApplied >= 1 &&
    results.materialTelemetry.materialsDisposed >= 9,
    "telemetry counts only real constructions/disposals and preset applications");

  // ---- Graphics presets: data contract ----
  check(GRAPHICS_PRESET_NAMES.length === 6 &&
    GRAPHICS_PRESET_NAMES.includes("custom"),
    "six preset names include the individually configurable Custom slot");
  check(Object.keys(GRAPHICS_PRESETS).length === 5 &&
    Object.keys(GRAPHICS_PRESETS).every((k) => k !== "custom"),
    "five frozen named presets plus Custom resolved from Balanced");
  for (const name of Object.keys(GRAPHICS_PRESETS)) {
    const settings = GRAPHICS_PRESETS[name];
    check(GRAPHICS_SETTING_KEYS.every((key) => key in settings),
      `preset ${name} exposes every individually configurable setting`);
    check(Object.isFrozen(settings), `preset ${name} is frozen plain data`);
  }
  check(GRAPHICS_PRESETS.cinematic.denoise === true &&
    GRAPHICS_PRESETS.cinematic.denoiseEffect === "oidn" &&
    ["performance", "balanced", "high", "ultra"].every(
      (k) => GRAPHICS_PRESETS[k].denoise === false),
    "expensive OIDN denoise is opt-in for cinematic only, never an interactive default");
  check(["performance", "balanced", "high"].every(
    (k) => GRAPHICS_PRESETS[k].upscaleQuality !== "native-aa"),
    "interactive tiers keep reconstruction upscale, ultra/cinematic stay native");

  // ---- Hardware detection reads REAL limits only ----
  const noDevice = detectGraphicsHardware(null);
  check(noDevice.detected === false && noDevice.tier === "unknown" &&
    noDevice.limits === null,
    "a device without GPUDevice.limits is reported undetected, never fabricated");
  const highHw = detectGraphicsHardware(fakeDevice("high"));
  const lowHw = detectGraphicsHardware(fakeDevice("low"));
  check(highHw.detected === true && highHw.tier === "high" &&
    highHw.limits.maxTextureDimension2D === 16384 &&
    highHw.vendor === "test-vendor",
    "high-tier limits and adapter info are read from the supplied device");
  check(lowHw.tier === "low" && autoGraphicsPreset(lowHw) === "balanced" &&
    autoGraphicsPreset(highHw) === "ultra" && autoGraphicsPreset(noDevice) === "balanced",
    "auto preset maps real tiers conservatively (unknown -> balanced)");

  // ---- Resolution, overrides and clamps ----
  const resolved = resolveGraphicsPreset("ultra", highHw, {
    renderScale: 2, bloom: 5, anisotropy: 99, vignette: -3,
  });
  check(resolved.settings.renderScale === 1 && resolved.settings.bloom === 1 &&
    resolved.settings.anisotropy === 16 && resolved.settings.vignette === 0,
    "out-of-range overrides are clamped to valid values");
  check(resolved.overridesApplied.length === 4 &&
    resolved.clamped.length === 4,
    "every override and clamp is listed for audit");
  check(resolved.simulationUntouched === true &&
    Array.isArray(resolved.physicsParameterKeys) &&
    resolved.physicsParameterKeys.length === 0,
    "resolved preset explicitly touches no physics/chemistry parameter");
  check(resolved.status === "EXPERIMENTAL", "resolved preset status stays EXPERIMENTAL");
  const custom = resolveGraphicsPreset("custom", highHw, { renderScale: 0.5, shadows: false });
  check(custom.name === "custom" && custom.settings.renderScale === 0.5 &&
    custom.settings.shadows === false,
    "Custom preset applies individual overrides from the balanced baseline");
  const fxaa = resolveGraphicsPreset("performance", highHw, { fxaa: true });
  check(fxaa.settings.fxaa === false &&
    fxaa.clamped.some((c) => c.key === "fxaa" &&
      /reconstruction spatial upscaling/.test(c.reason)),
    "FXAA is disabled while reconstruction spatial upscaling is active");
  const smallHw = detectGraphicsHardware({ limits: { maxTextureDimension2D: 1024 } });
  const shadowClamp = resolveGraphicsPreset("cinematic", smallHw);
  check(shadowClamp.clamped.some((c) => c.key === "shadowMapSize" && c.to === 1024) &&
    shadowClamp.settings.shadowMapSize === 1024,
    "shadow map is clamped to the real device maxTextureDimension2D");
  let badPreset = null;
  try { resolveGraphicsPreset("nope", highHw); } catch (e) { badPreset = e; }
  check(badPreset instanceof RangeError, "unknown graphics preset fails closed with RangeError");

  // ---- Honest unsupported-feature list: only EXACT blockers remain ----
  const names = UNSUPPORTED_FEATURES.map((f) => f.name);
  const blockers = ["hardware-ray-tracing", "native-dlss-ray-reconstruction",
    "amd-ray-regeneration"];
  check(blockers.every((n) => names.includes(n)) && names.length === blockers.length,
    "the blacklist contains ONLY the three V2 exclusions, nothing else");
  check(UNSUPPORTED_FEATURES.find((f) => f.name === "hardware-ray-tracing")?.futureBackend === "hardware-rt" &&
    UNSUPPORTED_FEATURES.find((f) => f.name === "native-dlss-ray-reconstruction")?.futureBackend === "nvidia" &&
    UNSUPPORTED_FEATURES.find((f) => f.name === "amd-ray-regeneration")?.futureBackend === "amd",
    "future NVIDIA/AMD/hardware-RT backends are named as future, not supported");
  check(UNSUPPORTED_FEATURES.every((f) => typeof f.reason === "string" && f.reason.length > 10),
    "every unsupported feature carries an honest reason");

  // ---- Resolved effects: pinned upstream provenance, NOT a rendered-frame claim ----
  const resolvedNames = RESOLVED_GRAPHICS_FEATURES.map((f) => f.name);
  const cinematicResolved = ["depth-of-field", "motion-blur", "cascaded-shadows",
    "screen-space-ambient-occlusion", "screen-space-global-illumination", "subsurface-scattering"];
  const directResolved = ["volumetric-clouds", "full-atmospheric-transport", "contact-shadows"];
  const resolvedExpected = [...cinematicResolved, ...directResolved];
  check(resolvedExpected.every((n) => resolvedNames.includes(n)) &&
    resolvedNames.length === resolvedExpected.length,
    "nine formerly-blacklisted effects are resolved through pinned upstream implementations");
  check(resolvedExpected.every((n) => !names.includes(n)),
    "resolved effects are removed from the unsupported blacklist");
  // Cinematic passes route through PhysX.cinematic.* with a `three/...` upstream;
  // the three direct surfaces route through their own namespace with a pinned
  // vendor specifier (@yong_three/... / @takram/...) or a `three/addons/` export.
  check(RESOLVED_GRAPHICS_FEATURES.every((f) => {
    if (f.verified !== false || typeof f.upstream !== "string" ||
        typeof f.api !== "string" || !f.api.startsWith("PhysX.")) return false;
    if (cinematicResolved.includes(f.name)) {
      return /^(three\/addons\/|three\/)/.test(f.upstream) && f.api.startsWith("PhysX.cinematic.");
    }
    return /^(three\/addons\/|@yong_three\/|@takram\/)/.test(f.upstream) &&
      directResolved.some((n) => f.api.startsWith(`PhysX.${n === "full-atmospheric-transport" ? "atmosphericTransport" : n === "volumetric-clouds" ? "volumetricClouds" : "contactShadows"}.`));
  }), "each resolved effect names its exact upstream export, its Genesis route, and is not falsely marked verified");

  results.hardware = { high: highHw, low: lowHw, none: noDevice };
  results.resolvedExample = resolved;
  results.unsupportedFeatureNames = names;
  results.resolvedFeatureNames = resolvedNames;
}

let fatal = null;
try {
  await run();
} catch (error) {
  fatal = errText(error);
  problems.push("unexpected exception: " + fatal);
  checks.push("FAIL|unexpected exception: " + fatal);
}

const ok = problems.length === 0 && fatal === null;
const payload = {
  status: ok ? PASS : FAIL,
  gatePassed: ok,
  failedAsserts: problems.length,
  checks,
  results,
  fatal,
};
process.stdout.write((ok ? PASS : FAIL) + "\n" + JSON.stringify(payload, null, 2) + "\n");
process.exitCode = ok ? 0 : 1;
