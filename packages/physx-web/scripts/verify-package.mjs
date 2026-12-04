/** M31 package verification. Runs against the built `dist/` tree.
 *
 * Checks the installability contract that a clean consumer relies on:
 *   - manifest / export targets
 *   - byte-for-byte vendored runtime tree (no path rewriting, no drift)
 *   - browser-safe entries (no Node builtins, absolute paths, static Node-only
 *     chemistry bridge, or mandatory backend server)
 *   - runtime capability inventory: exact chemistry masks, withheld bits,
 *     quoted gate markers and production file:line citations only
 *   - no private/vendor static imports from the SIMPLE/advanced entries
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Allow verification of a staged build without replacing an existing dist/.
const distOutput = resolve(root, process.env.PHYSX_VERIFY_DIST ?? "dist");
function packagePath(path) {
  const normalized = path.replace(/^\.\//, "");
  if (normalized === "dist") return distOutput;
  if (normalized.startsWith("dist/")) return join(distOutput, normalized.slice("dist/".length));
  return join(root, path);
}
const results = [];
function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, ok: true, detail });
  } catch (error) {
    results.push({ name, ok: false, detail: error.message });
  }
}
function assert(condition, message) { if (!condition) throw new Error(message); }

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

check("manifest identity", () => {
  assert(pkg.name === "physx-web", `name=${pkg.name}`);
  assert(pkg.type === "module", `type=${pkg.type}`);
  assert(pkg.sideEffects === false, "sideEffects must be false for tree-shaking");
  const keys = [".", "./advanced", "./editor", "./chemistry", "./capabilities", "./package.json"];
  for (const key of keys) assert(key in pkg.exports, `missing export ${key}`);
  // M31.1 / M31.2 additive optional entry points (frozen M31 keys above unchanged).
  const optionalKeys = ["./rendering", "./assets", "./lighting", "./animation",
    "./pathtracing", "./pathtracing-pipeline", "./effects", "./bvh", "./geometry",
    "./navigation", "./audio", "./project", "./reconstruction", "./materials",
    "./graphics-presets", "./sdk", "./api-inventory"];
  for (const key of optionalKeys) assert(key in pkg.exports, `missing optional export ${key}`);
  for (const dir of ["dist/", "examples/", "LICENSES/"]) assert(pkg.files.includes(dir), "files missing: " + dir);
  for (const path of ["DOCS.md", "RELEASE_NOTES_v0.1.1.md", "docs/README.md", "docs/api-reference.md", "docs/quickstart.md", "docs/examples.md", "docs/installation.md", "docs/backend-matrix.md", "docs/limitations.md", "docs/native-guide.md", "docs/chemistry-guide.md", "docs/troubleshooting.md", "docs/render-interop.md"]) { assert(pkg.files.includes(path), "public documentation missing: " + path); assert(existsSync(join(root, path)), "public documentation file missing on disk: " + path); }
  for (const path of ["README.md", "DOCS.md", "LICENSE.md", "RELEASE_NOTES_v0.1.1.md", "THIRD_PARTY_NOTICES.md"])
    assert(existsSync(join(root, path)), `release file missing ${path}`);
  for (const path of ["examples/node-wasm-quickstart.mjs", "examples/capabilities.mjs",
    "LICENSES/Apache-2.0.txt", "LICENSES/BASIS-UNIVERSAL-NOTICE.txt",
    "LICENSES/Cantera-License.txt", "LICENSES/THREE-MIT.txt",
    "LICENSES/TChem-BSD-2-Clause.txt", "LICENSES/Tines-BSD-2-Clause.txt",
    "LICENSES/Kokkos-BSD-3-Clause.txt", "LICENSES/yaml-cpp-MIT.txt",
    "LICENSES/OpenBLAS-BSD-3-Clause.txt", "LICENSES/LAPACK-BSD-3-Clause.txt",
    "LICENSES/LAPACKE-BSD-3-Clause.txt"])
    assert(existsSync(join(root, path)), `release file missing ${path}`);
  return `name=${pkg.name} version=${pkg.version} exports=${Object.keys(pkg.exports).length}`;
});

check("export targets exist", () => {
  const targets = new Set();
  for (const value of Object.values(pkg.exports)) {
    if (typeof value === "string") targets.add(value);
    else for (const p of Object.values(value)) if (typeof p === "string") targets.add(p);
  }
  for (const target of targets) {
    assert(existsSync(packagePath(target)), `missing export target ${target}`);
  }
  return `${targets.size} targets present`;
});

function walk(dir, root = dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full, root));
    else out.push(relative(root, full).split(sep).join("/"));
  }
  return out.sort();
}

/** Remove JS comments while preserving string/template literals, so hygiene
 *  checks inspect executable content rather than prose in vendored sources. */
function stripComments(text) {
  let out = "";
  let state = "code";
  for (let i = 0; i < text.length;) {
    const c = text[i];
    const n = text[i + 1];
    if (state === "code") {
      if (c === "/" && n === "/") { state = "line"; out += "  "; i += 2; continue; }
      if (c === "/" && n === "*") { state = "block"; out += "  "; i += 2; continue; }
      if (c === "'" || c === '"' || c === "`") state = c;
      out += c; i++; continue;
    }
    if (state === "line") {
      if (c === "\n") { state = "code"; out += "\n"; } else out += " ";
      i++; continue;
    }
    if (state === "block") {
      if (c === "*" && n === "/") { state = "code"; out += "  "; i += 2; continue; }
      out += c === "\n" ? "\n" : " ";
      i++; continue;
    }
    out += c;
    if (c === "\\") { out += n ?? ""; i += 2; continue; }
    if (c === state) state = "code";
    i++;
  }
  return out;
}

check("vendored tree is byte-identical", () => {
  const sourceRoot = join(root, "src", "vendor");
  const distRoot = join(distOutput, "vendor");
  assert(existsSync(sourceRoot), "src/vendor missing");
  assert(existsSync(distRoot), "dist/vendor missing (run npm run build)");
  const sourceFiles = walk(sourceRoot).filter((file) => file !== "tools/chemistry/generate_mechanism.py");
  const distFiles = walk(distRoot);
  assert(JSON.stringify(sourceFiles) === JSON.stringify(distFiles),
    `vendor file lists differ: src=${sourceFiles.length} dist=${distFiles.length}`);
  for (const file of sourceFiles) {
    const a = readFileSync(join(sourceRoot, file));
    const b = readFileSync(join(distRoot, file));
    assert(a.equals(b), `vendor file drifted: ${file}`);
  }
  return `${sourceFiles.length} runtime vendor files match source; development generator excluded`;
});


check("package excludes build-only mechanism tooling and local paths", () => {
  const files = walk(distOutput);
  assert(!files.includes("vendor/tools/chemistry/generate_mechanism.py"),
    "development mechanism generator must not be published");
  assert(!files.some((file) => /(^|\/)(gri30[^/]*\.(yaml|yml|inp|json)|chemistry\/data\/)/i.test(file)),
    "mechanism datasets must not be bundled");
  const textFiles = files.filter((file) => /\.(?:js|mjs|cjs|ts|py|md|json)$/i.test(file));
  const privatePath = /(?:\/mnt\/d\/TEMP|D:\\TEMP|C:\\Users\\B\.Shanker)/i;
  for (const file of textFiles) {
    assert(!privatePath.test(readFileSync(join(distOutput, file), "utf8")),
      "local build path leaked into " + file);
  }
  return textFiles.length + " text files clean; mechanism data and dev generator excluded";
});

const BROWSER_FILES = [
  "dist/index.js", "dist/advanced.js", "dist/editor.js",
  "dist/chemistry.js", "dist/capabilities.js", "dist/discovery.js",
  "dist/errors.js", "dist/loader.js", "dist/handles.js",
  "dist/types.js", "dist/version.js", "dist/capabilities-data.js",
  "dist/webgpu-session.js", "dist/wasm-runtime.js", "dist/native-session.js",
  "dist/vendor/platform/web/webgpu_backend.js",
  "dist/vendor/platform/web/m27_render_interop.js",
  "dist/vendor/platform/web/m26_recorder.js",
  "dist/vendor/platform/web/m28_kernel_engine.js",
  "dist/vendor/platform/web/m28_wgsl_structural.js",
  "dist/vendor/platform/web/m29_streaming_world.js",
  "dist/vendor/platform/web/m29_network_provider.js",
  "dist/vendor/platform/web/m29_fem_partition.js",
  "dist/vendor/platform/web/m30_sparse_fluid.js",
  "dist/vendor/platform/web/m30_fluid_engine.js",
  "dist/vendor/platform/web/m30_numerics_ref.js",
  "dist/vendor/platform/web/pxw_chemistry.js",
  "dist/vendor/platform/web/pxw_chemistry_advanced.js",
  "dist/vendor/platform/web/pxw_chemistry_contract.js",
  "dist/vendor/platform/web/pxw_chemistry_backend.js",
  // M31.1 / M31.2 optional entries — browser-safe, headless-core-free.
  "dist/rendering.js", "dist/assets.js", "dist/lighting.js",
  "dist/animation.js", "dist/pathtracing.js", "dist/bvh.js",
  "dist/geometry.js", "dist/navigation.js", "dist/audio.js",
  "dist/project.js", "dist/reconstruction.js",
  // OPERATION PRISM ULTRA optional entries.
  "dist/materials.js", "dist/graphics-presets.js",
  "dist/pathtracing-pipeline.js", "dist/effects.js",
  // OPERATION GENESIS unified facade + shared session + API inventory.
  "dist/sdk.js", "dist/session.js", "dist/api-inventory.js",
];

check("browser entries have no Node builtins or absolute paths", () => {
  const builtin = /["']node:[a-z_]+["']|require\s*\(/;
  const absolute = /[A-Za-z]:\\|file:\/\/\/[A-Za-z]:|\/home\/|\/usr\/|\/tmp\/|http:\/\/localhost|http:\/\/127\.0\.0\.1/;
  for (const file of BROWSER_FILES) {
    const full = packagePath(file);
    assert(existsSync(full), `missing browser file ${file}`);
    const text = stripComments(readFileSync(full, "utf8"));
    assert(!builtin.test(text), `Node builtin in browser file ${file}`);
    assert(!absolute.test(text), `absolute path / server route in browser file ${file}`);
  }
  return `${BROWSER_FILES.length} files clean`;
});

check("Node WASM helper is emitted and Node-only", () => {
  for (const file of ["dist/node-wasm.js", "dist/node-wasm.d.ts"]) {
    assert(existsSync(packagePath(file)), `missing ${file}`);
  }
  const nodeText = readFileSync(packagePath("dist/node-wasm.js"), "utf8");
  assert(/["']node:fs\/promises["']/.test(nodeText),
    "node-wasm.js must read the packaged binary via node:fs/promises");
  assert(nodeText.includes("wasmBinary"),
    "node-wasm.js must hand the real binary to the upstream glue as wasmBinary");
  assert(nodeText.includes("physx-web.wasm"),
    "node-wasm.js must resolve the co-located real WASM binary");

  // Node builtins must never leak into any other top-level dist entry.
  const builtin = /["']node:[a-z_]+["']/;
  for (const name of readdirSync(distOutput)) {
    if (!name.endsWith(".js") || name === "node-wasm.js" ||
        name === "node-native-probe.js" || name === "node-native-host.js" ||
        name === "node-native-chemistry.js") continue;
    const text = readFileSync(join(distOutput, name), "utf8");
    assert(!builtin.test(text), `Node builtin leaked into dist/${name}`);
  }
  const probeText = readFileSync(packagePath("dist/node-native-probe.js"), "utf8");
  assert(/node:fs\/promises/.test(probeText), "native probe must use real Node filesystem metadata");
  return "Node builtins confined to isolated Node-only helpers";
});

check("native artifact probe is dynamically isolated", () => {
  for (const file of ["dist/native-discovery.js", "dist/native-discovery.d.ts", "dist/node-native-probe.js"]) {
    assert(existsSync(packagePath(file)), `missing ${file}`);
  }
  const discovery = readFileSync(packagePath("dist/native-discovery.js"), "utf8");
  assert(discovery.includes('import("./node-native-probe.js")'), "native probe must be dynamically loaded");
  assert(!/\bfrom\s*["']\.\/node-native-probe\.js["']/.test(discovery), "native probe has static import");
  return "Node file probe dynamically loaded and device availability remains host-authoritative";
});

check("native TChem Node helper is dynamically isolated", () => {
  for (const file of ["dist/native-chemistry.js", "dist/node-native-chemistry.js", "dist/node-native-chemistry.d.ts"]) {
    assert(existsSync(packagePath(file)), `missing ${file}`);
  }
  const bridge = readFileSync(packagePath("dist/native-chemistry.js"), "utf8");
  const helper = readFileSync(packagePath("dist/node-native-chemistry.js"), "utf8");
  assert(bridge.includes('import("./node-native-chemistry.js")'), "TChem Node helper must be dynamically imported");
  assert(!/\bfrom\s*["']\.\/node-native-chemistry\.js["']/.test(bridge), "TChem helper has a static import");
  assert(/node:module/.test(helper) && /node:fs/.test(helper), "TChem helper must isolate Node-only loaders");
  return "Node-API addon loader is dynamically isolated from browser imports";
});

check("optional TChem Node addons are Linux ELF artifacts when packaged", () => {
  const names = ["physx_chemistry_cpu.node", "physx_chemistry_cuda.node"];
  const present = names.filter((name) => existsSync(packagePath("dist/native/" + name)));
  if (present.length === 0) return "optional TChem addons are omitted from this build";
  for (const name of present) {
    const path = packagePath("dist/native/" + name);
    const bytes = readFileSync(path);
    assert(bytes.length > 1024 * 1024, name + " appears truncated (" + bytes.length + " bytes)");
    assert(bytes[0] === 0x7f && bytes.subarray(1, 4).toString("ascii") === "ELF",
      name + " is not a Linux ELF addon");
  }
  return present.join(" and ") + " verified as Linux ELF artifacts";
});

check("wasm-runtime imports the Node helper dynamically only", () => {
  const text = readFileSync(packagePath("dist/wasm-runtime.js"), "utf8");
  assert(text.includes('import("./node-wasm.js")'), "missing dynamic Node helper import");
  assert(!/\bfrom\s*["']\.\/node-wasm\.js["']/.test(text),
    "static Node helper import in the browser-facing wasm-runtime entry");
  return "dynamic-only Node helper import; browser path unchanged";
});

check("chemistry bridge is only dynamically imported", () => {
  const file = packagePath("dist/vendor/platform/web/pxw_chemistry_advanced.js");
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  for (const line of lines) {
    if (!line.includes("chem_advanced_bridge.mjs")) continue;
    assert(!/^\s*(?:import|export)\b/.test(line), `static bridge import: ${line.trim()}`);
  }
  return "Node bridge absent from static import graph";
});

check("public entries have no private vendor static imports", () => {
  const files = [
    "dist/index.js", "dist/advanced.js", "dist/editor.js",
    "dist/capabilities.js", "dist/discovery.js", "dist/webgpu-session.js",
    "dist/wasm-runtime.js", "dist/native-session.js",
    "dist/sdk.js", "dist/session.js", "dist/api-inventory.js",
  ];
  const staticImport = /\b(?:import|export)\b[^\n]*?\bfrom\s*["']\.\/vendor\//;
  for (const file of files) {
    const text = readFileSync(packagePath(file), "utf8");
    assert(!staticImport.test(text), `static vendor import in ${file}`);
  }
  return `${files.length} entries use lazy loadModule only`;
});

check("optional entries never statically import third-party engines", () => {
  const optional = [
    "dist/rendering.js", "dist/assets.js", "dist/lighting.js",
    "dist/animation.js", "dist/pathtracing.js", "dist/bvh.js",
    "dist/geometry.js", "dist/navigation.js", "dist/audio.js", "dist/project.js",
    "dist/reconstruction.js", "dist/materials.js", "dist/graphics-presets.js",
    "dist/pathtracing-pipeline.js", "dist/effects.js",
  ];
  const heavy = /["'](?:three(?:\/[A-Za-z0-9._/-]+)?|three-gpu-pathtracer|three-mesh-bvh|xatlas-web|manifold-3d|@recast-navigation\/[A-Za-z0-9._/-]+|recast-navigation|meshoptimizer|draco3d|ktx-parse|bitecs|denoiser|@pmndrs\/upscaler)["']/;
  const staticImport = /\b(?:import|export)\b[^\n]*?\bfrom\s*["'][^"']+["']/g;
  for (const file of optional) {
    const full = packagePath(file);
    assert(existsSync(full), `missing optional entry ${file} (run npm run build)`);
    const text = stripComments(readFileSync(full, "utf8"));
    let m;
    while ((m = staticImport.exec(text))) {
      assert(!heavy.test(m[0]), `static third-party import in ${file}: ${m[0].trim()}`);
    }
  }
  return `${optional.length} optional entries are lazy`;
});

// ---- runtime capability inventory -----------------------------------------
const capUrl = pathToFileURL(packagePath("dist/capabilities.js")).href;
const chemUrl = pathToFileURL(packagePath("dist/chemistry.js")).href;
let caps, chem;
try {
  caps = await import(capUrl);
  chem = await import(chemUrl);
  check("capability modules load without Node-only side effects", () => "ESM import succeeded");
} catch (error) {
  check("capability modules load without Node-only side effects", () => { throw error; });
}

if (caps) {
  check("chemistry masks are exact", () => {
    const expected = {
      NATIVE_CPU: 0x180f, NATIVE_GPU: 0x280d, BROWSER_GPU: 0x180f,
      WASM_HOST: 0x180f, CANTERA_ORACLE: 0x1fdf,
    };
    const actual = caps.CHEMISTRY_VERIFIED_MASKS;
    for (const [key, bit] of Object.entries(expected)) {
      assert(actual[key] === bit, `${key}=0x${(actual[key] ?? -1).toString(16)}, expected 0x${bit.toString(16)}`);
    }
    return Object.entries(actual).map(([k, v]) => `${k}=0x${v.toString(16)}`).join(" ");
  });

  check("withheld NATIVE_GPU capabilities are preserved", () => {
    const expected = [
      "THERMO", "JACOBIAN", "SURFACE_KINETICS", "CONST_VOLUME_REACTOR",
      "CONST_PRESSURE_REACTOR", "CSTR", "PFR", "SENSITIVITY",
      "ENERGY_EXCHANGE",
    ];
    const list = caps.CHEMISTRY_WITHHELD_NATIVE_GPU;
    for (const bit of expected) assert(list.includes(bit), `missing withheld bit ${bit}`);
    return `${list.length} withheld bits`;
  });

  check("gate markers are quoted, not invented", () => {
    const required = [
      "M19_WASM_SHAPE_SNAPSHOT_PASS", "M24_WEBGPU_ROLLBACK_PASS",
      "M26_M27_INTEGRATION_PASS", "PHYSX_M30_GPU_CHEMISTRY_PASS",
      "OPERATION_CHEM_CLOSURE_PASS",
    ];
    for (const marker of required) assert(caps.GATE_MARKERS.includes(marker), `missing gate ${marker}`);
    return `${caps.GATE_MARKERS.length} gate markers`;
  });

  check("capability inventory evidence and verification status are explicit", () => {
    const inventory = caps.getCapabilities();
    assert(inventory.entries.length > 0, "empty inventory");
    let verified = 0;
    for (const entry of inventory.entries) {
      assert(/^[\w./-]+\.(?:h|js|mjs|py|c|cpp|sh|ts):\d+(?:[,\-]\d+)*$/.test(entry.source),
        `entry ${entry.id} has non-production source: ${entry.source}`);
      assert(entry.gate && entry.limitation && typeof entry.verified === "boolean",
        `entry ${entry.id} is incomplete`);
      if (entry.verified) verified++;
    }
    assert(inventory.stats.total > 0 && inventory.unsupportedRoutes.length > 0,
      "derived API inventory counts or unsupported routes are missing");
    assert(inventory.verificationPosture.knownGateMarkers.length === caps.GATE_MARKERS.length,
      "known gate marker posture is incomplete");
    return `${inventory.entries.length} entries cited; ${verified} marked verified, ${inventory.entries.length-verified} explicitly unverified`;
  });
}

if (chem) {
  check("chemistry public API and withheld enforcement", () => {
    for (const name of ["pxwChemCreate", "pxwChemCapsFor", "capabilitiesFor",
      "assertCapability", "createChemistry", "chemistryStatus", "PXW_CHEM_BACKEND"]) {
      assert(name in chem, `missing chemistry export ${name}`);
    }
    const gpu = chem.PXW_CHEM_BACKEND.NATIVE_GPU;
    const info = chem.capabilitiesFor(gpu);
    assert(info.caps === 0x280d, `NATIVE_GPU caps=0x${info.caps.toString(16)}`);
    assert((info.caps & chem.PXW_CHEM_CAPS.DEVICE_BUFFER_ABI) !== 0, "verified device-buffer bit missing");
    let refused = false;
    try { chem.assertCapability(gpu, chem.PXW_CHEM_CAPS.THERMO); }
    catch { refused = true; }
    assert(refused, "assertCapability did not refuse withheld THERMO on NATIVE_GPU");
    return "NATIVE_GPU=0x280d, verified device-buffer ABI and withheld capabilities enforced";
  });
}

const failed = results.filter((r) => !r.ok);
for (const result of results) {
  console.log(`${result.ok ? "PASS" : "FAIL"}  ${result.name}${result.detail ? ` — ${result.detail}` : ""}`);
}
console.log(`\nverify-package: ${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) process.exit(1);
