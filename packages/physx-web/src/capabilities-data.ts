/** Machine-readable capability inventory.
 *
 * RULE (M31): a capability is advertised only when it is implemented AND
 * independently verified. Every entry cites a production `file:line`, a
 * backend, a real gate marker and a limitation. Planning documents and status
 * reports are never evidence; they are not cited here.
 */

import type { CapabilityEntry } from "./types.js";

export const CAPABILITY_INVENTORY_ENTRIES: readonly CapabilityEntry[] = Object.freeze([
  // ---- scalar WASM / upstream PhysX C ABI ---------------------------------
  {
    id: "wasm.world-step", label: "Upstream PhysX world stepping (scalar WASM + native)",
    backend: "cpu-wasm", source: "bindings/c/pxw_api.h:240", gate: "M19_WASM_SHAPE_SNAPSHOT_PASS",
    limitation: "Scalar WASM build only; SIMD variant is not released until separately validated.", verified: true,
  },
  {
    id: "wasm.scene-queries", label: "Raycast / sweep / overlap through real C ABI",
    backend: "cpu-wasm", source: "bindings/c/pxw_api.h:284-290", gate: "M19_WASM_SHAPE_SNAPSHOT_PASS",
    limitation: "Queries run in upstream PhysX; there is no JavaScript physics fallback.", verified: true,
  },
  {
    id: "wasm.serialization", label: "World byte serialization (pxwSerializeWorld/pxtDeserializeWorld)",
    backend: "cpu-wasm", source: "bindings/c/pxw_api.h:212-214", gate: "M19_WASM_SHAPE_SNAPSHOT_PASS",
    limitation: "Buffer capacity must be queried first; no cross-milestone byte-equivalence claim is made.", verified: true,
  },
  {
    id: "wasm.asset-resolution", label: "Co-located WASM glue and binary resolution",
    backend: "cpu-wasm", source: "dist/vendor/wasm/physx-web.js:9", gate: "M19_WASM_SHAPE_SNAPSHOT_PASS",
    limitation: "new URL('physx-web.wasm', import.meta.url) needs same-origin fetch; Node consumers inject wasmFactory.", verified: true,
  },

  // ---- WebGPU core ---------------------------------------------------------
  {
    id: "webgpu.rigid-step", label: "WebGPU rigid-body simulator step",
    backend: "webgpu", source: "platform/web/webgpu_backend.js:9957", gate: "M20_WEBGPU_CONSTRAINT_SOLVER_PASS",
    limitation: "Fixed timestep is enforced: simulate(dtOverride) throws when Math.fround(dt) differs.", verified: true,
  },
  {
    id: "webgpu.scene-queries", label: "WebGPU raycast / sweep / overlap (single + batch)",
    backend: "webgpu", source: "platform/web/webgpu_backend.js:10688-10693", gate: "M23_WEBGPU_SCENE_QUERIES_PASS",
    limitation: "Descriptors need origin/direction with |dir|^2 > 1e-12; per-body query shapes map actorId back to bodies.", verified: true,
  },
  {
    id: "webgpu.checkpoint-rollback", label: "WebGPU checkpoint / rollback / fork",
    backend: "webgpu", source: "platform/web/webgpu_backend.js:9966-10010", gate: "M24_WEBGPU_ROLLBACK_PASS",
    limitation: "Forward-only rewind without a checkpoint throws CapabilityError; checkpoints are scene-owned.", verified: true,
  },
  {
    id: "webgpu.determinism", label: "Seed-derived deterministic state and hashing",
    backend: "webgpu", source: "platform/web/webgpu_backend.js:10357-10411", gate: "M25_WEBGPU_DETERMINISM_PASS",
    limitation: "No Math.random or wall clock; determinism is per fixed seed and profile.", verified: true,
  },
  {
    id: "webgpu.particles", label: "WebGPU particle systems",
    backend: "webgpu", source: "platform/web/webgpu_backend.js:10191", gate: "M21_WEBGPU_PARTICLES_PASS",
    limitation: "GPU compute pipelines only; no CPU particle solver exists.", verified: true,
  },
  {
    id: "webgpu.deformables", label: "WebGPU FEM deformables and collision planes",
    backend: "webgpu", source: "platform/web/webgpu_backend.js:10233", gate: "M22_WEBGPU_FEM_DEFORMABLES_PASS",
    limitation: "Vertex state readback is for verification, never used by the solver.", verified: true,
  },
  {
    id: "webgpu.render-interop", label: "Zero-copy physics-to-renderer buffer interop (M27)",
    backend: "webgpu", source: "platform/web/m27_render_interop.js:69,150", gate: "M27_RENDER_INTEROP_PASS",
    limitation: "Requires an M27-registered GPUDevice; foreign/unregistered devices fail closed; path:'copy' is excluded from hardware timing.", verified: true,
  },
  {
    id: "recorder.replay", label: "Versioned physics recording and replay (M26 v1)",
    backend: "webgpu", source: "platform/web/m26_recorder.js:251,563", gate: "M26_PHYSICS_RECORDER_REPLAY_PASS",
    limitation: "Format v1 only; version mismatches are rejected rather than silently upgraded.", verified: true,
  },
  {
    id: "recorder.interop", label: "Combined recorder + render interop integration",
    backend: "webgpu", source: "scripts/m26_m27_integration.mjs:20", gate: "M26_M27_INTEGRATION_PASS",
    limitation: "Integration gate only; does not add a new solver capability.", verified: true,
  },

  // ---- advanced subsystems -------------------------------------------------
  {
    id: "advanced.user-wgsl", label: "Registered user WGSL physics kernels",
    backend: "webgpu", source: "platform/web/m28_kernel_engine.js:416", gate: "M28_USER_WGSL_PHYSICS_PASS",
    limitation: "Bounded loops and structural validation; user kernels cannot relax core solver invariants.", verified: true,
  },
  {
    id: "advanced.wgsl-validator", label: "Structural WGSL validator",
    backend: "none", source: "platform/web/m28_wgsl_structural.js:112", gate: "M28_USER_WGSL_PHYSICS_PASS",
    limitation: "Static validation only; no physics is executed by this module.", verified: true,
  },
  {
    id: "advanced.streaming-worlds", label: "Streaming worlds with region providers",
    backend: "webgpu", source: "platform/web/m29_streaming_world.js:1344", gate: "M29_STREAMING_WORLDS_PASS",
    limitation: "Region format v1; provider I/O is asynchronous and generation-checked.", verified: true,
  },
  {
    id: "advanced.network-provider", label: "Content digest and manifest parsing",
    backend: "none", source: "platform/web/m29_network_provider.js:15,42", gate: "M29_DISTRIBUTED_WORLD_PASS",
    limitation: "Data plumbing only; performs no physics simulation.", verified: true,
  },
  {
    id: "advanced.fem-partition", label: "Distributed FEM partition manager",
    backend: "webgpu", source: "platform/web/m29_fem_partition.js:58", gate: "M29_DISTRIBUTED_WORLD_PASS",
    limitation: "Partition format v1; manager does not itself run a distributed solve.", verified: true,
  },
  {
    id: "advanced.fluid-dense", label: "Dense Navier-Stokes fluid world",
    backend: "webgpu", source: "platform/web/m30_fluid_engine.js:982", gate: "M30_NAVIER_STOKES_FLUIDS_PASS",
    limitation: "Documented low-Mach approximation; not full finite-rate chemistry.", verified: true,
  },
  {
    id: "advanced.fluid-sparse", label: "Sparse tiled fluid world",
    backend: "webgpu", source: "platform/web/m30_sparse_fluid.js:254", gate: "M30_NAVIER_STOKES_FLUIDS_PASS",
    limitation: "Sparse tile format v1; fixed tile size.", verified: true,
  },
  {
    id: "advanced.fluid-numerics", label: "Fluid numerics reference comparisons",
    backend: "none", source: "platform/web/m30_numerics_ref.js:113,127", gate: "M30_FLUID_NUMERICS_PASS",
    limitation: "Reference/test helpers only; not a runtime solver.", verified: true,
  },
  {
    id: "advanced.fluid-extensions", label: "M28-M30 fluid extension checks",
    backend: "webgpu", source: "scripts/verify_fluid_extensions.mjs:17-28", gate: "VERIFY_FLUID_EXTENSIONS_PASS",
    limitation: "23 checks over the extension surface; not a new physics algorithm.", verified: true,
  },
  {
    id: "mixed-world.determinism", label: "Composite scene+fluid deterministic replay",
    backend: "webgpu", source: "scripts/verify_full_mixed_world.mjs:19", gate: "MIXED_WORLD_DETERMINISM_PASS",
    limitation: "Composite hashes compared at frames 60/240/600/1200, seed 0x1a2b3c4d.", verified: true,
  },
  {
    id: "infra.gate-isolation", label: "Serial GPU-heavy gate isolation",
    backend: "none", source: "scripts/verify_gate_isolation.mjs:13-14,234", gate: "PHYSX_GATE_ISOLATION_PASS",
    limitation: "Verification infrastructure, not a physics capability; prevents concurrent GPU gate interference.", verified: true,
  },

  // ---- native CUDA ---------------------------------------------------------
  {
    id: "native.cuda-gate", label: "Native CUDA chemistry execution (Kokkos CUDA)",
    backend: "native-cuda", source: "tests/native/pxw_chemistry_public_api_cuda.cpp:160-169", gate: "PHYSX_TCHEM_NATIVE_GPU_PASS",
    limitation: "Evidence is one NVIDIA MX450 (cc 7.5), GRI 3.0, ns=53 nr=325 stride=56 n=12; cross-GPU unverified.", verified: true,
  },
  {
    id: "native.public-api-cuda", label: "Public C-ABI CUDA kinetic evaluation",
    backend: "native-cuda", source: "scripts/test-tchem-public-api-cuda.sh:118", gate: "PXW_CHEM_PUBLIC_API_CUDA_PASS",
    limitation: "Only pxwChemNetProduction and pxwChemRateOfProgress are exercised; thermal outputs are zeros.", verified: true,
  },
  {
    id: "native.host-required", label: "Native backend reachable only via injected native host",
    backend: "native-cuda", source: "packages/physx-web/src/native-session.ts:1", gate: "PHYSX_TCHEM_NATIVE_GPU_PASS",
    limitation: "No automatic process launch; explicit native selection without nativeHost throws BackendUnavailableError.", verified: true,
  },

  // ---- chemistry (OPERATION CHEM, verified masks) --------------------------
  {
    id: "chem.native-cpu", label: "TChem/Tines host gas-phase chemistry (mask 0x180f)",
    backend: "native-cuda", source: "platform/web/pxw_chemistry_contract.js:66-72", gate: "PHYSX_TCHEM_NATIVE_GPU_PASS",
    limitation: "GAS_MECHANISM/THERMO/NET_PRODUCTION/RATE_OF_PROGRESS/BATCH/ENERGY_EXCHANGE only; no JACOBIAN or reactors.", verified: true, chemistry: true,
  },
  {
    id: "chem.native-gpu", label: "CUDA device kinetic chemistry (mask 0x080d)",
    backend: "native-cuda", source: "platform/web/pxw_chemistry_contract.js:48-55,66-72", gate: "PXW_CHEM_PUBLIC_API_CUDA_PASS",
    limitation: "THERMO, JACOBIAN, surface kinetics, all reactors, SENSITIVITY, ENERGY_EXCHANGE and 0x2000 are withheld; thermal scalars are zeros.", verified: true, chemistry: true,
  },
  {
    id: "chem.browser-gpu", label: "WebGPU generated GRI-Mech 3.0 gas-phase chemistry (mask 0x180f)",
    backend: "webgpu", source: "platform/web/pxw_chemistry_contract.js:66-72", gate: "PHYSX_WEBGPU_CHEMISTRY_PASS",
    limitation: "BROWSER_GPU mask 0x180f; same generated mechanism as WASM_HOST, no separate GPU chemistry solver claim.", verified: true, chemistry: true,
  },
  {
    id: "chem.wasm-host", label: "WASM host generated gas-phase chemistry (mask 0x180f)",
    backend: "cpu-wasm", source: "platform/web/pxw_chemistry_contract.js:44-46,66-72", gate: "PHYSX_M30_GPU_CHEMISTRY_PASS",
    limitation: "Host compatibility path (DETAILED_CPU), not a distinct WASM-GPU solver.", verified: true, chemistry: true,
  },
  {
    id: "chem.oracle-jacobian", label: "Finite-difference verified Cantera Jacobian",
    backend: "none", source: "scripts/gate_advanced_chemistry.mjs:85", gate: "PHYSX_CHEMISTRY_JACOBIAN_PASS",
    limitation: "CANTERA_ORACLE only; Node bridge by default. Withheld on all four TChem/generated backends.", verified: true, chemistry: true,
  },
  {
    id: "chem.oracle-sensitivity", label: "Finite-difference verified Cantera sensitivity",
    backend: "none", source: "scripts/gate_advanced_chemistry.mjs:105", gate: "PHYSX_CHEMISTRY_SENSITIVITY_PASS",
    limitation: "CANTERA_ORACLE only; partial derivative ddX remains unvalidated.", verified: true, chemistry: true,
  },
  {
    id: "chem.oracle-reactors", label: "Four verified reactor kinds (CV, CP, CSTR, PFR)",
    backend: "none", source: "scripts/gate_advanced_chemistry.mjs:202", gate: "PHYSX_CHEMISTRY_REACTORS_PASS",
    limitation: "CANTERA_ORACLE only; not advertised on any gas-phase backend.", verified: true, chemistry: true,
  },
  {
    id: "chem.oracle-checkpoint", label: "Versioned reactor checkpoint and replay",
    backend: "none", source: "scripts/gate_advanced_chemistry.mjs:215", gate: "PHYSX_CHEMISTRY_CHECKPOINT_PASS",
    limitation: "CANTERA_ORACLE only; versions are rejected rather than silently upgraded.", verified: true, chemistry: true,
  },
  {
    id: "chem.adversarial", label: "Chemistry adversarial negative tests",
    backend: "none", source: "scripts/gate_advanced_chemistry.mjs:247", gate: "PHYSX_CHEMISTRY_ADVERSARIAL_PASS",
    limitation: "Negative tests only; does not promote any withheld capability.", verified: true, chemistry: true,
  },
  {
    id: "chem.closure", label: "OPERATION CHEM gate closure",
    backend: "multi", source: "scripts/verify_chem_closure.mjs:104", gate: "OPERATION_CHEM_CLOSURE_PASS",
    limitation: "Seven required markers; re-verified against clean committed source before M31.", verified: true, chemistry: true,
  },
]);

export const CHEMISTRY_VERIFIED_MASKS: Readonly<Record<string, number>> = Object.freeze({
  NATIVE_CPU: 0x180f,
  NATIVE_GPU: 0x080d,
  BROWSER_GPU: 0x180f,
  WASM_HOST: 0x180f,
  CANTERA_ORACLE: 0x1fdf,
});

/** Capabilities deliberately withheld on NATIVE_GPU (mask 0x080d). */
export const CHEMISTRY_WITHHELD_NATIVE_GPU: readonly string[] = Object.freeze([
  "THERMO",             // 0x02 — thermal scalars are zeros on device
  "JACOBIAN",           // 0x10 — FD does not reproduce P column; unadvertised
  "SURFACE_KINETICS",   // 0x20 — unclaimed on every backend
  "CONST_VOLUME_REACTOR", // 0x40
  "CONST_PRESSURE_REACTOR", // 0x80
  "CSTR",               // 0x100
  "PFR",                // 0x200
  "SENSITIVITY",        // 0x400
  "ENERGY_EXCHANGE",    // 0x1000 — heat not computed on device
  "DEVICE_BUFFER_ABI",  // 0x2000 — proposed bit, NOT defined in header and NOT implemented
]);

export const KNOWN_LIMITATIONS: readonly string[] = Object.freeze([
  "Native CUDA chemistry evidence is a single NVIDIA MX450 (compute capability 7.5) with GRI-Mech 3.0; cross-GPU verification is an open limitation.",
  "SURFACE_KINETICS (0x20) is unclaimed on every backend, including CANTERA_ORACLE.",
  "JACOBIAN, reactors, PFR/CSTR and SENSITIVITY are advertised only by CANTERA_ORACLE (0x1fdf), which is Node-only by default.",
  "The proposed 0x2000 device-buffer-ABI bit is NOT defined in the C header and NOT implemented; this binding marshals host SoA buffers only.",
  "WebGPU SIMPLE sessions support addSphere/addGroundPlane only; addBox, addCapsule and setVelocity raise CapabilityError because the WebGPU createBody descriptor does not accept those shapes/velocity writes.",
  "WebGPU simulate() enforces a fixed timestep: an explicit dt other than the scene timestep is rejected rather than silently changed.",
  "Node WASM instantiation requires an injected wasmFactory that reads the binary via fs and passes wasmBinary; fetch(file://) is unusable.",
  "Native CUDA backend requires an injected nativeHost; discovery always reports it unavailable until one is supplied.",
  "M27 hardware timing rejects fallback/software adapters; zero-copy interop requires a registered device and fails closed for foreign devices.",
  "SIMD WASM remains opt-in and is not part of the validated release; only the scalar build is shipped.",
  "Forward-only WebGPU rewind without a checkpoint throws CapabilityError; no implicit state reconstruction is performed.",
]);

/** Exact terminal markers defined by real gate scripts (quoted, not invented). */
export const GATE_MARKERS: readonly string[] = Object.freeze([
  "M19_WASM_SHAPE_SNAPSHOT_PASS",
  "M20_WEBGPU_CONSTRAINT_SOLVER_PASS",
  "M21_WEBGPU_PARTICLES_PASS",
  "M22_WEBGPU_FEM_DEFORMABLES_PASS",
  "M23_WEBGPU_SCENE_QUERIES_PASS",
  "M24_WEBGPU_ROLLBACK_PASS",
  "M25_WEBGPU_DETERMINISM_PASS",
  "M26_PHYSICS_RECORDER_REPLAY_PASS",
  "M27_RENDER_INTEROP_PASS",
  "M26_M27_INTEGRATION_PASS",
  "M28_USER_WGSL_PHYSICS_PASS",
  "M29_STREAMING_WORLDS_PASS",
  "M30_NAVIER_STOKES_FLUIDS_PASS",
  "M30_FLUID_NUMERICS_PASS",
  "VERIFY_FLUID_EXTENSIONS_PASS",
  "M29_DISTRIBUTED_WORLD_PASS",
  "MIXED_WORLD_DETERMINISM_PASS",
  "PHYSX_GATE_ISOLATION_PASS",
  "PHYSX_M30_GPU_CHEMISTRY_PASS",
  "PHYSX_WEBGPU_CHEMISTRY_PASS",
  "PHYSX_CHEMISTRY_JACOBIAN_PASS",
  "PHYSX_CHEMISTRY_SENSITIVITY_PASS",
  "PHYSX_CHEMISTRY_REACTORS_PASS",
  "PHYSX_CHEMISTRY_CHECKPOINT_PASS",
  "PHYSX_CHEMISTRY_ADVERSARIAL_PASS",
  "PHYSX_TCHEM_NATIVE_GPU_PASS",
  "PXW_CHEM_PUBLIC_API_CUDA_PASS",
  "OPERATION_CHEM_CLOSURE_PASS",
]);
