// Fresh tarball consumer for Genesis/APEX TChem surface and RAW bindings.
// Requires a built package plus PXW_TCHEM_FIXTURE_ROOT pointing at the pinned
// local CPU validation install. No global npm package is consumed.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scriptDir = fileURLToPath(new URL(".", import.meta.url));
const packageRoot = resolve(scriptDir, "..");
const fixtureRoot = process.env.PXW_TCHEM_FIXTURE_ROOT;
if (!fixtureRoot) throw new Error("PXW_TCHEM_FIXTURE_ROOT must point to the pinned CPU TChem validation install");
const data = join(fixtureRoot, "install", "tchem", "example", "data", "plug-flow-reactor", "PT");
const gasStateFile = join(data, "inputGas.dat");
const coverageFile = join(data, "inputSurfGas.dat");
const expectedFile = join(fixtureRoot, "validate", "tchem-surface.json");
for (const file of [gasStateFile, coverageFile, expectedFile]) {
  if (!existsSync(file)) throw new Error(`missing TChem SDK fixture file: ${file}`);
}

const work = mkdtempSync(join(tmpdir(), "physx-tchem-sdk-consumer-"));
const consumer = join(work, "consumer");
mkdirSync(consumer);
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
function run(exe, args, cwd, env = process.env) {
  const result = spawnSync(exe, args, { cwd, env, encoding: "utf8", shell: process.platform === "win32" });
  if (result.status !== 0) throw new Error(`${exe} ${args.join(" ")} failed (${result.status})\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

try {
  const packed = JSON.parse(run(npm, ["pack", "--json", "--pack-destination", work], packageRoot));
  const tarball = join(work, packed[0].filename);
  assert.ok(existsSync(tarball), "fresh package tarball exists");
  writeFileSync(join(consumer, "package.json"), JSON.stringify({ private: true, type: "module" }));
  run(npm, ["install", "--offline", "--no-audit", "--no-fund", "--ignore-scripts", tarball], consumer);

  writeFileSync(join(consumer, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
      target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext",
      strict: true, noEmit: true, types: [],
    },
    files: ["tchem-types.ts"],
  }));
  writeFileSync(join(consumer, "tchem-types.ts"), [
    'import { PhysX, createNativeTChemModel, createNativeTChemSurface } from "physx-web";',
    'import type { NativeTChemDeviceBuffer, NativeTChemModelOptions, NativeTChemSurfaceOptions } from "physx-web";',
    'import type { NativeChemistryAddon } from "physx-web/chemistry";',
    '',
    'const modelOptions: NativeTChemModelOptions = { backend: "native-cuda", chemFile: "chem.inp", thermFile: "therm.dat" };',
    'const surfaceOptions: NativeTChemSurfaceOptions = {',
    '  backend: "native-cpu", gasChemFile: "chem.inp", gasThermFile: "therm.dat",',
    '  surfaceChemFile: "chemSurf.inp", surfaceThermFile: "thermSurf.dat",',
    '};',
    'async function typedRoutes(): Promise<void> {',
    '  const model = await PhysX.chemistry.native.createModel(modelOptions);',
    '  const state: NativeTChemDeviceBuffer = model.deviceBuffers.create("STATE", 1);',
    '  const output = model.deviceBuffers.create("NET_PRODUCTION", 1);',
    '  model.deviceBuffers.netProduction(state, output);',
    '  model.deviceBuffers.synchronize();',
    '  const gpuMs: number | null = model.deviceBuffers.executionTelemetry().lastGpuExecutionMs;',
    '  const raw: NativeChemistryAddon = await PhysX.raw.chemistry.loadNativeTChemAddon("native-cuda");',
    '  const simple = await PhysX.simple.chemistry.native.createModel(modelOptions);',
    '  const advanced = await PhysX.access.advanced.chemistry.native.createSurface(surfaceOptions);',
    '  const simpleSurface = await PhysX.access.simple.chemistry.surface.createTChem(surfaceOptions);',
    '  const directModel = await createNativeTChemModel(modelOptions);',
    '  const directSurface = await createNativeTChemSurface(surfaceOptions);',
    '  void [gpuMs, raw, simple, advanced, simpleSurface, directModel, directSurface];',
    '}',
    'void typedRoutes;',
    '',
  ].join("\n"));
  run(process.execPath, [
    join(packageRoot, "node_modules", "typescript", "bin", "tsc"),
    "-p", join(consumer, "tsconfig.json"),
  ], consumer);
  console.log("PHYSX_TCHEM_TYPES_PACKAGED_PASS");

  const program = String.raw`
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createPhysics, PhysX } from "physx-web";
import { PXW_CHEM_BACKEND, createNativeTChemModel, createNativeTChemSurface } from "physx-web/chemistry";

const root = process.env.PXW_TCHEM_FIXTURE_ROOT;
const base = root + "/install/tchem/example/data/plug-flow-reactor/PT/";
const expected = JSON.parse(readFileSync(root + "/validate/tchem-surface.json", "utf8"));
const read = (name) => Float64Array.from(readFileSync(base + name, "utf8").trim().split(/\s+/).map(Number));

// Optional package gate for the pre-existing PhysX native addon. This calls
// the public SDK with backend="native" and deliberately supplies no nativeHost.
const expectedNativeBackend = process.env.PHYSX_EXPECT_NATIVE_BACKEND;
if (expectedNativeBackend) {
  const physics = await createPhysics({ backend: "native", gravity: [0, -9.81, 0] });
  try {
    assert.equal(physics.backend, expectedNativeBackend);
    assert.equal(physics.backendDetail.capabilities?.backend, expectedNativeBackend);
    await physics.addGroundPlane();
    const body = await physics.addBox({ position: [0, 3, 0], halfExtents: [0.5, 0.5, 0.5], mass: 1 });
    for (let i = 0; i < 240; i += 1) await physics.step(1 / 60);
    const state = (await physics.getBodies()).find((candidate) => candidate.id === body.id);
    assert.ok(state && state.position[1] >= 0.45 && state.position[1] <= 0.6,
      "automatically loaded native PhysX box must settle on its ground plane");
    const checkpoint = await physics.createCheckpoint();
    await physics.setVelocity(body, [1, 0, 0]);
    await physics.step(1 / 60);
    await physics.restoreCheckpoint(checkpoint);
    const restored = (await physics.getBodies()).find((candidate) => candidate.id === body.id);
    assert.ok(restored && Math.abs(restored.position[0] - state.position[0]) <= 1e-5 &&
      Math.abs(restored.position[1] - state.position[1]) <= 1e-5);
    console.log("PHYSX_NATIVE_NODE_SDK_PASS backend=" + physics.backend + " y=" + state.position[1]);
  } finally {
    await physics.dispose();
  }
}
const gasState = read("inputGas.dat");
const coverages = read("inputSurfGas.dat");
function closeArrays(actual, expectedValues, tolerance = 2e-12) {
  assert.equal(actual.length, expectedValues.length);
  for (let i = 0; i < actual.length; i += 1) {
    const scale = Math.max(1, Math.abs(expectedValues[i]));
    assert.ok(Math.abs(actual[i] - expectedValues[i]) <= tolerance * scale,
      "array mismatch at " + i + ": " + actual[i] + " != " + expectedValues[i]);
  }
}
const args = {
  backend: "native-cpu",
  gasChemFile: base + "chem.inp", gasThermFile: base + "therm.dat",
  surfaceChemFile: base + "chemSurf.inp", surfaceThermFile: base + "thermSurf.dat",
};
assert.equal(PhysX.chemistry.surface.capabilitiesFor(PXW_CHEM_BACKEND.NATIVE_CPU).supported, true);
assert.equal(PhysX.simple.chemistry.surface.createTChem, createNativeTChemSurface);
assert.equal(PhysX.simple.chemistry.native.createModel, createNativeTChemModel);
assert.equal(PhysX.access.simple.chemistry.native.createModel, createNativeTChemModel);
assert.equal(PhysX.access.advanced.chemistry.native.createSurface, createNativeTChemSurface);
assert.equal(PhysX.raw.chemistry.loadNativeTChemAddon, PhysX.chemistry.native.loadAddon);
assert.equal(PhysX.access.raw.chemistry.loadNativeTChemAddon, PhysX.chemistry.native.loadAddon);

const surface = await PhysX.simple.chemistry.surface.createTChem(args);
const surfaceRates = surface.rates(gasState, coverages);
closeArrays(surfaceRates.gasProductionRates, expected.gasOmega);
closeArrays(surfaceRates.surfaceProductionRates, expected.surfaceOmega);
closeArrays(surfaceRates.forwardRatesOfProgress, expected.forward);
closeArrays(surfaceRates.reverseRatesOfProgress, expected.reverse);
assert.equal(surfaceRates.coverages.reduce((a, b) => a + b, 0).toFixed(12), "1.000000000000");
const advanced = surface.advance(gasState, coverages, {
  endTime: 1e-12, initialStep: 1e-14, absoluteTolerance: 1e-12, relativeTolerance: 1e-6,
});
closeArrays(advanced.coverages, expected.coverage, 2e-9);
assert.ok(Math.abs(advanced.timeReached[0] - expected.time) < 1e-20);
surface.dispose();
surface.dispose();

const gas = await createNativeTChemModel({ backend: "native-cpu", chemFile: base + "chem.inp", thermFile: base + "therm.dat" });
assert.equal(gas.capabilities.backend, PXW_CHEM_BACKEND.NATIVE_CPU);
assert.ok(gas.capabilities.species > 0 && gas.capabilities.reactions > 0);
gas.dispose();

const simpleGas = await PhysX.simple.chemistry.native.createModel({
  backend: "native-cpu", chemFile: base + "chem.inp", thermFile: base + "therm.dat",
});
assert.equal(simpleGas.capabilities.backend, PXW_CHEM_BACKEND.NATIVE_CPU);
simpleGas.dispose();

const high = await PhysX.chemistry.native.createSurface(args);
assert.equal(high.capabilities.surfaceSpecies, coverages.length);
high.dispose();

const addon = await PhysX.raw.chemistry.loadNativeTChemAddon("native-cpu");
assert.match(addon.initialize().version, /native-cpu/);
const id = addon.createSurfaceModel(args.gasChemFile, args.gasThermFile, args.surfaceChemFile, args.surfaceThermFile);
const dimensions = addon.surfaceCapabilities(id);
const rawRates = addon.surfaceRates(id, 1, gasState, coverages);
assert.equal(dimensions.version, 1);
closeArrays(rawRates.gasProductionRates, expected.gasOmega);
closeArrays(rawRates.surfaceProductionRates, expected.surfaceOmega);
assert.equal(addon.destroyModel(id), true);
addon.finalize();
assert.deepEqual(await PhysX.chemistry.native.backends(), ["native-cpu", "native-cuda"]);

const cudaRoot = process.env.PXW_TCHEM_CUDA_FIXTURE_ROOT;
if (cudaRoot) {
  // The direct CUDA gate shares canonical state inputs with the pinned CPU
  // fixture; its expected device output is stored under the CUDA fixture root.
  const stateBytes = readFileSync(root + "/validate/states.bin");
  const cudaMechanism = root + "/install/tchem/example/data/ignition-zero-d/gri3.0/";
  const magic = stateBytes.readUInt32LE(0);
  const batch = stateBytes.readInt32LE(4);
  const stride = stateBytes.readInt32LE(8);
  assert.equal(magic, 0x50575843);
  const states = Float64Array.from({ length: batch * stride }, (_, i) => stateBytes.readDoubleLE(12 + i * 8));
  const expectedBytes = readFileSync(cudaRoot + "/validate/device_buffer_output.bin");
  assert.equal(expectedBytes.length % 8, 0);
  const expectedValues = Float64Array.from({ length: expectedBytes.length / 8 }, (_, i) => expectedBytes.readDoubleLE(i * 8));
  const cuda = await PhysX.chemistry.native.createModel({
    backend: "native-cuda", chemFile: cudaMechanism + "chem.inp", thermFile: cudaMechanism + "therm.dat",
  });
  assert.ok((cuda.capabilities.caps & 0x2000) !== 0);
  assert.equal(cuda.capabilities.stateStride, stride);
  const state = cuda.deviceBuffers.create("STATE", batch);
  const omega = cuda.deviceBuffers.create("NET_PRODUCTION", batch);
  const forward = cuda.deviceBuffers.create("ROP_FORWARD", batch);
  const reverse = cuda.deviceBuffers.create("ROP_REVERSE", batch);
  try {
    assert.ok(state.descriptor.devicePointer > 0n && state.describe().byteLength === state.descriptor.byteLength);
    assert.equal(state.upload(states), state.descriptor.byteLength);
    const before = cuda.deviceBuffers.transferTelemetry();
    assert.equal(before.hostToDeviceBytes, state.descriptor.byteLength);
    assert.equal(before.deviceToHostBytes, 0n);
    cuda.deviceBuffers.netProduction(state, omega);
    cuda.deviceBuffers.rateOfProgress(state, forward, reverse);
    cuda.deviceBuffers.synchronize();
    const afterKernels = cuda.deviceBuffers.transferTelemetry();
    assert.deepEqual(afterKernels, before, "resident CUDA calls add no implicit staging transfers");
    const timing = cuda.deviceBuffers.executionTelemetry();
    assert.equal(timing.supported, true);
    assert.ok(timing.completedSamples > 0 && timing.lastGpuExecutionMs !== null);
    const values = [omega.download(), forward.download(), reverse.download()];
    const actualValues = values.flatMap((value) => Array.from(value));
    assert.equal(actualValues.length, expectedValues.length);
    for (let i = 0; i < actualValues.length; i += 1) {
      assert.ok(Number.isFinite(actualValues[i]));
      assert.ok(Math.abs(actualValues[i] - expectedValues[i]) <= 1e-12 * (1 + Math.abs(expectedValues[i])),
        "packaged CUDA SDK mismatch at " + i + ": " + actualValues[i] + " != " + expectedValues[i]);
    }
    const afterReadback = cuda.deviceBuffers.transferTelemetry();
    assert.equal(afterReadback.deviceToHostBytes,
      omega.descriptor.byteLength + forward.descriptor.byteLength + reverse.descriptor.byteLength);
    console.log("TCHEM_CUDA_GPU_MS=" + timing.lastGpuExecutionMs + " samples=" + timing.completedSamples);
    console.log("TCHEM_CUDA_EXPLICIT_TRANSFER_BYTES=h2d:" + afterReadback.hostToDeviceBytes +
      " d2h:" + afterReadback.deviceToHostBytes + " implicit:0");
    state.dispose(); omega.dispose(); forward.dispose(); reverse.dispose();
  } finally {
    cuda.dispose();
  }
  console.log("TCHEM_PACKAGED_CUDA=MX450,device-buffers,parity,CUDA-events,transfer-accounting");
  console.log("PHYSX_TCHEM_CUDA_NODE_SDK_PASS");
}

console.log("TCHEM_BACKEND=" + gas.capabilities.backend);
console.log("TCHEM_SURFACE_SHAPE=" + dimensions.gasSpecies + "/" + dimensions.surfaceSpecies + "/" + dimensions.surfaceReactions);
console.log("TCHEM_PUBLIC_SDK=surface-rates,coverage-advance,gas-surface-coupling,model-lifecycle,raw-c-abi");
console.log("PHYSX_TCHEM_NODE_SDK_PASS");
`;
  writeFileSync(join(consumer, "consumer.mjs"), program);
  const output = run(process.execPath, [join(consumer, "consumer.mjs")], consumer, {
    ...process.env,
    PXW_TCHEM_FIXTURE_ROOT: fixtureRoot,
  });
  process.stdout.write(output);
} finally {
  rmSync(work, { recursive: true, force: true });
}
