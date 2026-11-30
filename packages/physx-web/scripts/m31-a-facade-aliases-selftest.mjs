/** M31.A deterministic self-test: the unified typed facade and its aliases.
 *
 *  Runs against the built `dist/` tree (no third-party module is evaluated).
 *  It checks that the single frozen `PhysX` facade resolves every nested alias
 *  group to the SAME route object as its primary path, that no group is empty,
 *  that the native authoring capability probe fails closed, and that the
 *  declarative scene-config surface is wired from source through the export map
 *  into real build artifacts. This is a STRUCTURAL / contract test: it never
 *  executes physics, rendering, audio or a native host, and it promotes no API
 *  status on its own.
 *
 *  Run: `node scripts/m31-a-facade-aliases-selftest.mjs` from packages/physx-web/.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const dist = (name) => pathToFileURL(join(root, "dist", name)).href;
const { PhysX } = await import(dist("sdk.js"));
const primary = await import(dist("index.js"));
const { getApiInventory } = await import(dist("api-inventory.js"));
const sceneConfig = await import(dist("scene-config.js"));

let failures = 0;
function assert(condition, message) { if (!condition) throw new Error(message); }
function check(name, fn) {
  try {
    const detail = fn();
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (error) {
    failures += 1;
    console.log(`FAIL  ${name} — ${error.message}`);
  }
}

const eq = (a, b, label) => assert(a === b, `${label} is not the same route object`);

check("PhysX is the one frozen facade and has no empty namespace", () => {
  assert(Object.isFrozen(PhysX), "PhysX is not frozen");
  let namespaces = 0;
  const walkNode = (node, path) => {
    if (!node || typeof node !== "object" || Array.isArray(node) || ArrayBuffer.isView(node)) return;
    const keys = Object.keys(node);
    assert(keys.length > 0, `${path} is an empty namespace`);
    namespaces += 1;
    for (const key of keys) walkNode(node[key], `${path}.${key}`);
  };
  walkNode(PhysX, "PhysX");
  return `${namespaces} non-empty namespaces`;
});

check("physics aliases share the identical frozen route groups", () => {
  eq(PhysX.physics.rigid, PhysX.rigid, "physics.rigid");
  eq(PhysX.physics.collision, PhysX.collision, "physics.collision");
  eq(PhysX.physics.scene.validate, sceneConfig.validateScene, "physics.scene.validate");
  eq(PhysX.physics.scene.build, sceneConfig.buildScene, "physics.scene.build");
  eq(PhysX.physics.scene.fromConfig, sceneConfig.createSceneFromConfig, "physics.scene.fromConfig");
  for (const g of [PhysX.physics.rigid, PhysX.physics.collision, PhysX.physics.scene]) {
    assert(Object.isFrozen(g), "physics alias group is not frozen");
  }
  return "3 nested groups, same objects, all frozen";
});

check("graphics aliases share the identical frozen route groups", () => {
  eq(PhysX.graphics.rendering.createRenderer, PhysX.graphics.createRenderer, "graphics.rendering");
  eq(PhysX.graphics.lighting, PhysX.lighting, "graphics.lighting");
  eq(PhysX.graphics.shadows.cascaded, PhysX.cinematic.cascadedShadows, "graphics.shadows.cascaded");
  eq(PhysX.graphics.shadows.contact, PhysX.contactShadows.create, "graphics.shadows.contact");
  eq(PhysX.graphics.atmosphere, PhysX.atmosphericTransport, "graphics.atmosphere");
  eq(PhysX.graphics.clouds, PhysX.volumetricClouds, "graphics.clouds");
  eq(PhysX.graphics.cinematic, PhysX.cinematic, "graphics.cinematic");
  eq(PhysX.graphics.denoising.oidn, PhysX.oidn, "graphics.denoising.oidn");
  eq(PhysX.graphics.denoising.reconstruction, PhysX.reconstruction, "graphics.denoising.reconstruction");
  eq(PhysX.graphics.reconstruction, PhysX.reconstruction, "graphics.reconstruction");
  eq(PhysX.graphics.materials, PhysX.materials, "graphics.materials");
  eq(PhysX.graphics.presets.resolve, PhysX.graphics.resolvePreset, "graphics.presets");
  for (const g of [PhysX.graphics.rendering, PhysX.graphics.lighting, PhysX.graphics.shadows,
    PhysX.graphics.atmosphere, PhysX.graphics.clouds, PhysX.graphics.cinematic,
    PhysX.graphics.denoising, PhysX.graphics.reconstruction, PhysX.graphics.materials,
    PhysX.graphics.presets]) assert(Object.isFrozen(g), "graphics alias group is not frozen");
  return "10 nested groups, no new rendering implementation";
});

check("domain aliases share one controller / one session / one composer", () => {
  eq(PhysX.chemistry.cantera.create, PhysX.chemistry.create, "chemistry.cantera");
  for (const facet of ["skeleton", "ik", "retargeting", "stateMachine"]) {
    eq(PhysX.animation[facet].create, PhysX.animation.createAdvancedController, `animation.${facet}.create`);
    assert(Object.isFrozen(PhysX.animation[facet]), `animation.${facet} not frozen`);
  }
  eq(PhysX.animation.clip.createController, PhysX.animation.createController, "animation.clip");
  eq(PhysX.audio.spatial.create, PhysX.audio.createSpatial, "audio.spatial");
  eq(PhysX.audio.buses.create, PhysX.audio.createMixerBus, "audio.buses");
  eq(PhysX.editor.entities, PhysX.entities, "editor.entities");
  eq(PhysX.entities.compose, PhysX.editor.composeEntity, "entities.compose");
  eq(PhysX.physics.create, PhysX.simple.createWorld, "single session factory (simple)");
  eq(PhysX.physics.create, primary.createPhysics, "single session factory (named export)");
  eq(PhysX.physics.create, PhysX.access.advanced.physics, "single session factory (advanced)");
  return "one animation/session/composer implementation behind every alias";
});

check("native authoring capability probe fails closed with no host", () => {
  const a = PhysX.native.authoring;
  assert(Object.isFrozen(a) && Object.isFrozen(a.methods), "native.authoring not frozen");
  assert(Array.isArray(a.methods) && a.methods.length > 0, "authoring method list is empty");
  assert(a.supported({}).length === 0, "empty host reported supported methods");
  const a2 = a.supported({ addBox() {}, serialize() {} });
  assert(a2.length === 2 && a2.includes("addBox") && a2.includes("serialize"),
    `presence probe wrong: ${JSON.stringify(a2)}`);
  assert(a2.every((m) => a.methods.includes(m)), "probe reported an undeclared method");
  return `${a.methods.length} declared methods; absent host => 0`;
});

check("scene-config is wired from named exports through the export map to dist", () => {
  for (const name of ["validateScene", "buildScene", "createSceneFromConfig"]) {
    assert(typeof sceneConfig[name] === "function", `dist/scene-config.js lost ${name}`);
    assert(typeof primary[name] === "function", `root named export lost ${name}`);
    assert(primary[name] === sceneConfig[name], `${name} root export diverged from module`);
  }
  eq(sceneConfig.createSceneFromConfig, sceneConfig.buildScene, "scene config alias");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const entry = pkg.exports["./scene-config"];
  assert(entry && entry.types === "./dist/scene-config.d.ts"
    && entry.default === "./dist/scene-config.js", "scene-config export map is missing");
  assert(existsSync(join(root, "dist", "scene-config.js"))
    && existsSync(join(root, "dist", "scene-config.d.ts")), "scene-config build artifacts are missing");
  return "named exports, alias identity, export map and artifacts present";
});

check("inventory paths all resolve on the runtime facade", () => {
  const inv = getApiInventory();
  let checked = 0;
  for (const e of inv.entries.filter((e) => e.exposure === "PUBLIC FACADE")) {
    let node = PhysX;
    for (const seg of e.path.split(".").slice(1)) {
      assert(node != null && seg in node, `${e.id}: ${e.path} unresolved at .${seg}`);
      node = node[seg];
    }
    assert(node !== undefined && node !== null, `${e.id}: resolved to null`);
    checked += 1;
  }
  return `${checked} public paths resolve`;
});

console.log(`\nm31-a-facade-aliases-selftest: ${failures === 0 ? "PASS" : "FAIL"} (${failures} failure(s)).`);
if (failures > 0) process.exit(1);
