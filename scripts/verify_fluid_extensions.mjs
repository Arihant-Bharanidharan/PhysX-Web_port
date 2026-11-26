// Real-execution verification gate for the M28 structural bounded-WGSL
// validator. Run with: node scripts/verify_fluid_extensions.mjs
//
// This gate exercises three layers:
//   1. the structural validator directly (forbidden constructs, bounded loops,
//      valid bounded kernel acceptance);
//   2. the kernel-engine registration path with a stub GPUDevice, proving the
//      validator is actually wired into normalizeManifest and that the existing
//      compiler-authoritative diagnostics are preserved;
//   3. the existing browser gate, which must stay 37/37.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

// This repository has no root package.json, so Node treats the browser ESM
// modules in platform/web/ as CommonJS and named imports fail. Re-exec once
// with ESM-by-default so the Node-side imports resolve. Browser execution is
// unaffected: the served pages load these files as <script type="module">.
if (!process.execArgv.includes("--experimental-default-type=module")) {
  const child = spawnSync(process.execPath, [
    "--experimental-default-type=module",
    fileURLToPath(import.meta.url),
    ...process.argv.slice(2),
  ], { cwd: process.cwd(), stdio: "inherit", env: process.env });
  process.exit(child.status ?? 1);
}

const { m28sValidate } = await import("../platform/web/m28_wgsl_structural.js");
const { m28CreateKernelEngine } = await import("../platform/web/m28_kernel_engine.js");

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let checks = 0;
function ok(name, detail = "") {
  checks++;
  console.log(`PASS ${name}${detail ? ` — ${detail}` : ""}`);
}
function throwsWith(fn, re, name) {
  let err = null;
  try { fn(); } catch (e) { err = e; }
  assert.ok(err, `${name}: expected an exception`);
  assert.match(String(err.message ?? err), re, `${name}: unexpected diagnostic`);
  ok(name, String(err.message ?? err).slice(0, 110));
}

const ENTRY = `@compute @workgroup_size(64)\nfn m28Main(@builtin(global_invocation_id) gid : vec3<u32>) {\n`;

// ---------------------------------------------------------------------------
// 1. Direct structural validator checks.
// ---------------------------------------------------------------------------
console.log("== structural validator ==");

const forbiddenCases = [
  ["while loop", "while (true) { break; }"],
  ["loop construct", "loop { break; }"],
  ["atomic type", "var<workgroup> counter: atomic<u32>;"],
  ["workgroup barrier", "workgroupBarrier();"],
  ["texture sampling", "let v = textureSample(t, s, vec2<f32>(0.0));"],
  ["f16 type", "let v: f16 = 1.0;"],
  ["pointer parameter", "fn helper(p: ptr<function, u32>) {}"],
  ["enable directive", "enable f16;\n"],
  ["break-if", "break if true { }"],
];
for (const [label, snippet] of forbiddenCases) {
  const src = `${ENTRY}  ${snippet}\n}`;
  throwsWith(() => m28sValidate(src), /structural.*forbidden|forbidden/i, `forbidden rejected: ${label}`);
}

const typedLoop = `${ENTRY}  var sum = 0u;\n  for (var k: u32 = 0u; k < 4u; k = k + 1u) { sum = sum + k; }\n}`;
const inferredLoop = `${ENTRY}  var sum = 0u;\n  for (var k = 0u; k < 4u; k = k + 1u) { sum = sum + k; }\n}`;
const dynamicLoop = `${ENTRY}  for (var k: u32 = 0u; k < m28Global.count; k = k + 1u) { }\n}`;
const hugeLoop = `${ENTRY}  for (var k: u32 = 0u; k < 99999u; k = k + 1u) { }\n}`;

const typedResult = m28sValidate(typedLoop, { maxBoundedLoop: 4096 });
assert.deepEqual(typedResult.loops, [4]);
ok("valid typed bounded kernel accepted", `loops=${JSON.stringify(typedResult.loops)}`);

const inferredResult = m28sValidate(inferredLoop, { maxBoundedLoop: 4096 });
assert.deepEqual(inferredResult.loops, [4]);
ok("valid inferred-u32 bounded kernel accepted", `loops=${JSON.stringify(inferredResult.loops)}`);

throwsWith(() => m28sValidate(dynamicLoop), /structural.*bounded|static literal u32 bound/i, "dynamic bound rejected");
throwsWith(() => m28sValidate(hugeLoop, { maxBoundedLoop: 4096 }), /structural.*bounded|outside 1\.\.4096/i, "over-limit bound rejected");
throwsWith(() => m28sValidate(`${ENTRY}  while (true) { break; }\n}`), /structural.*forbidden|while loops/i, "bounded-loop rejection: while");

// ---------------------------------------------------------------------------
// 2. Kernel-engine registration path with a stub GPUDevice.
// ---------------------------------------------------------------------------
console.log("== kernel engine wiring (stub GPUDevice) ==");

const usage = { COPY_SRC: 1, COPY_DST: 2, UNIFORM: 4, STORAGE: 8 };
globalThis.GPUBufferUsage = usage;
globalThis.GPUShaderStage = { COMPUTE: 4 };
globalThis.GPUMapMode = { READ: 1 };

let forceCompileError = false;
const stubBuffer = { destroy() {}, mapAsync: async () => {}, getMappedRange: () => new ArrayBuffer(4), unmap() {} };
const stubDevice = {
  limits: { maxComputeInvocationsPerWorkgroup: 256, maxComputeWorkgroupSizeX: 256, maxComputeWorkgroupSizeY: 256, maxComputeWorkgroupSizeZ: 64 },
  queue: { writeBuffer() {}, submit() {} },
  createBuffer: () => ({ ...stubBuffer }),
  createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: forceCompileError
    ? [{ type: "error", lineNum: 1, linePos: 1, message: "stub compiler rejection" }] : [] }) }),
  createBindGroupLayout: () => ({}),
  createPipelineLayout: () => ({}),
  createBindGroup: () => ({}),
  createComputePipeline: () => ({}),
  createCommandEncoder: () => ({ beginComputePass: () => ({ setPipeline() {}, setBindGroup() {}, dispatchWorkgroups() {}, end() {} }), finish: () => ({}) }),
  pushErrorScope() {}, popErrorScope: async () => null,
};

const engine = m28CreateKernelEngine({
  device: stubDevice,
  getContext: () => ({ frame: 0, counts: { rigid: 0 }, capacities: {}, views: {} }),
  limits: {},
});

function manifestFor(id, source, profile) {
  return {
    id, version: 1, source, entryPoint: "m28Main", phase: "before-forces",
    resources: [], outputs: [], dependencies: [], workgroupSize: 64, dispatch: "capacity",
    executionProfile: profile,
  };
}

const textureSrc = `${ENTRY}  let v = textureSample(t, s, vec2<f32>(0.0));\n}`;
const whileSrc = `${ENTRY}  while (true) { break; }\n}`;

// A forbidden construct already covered by m28DetectFeatures must keep its
// original diagnostic; the additive structural checker must not preempt it.
const trustedForbidden = manifestFor("verify_trusted_forbidden", textureSrc, "TRUSTED_NATIVE_WGSL");
await assert.rejects(engine.registerPhysicsKernel(trustedForbidden),
  /unsupported feature|not permitted/i, "trusted feature diagnostic must survive structural wiring");
ok("TRUSTED forbidden -> original feature diagnostic preserved");

// `while` is not in m28DetectFeatures, so a TRUSTED native source can only be
// rejected here by the structural forbidden scan: proves the wiring is live.
const trustedWhile = manifestFor("verify_trusted_while", whileSrc, "TRUSTED_NATIVE_WGSL");
await assert.rejects(engine.registerPhysicsKernel(trustedWhile), /structural/i,
  "trusted while must be rejected by the structural validator");
ok("TRUSTED while -> structural rejection");

// For an otherwise-valid native source the GPU compiler stays authoritative.
forceCompileError = true;
const trustedCompile = manifestFor("verify_trusted_compile", inferredLoop, "TRUSTED_NATIVE_WGSL");
await assert.rejects(engine.registerPhysicsKernel(trustedCompile), /WGSL compilation/i,
  "compiler diagnostic must remain authoritative for trusted WGSL");
forceCompileError = false;
ok("TRUSTED invalid WGSL -> compiler-authoritative diagnostic preserved");

const restrictedForbidden = manifestFor("verify_restricted_forbidden", textureSrc, "RESTRICTED_BOUNDED_WGSL");
await assert.rejects(engine.registerPhysicsKernel(restrictedForbidden), /unsupported feature|not permitted/i,
  "restricted feature diagnostic must survive structural wiring");
ok("RESTRICTED forbidden -> original feature diagnostic preserved");

const restrictedValid = manifestFor("verify_restricted_valid", inferredLoop, "RESTRICTED_BOUNDED_WGSL");
const registered = await engine.registerPhysicsKernel(restrictedValid);
assert.equal(registered.id, "verify_restricted_valid");
ok("RESTRICTED bounded kernel -> registered", `digest=${registered.digest.slice(0, 12)}...`);

// Unbalanced braces are not caught by m28DetectFeatures or m28ValidateBounded,
// so a RESTRICTED rejection here can only come from the structural syntax pass.
const restrictedMalformed = manifestFor("verify_restricted_malformed",
  `${ENTRY}  let x = 1u;\n`, "RESTRICTED_BOUNDED_WGSL");
await assert.rejects(engine.registerPhysicsKernel(restrictedMalformed), /structural/i,
  "restricted malformed WGSL must be rejected by the structural validator");
ok("RESTRICTED malformed WGSL -> structural rejection");

// Bounded-bad and dynamic-bound manifests must keep their own diagnostics.
const restrictedWhile = manifestFor("verify_restricted_while", whileSrc, "RESTRICTED_BOUNDED_WGSL");
await assert.rejects(engine.registerPhysicsKernel(restrictedWhile), /bounded execution|while/i,
  "bounded execution diagnostic must survive");
ok("RESTRICTED unbounded while -> bounded execution diagnostic preserved");

const restrictedDynamic = manifestFor("verify_restricted_dynamic", dynamicLoop, "RESTRICTED_BOUNDED_WGSL");
await assert.rejects(engine.registerPhysicsKernel(restrictedDynamic), /static literal bound/i,
  "static literal bound diagnostic must survive");
ok("RESTRICTED dynamic bound -> static literal bound diagnostic preserved");

// ---------------------------------------------------------------------------
// 3. Existing M28 browser gate must remain 37/37.
// ---------------------------------------------------------------------------
console.log("== existing M28 gate ==");
const gate = path.join(root, "scripts", "m28_headless.mjs");
const run = spawnSync(process.execPath, [gate], { cwd: root, encoding: "utf8", timeout: 300000 });
const combined = `${run.stdout ?? ""}\n${run.stderr ?? ""}`;
assert.equal(run.status, 0, `m28_headless.mjs exited ${run.status}\n${combined.slice(-4000)}`);
assert.match(combined, /Scenarios:\s*37\s*\/\s*Passed:\s*37\s*\/\s*Failed:\s*0/, "gate must stay 37/37");
assert.match(combined, /M28_USER_WGSL_PHYSICS_PASS/);
ok("m28_headless.mjs gate 37/37 PASS");
console.log("--- gate tail ---");
console.log(combined.trim().split("\n").slice(-25).join("\n"));
console.log("--- end gate tail ---");

console.log(`\nVERIFY_FLUID_EXTENSIONS_PASS (${checks} checks)`);
