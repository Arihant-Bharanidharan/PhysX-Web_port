/** Machine-readable capability inventory.
 *
 * RULE (M31): a capability is advertised only when it is implemented AND
 * independently verified. Every entry cites a production `file:line`, a
 * backend, a real gate marker and a limitation. Planning documents and status
 * reports are never evidence; they are not cited here.
 */

import type {
  CapabilityEntry, CapabilityMilestones, ExecutedVerification,
} from "./types.js";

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
    limitation: "Browsers resolve the co-located binary from import.meta.url; Node reads the packaged binary with fs and instantiates the same upstream glue. A caller-supplied wasmFactory or wasmBinary remains an override.", verified: true,
  },
  {
    id: "wasm.simple-body-controls", label: "SIMPLE rigid-body controls through the upstream PhysX C ABI",
    backend: "cpu-wasm", source: "bindings/c/pxw_api.h:262-290", gate: "PHYSX_WASM_SIMPLE_CONTROLS_PASS",
    limitation: "The packaged WASM consumer verified transform, mass, damping, gravity scale, forces, impulses, velocities, kinematic targets, sleep/wake, CCD, trigger and removal. Other backends expose only implemented subsets and fail closed.", verified: true,
  },
  {
    id: "wasm.simple-extended-cabi", label: "SIMPLE mesh cooking, materials, filtering, overlap and joints",
    backend: "cpu-wasm", source: "bindings/c/pxw_api.h:195-230", gate: "PHYSX_SIMPLE_API_EXTENDED_PARTIAL_PASS",
    limitation: "Functional scalar-WASM checks cover static/dynamic convex cooking, triangle cooking, measured restitution response, filters, overlap, fixed/revolute joint lifecycle, local frames, angular limits and motor drives. Other joint types and non-WASM parity are not qualified.", verified: true,
  },
  {
    id: "wasm.simple-compound", label: "SIMPLE compound box, sphere and capsule colliders",
    backend: "cpu-wasm", source: "bindings/c/pxw_api.h:43", gate: "PHYSX_SIMPLE_COMPOUND_PASS",
    limitation: "Public scalar-WASM tests verify child ray/batch-ray/sweep/overlap queries, aggregate mass/inertia, whole-actor movement, material/filter/trigger operations and invalid-input rejection. Other backend parity is unqualified.", verified: true,
  },
  {
    id: "wasm.simple-revolute-controls", label: "SIMPLE joint frames, revolute limits and motor drive",
    backend: "cpu-wasm", source: "bindings/c/pxw_api.cpp:508", gate: "PHYSX_SIMPLE_JOINTS_PASS",
    limitation: "Public scalar-WASM tests verify frame round-trips, driven motion, angular limit enforcement, wrong-kind rejection and fixed-joint frame handling. Other joint types and backend parity are not qualified.", verified: true,
  },
  {
    id: "wasm.simple-material-filter-response", label: "SIMPLE material and collision-filter numerical response",
    backend: "cpu-wasm", source: "bindings/c/pxw_api.cpp:52", gate: "PHYSX_SIMPLE_MATERIALS_FILTER_PASS",
    limitation: "Public scalar-WASM tests compare friction-dependent sliding and filtered versus colliding contact trajectories.", verified: true,
  },
  {
    id: "wasm.simple-api-complete", label: "SIMPLE API scalar-WASM qualification",
    backend: "cpu-wasm", source: "bindings/c/pxw_api.h:195", gate: "PHYSX_SIMPLE_API_COMPLETE_PASS",
    limitation: "The aggregate gate exercises packaged Node execution, mesh/material/filter/query behavior, compound bodies, joint frames/drives, and 21 body controls. It does not claim WebGPU/native parity.", verified: true,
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
    id: "webgpu.scene-query-telemetry", label: "M23 WebGPU compute timing and transfer telemetry",
    backend: "webgpu", source: "platform/web/webgpu_backend.js:13604-13833", gate: "M23_WEBGPU_SCENE_QUERIES_PASS",
    limitation: "Timestamp-query GPU execution, queue completion latency, scene-owned query buffers, and per-operation upload/readback bytes are exposed through PhysX.simple.gpuTelemetry after a public WebGPU raycast. OIDN separately provides opt-in shared-queue completion telemetry; it cannot attribute queue work or expose its GPU execution timestamps.", verified: true,
  },
  {
    id: "webgpu.oidn-queue-completion", label: "Opt-in OIDN WebGPU queue-completion telemetry",
    backend: "webgpu", source: "dist/oidn-denoiser.js:140", gate: "PHYSX_OIDN_WEBGPU_FRAME_PASS",
    limitation: "Measures OIDN invocation-to-queue completion and the post-call queue drain only when opted in. The shared queue may contain other work; upstream does not expose its command encoder, so per-pass GPU execution time remains null with a reason.", verified: true,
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
    id: "native.node-addon", label: "Packaged Node-API PhysX native backend",
    backend: "native-cuda", source: "bindings/node/pxw_node_api.cpp:1", gate: "PHYSX_NATIVE_NODE_SDK_PASS",
    limitation: "Automatic loading is qualified on Debian WSL2 with the packaged Node 22 addon; bare-metal Linux and other host ABIs remain unqualified. Manual nativeHost injection remains an override.", verified: true,
  },

  // ---- chemistry (OPERATION CHEM, verified masks) --------------------------
  {
    id: "chem.native-cpu", label: "TChem/Tines host gas-phase chemistry (mask 0x180f)",
    backend: "native-cpu", source: "bindings/c/pxw_chemistry.cpp:69", gate: "PHYSX_TCHEM_SURFACE_CANTERA_PASS",
    limitation: "GAS_MECHANISM/THERMO/NET_PRODUCTION/RATE_OF_PROGRESS/BATCH/ENERGY_EXCHANGE only; no JACOBIAN or reactors.", verified: true, chemistry: true,
  },
  {
    id: "chem.native-gpu", label: "CUDA device kinetic chemistry (mask 0x280d)",
    backend: "native-cuda", source: "bindings/c/pxw_chemistry.cpp:86", gate: "PXW_CHEM_DEVICE_BUFFER_CUDA_PASS",
    limitation: "MX450 cc 7.5 only: GAS_MECHANISM/NET_PRODUCTION/RATE_OF_PROGRESS/BATCH plus versioned library-owned device buffers; THERMO, JACOBIAN, surface kinetics, reactors, SENSITIVITY and ENERGY_EXCHANGE remain withheld.", verified: true, chemistry: true,
  },
  {
    id: "chem.native-cuda-device-buffer-v1", label: "Versioned TChem CUDA device-buffer ABI",
    backend: "native-cuda", source: "bindings/c/pxw_chemistry.h:70", gate: "PXW_CHEM_DEVICE_BUFFER_CUDA_PASS",
    limitation: "Version 1 is verified on MX450 cc 7.5 for resident TChem inputs/outputs, batching, synchronization, resource release, exact host parity, zero implicit library-side transfers during device calls and CUDA-event timing. The typed Node wrapper counts explicit staging separately in cumulative byte totals.", verified: true, chemistry: true,
  },
  {
    id: "chem.browser-gpu", label: "WebGPU gas-phase chemistry with caller-supplied mechanisms (mask 0x180f)",
    backend: "webgpu", source: "platform/web/pxw_chemistry_contract.js:66-72", gate: "PHYSX_WEBGPU_CHEMISTRY_PASS",
    limitation: "BROWSER_GPU mask 0x180f; same generated mechanism as WASM_HOST, no separate GPU chemistry solver claim.", verified: true, chemistry: true,
  },
  {
    id: "chem.webgpu-device-buffer-v1", label: "Versioned M30 WebGPU caller-buffer chemistry execution",
    backend: "webgpu", source: "dist/vendor/platform/web/m30_chemistry.js:610-746", gate: "PHYSX_CHEM_DEVICE_BUFFER_ABI_PASS",
    limitation: "WebGPU STORAGE buffers are validated on-device, advanced in place, and synchronized before completion. Caller initialization bytes are excluded from per-call transfer counts. The native TChem CUDA device-buffer ABI is a separate C API, not a JavaScript TChem provider.", verified: true, chemistry: true,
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
    id: "chem.tchem-surface-cpu", label: "TChem SimpleSurface gas-surface kinetics",
    backend: "native-cpu", source: "bindings/c/pxw_chemistry.cpp:705", gate: "PHYSX_TCHEM_SURFACE_CANTERA_PASS",
    limitation: "TChem CPU SimpleSurface is exposed through the typed Node factory and compared against Cantera Pt kinetics for rates, coverage evolution, elemental balance and site conservation.", verified: true, chemistry: true,
  },
  {
    id: "chem.cantera-surface-kinetics", label: "Cantera Interface / ReactorSurface gas-surface kinetics",
    backend: "none", source: "dist/vendor/tools/chemistry/chem_advanced.py:287", gate: "PHYSX_SURFACE_KINETICS_PASS",
    limitation: "The Cantera YAML Interface / ReactorSurface route remains independently available; TChem uses a separate Chemkin-based native CPU factory. CUDA, WebGPU and WASM surface execution remain unsupported.", verified: true, chemistry: true,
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

  // ---- M31.A OPERATION APEX -------------------------------------------------
  // The only new entry backed by a gate freshly re-executed for this audit.
  {
    id: "m31.a-apex", label: "M31.A host-side authoring/serialization gate (APEX)",
    backend: "native-cuda", source: "scripts/m31-a-apex-driver.mjs:5,120",
    gate: "PHYSX_M31_A_APEX_SDK_PASS",
    limitation: "12/12 qualified gate contract re-executed for this audit; one in-process injected host. No full legacy regression is implied.",
    verified: true,
  },

  // ---- M31 graphics / reconstruction markers (KNOWN, not re-executed) -------
  {
    id: "m31.rendering-integration", label: "M31.1 rendering integration (marker only)",
    backend: "webgpu", source: "scripts/m31_1_rendering_integration_driver.mjs:7",
    gate: "PHYSX_M31_1_RENDERING_INTEGRATION_PASS",
    limitation: "Script-defined terminal contract; not re-executed by this audit. Adds no frame or timing claim.",
    verified: false,
  },
  {
    id: "m31.auxiliary-engine", label: "M31.2 auxiliary engine integration (marker only)",
    backend: "webgpu", source: "scripts/m31_2_auxiliary_engine_driver.mjs:7",
    gate: "PHYSX_M31_2_AUXILIARY_ENGINE_PASS",
    limitation: "Script-defined terminal contract; not re-executed by this audit.",
    verified: false,
  },
  {
    id: "m31.ultra-showcase", label: "M31.4 ultra showcase (marker only)",
    backend: "webgpu", source: "scripts/m31_4_ultra_showcase_driver.mjs:7",
    gate: "PHYSX_M31_4_ULTRA_SHOWCASE_PASS",
    limitation: "Script-defined terminal contract; not re-executed by this audit.",
    verified: false,
  },
  {
    id: "m31.reconstruction", label: "M31 reconstruction pipeline (marker only)",
    backend: "webgpu", source: "scripts/m31_reconstruction_driver.mjs:7",
    gate: "PHYSX_M31_RECONSTRUCTION_PASS",
    limitation: "Script-defined terminal contract; the working DenoiserPass is exposed as EXPERIMENTAL, not promoted here.",
    verified: false,
  },
  {
    id: "m31.pathtracing-direct", label: "Direct upstream path tracing (marker only)",
    backend: "webgpu", source: "scripts/m31_pathtracing_gate.mjs:22",
    gate: "PHYSX_PATH_TRACING_REAL_FRAME_PASS",
    limitation: "Drove WebGPUPathTracer without the facade; promotes no public inventory entry by itself.",
    verified: false,
  },
  {
    id: "m31.blacklist-graphics", label: "Graphics blacklist closure (marker only)",
    backend: "webgpu", source: "scripts/verify_blacklist_graphics.mjs:29",
    gate: "PHYSX_BLACKLIST_GRAPHICS_PASS",
    limitation: "Structural blacklist check; not a rendered-frame or physics claim.",
    verified: false,
  },
  {
    id: "m31.ultra-graphics", label: "Ultra graphics closure (marker only)",
    backend: "webgpu", source: "scripts/verify_ultra_graphics.mjs:24",
    gate: "PHYSX_ULTRA_GRAPHICS_PASS",
    limitation: "Structural ultra-graphics check; provenance flags stay false by design.",
    verified: false,
  },

  // ---- M31.RESONANCE markers (KNOWN, not re-executed) -----------------------
  {
    id: "m31.resonance", label: "RESONANCE aggregate gate (marker only)",
    backend: "webgpu", source: "scripts/m31_resonance_driver.mjs:317",
    gate: "PHYSX_M31_RESONANCE_PASS",
    limitation: "Aggregate marker emitted only after its five sub-gates; not re-executed by this audit.",
    verified: false,
  },
  {
    id: "m31.advanced-audio", label: "Advanced audio (marker only)",
    backend: "webgpu", source: "scripts/m31_resonance_driver.mjs:39",
    gate: "PHYSX_ADVANCED_AUDIO_PASS",
    limitation: "Script-defined terminal contract; no browser-audio re-execution is claimed.",
    verified: false,
  },
  {
    id: "m31.acoustic-propagation", label: "Acoustic propagation (marker only)",
    backend: "webgpu", source: "scripts/m31_resonance_driver.mjs:82",
    gate: "PHYSX_ACOUSTIC_PROPAGATION_PASS",
    limitation: "Script-defined terminal contract; approximation only, no full wave solver claim.",
    verified: false,
  },
  {
    id: "m31.asset-formats", label: "Asset format support (marker only)",
    backend: "webgpu", source: "scripts/m31_resonance_driver.mjs:123",
    gate: "PHYSX_ASSET_FORMATS_PASS",
    limitation: "Script-defined terminal contract; supported-format detection is not a load guarantee.",
    verified: false,
  },
  {
    id: "m31.character-animation", label: "Character animation (marker only)",
    backend: "webgpu", source: "scripts/m31_resonance_driver.mjs:161",
    gate: "PHYSX_CHARACTER_ANIMATION_PASS",
    limitation: "Script-defined terminal contract; no independent animation-quality claim.",
    verified: false,
  },
  {
    id: "m31.animation-ik-retarget", label: "Animation IK / retargeting (marker only)",
    backend: "webgpu", source: "scripts/m31_resonance_driver.mjs:195",
    gate: "PHYSX_ANIMATION_IK_RETARGET_PASS",
    limitation: "Script-defined terminal contract; controller aliases are thin facades over existing managers.",
    verified: false,
  },

  // ---- M31.B HYPERSTREAM (targeted gates and selftests executed) -------------
  {
    id: "m31.b.adaptive-policy", label: "Adaptive delivery policy selftest (marker only)",
    backend: "cpu-wasm", source: "packages/physx-web/scripts/m31-b-adaptive-selftest.mjs:30",
    gate: "M31_B_ADAPTIVE_POLICY_SELFTEST_PASS",
    limitation: "Returns an inspectable estimate, not a transfer manager; no HTTP bundling.",
    verified: true,
  },
  {
    id: "m31.b.lossless-meshopt", label: "Meshoptimizer lossless decode selftest (marker only)",
    backend: "cpu-wasm", source: "packages/physx-web/scripts/m31-b-meshopt-selftest.mjs:17",
    gate: "M31_B_MESHOPT_LOSSLESS_SELFTEST_PASS",
    limitation: "Decodes without quantization/filters using canonical-byte verification.",
    verified: true,
  },
  {
    id: "m31.b.deadline-scheduling", label: "Deadline scheduling selftest (marker only)",
    backend: "cpu-wasm", source: "packages/physx-web/scripts/m31-b-scheduling-selftest.mjs:35",
    gate: "M31_B_DEADLINE_SCHEDULING_SELFTEST_PASS",
    limitation: "Prioritizes queued work only; active downloads are not preempted.",
    verified: true,
  },
  {
    id: "m31.b.bounded-upload", label: "Bounded texture upload selftest (marker only)",
    backend: "webgpu", source: "packages/physx-web/scripts/m31-b-upload-selftest.mjs:25",
    gate: "M31_B_BOUNDED_UPLOAD_SELFTEST_PASS",
    limitation: "Bounded writes and browser GPU readback were verified on the reported Intel gen-12lp adapter only.",
    verified: true,
  },
  {
    id: "m31.b.runtime-cache-restart", label: "Runtime cache restart (marker only)",
    backend: "cpu-wasm", source: "scripts/m31_b_runtime_cache_restart.mjs:29",
    gate: "M31_B_RUNTIME_RESTART_CACHE_PASS",
    limitation: "Two Chrome processes reused 43 immutable runtime modules; production cache headers remain host-configured.",
    verified: true,
  },
  {
    id: "m31.b.deferred-fluid", label: "Deferred fluid regression (marker only)",
    backend: "webgpu", source: "scripts/m31_b_fluid_gate.mjs:3",
    gate: "M31_B_DEFERRED_FLUID_REGRESSION_PASS",
    limitation: "Defers an optional module only; regression gate preserved default behavior and actual M30 fluid stepping.",
    verified: true,
  },

  // ---- M32 (PARTIAL; markers known, not promoted) ---------------------------
  {
    id: "m32.lossless-delivery", label: "M32 lossless delivery (marker only)",
    backend: "cpu-wasm", source: "scripts/m32_3_acceptance.mjs:20",
    gate: "PHYSX_M32_LOSSLESS_DELIVERY_PASS",
    limitation: "Delivery-path contract only; not a physics or rendering qualification.",
    verified: false,
  },
  {
    id: "m32.progressive-streaming", label: "M32 progressive streaming (marker only)",
    backend: "cpu-wasm", source: "scripts/m32_3_acceptance.mjs:21",
    gate: "PHYSX_M32_PROGRESSIVE_STREAMING_PASS",
    limitation: "Progressive-loader telemetry sums are per-operation and non-additive.",
    verified: false,
  },
  {
    id: "m32.browser-delivery", label: "M32 browser delivery (marker only)",
    backend: "cpu-wasm", source: "scripts/m32_delivery_browser_gate.mjs:17",
    gate: "PHYSX_M32_BROWSER_DELIVERY_PASS",
    limitation: "Browser delivery path marker; not re-executed by this audit.",
    verified: false,
  },
  {
    id: "m32.browser-delivery-comparison", label: "M32 browser delivery comparison (marker only)",
    backend: "cpu-wasm", source: "scripts/m32_delivery_browser_gate.mjs:38",
    gate: "PHYSX_M32_BROWSER_DELIVERY_COMPARISON_PASS",
    limitation: "Comparison marker; small localhost fixture does not establish large-scene targets.",
    verified: false,
  },
  {
    id: "m32.2.webgpu-profile", label: "M32.2 WebGPU profile (marker only)",
    backend: "webgpu", source: "scripts/m32_2_webgpu_profile.mjs:3",
    gate: "M32_2_WEBGPU_PROFILE_PASS",
    limitation: "Profiling marker; no timing value is promoted or fabricated.",
    verified: false,
  },
  {
    id: "m32.2.webgpu-equivalence", label: "M32.2 WebGPU equivalence (marker only)",
    backend: "webgpu", source: "scripts/m32_2_webgpu_equivalence.mjs:10",
    gate: "M32_2_WEBGPU_EQUIVALENCE_PASS",
    limitation: "Equivalence claim is NOT upgraded in this registry; marker only.",
    verified: false,
  },
  {
    id: "m32.2.correctness", label: "M32.2 correctness (marker only)",
    backend: "webgpu", source: "packages/physx-web/scripts/m32-2-correctness-test.mjs:34",
    gate: "M32_2_CORRECTNESS_PASS",
    limitation: "Correctness claim is NOT upgraded here; marker only.",
    verified: false,
  },
  {
    id: "m32.2.restored-handle-ownership", label: "M32.2 restored handle ownership (marker only)",
    backend: "webgpu", source: "packages/physx-web/scripts/m32-2-correctness-test.mjs:78",
    gate: "M32_2_RESTORED_HANDLE_OWNERSHIP_PASS",
    limitation: "Handle-ownership contract marker; no new ownership claim is promoted.",
    verified: false,
  },
  {
    id: "m32.2.webgpu-handle-contract", label: "M32.2 WebGPU handle contract (marker only)",
    backend: "webgpu", source: "packages/physx-web/scripts/m32-2-correctness-test.mjs:65",
    gate: "M32_2_WEBGPU_HANDLE_CONTRACT_PASS",
    limitation: "Handle-contract marker; ownership rules are unchanged.",
    verified: false,
  },
  {
    id: "m32.3.idb-cache", label: "M32.3 IndexedDB cache (marker only)",
    backend: "cpu-wasm", source: "scripts/m32_3_cache_gate.mjs:43",
    gate: "M32_3_IDB_CACHE_PASS",
    limitation: "Cache recency is eventually consistent; marker not re-executed by this audit.",
    verified: false,
  },
  {
    id: "m32.3.play-integration", label: "M32.3 play integration (marker only)",
    backend: "cpu-wasm", source: "scripts/m32_3_play_gate.mjs:49",
    gate: "M32_3_PLAY_INTEGRATION_PASS",
    limitation: "Fixture-based integration marker; not a full application acceptance result.",
    verified: false,
  },
  {
    id: "m32.linux.native-cpu", label: "Linux native CPU gate (marker only)",
    backend: "native-cuda", source: "scripts/m32_linux_verify.sh:24",
    gate: "M32_LINUX_NATIVE_CPU_PASS",
    limitation: "Linux shell marker; no cross-platform result is asserted here.",
    verified: false,
  },
  {
    id: "m32.linux.package", label: "Linux package gate (marker only)",
    backend: "native-cuda", source: "scripts/m32_linux_verify.sh:34",
    gate: "M32_LINUX_PACKAGE_PASS",
    limitation: "Linux shell marker; no published-package claim is made by this edit.",
    verified: false,
  },
  {
    id: "m32.linux.wasm-build", label: "Linux WASM build gate (marker only)",
    backend: "cpu-wasm", source: "scripts/m32_linux_verify.sh:41",
    gate: "M32_LINUX_WASM_BUILD_PASS",
    limitation: "Linux shell marker; this edit rebuilt dist only on the audited host.",
    verified: false,
  },
]);

export const CHEMISTRY_VERIFIED_MASKS: Readonly<Record<string, number>> = Object.freeze({
  NATIVE_CPU: 0x180f,
  NATIVE_GPU: 0x280d,
  BROWSER_GPU: 0x180f,
  WASM_HOST: 0x180f,
  CANTERA_ORACLE: 0x1fdf,
});

/** Capabilities deliberately withheld on NATIVE_GPU (mask 0x280d). */
export const CHEMISTRY_WITHHELD_NATIVE_GPU: readonly string[] = Object.freeze([
  "THERMO",             // 0x02 — thermal scalars are zeros on device
  "JACOBIAN",           // 0x10 — FD does not reproduce P column; unadvertised
  "SURFACE_KINETICS",   // 0x20 — TChem CPU C ABI only; not qualified on CUDA or exposed by TS
  "CONST_VOLUME_REACTOR", // 0x40
  "CONST_PRESSURE_REACTOR", // 0x80
  "CSTR",               // 0x100
  "PFR",                // 0x200
  "SENSITIVITY",        // 0x400
  "ENERGY_EXCHANGE",    // 0x1000 — heat not computed on device
]);

/** Audited milestone boundaries from the Full Limitations Audit. Every PASS
 *  claim is scope-qualified and never implies a full legacy regression. */
export const CAPABILITY_MILESTONES: CapabilityMilestones = Object.freeze({
  m31A: "PASS within qualified scope",
  m31B: "PARTIAL: constrained-network startup improved; streaming frame-stall target remains open",
  m31C: "PASS within qualified scope: Debian WSL2 Node 22.4.0 package consumers auto-loaded and executed native PhysX CPU and MX450 CUDA without nativeHost injection; packaged TChem CPU SimpleSurface and CUDA device-buffer factories passed rates/coverage, parity, explicit-transfer accounting, and CUDA-event checks. Linux native and committed-source Emscripten 3.1.74 WASM execution are qualified under Debian WSL2 only. Reconstruction telemetry reports provider GPU timestamps when exposed; unsupported GPU timings remain null. Bare-metal Linux, other Node ABIs, and other GPU/driver combinations remain unqualified. M31.B frame-pacing remains PARTIAL, M32 remains PARTIAL, M33 is deferred, and the full legacy regression was not run.",
  m32: "PARTIAL",
  m33: "Deferred to V1.1",
  fullLegacyRegression: "NOT RUN",
});

/** Gates and selftests freshly re-executed for the current M31.C closure work. */
export const FRESHLY_EXECUTED_GATES: readonly ExecutedVerification[] = Object.freeze([
  {
    kind: "gate",
    marker: "PHYSX_M31_A_APEX_SDK_PASS",
    evidence: "scripts/m31-a-apex-driver.mjs#PHYSX_M31_A_APEX_SDK_PASS",
  },
  {
    kind: "gate",
    marker: "M31_B_RUNTIME_RESTART_CACHE_PASS",
    evidence: "scripts/m31_b_runtime_cache_restart.mjs#M31_B_RUNTIME_RESTART_CACHE_PASS",
  },
  {
    kind: "gate",
    marker: "M31_B_DEFERRED_FLUID_REGRESSION_PASS",
    evidence: "scripts/m31_b_fluid_gate.mjs#M31_B_DEFERRED_FLUID_REGRESSION_PASS",
  },
  {
    kind: "gate",
    marker: "PHYSX_NODE_AUTOMATIC_WASM_PASS",
    evidence: "scripts/verify-node-wasm.mjs#PHYSX_NODE_AUTOMATIC_WASM_PASS",
  },
  {
    kind: "gate",
    marker: "PHYSX_WASM_SIMPLE_CONTROLS_PASS",
    evidence: "scripts/verify-node-wasm.mjs#PHYSX_WASM_SIMPLE_CONTROLS_PASS",
  },
  {
    kind: "gate",
    marker: "PHYSX_NATIVE_NODE_SDK_PASS",
    evidence: "packages/physx-web/scripts/verify-native-node-host.mjs (native CPU consumer); packages/physx-web/scripts/verify-tchem-node-sdk.mjs#PHYSX_NATIVE_NODE_SDK_PASS (native-cuda on MX450, no nativeHost)",
  },
  {
    kind: "gate",
    marker: "PXW_CHEM_DEVICE_BUFFER_CUDA_PASS",
    evidence: "tests/native/pxw_chem_device_buffer_cuda.cpp#PXW_CHEM_DEVICE_BUFFER_CUDA_PASS; scripts/test-tchem-device-buffer-cuda.sh",
  },
  {
    kind: "gate",
    marker: "PHYSX_TCHEM_NODE_SDK_PASS",
    evidence: "packages/physx-web/scripts/verify-tchem-node-sdk.mjs#PHYSX_TCHEM_NODE_SDK_PASS; fresh packed consumer",
  },
  {
    kind: "gate",
    marker: "PHYSX_TCHEM_CUDA_NODE_SDK_PASS",
    evidence: "packages/physx-web/scripts/verify-tchem-node-sdk.mjs#PHYSX_TCHEM_CUDA_NODE_SDK_PASS; fresh packed consumer on MX450",
  },
  {
    kind: "gate",
    marker: "PHYSX_TCHEM_SURFACE_CANTERA_PASS",
    evidence: "scripts/test-tchem-surface-api.sh#PHYSX_TCHEM_SURFACE_CANTERA_PASS",
  },
  {
    kind: "gate",
    marker: "PHYSX_SIMPLE_API_EXTENDED_PARTIAL_PASS",
    evidence: "scripts/verify-simple-extended.mjs#PHYSX_SIMPLE_API_EXTENDED_PARTIAL_PASS",
  },
  {
    kind: "gate",
    marker: "PHYSX_SIMPLE_COMPOUND_PASS",
    evidence: "scripts/verify-simple-compound.mjs#PHYSX_SIMPLE_COMPOUND_PASS",
  },
  {
    kind: "gate",
    marker: "PHYSX_SIMPLE_JOINTS_PASS",
    evidence: "scripts/verify-simple-joints.mjs#PHYSX_SIMPLE_JOINTS_PASS",
  },
  {
    kind: "gate",
    marker: "PHYSX_SIMPLE_MATERIALS_FILTER_PASS",
    evidence: "scripts/verify-simple-materials-filter.mjs#PHYSX_SIMPLE_MATERIALS_FILTER_PASS",
  },
  {
    kind: "gate",
    marker: "PHYSX_SIMPLE_API_COMPLETE_PASS",
    evidence: "scripts/verify-simple-api-complete.mjs#PHYSX_SIMPLE_API_COMPLETE_PASS",
  },
  {
    kind: "selftest",
    marker: null,
    evidence: "scripts/verify-node-wasm.mjs#public native discovery does not invent device availability",
  },
  {
    kind: "selftest",
    marker: null,
    evidence: "packages/physx-web/scripts/verify-tchem-node-sdk.mjs#fresh packed TypeScript consumer checks public TChem types and facade routes",
  },
]);

export const VERIFICATION_POSTURE_NOTE: string =
  "Terminal _PASS strings in drivers are KNOWN script-defined contracts, not " +
  "execution results. API-inventory gate/selftest evidence and the named " +
  "freshly re-run M31.B gates, strict TypeScript/package checks, and the current " +
  "packed Node WASM/SIMPLE/native PhysX/TChem CPU/CUDA consumer gates are recorded. " +
  "M31.C is qualified only on Debian WSL2 and the MX450 configuration; the " +
  "streaming frame-stall target remains open, and no full legacy regression was run.";

export const KNOWN_LIMITATIONS: readonly string[] = Object.freeze([
  "Native CUDA chemistry evidence is a single NVIDIA MX450 (compute capability 7.5) with GRI-Mech 3.0; cross-GPU verification is an open limitation.",
  "TChem SimpleSurface and CUDA device buffers are exposed through opt-in typed Node factories. Those native addons are qualified only on Linux x64 Debian WSL2 in this release; CUDA is qualified only on the MX450 cc 7.5.",
  "JACOBIAN, reactors, PFR/CSTR and SENSITIVITY are advertised only by CANTERA_ORACLE (0x1fdf), which is Node-only by default.",
  "TChem SimpleSurface is a separate native CPU Chemkin API; the existing Cantera YAML surface API remains unchanged. CUDA, WebGPU and WASM surface chemistry remain unsupported.",
  "WebGPU SIMPLE sessions support addSphere/addGroundPlane only; addBox, addCapsule and setVelocity raise CapabilityError because the WebGPU createBody descriptor does not accept those shapes/velocity writes.",
  "SIMPLE qualification is backend-scoped: scalar-WASM has focused tests for 21 rigid-body controls, static/dynamic mesh cooking, compound colliders, materials, filters, overlap, fixed/revolute frames, angular limits and motor drives. Other PhysX joint types and WebGPU/native parity remain backend-specific and unqualified.",
  "WebGPU simulate() enforces a fixed timestep: an explicit dt other than the scene timestep is rejected rather than silently changed.",
  "Node WASM reads the packaged co-located binary with fs and automatically initializes the real upstream glue; wasmFactory and wasmBinary remain explicit overrides.",
  "Native TChem Node-API addons are Linux x64 only in the qualified Debian WSL2 build and are opt-in. The packaged PhysX host is auto-discovered separately. Bare-metal Linux and other Node ABIs remain unqualified.",
  "The committed-source Linux scalar Emscripten 3.1.74 build executed through a clean Node 22.4.0 consumer under Debian WSL2. This does not qualify bare-metal Linux.",
  "The native CUDA chemistry/device-buffer TypeScript route and CUDA-event telemetry are qualified on one NVIDIA MX450 (compute capability 7.5). Other GPU models, architectures and drivers remain unqualified; CUDA timing stays null where a provider exposes no completed GPU timestamp, including OIDN execution.",
  "M27 hardware timing rejects fallback/software adapters; zero-copy interop requires a registered device and fails closed for foreign devices.",
  "Packaged SIMD128 WASM is auto-selected when supported after exact Node parity and bounded-fixture speedup; threaded variants remain explicit opt-ins because dispatcher overhead increased timings in that fixture.",
  "Forward-only WebGPU rewind without a checkpoint throws CapabilityError; no implicit state reconstruction is performed.",

  // ---- Full Limitations Audit: milestone scope ----------------------------
  "M31.A PASS is scoped to its 12/12 qualified gate contract only; no full legacy regression was executed or implied by that marker.",
  "V0.1 ships a fresh package with declarations and required WASM/decoder assets; package integrity and runtime support are separately gated.",
  "M31.B HYPERSTREAM is PARTIAL: constrained-network startup improved, but the streaming frame-stall target and cross-device qualification remain open.",
  "M31.B adaptive representation selection applies only to caller-supplied identity/gzip/Zstd URLs while retaining canonical digests.",
  "M31.B progressive-loader telemetry reports sums per operation; overlapping operations make those sums non-additive wall-clock startup time.",
  "M31.B adaptive delivery returns an inspectable estimate and is not a transfer manager; it does not bundle HTTP requests.",
  "M31.B cold compute-pipeline creation took 908 ms summed API time in one profiled progressive sample; per-phase steady streaming stalls remain unresolved.",
  "M32 is PARTIAL: lossless delivery, browser-delivery comparison and Linux package paths are recorded; WebGPU equivalence/correctness claims are not upgraded here.",
  "M33 is deferred to V1.1; no M33 capability is advertised in this inventory.",
  "Full legacy regression: NOT RUN. No unqualified PASS is inferred from a public symbol resolving.",

  // ---- Full Limitations Audit: individually recorded unresolved routes ----
  "The PhysX.joints advanced module does not yet expose the full typed joint surface. Scalar-WASM SIMPLE exposes fixed/revolute construction and disposal, local frames, revolute limits and a velocity motor; other joint types remain unavailable through SIMPLE.",
  "vehicles.status is MISSING BINDING on cpu-wasm: no typed vehicle controller binding is exposed in the browser package.",
  "destruction.status is BACKEND UNSUPPORTED on native-cuda: Blast is a native SDK with no verified browser gate.",
  "effects.hardwareRayTracing is BACKEND UNSUPPORTED on webgpu: no RTX/DXR backend is implemented or measured; symbol resolution alone is not evidence.",

  // ---- Full Limitations Audit: verification honesty ----------------------
  "A terminal _PASS string found in a driver is a script-defined contract (a KNOWN marker), not proof that the gate executed; only real gate/selftest evidence counts as executed.",
  "No measured GPU frame time, GPU memory or denoise timing is fabricated; unmeasured values remain null in the API inventory.",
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
  "PHYSX_CHEM_DEVICE_BUFFER_ABI_PASS",
  "PHYSX_SURFACE_KINETICS_PASS",
  "PHYSX_M30_GPU_CHEMISTRY_PASS",
  "PHYSX_WEBGPU_CHEMISTRY_PASS",
  "PHYSX_CHEMISTRY_JACOBIAN_PASS",
  "PHYSX_CHEMISTRY_SENSITIVITY_PASS",
  "PHYSX_CHEMISTRY_REACTORS_PASS",
  "PHYSX_CHEMISTRY_CHECKPOINT_PASS",
  "PHYSX_CHEMISTRY_ADVERSARIAL_PASS",
  "PHYSX_TCHEM_NATIVE_GPU_PASS",
  "PXW_CHEM_PUBLIC_API_CUDA_PASS",
  "PXW_CHEM_DEVICE_BUFFER_CUDA_PASS",
  "PHYSX_NATIVE_NODE_SDK_PASS",
  "PHYSX_TCHEM_NODE_SDK_PASS",
  "PHYSX_TCHEM_CUDA_NODE_SDK_PASS",
  "PHYSX_TCHEM_TYPES_PACKAGED_PASS",
  "OPERATION_CHEM_CLOSURE_PASS",

  // ---- M31.A / M31 graphics / RESONANCE / M31.B / M32 ----------------------
  // These are script-defined terminal contracts. Their presence here means the
  // literal marker is real and grounded in a driver, NOT that the gate ran.
  "PHYSX_M31_A_APEX_SDK_PASS",
  "PHYSX_NODE_AUTOMATIC_WASM_PASS",
  "PHYSX_WASM_SIMPLE_CONTROLS_PASS",
  "PHYSX_SIMPLE_API_EXTENDED_PARTIAL_PASS",
  "PHYSX_SIMPLE_COMPOUND_PASS",
  "PHYSX_SIMPLE_JOINTS_PASS",
  "PHYSX_SIMPLE_MATERIALS_FILTER_PASS",
  "PHYSX_SIMPLE_API_COMPLETE_PASS",
  "PHYSX_M31_1_RENDERING_INTEGRATION_PASS",
  "PHYSX_M31_2_AUXILIARY_ENGINE_PASS",
  "PHYSX_M31_4_ULTRA_SHOWCASE_PASS",
  "PHYSX_M31_RECONSTRUCTION_PASS",
  "PHYSX_PATH_TRACING_REAL_FRAME_PASS",
  "PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS",
  "PHYSX_GRAPHICS_SURFACE_FRAMES_PASS",
  "PHYSX_OIDN_WEBGPU_FRAME_PASS",
  "PHYSX_VOLUMETRIC_CLOUDS_PASS",
  "PHYSX_ATMOSPHERIC_TRANSPORT_PASS",
  "PHYSX_ATMOSPHERE_NUMERICAL_CONTROL_PASS",
  "PHYSX_CONTACT_SHADOWS_PASS",
  "PHYSX_ULTRA_GRAPHICS_PASS",
  "PHYSX_BLACKLIST_GRAPHICS_PASS",
  "PHYSX_M31_RESONANCE_PASS",
  "PHYSX_ADVANCED_AUDIO_PASS",
  "PHYSX_ACOUSTIC_PROPAGATION_PASS",
  "PHYSX_ASSET_FORMATS_PASS",
  "PHYSX_CHARACTER_ANIMATION_PASS",
  "PHYSX_ANIMATION_IK_RETARGET_PASS",
  "M31_B_ADAPTIVE_POLICY_SELFTEST_PASS",
  "M31_B_MESHOPT_LOSSLESS_SELFTEST_PASS",
  "M31_B_DEADLINE_SCHEDULING_SELFTEST_PASS",
  "M31_B_BOUNDED_UPLOAD_SELFTEST_PASS",
  "M31_B_RUNTIME_RESTART_CACHE_PASS",
  "M31_B_DEFERRED_FLUID_REGRESSION_PASS",
  "RUNTIME_CACHE_RESTART_PASS",
  "PHYSX_M32_LOSSLESS_DELIVERY_PASS",
  "PHYSX_M32_PROGRESSIVE_STREAMING_PASS",
  "PHYSX_M32_BROWSER_DELIVERY_PASS",
  "PHYSX_M32_BROWSER_DELIVERY_COMPARISON_PASS",
  "M32_2_WEBGPU_PROFILE_PASS",
  "M32_2_WEBGPU_EQUIVALENCE_PASS",
  "M32_2_CORRECTNESS_PASS",
  "M32_2_RESTORED_HANDLE_OWNERSHIP_PASS",
  "M32_2_WEBGPU_HANDLE_CONTRACT_PASS",
  "M32_3_IDB_CACHE_PASS",
  "M32_3_PLAY_INTEGRATION_PASS",
  "M32_LINUX_NATIVE_CPU_PASS",
  "M32_LINUX_PACKAGE_PASS",
  "M32_LINUX_WASM_BUILD_PASS",
]);
