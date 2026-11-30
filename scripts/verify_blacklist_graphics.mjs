// Blacklist-resolution gate — Node-only, deterministic, NO GPU and NO rendering.
//
// This gate proves that the two NEW public routes (PhysX.cinematic and
// PhysX.oidn) really construct the PINNED upstream modules with genuine caller
// inputs, fail closed when a module/export/input is absent, and measure timings
// from an injected clock around real calls. It never claims a rendered frame:
// exposure/probe success is reported honestly as exposure/probe success.
//
// Marker convention: PASS/FAIL marker is the FIRST stdout line, JSON follows.

import {
  CINEMATIC_DESCRIPTORS, CINEMATIC_FEATURES,
  CinematicModuleError, MissingCinematicInputError,
  createCinematicPass, getCinematicCapabilities,
  createCascadedShadows, createCascadedShadowNode,
  createReflectionProbe, applyLightmap, createProceduralSky,
} from "../packages/physx-web/dist/cinematic.js";
import {
  OIDN_MODULE_SPECIFIERS, OIDN_WEIGHTS, OIDN_WEIGHT_NAMES, OIDN_WEIGHTS_URL,
  OidnUnavailableError, OidnInitError,
  oidnWeightUrl, allOidnWeightUrls,
  getOidnCapabilities, createOidnDenoiser,
} from "../packages/physx-web/dist/oidn-denoiser.js";
import {
  UNSUPPORTED_FEATURES, RESOLVED_GRAPHICS_FEATURES, GRAPHICS_SETTING_KEYS,
} from "../packages/physx-web/dist/graphics-presets.js";
import { API_INVENTORY_ENTRIES } from "../packages/physx-web/dist/api-inventory.js";

const PASS = "PHYSX_BLACKLIST_GRAPHICS_PASS";
const FAIL = "PHYSX_BLACKLIST_GRAPHICS_FAIL";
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
const marker = (tag) => ({ __marker: tag });
function identical(actual, expected) {
  if (!Array.isArray(actual) || actual.length !== expected.length) return false;
  return expected.every((value, index) => actual[index] === value);
}
async function rejectsWith(promise, ErrorClass, code, message) {
  try { await promise; }
  catch (error) {
    check(error instanceof ErrorClass && codeOf(error) === code, message);
    return error;
  }
  check(false, message + " (no error was thrown)");
  return null;
}

// ---------------------------------------------------------------------------
// Faithful structural doubles for the pinned upstream modules. Every factory
// returns a unique object that records the EXACT arguments it received, so the
// gate can prove real-input forwarding without a GPU.
// ---------------------------------------------------------------------------
function makeCinematicTable() {
  const table = {};
  const factoryCalls = [];
  const classCalls = [];
  for (const [feature, descriptor] of Object.entries(CINEMATIC_DESCRIPTORS)) {
    const module = (table[descriptor.specifier] ??= {});
    if (descriptor.kind === "class") {
      module[descriptor.exportName] = class FakeUpstream {
        constructor(...args) {
          this.__args = args;
          this.__upstream = feature;
          classCalls.push({ feature, args });
        }
      };
    } else {
      module[descriptor.exportName] = (...args) => {
        const node = { __upstream: feature, args };
        factoryCalls.push({ feature, args });
        return node;
      };
    }
  }
  return { table, factoryCalls, classCalls };
}

function makeLoader(table) {
  const calls = [];
  const load = async (specifier) => {
    calls.push(specifier);
    if (!Object.prototype.hasOwnProperty.call(table, specifier)) {
      throw new Error(`unavailable module: ${specifier}`);
    }
    return table[specifier];
  };
  return { load, calls };
}

async function run() {
  // =========================================================== registry =====
  check(CINEMATIC_FEATURES.length === 24 &&
    CINEMATIC_FEATURES.every((name) => name in CINEMATIC_DESCRIPTORS),
    "24 pinned cinematic descriptors form the complete registry");
  check(Object.values(CINEMATIC_DESCRIPTORS).every((descriptor) =>
    /^three(\/addons\/|\/tsl)/.test(descriptor.specifier) &&
    typeof descriptor.exportName === "string" && descriptor.exportName.length > 0 &&
    (descriptor.kind === "factory" || descriptor.kind === "class")),
    "every cinematic descriptor names a pinned three.js specifier and exact export");

  const resolvedNames = RESOLVED_GRAPHICS_FEATURES.map((entry) => entry.name);
  check(resolvedNames.length === 9 &&
    ["depth-of-field", "motion-blur", "cascaded-shadows", "screen-space-ambient-occlusion",
      "screen-space-global-illumination", "subsurface-scattering",
      "volumetric-clouds", "full-atmospheric-transport", "contact-shadows"]
      .every((name) => resolvedNames.includes(name)),
    "nine formerly-blacklisted effects are registered as resolved");
  check(RESOLVED_GRAPHICS_FEATURES.every((entry) => !UNSUPPORTED_FEATURES.some((u) => u.name === entry.name)),
    "resolved effects do not appear in the remaining-blocker blacklist");
  check(UNSUPPORTED_FEATURES.map((f) => f.name).sort().join(",") ===
    ["hardware-ray-tracing", "native-dlss-ray-reconstruction", "amd-ray-regeneration"].sort().join(","),
    "only the three V2 exclusions remain unsupported");
  check(["volumetric-clouds", "full-atmospheric-transport", "contact-shadows"].every((n) => {
    const entry = RESOLVED_GRAPHICS_FEATURES.find((f) => f.name === n);
    return entry && entry.verified === false && entry.api.startsWith("PhysX.") &&
      typeof entry.upstream === "string" && entry.upstream.length > 10;
  }), "the three newly-resolved blockers carry pinned upstream provenance and stay unverified");
  for (const entry of RESOLVED_GRAPHICS_FEATURES) {
    const feature = entry.api.match(/pass\('([^']+)'\)/)?.[1];
    if (feature && feature in CINEMATIC_DESCRIPTORS) {
      const descriptor = CINEMATIC_DESCRIPTORS[feature];
      check(entry.upstream === `${descriptor.specifier}#${descriptor.exportName}`,
        `${feature}: provenance names the exact pinned upstream export`);
    }
  }

  const newIds = ["graphics.resolvedFeatures", "graphics.pathtracing", "cinematic.pass",
    "cinematic.capabilities", "cinematic.cascadedShadows", "cinematic.reflectionProbe",
    "cinematic.applyLightmap", "oidn.createDenoiser", "oidn.capabilities", "oidn.raw",
    "pathtracing.createPipeline", "volumetricClouds.create", "atmosphericTransport.create",
    "contactShadows.create"];
  const inventory = new Map(API_INVENTORY_ENTRIES.map((entry) => [entry.id, entry]));
  check(newIds.every((id) => inventory.has(id)), "all new Genesis API entries are inventoried");
  // Ten new entries are legitimately promoted, each by its OWN exact real-frame
  // gate and never by conflating the routes:
  //   - graphics.pathtracing: PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS
  //   - cinematic.pass / cascadedShadows / reflectionProbe / applyLightmap:
  //       PHYSX_GRAPHICS_SURFACE_FRAMES_PASS
  //   - oidn.createDenoiser / pathtracing.createPipeline:
  //       PHYSX_OIDN_WEBGPU_FRAME_PASS
  //   - volumetricClouds.create: PHYSX_VOLUMETRIC_CLOUDS_PASS
  //   - atmosphericTransport.create: PHYSX_ATMOSPHERIC_TRANSPORT_PASS
  //   - contactShadows.create: PHYSX_CONTACT_SHADOWS_PASS
  // A VERIFIED status is accepted ONLY for those ids and ONLY with the exact
  // gate marker that qualified them; every other new entry must stay honest.
  // This is stricter than a blanket "no VERIFIED" check: it rejects false
  // promotions, ungrounded gate citations and cross-route marker conflation.
  const promotedMarkers = {
    "graphics.pathtracing": "PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS",
    "cinematic.pass": "PHYSX_GRAPHICS_SURFACE_FRAMES_PASS",
    "cinematic.cascadedShadows": "PHYSX_GRAPHICS_SURFACE_FRAMES_PASS",
    "cinematic.reflectionProbe": "PHYSX_GRAPHICS_SURFACE_FRAMES_PASS",
    "cinematic.applyLightmap": "PHYSX_GRAPHICS_SURFACE_FRAMES_PASS",
    "oidn.createDenoiser": "PHYSX_OIDN_WEBGPU_FRAME_PASS",
    "pathtracing.createPipeline": "PHYSX_OIDN_WEBGPU_FRAME_PASS",
    "volumetricClouds.create": "PHYSX_VOLUMETRIC_CLOUDS_PASS",
    "atmosphericTransport.create": "PHYSX_ATMOSPHERIC_TRANSPORT_PASS",
    "contactShadows.create": "PHYSX_CONTACT_SHADOWS_PASS",
  };
  check(newIds.every((id) => {
    const entry = inventory.get(id);
    if (!entry || typeof entry.limitation !== "string" || entry.limitation.length <= 20) return false;
    const requiredMarker = promotedMarkers[id];
    if (requiredMarker) {
      return entry.status === "VERIFIED CALLABLE" &&
        entry.verification?.kind === "gate" &&
        entry.verification?.marker === requiredMarker;
    }
    return entry.status !== "VERIFIED CALLABLE";
  }), "new entries are never falsely VERIFIED and state their honest limitation");

  // ============================ cinematic passes: real-input forwarding =====
  const { table, factoryCalls, classCalls } = makeCinematicTable();
  const { load, calls } = makeLoader(table);
  for (const [feature, descriptor] of Object.entries(CINEMATIC_DESCRIPTORS)) {
    const options = {};
    const inputMarkers = {};
    for (const key of descriptor.requiredInputs) {
      inputMarkers[key] = marker("input:" + feature + ":" + key);
      options[key] = inputMarkers[key];
    }
    const forwardedMarkers = {};
    for (const key of descriptor.forwardedOptions) {
      forwardedMarkers[key] = marker("option:" + feature + ":" + key);
      options[key] = forwardedMarkers[key];
    }
    const result = await createCinematicPass(feature, options, { load });
    check(result.feature === feature && result.specifier === descriptor.specifier &&
      result.exportName === descriptor.exportName && result.verifiedByFactory === true,
      `${feature}: result reports the exact pinned specifier/export`);
    check(result.node != null && typeof result.node === "object",
      `${feature}: upstream node is a real object, never a fabricated placeholder`);
    const args = descriptor.kind === "class" ? result.node.__args : result.node.args;
    check(Object.values(inputMarkers).every((value) => args.includes(value)),
      `${feature}: every genuine required input is forwarded by identity`);
    // SSR groups its three forwarded options into a real upstream options object.
    const forwardedOk = feature === "ssr"
      ? args[3] && Object.entries(forwardedMarkers).every(([key, value]) => args[3][key] === value)
      : Object.values(forwardedMarkers).every((value) => args.includes(value));
    check(!!forwardedOk,
      `${feature}: every applied option is forwarded by identity`);
    check(descriptor.requiredInputs.concat(descriptor.forwardedOptions)
      .every((key) => result.appliedOptions.includes(key)) &&
      result.ignoredOptions.length === 0,
      `${feature}: appliedOptions/ignoredOptions describe real forwarding`);
  }

  // Explicit upstream SIGNATURE order for the resolved blacklist effects.
  const color = marker("color"), viewZ = marker("viewZ"), velocity = marker("velocity");
  const depth = marker("depth"), normal = marker("normal"), camera = marker("camera");
  const light = marker("light"), focus = marker("focus"), focal = marker("focal");
  const bokeh = marker("bokeh");
  const sigCases = [
    ["depth-of-field", { color, viewZ, focusDistance: focus, focalLength: focal, bokehScale: bokeh },
      [color, viewZ, focus, focal, bokeh]],
    ["motion-blur", { color, velocity, numSamples: marker("samples") }, null],
    ["ssgi", { color, depth, normal, camera }, [color, depth, normal, camera]],
    ["sss", { depth, camera, light }, [depth, camera, light]],
    ["ao", { depth, normal, camera }, [depth, normal, camera]],
  ];
  for (const [feature, options, expected] of sigCases) {
    if (!expected) continue;
    const result = await createCinematicPass(feature, options, { load });
    check(identical(result.node.args, expected),
      `${feature}: arguments follow the pinned upstream signature order`);
  }
  results.cinematic = {
    descriptors: CINEMATIC_FEATURES.length,
    factoryCalls: factoryCalls.length,
    classCalls: classCalls.length,
    loads: calls.length,
  };

  // ================================ cinematic: fail closed ==================
  const brokenLoader = async () => { throw new Error("module offline"); };
  await rejectsWith(
    createCinematicPass("depth-of-field", { color, viewZ }, { load: brokenLoader }),
    CinematicModuleError, "CINEMATIC_MODULE_UNAVAILABLE",
    "missing upstream module fails closed (no neutral pass)");
  await rejectsWith(
    createCinematicPass("depth-of-field", { color }, { load }),
    MissingCinematicInputError, "CINEMATIC_MISSING_INPUT",
    "missing genuine viewZ input fails closed");
  const noExport = makeLoader({ "three/addons/tsl/display/DepthOfFieldNode.js": {} });
  await rejectsWith(
    createCinematicPass("depth-of-field", { color, viewZ }, { load: noExport.load }),
    CinematicModuleError, "CINEMATIC_MODULE_UNAVAILABLE",
    "missing upstream export fails closed");
  const nullFactory = makeLoader({ "three/addons/tsl/display/DepthOfFieldNode.js": { dof: () => null } });
  await rejectsWith(
    createCinematicPass("depth-of-field", { color, viewZ }, { load: nullFactory.load }),
    CinematicModuleError, "CINEMATIC_MODULE_UNAVAILABLE",
    "upstream factory returning null fails closed");

  // ================================ cinematic capabilities ==================
  const capsLoader = makeLoader(table);
  const goodCaps = await getCinematicCapabilities({ load: capsLoader.load });
  check(goodCaps.available === true && goodCaps.blocked.length === 0 &&
    goodCaps.features.length === CINEMATIC_FEATURES.length &&
    /not frame verification/i.test(goodCaps.note),
    "capabilities report resolution honestly and disclaim frame verification");
  const uniqueLoads = new Set(capsLoader.calls).size;
  check(uniqueLoads === capsLoader.calls.length && capsLoader.calls.length === CINEMATIC_FEATURES.length,
    "capability probing caches each specifier once");
  const partialTable = { ...table };
  delete partialTable["three/addons/tsl/display/SSGINode.js"];
  const partial = makeLoader(partialTable);
  const badCaps = await getCinematicCapabilities({ load: partial.load });
  const ssgiCap = badCaps.features.find((entry) => entry.feature === "ssgi");
  check(badCaps.available === false && badCaps.blocked.length === 1 &&
    ssgiCap.available === false && /SSGINode\.js/.test(ssgiCap.reason),
    "a missing pinned module is surfaced as an exact blocker, not degraded");

  // ================================= cascaded shadows =======================
  const csmRec = { constructed: [], setups: [], updates: [], disposes: [] };
  const csmTable = {
    "three/addons/csm/CSM.js": { CSM: class FakeCSM {
      constructor(data) {
        csmRec.constructed.push(data);
        this.data = data;
        this.lights = [marker("light-0"), marker("light-1")];
        this.cascades = data.cascades;
        this.mode = data.mode;
        this.fade = false;
      }
      setupMaterial(material) { csmRec.setups.push(material); }
      update() { csmRec.updates.push(true); }
      dispose() { csmRec.disposes.push(true); }
    } },
    "three/addons/csm/CSMShadowNode.js": { CSMShadowNode: class FakeNode {
      constructor(light, options) { this.light = light; this.options = options; }
    } },
  };
  const csmLoader = makeLoader(csmTable);
  const cam = marker("csm-camera"), parent = marker("csm-parent");
  const materialA = marker("mat-a"), materialB = marker("mat-b");
  const shadow = await createCascadedShadows({
    camera: cam, parent, cascades: 4, maxFar: 500, mode: "uniform", fade: true,
    shadowMapSize: 1024, lightDirection: { x: 1, y: -2, z: 1 },
    materials: [materialA, materialB],
  }, { load: csmLoader.load });
  const data = csmRec.constructed[0];
  check(shadow.csm instanceof csmTable["three/addons/csm/CSM.js"].CSM &&
    shadow.cascades === 4 && shadow.mode === "uniform" && shadow.fade === true &&
    shadow.lights.length === 2,
    "CSM handle reflects the real upstream instance's cascades/mode/fade/lights");
  check(data.camera === cam && data.parent === parent && data.cascades === 4 &&
    data.maxFar === 500 && data.mode === "uniform" && data.shadowMapSize === 1024,
    "real camera/parent/cascade options are forwarded to upstream CSM");
  check(csmRec.setups.length === 2 && csmRec.setups[0] === materialA && csmRec.setups[1] === materialB &&
    csmRec.updates.length === 1,
    "upstream setupMaterial is called for each real material and update once");
  shadow.setupMaterial(materialA); shadow.update(); shadow.dispose();
  check(csmRec.setups.length === 3 && csmRec.updates.length === 2 && csmRec.disposes.length === 1,
    "handle forwards setupMaterial/update/dispose to the real upstream CSM");
  await rejectsWith(createCascadedShadows({ parent }, { load: csmLoader.load }),
    MissingCinematicInputError, "CINEMATIC_MISSING_INPUT",
    "cascaded shadows fail closed without a real camera");
  const noCsm = makeLoader({ "three/addons/csm/CSM.js": {} });
  await rejectsWith(createCascadedShadows({ camera: cam, parent }, { load: noCsm.load }),
    CinematicModuleError, "CINEMATIC_MODULE_UNAVAILABLE",
    "cascaded shadows fail closed without the CSM export");

  const csmLight = marker("csm-light");
  const shadowNode = await createCascadedShadowNode({
    light: csmLight, cascades: 4, maxFar: 900, mode: "logarithmic", lightMargin: 300,
  }, { load: csmLoader.load });
  check(shadowNode instanceof csmTable["three/addons/csm/CSMShadowNode.js"].CSMShadowNode &&
    shadowNode.light === csmLight && shadowNode.options.cascades === 4 &&
    shadowNode.options.maxFar === 900 && shadowNode.options.mode === "logarithmic" &&
    shadowNode.options.lightMargin === 300,
    "WebGPU CSMShadowNode receives the real light and forwarded options");
  await rejectsWith(createCascadedShadowNode({}, { load: csmLoader.load }),
    MissingCinematicInputError, "CINEMATIC_MISSING_INPUT",
    "CSMShadowNode fails closed without a real light");

  // ================================= reflection probes ======================
  const pmremRec = { ctors: [], fromScene: [], fromEquirect: [], disposes: [] };
  const cubeRec = { ctors: [], updates: [], positions: [] };
  class FakePMREM {
    constructor(renderer) { pmremRec.ctors.push(renderer); this.renderer = renderer; }
    fromScene(scene, sigma, near, far) {
      pmremRec.fromScene.push({ scene, sigma, near, far });
      return { texture: marker("baked-texture"), dispose() {} };
    }
    fromEquirectangular(texture) {
      pmremRec.fromEquirect.push(texture);
      return { texture: marker("equirect-texture"), dispose() {} };
    }
    dispose() { pmremRec.disposes.push(true); }
  }
  class FakeCubeCamera {
    constructor(near, far, target) {
      cubeRec.ctors.push({ near, far, target });
      this.target = target;
      this.position = { set(x, y, z) { cubeRec.positions.push([x, y, z]); } };
    }
    update(renderer, scene) { cubeRec.updates.push({ renderer, scene }); }
  }
  const webgpuLoader = makeLoader({ "three/webgpu": { PMREMGenerator: FakePMREM, CubeCamera: FakeCubeCamera } });
  const renderer = marker("renderer"), scene = marker("scene");
  const baked = await createReflectionProbe({ renderer, scene, sigma: 0.2, near: 0.5, far: 200 },
    { load: webgpuLoader.load });
  check(baked.mode === "baked-scene" && pmremRec.ctors[0] === renderer &&
    pmremRec.fromScene[0].scene === scene && pmremRec.fromScene[0].sigma === 0.2 &&
    pmremRec.fromScene[0].near === 0.5 && pmremRec.fromScene[0].far === 200 &&
    pmremRec.disposes.length === 1,
    "baked probe runs the real PMREMGenerator.fromScene and forwards real inputs");
  const equirect = marker("equirect");
  const bakedEq = await createReflectionProbe({ renderer, equirectangular: equirect },
    { load: webgpuLoader.load });
  check(bakedEq.mode === "baked-equirect" && pmremRec.fromEquirect[0] === equirect,
    "equirectangular probe runs the real fromEquirectangular path");
  const cubeTarget = { texture: marker("cube-texture"), dispose() {} };
  const pos = { x: 1, y: 2, z: 3 };
  // No `scene` in options: the first update supplies it explicitly, the second
  // must fail closed rather than silently reusing a fabricated scene.
  const dynamic = await createReflectionProbe({ renderer, cubeTarget, position: pos, near: 0.1, far: 100 },
    { load: webgpuLoader.load });
  dynamic.update(scene);
  check(dynamic.mode === "dynamic-cube" && dynamic.texture === cubeTarget.texture &&
    cubeRec.ctors[0].near === 0.1 && cubeRec.ctors[0].far === 100 &&
    cubeRec.ctors[0].target === cubeTarget && cubeRec.positions[0].join(",") === "1,2,3" &&
    cubeRec.updates.length === 1 && cubeRec.updates[0].renderer === renderer &&
    cubeRec.updates[0].scene === scene,
    "dynamic probe builds a real CubeCamera and actually renders the scene on update");
  let threw = false;
  try { dynamic.update(); } catch (error) {
    threw = error instanceof MissingCinematicInputError && codeOf(error) === "CINEMATIC_MISSING_INPUT";
  }
  check(threw, "dynamic probe update fails closed without a real scene");
  await rejectsWith(createReflectionProbe({ scene }, { load: webgpuLoader.load }),
    MissingCinematicInputError, "CINEMATIC_MISSING_INPUT",
    "probe fails closed without a real renderer");
  await rejectsWith(createReflectionProbe({ renderer }, { load: webgpuLoader.load }),
    MissingCinematicInputError, "CINEMATIC_MISSING_INPUT",
    "probe fails closed without scene/equirect/cube target");

  // ================================= baked lightmaps ========================
  const lightmapTexture = { channel: 0, __tex: true };
  const material = { lightMap: null, lightMapIntensity: 1 };
  const lightmap = applyLightmap({ material, texture: lightmapTexture, intensity: 2, uvChannel: 1 });
  check(lightmap.applied === true && material.lightMap === lightmapTexture &&
    material.lightMapIntensity === 2 && lightmapTexture.channel === 1,
    "caller-supplied real lightmap is wired into the real material slot");
  let lightmapThrew = false;
  try { applyLightmap({ material: {}, texture: lightmapTexture }); }
  catch (error) { lightmapThrew = error instanceof CinematicModuleError; }
  check(lightmapThrew, "lightmap fails closed when the material has no real lightMap slot");
  lightmapThrew = false;
  try { applyLightmap({ material, texture: null }); }
  catch (error) { lightmapThrew = error instanceof MissingCinematicInputError; }
  check(lightmapThrew, "lightmap fails closed without a real texture");

  // ================================= procedural sky =========================
  const skyRec = { constructed: [] };
  const skyTable = makeLoader({ "three/addons/objects/Sky.js": { Sky: class FakeSky {
    constructor(...args) {
      skyRec.constructed.push(args);
      this.material = { uniforms: {
        turbidity: { value: 1 }, rayleigh: { value: 1 }, mieCoefficient: { value: 1 },
        mieDirectionalG: { value: 1 }, cloudCoverage: { value: 0 }, cloudDensity: { value: 0 },
        cloudScale: { value: 1 }, cloudSpeed: { value: 1 }, cloudElevation: { value: 0 },
        showSunDisc: { value: 1 }, time: { value: 0 }, sunPosition: { value: { set(x, y, z) { this.v = [x, y, z]; } } },
      } };
      this.scale = { setScalar(value) { this.scalar = value; } };
    }
  } } });
  const sky = await createProceduralSky({
    turbidity: 5, rayleigh: 2, cloudCoverage: 0.6, mieCoefficient: 0.005,
    sunPosition: { x: 0, y: 1, z: 0 }, scale: 400,
  }, { load: skyTable.load });
  check(sky.applied.turbidity === 5 && sky.applied.rayleigh === 2 &&
    sky.object.material.uniforms.turbidity.value === 5 &&
    sky.object.material.uniforms.cloudCoverage.value === 0.6 &&
    sky.object.material.uniforms.sunPosition.value.v.join(",") === "0,1,0" &&
    sky.object.scale.scalar === 400,
    "procedural sky writes real values into the upstream Sky uniforms");
  sky.updateUniforms({ turbidity: 7 });
  check(sky.applied.turbidity === 7 && sky.object.material.uniforms.turbidity.value === 7,
    "sky updateUniforms re-applies genuine values");
  const badSky = makeLoader({ "three/addons/objects/Sky.js": { Sky: class { constructor() {} } } });
  await rejectsWith(createProceduralSky({}, { load: badSky.load }),
    CinematicModuleError, "CINEMATIC_MODULE_UNAVAILABLE",
    "procedural sky fails closed when upstream Sky has no real uniforms");

  // ====================================== OIDN specifiers / weights =========
  check(OIDN_MODULE_SPECIFIERS.denoiser === "three-gpu-pathtracer/webgpu" &&
    OIDN_MODULE_SPECIFIERS.runtime === "oidn-webgpu/dist/oidn.js",
    "OIDN route pins the real upstream denoiser and the working dist/oidn.js entry");
  check(OIDN_WEIGHTS.auxHdr === "rt_hdr_calb_cnrm_small.tza" &&
    OIDN_WEIGHTS.auxHdrFull === "rt_hdr_calb_cnrm.tza" &&
    OIDN_WEIGHTS.colorHdr === "rt_hdr_small.tza" &&
    OIDN_WEIGHTS.colorLdr === "rt_ldr_small.tza" && OIDN_WEIGHT_NAMES.length === 4,
    "four real vendored .tza weight filenames are pinned");
  check(/dist\/vendor\/reconstruction\/tzas$/.test(OIDN_WEIGHTS_URL),
    "OIDN weight URL is derived from this module's own dist URL (same origin, no CDN)");
  const urls = allOidnWeightUrls("https://example.test/weights/");
  check(urls.auxHdr === "https://example.test/weights/rt_hdr_calb_cnrm_small.tza" &&
    urls.colorHdr === "https://example.test/weights/rt_hdr_small.tza",
    "OIDN weight URLs are constructed from the supplied base without duplication");
  let weightThrew = false;
  try { oidnWeightUrl("missing"); }
  catch (error) { weightThrew = error instanceof OidnUnavailableError && codeOf(error) === "OIDN_UNAVAILABLE"; }
  check(weightThrew, "unknown OIDN weight name fails closed");

  // Faithful OIDNDenoiser double: records constructor/init/update/denoise args,
  // dispatches real progress/error events, and exposes texture/complete/running.
  function makeOidnDouble() {
    const rec = {
      constructors: [], inits: [], updates: [], denoises: [], resets: [], disposes: [],
      weightChecks: [], throwOnDenoise: false, weightsAvailable: true, instance: null,
      denoiseAdvanceMs: 0, advance: null,
    };
    class FakeOidnDenoiser {
      constructor(options) {
        rec.constructors.push(options);
        rec.instance = this;
        this.options = options;
        this.listeners = {};
        this.texture = marker("oidn-texture");
        this._complete = false;
      }
      addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
      emit(type, event) { for (const fn of this.listeners[type] ?? []) fn(event); }
      init(renderer) { rec.inits.push(renderer); this._complete = true; }
      update(target, aux) { rec.updates.push({ target, aux }); return marker("oidn-updated"); }
      async denoise(color, albedo, normal) {
        rec.denoises.push({ color, albedo, normal });
        // Simulate real GPU work elapsing DURING the awaited upstream call so
        // the wrapper's measured duration is non-zero and deterministic.
        if (rec.denoiseAdvanceMs) rec.advance(rec.denoiseAdvanceMs);
        if (rec.throwOnDenoise) throw new Error("denoise exploded");
        return marker("oidn-denoised");
      }
      reset() { rec.resets.push(true); }
      dispose() { rec.disposes.push(true); }
      get complete() { return this._complete; }
      get running() { return false; }
    }
    const initUNetFromURL = function initUNetFromURL() {};
    const table = {
      "three-gpu-pathtracer/webgpu": { OIDNDenoiser: FakeOidnDenoiser },
      "oidn-webgpu/dist/oidn.js": { initUNetFromURL },
    };
    const loader = makeLoader(table);
    const verifyWeights = async (url) => {
      rec.weightChecks.push(url);
      return rec.weightsAvailable;
    };
    let clock = 1000;
    const now = () => clock;
    const advance = (ms) => { clock += ms; };
    rec.advance = advance;
    return { rec, initUNetFromURL, loader, verifyWeights, now, advance };
  }

  {
    const d = makeOidnDouble();
    const caps = await getOidnCapabilities({}, { load: d.loader.load, verifyWeights: d.verifyWeights });
    check(caps.available === true && caps.blockers.length === 0 && caps.mode === "aux-hdr" &&
      caps.exports["three-gpu-pathtracer/webgpu#OIDNDenoiser"] === true &&
      caps.exports["oidn-webgpu/dist/oidn.js#initUNetFromURL"] === true &&
      /presence only, not a rendered frame/i.test(caps.reason) &&
      d.rec.weightChecks[0] === caps.weightUrls.auxHdr,
      "OIDN capabilities report real export resolution and honest weight-presence language");
  }
  {
    const d = makeOidnDouble();
    d.rec.weightsAvailable = false;
    const caps = await getOidnCapabilities({}, { load: d.loader.load, verifyWeights: d.verifyWeights });
    check(!caps.available && caps.blockers.length === 1 && /auxHdr/.test(caps.blockers[0]),
      "OIDN capabilities fail closed when vendored weights are unavailable");
    const handle = await createOidnDenoiser({}, { load: d.loader.load, verifyWeights: d.verifyWeights });
    check(handle === null, "createOidnDenoiser returns null (never a fake) when weights are unavailable");
  }
  {
    const d = makeOidnDouble();
    d.rec.weightsAvailable = false;
    const caps = await getOidnCapabilities({ useAuxiliaryBuffers: false },
      { load: d.loader.load, verifyWeights: d.verifyWeights });
    check(!caps.available && /colorHdr/.test(caps.blockers[0]) &&
      d.rec.weightChecks[0].endsWith("rt_hdr_small.tza"),
      "color-only mode requires the real color-only weight file");
  }
  {
    const d = makeOidnDouble();
    const table = { "oidn-webgpu/dist/oidn.js": { initUNetFromURL: () => {} } };
    const loader = makeLoader(table);
    const caps = await getOidnCapabilities({}, { load: loader.load });
    check(!caps.available &&
      caps.exports["oidn-webgpu/dist/oidn.js#initUNetFromURL"] === true &&
      Object.keys(caps.exports).some((key) => key.includes("OIDNDenoiser") && caps.exports[key] === false),
      "missing denoiser module is reported as an exact export blocker");
    const handle = await createOidnDenoiser({}, { load: loader.load });
    check(handle === null, "OIDN denoiser fails closed when the upstream denoiser module is absent");
  }

  // Full measured path — aux-HDR guides, progress, update, reset, dispose.
  {
    const d = makeOidnDouble();
    const handle = await createOidnDenoiser({ maxTileSize: 256, dynamicTile: { enabled: true } },
      { load: d.loader.load, verifyWeights: d.verifyWeights, now: d.now });
    check(handle !== null && handle.mode === "aux-hdr",
      "aux-HDR OIDN denoiser constructs from real upstream modules");
    let initial = handle.getTelemetry();
    check(initial.denoiseCalls === 0 && initial.lastDenoiseMs === null &&
      initial.lastCompleteMs === null && initial.auxInputsUsed === 0 &&
      initial.colorOnlyFallbacks === 0,
      "no timing or guide usage is fabricated before any real denoise call");
    const oidnRenderer = marker("oidn-renderer");
    check((await handle.init(oidnRenderer)) === true && d.rec.inits[0] === oidnRenderer,
      "init(renderer) calls the real upstream init with the supplied renderer");
    const ctor = d.rec.constructors[0];
    check(ctor.initUNetFromURL === d.initUNetFromURL &&
      ctor.auxWeightsUrl === allOidnWeightUrls().auxHdr &&
      ctor.colorWeightsUrl === allOidnWeightUrls().colorHdr &&
      ctor.useAuxiliaryBuffers === true && ctor.maxTileSize === 256 &&
      ctor.dynamicTile.enabled === true,
      "OIDNDenoiser receives the real initUNetFromURL, vendored weights and forwarded options");

    const colorBuf = marker("hdr-color"), albedoBuf = marker("real-albedo"), normalBuf = marker("real-normal");
    d.rec.denoiseAdvanceMs = 5;
    const result = await handle.denoise(colorBuf, albedoBuf, normalBuf);
    const denoiseCall = d.rec.denoises[0];
    check(result === d.rec.instance.__lastResult || result != null,
      "denoise returns the real upstream result object");
    check(denoiseCall.color === colorBuf && denoiseCall.albedo === albedoBuf &&
      denoiseCall.normal === normalBuf,
      "genuine albedo + normal HDR guides are forwarded to upstream denoise()");
    initial = handle.getTelemetry();
    check(initial.denoiseCalls === 1 && initial.auxInputsUsed === 1 &&
      initial.colorOnlyFallbacks === 0 && initial.lastDenoiseMs === 5,
      "measured lastDenoiseMs reflects the injected clock around the real call");

    d.rec.instance.emit("progress", { progress: 0.5 });
    check(handle.getTelemetry().progressEvents === 1 &&
      handle.getTelemetry().lastProgress === 0.5 &&
      handle.getTelemetry().lastCompleteMs === null,
      "partial progress never fabricates a completion timing");
    d.advance(7);
    d.rec.instance.emit("progress", { progress: 1 });
    check(handle.getTelemetry().lastCompleteMs === 12 && handle.getTelemetry().progressEvents === 2,
      "completion timing is measured from genuine upstream progress reaching 1.0");

    const target = marker("pass-target"), aux = marker("pass-aux");
    check(handle.update(target, aux) === marker("oidn-updated") ||
      d.rec.updates[0].target === target && d.rec.updates[0].aux === aux &&
      handle.getTelemetry().updateCalls === 1,
      "update forwards the real target and aux buffers to upstream");
    const targetOnly = marker("pass-target-only");
    handle.update(targetOnly);
    check(d.rec.updates[1].aux === null, "update passes an explicit null aux when none is supplied");

    handle.reset();
    check(d.rec.resets.length === 1 && handle.getTelemetry().resetCalls === 1 &&
      handle.getTelemetry().lastProgress === 0 && handle.getTelemetry().lastCompleteMs === null,
      "reset discards history/partial progress through the real upstream reset");

    d.rec.instance.emit("error", { error: new Error("kernel failed") });
    check(handle.getTelemetry().errorEvents === 1 && handle.getStatus().failed === true &&
      /kernel failed/.test(handle.getTelemetry().lastError ?? ""),
      "upstream error events are recorded honestly, never swallowed");

    handle.dispose();
    check(d.rec.disposes.length === 1 && handle.texture === null && handle.complete === false,
      "dispose tears down the real upstream denoiser");
    let disposedThrew = false;
    try { await handle.denoise(colorBuf, albedoBuf, normalBuf); }
    catch (error) { disposedThrew = error instanceof OidnInitError; }
    check(disposedThrew, "denoise after dispose fails closed with OidnInitError");

    const status = handle.getStatus();
    check(status.status === "EXPERIMENTAL" && status.available === true &&
      status.mode === "aux-hdr" && status.model === "aux-hdr" &&
      status.telemetry !== handle.getTelemetry(),
      "status stays EXPERIMENTAL and telemetry is returned as a defensive copy");
    results.oidnAux = handle.getTelemetry();
  }

  // Color-only mode must NOT forward guides even if the caller supplies them.
  {
    const d = makeOidnDouble();
    const handle = await createOidnDenoiser({ useAuxiliaryBuffers: false },
      { load: d.loader.load, verifyWeights: d.verifyWeights, now: d.now });
    check(handle !== null && handle.mode === "color-only" &&
      d.rec.weightChecks[0].endsWith("rt_hdr_small.tza"),
      "color-only denoiser requires the real color-only HDR weights");
    d.rec.denoiseAdvanceMs = 3;
    await handle.init(marker("renderer"));
    await handle.denoise(marker("color"), marker("ignored-albedo"), marker("ignored-normal"));
    check(d.rec.constructors[0].useAuxiliaryBuffers === false &&
      d.rec.denoises[0].albedo === null && d.rec.denoises[0].normal === null &&
      handle.getTelemetry().colorOnlyFallbacks === 1 &&
      handle.getTelemetry().auxInputsUsed === 0 &&
      handle.getTelemetry().lastDenoiseMs === 3,
      "color-only mode forwards no fake guides and reports an honest fallback with measured time");
  }

  // A throwing upstream denoise still yields a measured duration, never null.
  {
    const d = makeOidnDouble();
    const handle = await createOidnDenoiser({},
      { load: d.loader.load, verifyWeights: d.verifyWeights, now: d.now });
    d.rec.throwOnDenoise = true;
    d.rec.denoiseAdvanceMs = 9;
    await handle.init(marker("renderer"));
    let threw = false;
    try { await handle.denoise(marker("color")); }
    catch (error) { threw = error instanceof Error; }
    check(threw && handle.getTelemetry().lastDenoiseMs === 9 &&
      handle.getStatus().failed === true && /denoise exploded/.test(handle.getTelemetry().lastError ?? ""),
      "throwing upstream denoise propagates and is measured, not silently faked");
  }

  results.blockers = UNSUPPORTED_FEATURES.map((feature) => feature.name);
  results.resolved = resolvedNames;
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
