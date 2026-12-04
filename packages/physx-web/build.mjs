/** M31 reproducible build for the unified `physx-web` ESM package.
 *
 * Steps (all local, no network, no global state):
 *   1. assert the package version equals the version compiled into source
 *   2. type-check + emit strict declarations with tsc (allowJs:false)
 *   3. copy the vendored runtime tree into dist/vendor/ and omit development-only generators so the
 *      relative import graph stays byte-compatible with upstream PhysX
 *   4. assert every declared export target exists on disk
 *
 * The WASM glue/binary are copied side by side so
 * `new URL("physx-web.wasm", import.meta.url)` resolves without a server route
 * or an absolute path.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = dirname(fileURLToPath(import.meta.url));
const fail = (message) => { throw new Error(`build: ${message}`); };

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const versionSource = readFileSync(join(root, "src", "version.ts"), "utf8");
const versionMatch = versionSource.match(/export const VERSION\s*=\s*["']([^"']+)["']/);
if (!versionMatch) fail("src/version.ts does not declare VERSION");
if (versionMatch[1] !== pkg.version) {
  fail(`version mismatch: package.json=${pkg.version} src/version.ts=${versionMatch[1]}`);
}

const tsc = join(root, "node_modules", "typescript", "bin", "tsc");
if (!existsSync(tsc)) fail("typescript is not installed (npm ci first)");

const dist = resolve(root, process.env.PHYSX_BUILD_DIST ?? "dist");
const defaultDist = resolve(root, "dist");
const buildPrefix = `${resolve(root, "build")}${sep}`.toLowerCase();
if (dist.toLowerCase() !== defaultDist.toLowerCase() &&
    !dist.toLowerCase().startsWith(buildPrefix)) {
  fail("PHYSX_BUILD_DIST must be dist/ or a child of build/ so cleanup cannot target source or dependency files");
}
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// tsc emits JS + .d.ts for every src/*.ts. Vendor .d.ts shims are consumed at
// type-check time and copied verbatim below (tsc never re-emits .d.ts inputs).
execFileSync(process.execPath, [tsc, "-p", join(root, "tsconfig.json"), "--outDir", dist], {
  cwd: root,
  stdio: "inherit",
});

const vendorSource = join(root, "src", "vendor");
if (!existsSync(vendorSource)) fail("src/vendor is missing");
cpSync(vendorSource, join(dist, "vendor"), { recursive: true });
// Mechanism generators are development tooling and may reference local fixtures.
// Keep only the runtime Cantera provider in the published tree.
rmSync(join(dist, "vendor", "tools", "chemistry", "generate_mechanism.py"), { force: true });

// Native Node-API artifacts are built separately from the committed C/C++
// sources. Include only binaries matching the current build's explicit output
// directory; source packages without them remain usable through WASM/WebGPU.
const nativeArtifactSource = resolve(root, process.env.PHYSX_NATIVE_ARTIFACT_DIR ?? "../../build/native-node/native");
const chemistryArtifactSource = resolve(root, process.env.PHYSX_CHEMISTRY_ARTIFACT_DIR ?? nativeArtifactSource);
const nativeTarget = join(dist, "native");
const copyNativeArtifacts = (source, names, label, required) => {
  if (!existsSync(source)) {
    if (required) fail(label + " artifact directory does not exist: " + source);
    return;
  }
  for (const name of names) {
    const from = join(source, name);
    if (!existsSync(from)) {
      if (required) fail(label + " artifact is missing: " + from);
      continue;
    }
    mkdirSync(nativeTarget, { recursive: true });
    cpSync(from, join(nativeTarget, name));
  }
};
copyNativeArtifacts(
  nativeArtifactSource,
  ["physx_native_cpu.node", "physx_native_cuda.node"],
  "PhysX native",
  Boolean(process.env.PHYSX_NATIVE_ARTIFACT_DIR),
);
copyNativeArtifacts(
  chemistryArtifactSource,
  ["physx_chemistry_cpu.node", "physx_chemistry_cuda.node"],
  "TChem native",
  Boolean(process.env.PHYSX_CHEMISTRY_ARTIFACT_DIR),
);
copyNativeArtifacts(
  chemistryArtifactSource,
  ["physx_chemistry.node"],
  "Legacy chemistry",
  false,
);
if (existsSync(nativeArtifactSource)) {
  for (const name of readdirSync(nativeArtifactSource)) {
    if (/^libPhysXGpu.*\.(so(\..*)?|dylib|dll)$/i.test(name)) {
      const from = join(nativeArtifactSource, name);
      if (statSync(from).isFile()) {
        mkdirSync(nativeTarget, { recursive: true });
        cpSync(from, join(nativeTarget, name));
      }
    }
  }
}

// Ship the compression decoders that three.js itself distributes so loaders
// never fall back to a mandatory CDN. `assets.ts` derives their served URLs
// from `import.meta.url` (dist/decoders/...), which keeps built files free of
// absolute paths and server routes.
const decoderSource = join(root, "node_modules", "three", "examples", "jsm", "libs");
const decoderPairs = [
  [join(decoderSource, "draco", "gltf"), join(dist, "decoders", "draco")],
  [join(decoderSource, "basis"), join(dist, "decoders", "basis")],
];
for (const [from, to] of decoderPairs) {
  if (!existsSync(from)) fail(`three.js decoder directory is missing: ${from}`);
  cpSync(from, to, { recursive: true });
}

// Assert each declared export resolves to a real built file.
const targets = new Set();
for (const value of Object.values(pkg.exports)) {
  if (typeof value === "string") targets.add(value);
  else {
    for (const path of Object.values(value)) if (typeof path === "string") targets.add(path);
  }
}
for (const target of targets) {
  const normalized = target.replace(/^\.\//, "");
  const output = normalized.startsWith("dist/")
    ? join(dist, normalized.slice("dist/".length))
    : join(root, normalized);
  if (!existsSync(output)) fail(`declared export target is missing: ${target}`);
}

// Assert the co-located WASM pair and the five public entries.
const required = [
  "dist/index.js", "dist/index.d.ts",
  "dist/advanced.js", "dist/advanced.d.ts",
  "dist/editor.js", "dist/editor.d.ts",
  "dist/chemistry.js", "dist/chemistry.d.ts",
  "dist/capabilities.js", "dist/capabilities.d.ts",
  // M31.3 reconstruction amendment: the optional browser WebGPU
  // denoise/upscale entry and its same-origin OIDN weights.
  "dist/reconstruction.js", "dist/reconstruction.d.ts",
  // Blacklist-resolution mission: real upstream cinematic TSL/CSM passes and
  // the real OIDNDenoiser route (the working DenoiserPass is preserved).
  "dist/cinematic.js", "dist/cinematic.d.ts",
  // Three remaining non-V2 graphics blockers, each a real pinned upstream route
  // (raymarched clouds / atmospheric transport / depth-target contact shadows).
  "dist/volumetric-clouds.js", "dist/volumetric-clouds.d.ts",
  "dist/atmospheric-transport.js", "dist/atmospheric-transport.d.ts",
  "dist/contact-shadows.js", "dist/contact-shadows.d.ts",
  "dist/oidn-denoiser.js", "dist/oidn-denoiser.d.ts",
  // OPERATION PRISM ULTRA: optional PBR materials + hardware-aware graphics presets.
  "dist/materials.js", "dist/materials.d.ts",
  "dist/graphics-presets.js", "dist/graphics-presets.d.ts",
  // OPERATION PRISM: explicit path-tracing/denoise pipeline and the lazy
  // upstream-backed sky/fog/decal effects entry.
  "dist/pathtracing-pipeline.js", "dist/pathtracing-pipeline.d.ts",
  "dist/effects.js", "dist/effects.d.ts",
  // OPERATION GENESIS: unified facade, its shared session factory, and the
  // machine-readable API inventory (exposure separate from verification).
  "dist/sdk.js", "dist/sdk.d.ts",
  "dist/session.js", "dist/session.d.ts",
  "dist/api-inventory.js", "dist/api-inventory.d.ts",
  // Node automatic WASM initialization: a Node-ONLY helper loaded dynamically
  // by wasm-runtime.js. Kept out of browser frontends and package browser maps.
  "dist/node-wasm.js", "dist/node-wasm.d.ts",
  "dist/node-native-host.js", "dist/node-native-host.d.ts",
  // OPERATION APEX (M31.A): declarative typed scene configuration entry.
  "dist/scene-config.js", "dist/scene-config.d.ts",
  // OPERATION RESONANCE: real Web Audio buses, headless acoustic propagation,
  // universal asset I/O and advanced character animation. These entries only
  // qualify the built artifacts; functional gating is separate (api-inventory).
  "dist/audio-buses.js", "dist/audio-buses.d.ts",
  "dist/acoustics.js", "dist/acoustics.d.ts",
  "dist/vendor/reconstruction/NOTICE.md",
  "dist/vendor/reconstruction/tzas/rt_hdr_calb_cnrm_small.tza",
  "dist/vendor/reconstruction/tzas/rt_hdr_small.tza",
  "dist/vendor/reconstruction/tzas/rt_hdr_calb_cnrm.tza",
  "dist/vendor/reconstruction/tzas/rt_ldr_small.tza",
  "dist/vendor/wasm/physx-web.js", "dist/vendor/wasm/physx-web.wasm",
  "dist/vendor/wasm/variants/simd128/physx-web.js", "dist/vendor/wasm/variants/simd128/physx-web.wasm",
  "dist/vendor/wasm/variants/threaded/physx-web.js", "dist/vendor/wasm/variants/threaded/physx-web.wasm",
  "dist/vendor/wasm/variants/simd128-threaded/physx-web.js", "dist/vendor/wasm/variants/simd128-threaded/physx-web.wasm",
  "dist/decoders/draco/draco_wasm_wrapper.js", "dist/decoders/draco/draco_decoder.wasm",
  "dist/decoders/basis/basis_transcoder.js", "dist/decoders/basis/basis_transcoder.wasm",
  "dist/vendor/platform/web/pxw_chemistry.js",
  "dist/vendor/scripts/chem_advanced_bridge.mjs",
  "dist/vendor/tools/chemistry/chem_advanced.py",
];
for (const file of required) {
  if (!existsSync(join(dist, file.slice("dist/".length)))) fail(`required artifact is missing: ${file}`);
}

console.log(`build: physx-web@${pkg.version} emitted ${targets.size} export targets and runtime vendor tree.`);
