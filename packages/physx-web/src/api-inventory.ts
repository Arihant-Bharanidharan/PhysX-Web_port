/** OPERATION GENESIS — machine-readable API inventory.
 *
 * This file answers two DISTINCT questions and never conflates them:
 *   1. EXPOSURE — is an API reachable on the unified `PhysX` facade, only
 *      through a lazy RAW upstream loader, or as a status marker alone?
 *   2. VERIFICATION — has an actual gate or selftest executed for it?
 *
 * HONESTY RULE: a successful `import()` or constructor call is NOT evidence.
 * Only exact terminal gate markers (kind: "gate") or an executed Node/browser
 * selftest (kind: "selftest") count. `marker` is null for everything else.
 *
 * Seven DISTINCT real-frame gates exist and are never conflated:
 *   1. `PHYSX_PATH_TRACING_REAL_FRAME_PASS` drove the DIRECT upstream
 *      `WebGPUPathTracer` (64x64, 6 samples, ~24.7 s on this host) without the
 *      facade. It stays intact but does NOT promote any public entry.
 *   2. `PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS` drove the SAME production wrapper
 *      through `PhysX.graphics.pathtracing` / `PhysX.pathtracing` in a real
 *      browser (64x64, 6 accumulated render() calls, GPU sample-count readback
 *      min=4, renderTimeMs~11169, presented PNG framebuffer). Only the public
 *      wrapper entries qualified by THAT route are promoted to "VERIFIED
 *      CALLABLE" below.
 *   3. `PHYSX_GRAPHICS_SURFACE_FRAMES_PASS` drove the cinematic TSL passes,
 *      cascaded shadows, reflection probe and lightmap routes in a real browser
 *      frame with genuine pixel readbacks. Only those exact routes are promoted.
 *   4. `PHYSX_OIDN_WEBGPU_FRAME_PASS` drove the OIDN wrapper and the composed
 *      `createPathTracingPipeline` route in real browser frames. Capability,
 *      provenance and RAW entries stay honest. See limitations.
 *   5. `PHYSX_VOLUMETRIC_CLOUDS_PASS` drove the real upstream WebGPU CloudsNode
 *      raymarch (with genuine throwaway warm-up frames, density/sun/cloud-shadow
 *      deltas) through `PhysX.volumetricClouds.create` in a real browser frame.
 *   6. `PHYSX_ATMOSPHERIC_TRANSPORT_PASS` drove the real upstream Bruneton
 *      aerial-perspective RenderPipeline (altitude/sunset/attenuation deltas)
 *      through `PhysX.atmosphericTransport.create` in a real browser frame.
 *   7. `PHYSX_CONTACT_SHADOWS_PASS` drove a dedicated depth RenderTarget +
 *      upstream GaussianBlurNode through `PhysX.contactShadows.create` in a real
 *      browser frame; no GTAO / SSAO / CSM quality is claimed.
 * Gates 5-7 promote ONLY their own production wrapper route. The
 * `RESOLVED_GRAPHICS_FEATURES[].verified` flags stay false by design.
 */

import { VERSION } from "./version.js";
import type {
  ApiExposure, ApiInventory, ApiInventoryEntry, ApiInventoryStats, ApiStatus,
  ApiVerification, BackendKind, UnsupportedRoute,
} from "./types.js";

export const API_STATUSES: readonly ApiStatus[] = Object.freeze([
  "VERIFIED CALLABLE",
  "EXPOSED BUT NOT FULLY QUALIFIED",
  "RAW UPSTREAM ACCESS",
  "EXPERIMENTAL",
  "MISSING BINDING",
  "BACKEND UNSUPPORTED",
  "NOT INTEGRATED",
  "V2 DEFERRED",
] as const);

const gate = (marker: string, evidence: string): ApiVerification =>
  ({ kind: "gate", marker, evidence });
const selftest = (evidence: string): ApiVerification =>
  ({ kind: "selftest", marker: null, evidence });
const none = (evidence: string): ApiVerification =>
  ({ kind: "none", marker: null, evidence });

/** `file#symbol` citations point at production source (not planning docs). */
export const API_INVENTORY_ENTRIES: readonly ApiInventoryEntry[] = Object.freeze([
  // ------------------------------------------------------------ SIMPLE TIER --
  { id: "simple.createWorld", path: "PhysX.simple.createWorld", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/session.ts#createPhysics"),
    limitation: "auto prefers WebGPU then scalar WASM; native requires an injected nativeHost." },
  { id: "simple.addBox", path: "PhysX.simple.addBox", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M19_WASM_SHAPE_SNAPSHOT_PASS", "src/session.ts#createPhysics"),
    limitation: "WebGPU SIMPLE sessions reject addBox with CapabilityError; supported on WASM/native." },
  { id: "simple.addSphere", path: "PhysX.simple.addSphere", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/session.ts#createPhysics"),
    limitation: "Sphere shape is accepted by the WebGPU SIMPLE createBody descriptor." },
  { id: "simple.addGround", path: "PhysX.simple.addGround", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M19_WASM_SHAPE_SNAPSHOT_PASS", "src/session.ts#createPhysics"),
    limitation: "Ground plane is static; mass/motion overrides are ignored." },
  { id: "simple.step", path: "PhysX.simple.step", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/session.ts#createPhysics"),
    limitation: "WebGPU enforces a fixed timestep and rejects an explicit differing dt." },
  { id: "simple.getBodies", path: "PhysX.simple.getBodies", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M19_WASM_SHAPE_SNAPSHOT_PASS", "src/session.ts#createPhysics"),
    limitation: "Returns a snapshot array; handles carry an id and generation." },
  { id: "simple.raycast", path: "PhysX.simple.raycast", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M23_WEBGPU_SCENE_QUERIES_PASS", "src/session.ts#createPhysics"),
    limitation: "Returns the first hit only; batched queries are the ADVANCED surface." },
  { id: "simple.dispose", path: "PhysX.simple.dispose", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/session.ts#createPhysics"),
    limitation: "Releases the session; handles become stale after disposal." },
  { id: "simple.render", path: "PhysX.simple.render", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_M31_4_ULTRA_SHOWCASE_PASS", "examples/m31-4-ultra-showcase/main.js"),
    limitation: "Uses the single registered GPUDevice; a foreign device is rejected by M27." },
  { id: "simple.material", path: "PhysX.simple.material", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_M31_4_ULTRA_SHOWCASE_PASS", "src/materials.ts#createMaterial"),
    limitation: "Seven PBR presets are applied settings; they never mutate physics or chemistry." },
  { id: "simple.lighting", path: "PhysX.simple.lighting", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_M31_4_ULTRA_SHOWCASE_PASS", "src/lighting.ts#configureLighting"),
    limitation: "Named lighting presets only; no claim of physically measured light transport." },
  { id: "simple.graphics", path: "PhysX.simple.graphics", namespace: "simple",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_M31_4_ULTRA_SHOWCASE_PASS", "src/graphics-presets.ts#resolveGraphicsPreset"),
    limitation: "Exposes applied preset keys and UNSUPPORTED_FEATURES; visual quality only." },

  // --------------------------------------------------------------- PHYSICS --
  { id: "physics.create", path: "PhysX.physics.create", namespace: "physics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/session.ts#createPhysics"),
    limitation: "One real backend per session; never silently falls back." },
  { id: "physics.discoverBackends", path: "PhysX.physics.discoverBackends", namespace: "physics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/discovery.ts#discoverBackends"),
    limitation: "Native is always reported unavailable until a nativeHost is injected." },
  { id: "physics.selectBackend", path: "PhysX.physics.selectBackend", namespace: "physics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/discovery.ts#selectBackend"),
    limitation: "Explicit selections fail closed when the backend is unavailable." },
  { id: "physics.getCapabilities", path: "PhysX.physics.getCapabilities", namespace: "physics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/verify-package.mjs"),
    limitation: "Returns the v1 capability inventory; withheld chemistry bits stay withheld." },
  { id: "physics.requestBackend", path: "PhysX.physics.requestBackend", namespace: "physics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/sdk.ts#requestWebGPUBackend"),
    limitation: "Returns the real backend identity, never a raw native pointer." },
  { id: "physics.createAdvancedScene", path: "PhysX.physics.createAdvancedScene", namespace: "physics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M27_RENDER_INTEROP_PASS", "src/sdk.ts#createAdvancedScene"),
    limitation: "Requires the M27-registered GPUDevice; foreign devices fail closed." },
  { id: "physics.errors", path: "PhysX.physics.errors", namespace: "physics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/verify-package.mjs"),
    limitation: "Typed error classes only; no error carries a native pointer." },

  // ----------------------------------------------------------------- RIGID --
  { id: "rigid.addBox", path: "PhysX.rigid.addBox", namespace: "rigid",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M19_WASM_SHAPE_SNAPSHOT_PASS", "src/sdk.ts#PhysX.rigid"),
    limitation: "WebGPU SIMPLE sessions reject addBox; use WASM/native or RAW upstream." },
  { id: "rigid.addSphere", path: "PhysX.rigid.addSphere", namespace: "rigid",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/sdk.ts#PhysX.rigid"),
    limitation: "Sphere descriptor is accepted by the WebGPU backend." },
  { id: "rigid.addCapsule", path: "PhysX.rigid.addCapsule", namespace: "rigid",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M19_WASM_SHAPE_SNAPSHOT_PASS", "src/sdk.ts#PhysX.rigid"),
    limitation: "WebGPU SIMPLE sessions reject addCapsule; supported on WASM/native." },
  { id: "rigid.addGround", path: "PhysX.rigid.addGround", namespace: "rigid",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M19_WASM_SHAPE_SNAPSHOT_PASS", "src/sdk.ts#PhysX.rigid"),
    limitation: "Static ground plane only." },
  { id: "rigid.remove", path: "PhysX.rigid.remove", namespace: "rigid",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/sdk.ts#PhysX.rigid"),
    limitation: "Stale/generation-mismatched handles are rejected." },
  { id: "rigid.setVelocity", path: "PhysX.rigid.setVelocity", namespace: "rigid",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M19_WASM_SHAPE_SNAPSHOT_PASS", "src/sdk.ts#PhysX.rigid"),
    limitation: "WebGPU SIMPLE sessions reject velocity writes; use RAW upstream there." },
  { id: "rigid.getBodies", path: "PhysX.rigid.getBodies", namespace: "rigid",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M19_WASM_SHAPE_SNAPSHOT_PASS", "src/sdk.ts#PhysX.rigid"),
    limitation: "Snapshot values, no live references into the solver." },
  { id: "rigid.step", path: "PhysX.rigid.step", namespace: "rigid",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M20_WEBGPU_CONSTRAINT_SOLVER_PASS", "src/sdk.ts#PhysX.rigid"),
    limitation: "WebGPU enforces a fixed timestep." },

  // ------------------------------------------------------------- COLLISION --
  { id: "collision.raycast", path: "PhysX.collision.raycast", namespace: "collision",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M23_WEBGPU_SCENE_QUERIES_PASS", "src/sdk.ts#PhysX.collision"),
    limitation: "First-hit query; batched sweep/overlap is the ADVANCED/RAW surface." },
  { id: "collision.broadphaseReference", path: "PhysX.collision.broadphaseReference", namespace: "collision",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/sdk.ts#rawModules.broadphaseReference"),
    limitation: "Upstream reference only; not a production broadphase gate." },

  // ------------------------------------------------- JOINTS / VEHICLES ETC --
  { id: "joints.backend", path: "PhysX.joints.backend", namespace: "joints",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/sdk.ts#PhysX.joints"),
    limitation: "Loads the upstream backend module; no typed joint constructor is bound." },
  { id: "joints.status", path: "PhysX.joints.status", namespace: "joints",
    status: "MISSING BINDING", exposure: "STATUS ONLY",
    verification: none("src/sdk.ts#PhysX.joints.status"),
    limitation: "Upstream joint construction exists in the real backend, but no safe browser binding is exposed." },
  { id: "vehicles.backend", path: "PhysX.vehicles.backend", namespace: "vehicles",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/sdk.ts#PhysX.vehicles"),
    limitation: "Raw backend module only." },
  { id: "vehicles.status", path: "PhysX.vehicles.status", namespace: "vehicles",
    status: "MISSING BINDING", exposure: "STATUS ONLY",
    verification: none("src/sdk.ts#PhysX.vehicles.status"),
    limitation: "No typed vehicle controller binding is exposed in the browser package." },
  { id: "characters.navigation", path: "PhysX.characters.navigation", namespace: "characters",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-2-geometry-nav-selftest.mjs"),
    limitation: "Character navigation is reached through the verified Recast navigation module." },

  // -------------------------------------------------------------- PARTICLES --
  { id: "particles.createSparseWorld", path: "PhysX.particles.createSparseWorld", namespace: "particles",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M21_WEBGPU_PARTICLES_PASS", "src/sdk.ts#createSparseFluidWorld"),
    limitation: "GPU compute pipelines only; there is no CPU particle solver." },
  { id: "particles.fluidEngine", path: "PhysX.particles.fluidEngine", namespace: "particles",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/sdk.ts#rawModules.fluidEngine"),
    limitation: "Lazy loader for the upstream fluid engine." },

  // ------------------------------------------------------------ DEFORMABLES --
  { id: "deformables.geometry", path: "PhysX.deformables.geometry", namespace: "deformables",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M22_WEBGPU_FEM_DEFORMABLES_PASS", "src/geometry.ts#createGeometryEngine"),
    limitation: "Vertex readback is for verification, never used by the solver." },
  { id: "deformables.femPartition", path: "PhysX.deformables.femPartition", namespace: "deformables",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M29_DISTRIBUTED_WORLD_PASS", "src/sdk.ts#rawModules.femPartition"),
    limitation: "Partition format v1; the manager does not itself run a distributed solve." },

  // ------------------------------------------------------------ DESTRUCTION --
  { id: "destruction.status", path: "PhysX.destruction.status", namespace: "destruction",
    status: "BACKEND UNSUPPORTED", exposure: "STATUS ONLY",
    verification: none("src/sdk.ts#PhysX.destruction.status"),
    limitation: "Blast is a native SDK; the browser package has no verified destruction gate." },

  // ----------------------------------------------------------------- FLUIDS --
  { id: "fluids.createSparseWorld", path: "PhysX.fluids.createSparseWorld", namespace: "fluids",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M30_NAVIER_STOKES_FLUIDS_PASS", "src/sdk.ts#createSparseFluidWorld"),
    limitation: "Documented low-Mach approximation, not finite-rate chemistry." },
  { id: "fluids.numericsReference", path: "PhysX.fluids.numericsReference", namespace: "fluids",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M30_FLUID_NUMERICS_PASS", "src/sdk.ts#rawModules.numericsReference"),
    limitation: "Reference/test helper only; not a runtime solver." },

  // -------------------------------------------------------------- CHEMISTRY --
  { id: "chemistry.create", path: "PhysX.chemistry.create", namespace: "chemistry",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_WEBGPU_CHEMISTRY_PASS", "src/chemistry.ts#createChemistry"),
    limitation: "BROWSER_GPU mask 0x180f; withheld bits remain withheld on every backend." },
  { id: "chemistry.capabilitiesFor", path: "PhysX.chemistry.capabilitiesFor", namespace: "chemistry",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("OPERATION_CHEM_CLOSURE_PASS", "src/chemistry.ts#capabilitiesFor"),
    limitation: "Masks are backend-specific; CANTERA_ORACLE is Node-only by default." },
  { id: "chemistry.assertCapability", path: "PhysX.chemistry.assertCapability", namespace: "chemistry",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_CHEMISTRY_ADVERSARIAL_PASS", "src/chemistry.ts#assertCapability"),
    limitation: "Negative tests only; never promotes a withheld capability." },
  { id: "chemistry.advanced", path: "PhysX.chemistry.advanced", namespace: "chemistry",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/sdk.ts#rawModules.chemistry"),
    limitation: "Lazy upstream chemistry bridge; caller owns the returned handle." },

  // --------------------------------------------------------------- GRAPHICS --
  { id: "graphics.createRenderer", path: "PhysX.graphics.createRenderer", namespace: "graphics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_M31_1_RENDERING_INTEGRATION_PASS", "src/rendering.ts#createThreeRenderer"),
    limitation: "three.js WebGPURenderer on the single registered device; no second renderer is invented." },
  { id: "graphics.resolveSharedDevice", path: "PhysX.graphics.resolveSharedDevice", namespace: "graphics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M27_RENDER_INTEROP_PASS", "src/rendering.ts#resolveSharedDevice"),
    limitation: "One shared device token (m27:token=1); foreign devices fail closed." },
  { id: "graphics.perspectiveCamera", path: "PhysX.graphics.perspectiveCamera", namespace: "graphics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-1-rendering-selftest.mjs"),
    limitation: "Upstream three.js camera object; caller owns it." },
  { id: "graphics.resolvePreset", path: "PhysX.graphics.resolvePreset", namespace: "graphics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_M31_4_ULTRA_SHOWCASE_PASS", "src/graphics-presets.ts#resolveGraphicsPreset"),
    limitation: "Applied visual settings and an explicit unavailable list; no visual-quality claim about physics." },
  { id: "graphics.resolvedFeatures", path: "PhysX.graphics.resolvedFeatures", namespace: "graphics",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/graphics-presets.ts#RESOLVED_GRAPHICS_FEATURES"),
    limitation: "Provenance registry naming the exact pinned upstream export for each resolved blacklist effect. A pinned descriptor is not a rendered frame; each `verified` flag flips only when a real browser gate drives its route." },
  { id: "graphics.pathtracing", path: "PhysX.graphics.pathtracing", namespace: "graphics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS", "src/sdk.ts#PhysX.graphics.pathtracing"),
    limitation: "Same production wrapper as PhysX.pathtracing, surfaced on the unified graphics namespace. A real rendered frame executed through THIS route under PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS (64x64, 6 accumulated samples, GPU sample-count readback min=4, real render time, presented PNG framebuffer). No real-time claim; unrelated to physics accuracy." },

  // ---------------------------- NEWLY RESOLVED GRAPHICS BLOCKERS (gated) ----
  { id: "volumetricClouds.create", path: "PhysX.volumetricClouds.create", namespace: "volumetricClouds",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_VOLUMETRIC_CLOUDS_PASS", "examples/m31-volumetric-clouds/main.js"),
    limitation: "Real upstream @yong_three/three-clouds@0.1.3 WebGPU CloudsNode driven in a real browser frame under PHYSX_VOLUMETRIC_CLOUDS_PASS (64x64, 7 readbacks, including two genuine throwaway raymarched warm-up frames because upstream CloudsResolveNode reprojects from the previous frame). Measured density signature 111225, sun-illumination delta 86097, cloud-shadow delta 6342 (non-zero, proving the upstream CloudShadowNode self-shadowing path). A finite-resolution, temporally reprojected upstream raymarch (multi-layer 3D noise + STBN jitter + cascaded beer shadow maps), not an analytic or decorative cloud approximation. gpuFrameTimeMs / gpuMemoryBytes / denoiseReconstructionMs stay null; the RESOLVED_GRAPHICS_FEATURES verified flag stays false." },
  { id: "atmosphericTransport.create", path: "PhysX.atmosphericTransport.create", namespace: "atmosphericTransport",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_ATMOSPHERIC_TRANSPORT_PASS", "examples/m31-atmospheric-transport/main.js"),
    limitation: "Real upstream @takram/three-atmosphere@0.19.1 aerialPerspective (Bruneton precomputed 4D scattering LUT + Hillaire higher-order multiple-scattering LUT, rendered via a RenderPipeline) driven in a real browser frame under PHYSX_ATMOSPHERIC_TRANSPORT_PASS (64x64, 5 readbacks). Measured altitude-dependent transport delta 1713723, sunset-coloration delta 16020, distant-object attenuation farHalfChange 122.66 vs nearHalfChange 2. Finite wavelengths 680/550/440 nm, worldToUnit=0.001, minCosLight=cos(120 degrees), camera-to-object STBN raymarch: a finite-LUT numerical model, NOT unrestricted spectral atmospheric transport. Sun direction from upstream getSunDirectionECEF; upstream-caught external STBN fetch failures do not affect the gate. Unmeasured metrics stay null; verified flag stays false." },
  { id: "contactShadows.create", path: "PhysX.contactShadows.create", namespace: "contactShadows",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_CONTACT_SHADOWS_PASS", "examples/m31-contact-shadows/main.js"),
    limitation: "Dedicated depth RenderTarget + upstream three@0.187.0 GaussianBlurNode (gaussianBlur, sigma=4 => kernelSize 11, premultipliedAlpha:false), per the official contact-shadows example, driven in a real browser frame under PHYSX_CONTACT_SHADOWS_PASS (64x64, 5 readbacks). Adding a shadow-casting group changed the framebuffer, a closer blocker darkened pixels, and setBlur(8) caused a further measurable change; the shared GPUDevice was never destroyed. Depth-target contact shadows only: no GTAO, no SSAO, no CSM quality is claimed. Unmeasured metrics stay null; verified flag stays false." },

  // ------------------------------------------------------------- CINEMATIC --
  { id: "cinematic.pass", path: "PhysX.cinematic.pass", namespace: "cinematic",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_GRAPHICS_SURFACE_FRAMES_PASS", "examples/m31-graphics-surface-frames/main.js"),
    limitation: "Real browser frames drove pinned TSL display passes (sepia, rgb-shift and bloom) through this route with genuine pixel readbacks and measured deltas under PHYSX_GRAPHICS_SURFACE_FRAMES_PASS. Missing modules or missing REAL inputs still fail closed. Only the routes actually framed are promoted; the other pinned descriptors and capabilities probing are not rendered-frame evidence. No physically measured post-process or contact-shadow claim." },
  { id: "cinematic.capabilities", path: "PhysX.cinematic.capabilities", namespace: "cinematic",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/cinematic.ts#getCinematicCapabilities"),
    limitation: "Reports which pinned upstream exports resolved; resolution is not a rendered frame." },
  { id: "cinematic.cascadedShadows", path: "PhysX.cinematic.cascadedShadows", namespace: "cinematic",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_GRAPHICS_SURFACE_FRAMES_PASS", "examples/m31-graphics-surface-frames/main.js"),
    limitation: "A real upstream CSM instance with three directional lights and USE_CSM/CSM_CASCADES/CSM_FADE defines was captured in a real browser frame under PHYSX_GRAPHICS_SURFACE_FRAMES_PASS. WebGPURenderer maps PCFSoftShadowMap to PCFShadowMap and the WebGL onBeforeCompile patch is not consumed by WebGPU NodeMaterials, so the frame delta is informational only: no measured soft-shadow or contact-shadow claim." },
  { id: "cinematic.reflectionProbe", path: "PhysX.cinematic.reflectionProbe", namespace: "cinematic",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_GRAPHICS_SURFACE_FRAMES_PASS", "examples/m31-graphics-surface-frames/main.js"),
    limitation: "A real upstream PMREMGenerator baked-scene probe was captured in a real browser frame under PHYSX_GRAPHICS_SURFACE_FRAMES_PASS (measured frame delta). A probe bake contributes to the image; it is not a claim that the probe alone produced the final frame or that light transport was simulated." },
  { id: "cinematic.applyLightmap", path: "PhysX.cinematic.applyLightmap", namespace: "cinematic",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_GRAPHICS_SURFACE_FRAMES_PASS", "examples/m31-graphics-surface-frames/main.js"),
    limitation: "A caller-supplied real lightmap texture was wired into a real MeshStandardNodeMaterial (channel 0, needsUpdate) and read back in a real browser frame under PHYSX_GRAPHICS_SURFACE_FRAMES_PASS (measured frame delta). No light transport is simulated here." },

  // ------------------------------------------------------------------ OIDN --
  { id: "oidn.createDenoiser", path: "PhysX.oidn.createDenoiser", namespace: "oidn",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_OIDN_WEBGPU_FRAME_PASS", "examples/m31-oidn-webgpu-frame/main.js"),
    limitation: "Real upstream OIDNDenoiser (three-gpu-pathtracer/webgpu) with the bundled oidn-webgpu@0.6.1 runtime and vendored .tza weights was driven in a real browser frame under PHYSX_OIDN_WEBGPU_FRAME_PASS: color-only mode completed (progressEvents=1, errorEvents=0, noise ~0.1714 -> ~0.0117, lastDenoiseMs~534, lastCompleteMs~535). Albedo+normal HDR aux guides are supported by the wrapper but were NOT used in that frame (colorOnlyFallbacks=1, auxInputsUsed=0). Missing runtime/weights still fail closed. The working DenoiserPass under PhysX.reconstruction is preserved, not replaced; this OIDN wrapper route uses the same renderer and is distinct from the createPipeline route." },
  { id: "oidn.capabilities", path: "PhysX.oidn.capabilities", namespace: "oidn",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/oidn-denoiser.ts#getOidnCapabilities"),
    limitation: "Reports module/weight availability explicitly; successful import is not denoising evidence." },
  { id: "oidn.raw", path: "PhysX.oidn.raw", namespace: "oidn",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/sdk.ts#rawModules.oidnRuntime"),
    limitation: "Lazy loader for the bundled oidn-webgpu/dist/oidn.js runtime (Node ESM + browser safe); caller owns the returned module." },

  // -------------------------------------------------------------- MATERIALS --
  { id: "materials.create", path: "PhysX.materials.create", namespace: "materials",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_M31_4_ULTRA_SHOWCASE_PASS", "src/materials.ts#createMaterial"),
    limitation: "Real three.js MeshPhysicalMaterial presets; not a physics material." },
  { id: "materials.tsl", path: "PhysX.materials.tsl", namespace: "materials",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/materials.ts#getTslAccess"),
    limitation: "TSL node access is upstream three.js; no custom shader is fabricated here." },

  // --------------------------------------------------------------- LIGHTING --
  { id: "lighting.configure", path: "PhysX.lighting.configure", namespace: "lighting",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_M31_4_ULTRA_SHOWCASE_PASS", "src/lighting.ts#configureLighting"),
    limitation: "Named upstream lighting presets; lighting is visual only." },
  { id: "lighting.postProcessing", path: "PhysX.lighting.postProcessing", namespace: "lighting",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-1-rendering-selftest.mjs"),
    limitation: "Applies upstream post-processing passes; no denoise timing is claimed." },

  // ---------------------------------------------------------------- EFFECTS --
  { id: "effects.water", path: "PhysX.effects.water", namespace: "effects",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/sdk.ts#PhysX.effects.water"),
    limitation: "Built from the verified 'water' PBR preset plus upstream three.js; not a fluid solver." },
  { id: "effects.vegetationInstancing", path: "PhysX.effects.vegetationInstancing", namespace: "effects",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/sdk.ts#PhysX.effects.vegetationInstancing"),
    limitation: "Upstream three.js instancing; not a Nanite-equivalent or virtualized geometry claim." },
  { id: "effects.volumetricFog", path: "PhysX.effects.volumetricFog", namespace: "effects",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/effects.ts#createVolumetricFog"),
    limitation: "Upstream TSL height-fog / godrays only: a decorative participating-media APPROXIMATION, not ray-marched volumetrics or full atmospheric transport. Exposure is not proof of a rendered effect." },
  { id: "effects.atmosphericScattering", path: "PhysX.effects.atmosphericScattering", namespace: "effects",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/effects.ts#createSky"),
    limitation: "Upstream analytic SkyMesh (Preetz/Hosek): a decorative sky APPROXIMATION, not full spectral atmospheric transport. Exposure is not proof of a rendered effect." },
  { id: "effects.decals", path: "PhysX.effects.decals", namespace: "effects",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/effects.ts#createDecal"),
    limitation: "Real projected upstream DecalGeometry meshes; only objects created by the wrapper are removed on disposal. Exposure is not proof of a rendered effect." },
  { id: "effects.createSky", path: "PhysX.effects.createSky", namespace: "effects",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/effects.ts#createSky"),
    limitation: "Lazy upstream SkyMesh wrapper; returns null when the addon is unavailable. No rendered frame is implied by a successful construction." },
  { id: "effects.createFog", path: "PhysX.effects.createFog", namespace: "effects",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/effects.ts#createFog"),
    limitation: "Lazy upstream TSL fog node (linear/density/height); decorative approximation set on scene.fogNode." },
  { id: "effects.createVolumetricFog", path: "PhysX.effects.createVolumetricFog", namespace: "effects",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/effects.ts#createVolumetricFog"),
    limitation: "Lazy TSL height-fog + optional godrays; approximation only, never claiming simulated participating media." },
  { id: "effects.createDecal", path: "PhysX.effects.createDecal", namespace: "effects",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/effects.ts#createDecal"),
    limitation: "Lazy upstream DecalGeometry wrapper; a missing addon returns null rather than a fabricated mesh." },
  { id: "effects.capabilities", path: "PhysX.effects.capabilities", namespace: "effects",
    status: "EXPERIMENTAL", exposure: "PUBLIC FACADE",
    verification: none("src/effects.ts#getEffectsCapabilities"),
    limitation: "Reports which upstream modules resolved; presence is never proof of a rendered effect." },
  { id: "effects.hardwareRayTracing", path: "PhysX.effects.hardwareRayTracing", namespace: "effects",
    status: "BACKEND UNSUPPORTED", exposure: "STATUS ONLY",
    verification: none("src/sdk.ts#PhysX.effects.hardwareRayTracing"),
    limitation: "No hardware ray tracing (RTX/DXR) backend is implemented or measured." },

  // ------------------------------------------------------------ PATHTRACING --
  { id: "pathtracing.create", path: "PhysX.pathtracing.create", namespace: "pathtracing",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS", "src/pathtracing.ts#createPathTracer"),
    limitation: "A real rendered frame executed through THIS wrapper under PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS (64x64, 6 accumulated render() calls, GPU sample-count readback min=4, renderTimeMs~11169, presented PNG framebuffer). The earlier PHYSX_PATH_TRACING_REAL_FRAME_PASS drove upstream directly and does not qualify this route. Import/constructor success never qualifies. The real OIDNDenoiser route is separately qualified under PhysX.oidn with bundled oidn-webgpu@0.6.1 and vendored .tza weights by its own PHYSX_OIDN_WEBGPU_FRAME_PASS, not by this route." },
  { id: "pathtracing.status", path: "PhysX.pathtracing.status", namespace: "pathtracing",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS", "src/pathtracing.ts#getPathTracingStatus"),
    limitation: "The public route that this status describes was qualified by a real frame under PHYSX_PATH_TRACING_PUBLIC_ROUTE_PASS; the runtime probe itself still reports the honest EXPERIMENTAL/BLOCKED status and never self-upgrades. Verification is recorded in this inventory, not fabricated at runtime." },
  { id: "pathtracing.createPipeline", path: "PhysX.pathtracing.createPipeline", namespace: "pathtracing",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_OIDN_WEBGPU_FRAME_PASS", "examples/m31-oidn-webgpu-frame/main.js"),
    limitation: "A real browser frame under PHYSX_OIDN_WEBGPU_FRAME_PASS composed the wrapper tracer with the DenoiserPass from src/reconstruction.ts (NOT the PhysX.oidn wrapper): getModelName() reported rt_ldr_small before denoiseNow() and rt_hdr_small after, sampleCounts min=max=avg=6, renderTimeMs~713, initMs~1467, denoiseMs~621, output [64,64]. Denoising is explicit only (cadence 0 by default); no per-interactive-sample denoise, reconstructionMs, or real-time claim is made." },

  // ---------------------------------------------------------- RECONSTRUCTION --
  { id: "reconstruction.create", path: "PhysX.reconstruction.create", namespace: "reconstruction",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_M31_RECONSTRUCTION_PASS", "src/reconstruction.ts#createReconstruction"),
    limitation: "OIDN/upscale/temporal providers are browser WebGPU modules; no real-time denoise cost is claimed." },
  { id: "reconstruction.capabilities", path: "PhysX.reconstruction.capabilities", namespace: "reconstruction",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_M31_RECONSTRUCTION_PASS", "src/reconstruction.ts#getReconstructionCapabilities"),
    limitation: "Reports provider availability explicitly; missing providers stay missing." },

  // ---------------------------------------------- GEOMETRY / NAV / ANIMATION --
  { id: "geometry.createEngine", path: "PhysX.geometry.createEngine", namespace: "geometry",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-2-geometry-nav-selftest.mjs"),
    limitation: "meshoptimizer/Manifold routes are RAW upstream; the wrapper is verified by selftest." },
  { id: "geometry.buildVisualBVH", path: "PhysX.geometry.buildVisualBVH", namespace: "geometry",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-1-bvh-selftest.mjs"),
    limitation: "Advisory-only visual BVH from three-mesh-bvh; never used by the physics solver." },
  { id: "navigation.create", path: "PhysX.navigation.create", namespace: "navigation",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-2-geometry-nav-selftest.mjs"),
    limitation: "Recast navigation through the installed upstream package." },
  { id: "animation.createController", path: "PhysX.animation.createController", namespace: "animation",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-1-assets-selftest.mjs"),
    limitation: "Clip sampling only; no physics-driven animation synthesis is claimed." },

  // --------------------------------------------------- AUDIO / ASSETS / ETC --
  { id: "audio.createSpatial", path: "PhysX.audio.createSpatial", namespace: "audio",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-2-audio-project-selftest.mjs"),
    limitation: "Uses the real browser Web Audio API; no invented 'physx-web-audio' module." },
  { id: "assets.createManager", path: "PhysX.assets.createManager", namespace: "assets",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-1-assets-selftest.mjs"),
    limitation: "Co-located Draco/Basis decoders; no mandatory CDN." },
  { id: "assets.createProgressiveDelivery", path: "PhysX.assets.createProgressiveDelivery", namespace: "assets",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: gate("M32_3_PLAY_INTEGRATION_PASS", "scripts/m32_3_play_gate.mjs"),
    limitation: "Strict SHA-256, gzip and optional Zstandard canonical-byte delivery with bounded download queue; optional IndexedDB cache is separately exposed. Broad playable streaming qualification remains open." },
  { id: "assets.chooseAdaptiveDelivery", path: "PhysX.assets.chooseAdaptiveDelivery", namespace: "assets",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-b-adaptive-selftest.mjs"),
    limitation: "Estimates eager and progressive work from caller-supplied costs. It does not negotiate encodings or bundle requests; callers must provide available representations." },
  { id: "assets.selectAdaptiveRepresentations", path: "PhysX.assets.selectAdaptiveRepresentations", namespace: "assets",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-b-adaptive-selftest.mjs"),
    limitation: "Selects explicitly supplied lossless URLs while retaining canonical digests; callers must supply matching server representations." },
  { id: "assets.createBoundedTextureUploader", path: "PhysX.assets.createBoundedTextureUploader", namespace: "assets",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: gate("M32_3_PLAY_INTEGRATION_PASS", "scripts/m32_3_play_gate.mjs"),
    limitation: "Serializes RGBA8 upload submissions with per-frame and queued-byte limits; callers own GPU textures and must await submission before publishing them on the same queue." },
  { id: "assets.createIndexedDBAssetCache", path: "PhysX.assets.createIndexedDBAssetCache", namespace: "assets",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: gate("M32_3_IDB_CACHE_PASS", "scripts/m32_3_cache_gate.mjs"),
    limitation: "Optional IndexedDB chunk cache with transactional byte-budget eviction; delivery revalidates SHA-256 on every persistent read." },

  // --------------------------- OPERATION RESONANCE (M31, gate-verified) -------
  // Each entry below was promoted ONLY by its exact terminal marker, emitted by
  // `scripts/m31_resonance_driver.mjs` driving the real production SDK through
  // real browser gates. Dependency presence never promotes an entry, and the
  // raw capability probe stays RAW/none.
  { id: "audio.createMixerBus", path: "PhysX.audio.createMixerBus", namespace: "audio",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_ADVANCED_AUDIO_PASS", "src/audio-buses.ts#createMixerBus"),
    limitation: "Native Web Audio buses only (EQ/compressor/dry-wet convolver send); verified by PHYSX_ADVANCED_AUDIO_PASS." },
  { id: "audio.advancedSpatial", path: "PhysX.audio.advancedSpatial", namespace: "audio",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_ADVANCED_AUDIO_PASS", "src/audio.ts#createSpatialAudio"),
    limitation: "HRTF/cone/distance-model/rate/pooling extensions verified by PHYSX_ADVANCED_AUDIO_PASS; no AudioContext is created implicitly." },
  { id: "acoustics.createPropagator", path: "PhysX.acoustics.createPropagator", namespace: "acoustics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_ACOUSTIC_PROPAGATION_PASS", "src/acoustics.ts#createAcousticPropagator"),
    limitation: "Headless geometry-dependent evaluation + real OfflineAudioContext ConvolverNode render via PHYSX_ACOUSTIC_PROPAGATION_PASS. Approximate/dynamic/baked labels are explicit; no wave-equation solver." },
  { id: "acoustics.materialPresets", path: "PhysX.acoustics.materialPresets", namespace: "acoustics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_ACOUSTIC_PROPAGATION_PASS", "src/acoustics.ts#ACOUSTIC_MATERIAL_PRESETS"),
    limitation: "Documented per-band absorption/scattering/transmission coefficients exercised by PHYSX_ACOUSTIC_PROPAGATION_PASS." },
  { id: "assets.createUniversalManager", path: "PhysX.assets.createUniversalManager", namespace: "assets",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_ASSET_FORMATS_PASS", "src/assets.ts#createUniversalAssetManager"),
    limitation: "Universal loaders/exporters with progress/cancel/refcount/lazy disposal; verified by PHYSX_ASSET_FORMATS_PASS." },
  { id: "assets.exportAsset", path: "PhysX.assets.exportAsset", namespace: "assets",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_ASSET_FORMATS_PASS", "src/assets.ts#exportAsset"),
    limitation: "Real GLB/glTF/OBJ/STL/PLY/USDZ exporters verified by PHYSX_ASSET_FORMATS_PASS." },
  { id: "assets.cookColliders", path: "PhysX.assets.cookColliders", namespace: "assets",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_ASSET_FORMATS_PASS", "src/assets.ts#cookAssetColliders"),
    limitation: "Requires a real caller-supplied PhysX cooker; no collider is fabricated. Fail-closed behaviour covered by PHYSX_ASSET_FORMATS_PASS." },
  { id: "animation.createAdvancedController", path: "PhysX.animation.createAdvancedController", namespace: "animation",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_CHARACTER_ANIMATION_PASS", "src/animation.ts#createAdvancedAnimationController"),
    limitation: "Real CCDIKSolver/XState/SkeletonUtils routes verified by PHYSX_CHARACTER_ANIMATION_PASS; measurable IK error convergence and cross-rig retarget are separately verified by the real PHYSX_ANIMATION_IK_RETARGET_PASS emitted by the same driver (this controller is the single route both gates exercise; there is no separate IK inventory entry)." },
  { id: "characters.createAdvancedController", path: "PhysX.characters.createAdvancedController", namespace: "characters",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("PHYSX_CHARACTER_ANIMATION_PASS", "src/animation.ts#createAdvancedAnimationController"),
    limitation: "ADVANCED character route sharing the single animation controller; physics bodies remain authoritative. Verified by PHYSX_CHARACTER_ANIMATION_PASS." },
  { id: "raw.steamAudio", path: "PhysX.raw.modules.steamAudio", namespace: "raw",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/sdk.ts#rawModules.steamAudio"),
    limitation: "Optional lazy probe of three-steam-audio capability only. Convolution/hybrid reflection is unsupported upstream; dependency presence is never a PASS." },
  { id: "streaming.createWorld", path: "PhysX.streaming.createWorld", namespace: "streaming",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M29_STREAMING_WORLDS_PASS", "src/sdk.ts#createStreamingWorld"),
    limitation: "Region format v1; provider I/O is generation-checked." },
  { id: "streaming.createProgressiveDelivery", path: "PhysX.streaming.createProgressiveDelivery", namespace: "streaming",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: gate("M32_3_PLAY_INTEGRATION_PASS", "scripts/m32_3_play_gate.mjs"),
    limitation: "Alias of assets.createProgressiveDelivery; stages verified bytes before calling an existing region activation method." },
  { id: "streaming.createDeliveryRegionProvider", path: "PhysX.streaming.createDeliveryRegionProvider", namespace: "streaming",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: gate("M32_3_PLAY_INTEGRATION_PASS", "scripts/m32_3_play_gate.mjs"),
    limitation: "M29 provider assembles and verifies canonical region chunks; mutable snapshots are separately held in a bounded in-memory store." },
  { id: "timeline.checkpoint", path: "PhysX.timeline.checkpoint", namespace: "timeline",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M24_WEBGPU_ROLLBACK_PASS", "src/sdk.ts#PhysX.timeline"),
    limitation: "Forward-only rewind without a checkpoint throws CapabilityError." },
  { id: "editor.create", path: "PhysX.editor.create", namespace: "editor",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-2-audio-project-selftest.mjs"),
    limitation: "Versioned editor document; unknown versions are rejected, not upgraded." },
  { id: "kernels.engine", path: "PhysX.kernels.engine", namespace: "kernels",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: gate("M28_USER_WGSL_PHYSICS_PASS", "src/sdk.ts#rawModules.kernelEngine"),
    limitation: "Bounded, structurally validated user kernels; cannot relax core solver invariants." },
  { id: "project.createStore", path: "PhysX.project.createStore", namespace: "project",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-2-audio-project-selftest.mjs"),
    limitation: "Serialization is versioned; no cross-version equivalence claim." },
  { id: "diagnostics.capabilities", path: "PhysX.diagnostics.capabilities", namespace: "diagnostics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/verify-package.mjs"),
    limitation: "Read-only introspection; does not execute physics." },
  { id: "native.createSession", path: "PhysX.native.createSession", namespace: "native",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-native-api-selftest.mjs"),
    limitation: "Requires a caller-injected nativeHost ('native-cuda'); the available gate here is a deterministic protocol test double, not a real native/CUDA host or device frame, so no VERIFIED claim is made." },
  { id: "native.authoring.methods", path: "PhysX.native.authoring.methods", namespace: "native",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-native-api-selftest.mjs"),
    limitation: "Declared authoring method names only; presence is never a PASS and no host is created or queried here." },
  { id: "native.authoring.supported", path: "PhysX.native.authoring.supported", namespace: "native",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-native-api-selftest.mjs"),
    limitation: "Pure presence probe over a caller-supplied host; does not execute physics and does not promote any route to VERIFIED CALLABLE." },
  // OPERATION APEX (M31.A): nested aliases are real callable routes, but they
  // are the SAME frozen functions as their primary paths — never new engines
  // and never a second implementation. They are inventoried as aliases with
  // alias-selftest evidence, not promoted by a sibling's gate marker.
  { id: "physics.rigid", path: "PhysX.physics.rigid", namespace: "physics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of PhysX.rigid; identical frozen route group, no new implementation." },
  { id: "physics.collision", path: "PhysX.physics.collision", namespace: "physics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of PhysX.collision; identical frozen route group, no new implementation." },
  { id: "physics.scene", path: "PhysX.physics.scene", namespace: "physics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the declarative scene routes; identical frozen route group, no scene-manager duplicate." },
  { id: "scene.validate", path: "PhysX.physics.scene.validate", namespace: "physics",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-scene-config-selftest.mjs"),
    limitation: "Pure structural validation; creates no session and executes no physics." },
  { id: "scene.build", path: "PhysX.physics.scene.build", namespace: "physics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-scene-config-selftest.mjs"),
    limitation: "Thin declarative front-end over the single createPhysics session; the gate uses an injected session double, not a real backend frame." },
  { id: "scene.fromConfig", path: "PhysX.physics.scene.fromConfig", namespace: "physics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-scene-config-selftest.mjs"),
    limitation: "Alias of scene.build; the handle map is a view, not a second scene graph." },
  { id: "graphics.rendering", path: "PhysX.graphics.rendering", namespace: "graphics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the existing renderer/device/camera routes; no new rendering implementation." },
  { id: "graphics.lighting", path: "PhysX.graphics.lighting", namespace: "graphics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of PhysX.lighting; identical frozen route group, no new implementation." },
  { id: "graphics.shadows", path: "PhysX.graphics.shadows", namespace: "graphics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of cascaded/contact shadow routes; each route keeps its own honest status." },
  { id: "graphics.atmosphere", path: "PhysX.graphics.atmosphere", namespace: "graphics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of PhysX.atmosphericTransport; no promotion beyond that route's own gate." },
  { id: "graphics.clouds", path: "PhysX.graphics.clouds", namespace: "graphics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of PhysX.volumetricClouds; no promotion beyond that route's own gate." },
  { id: "graphics.cinematic", path: "PhysX.graphics.cinematic", namespace: "graphics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of PhysX.cinematic; no promotion beyond those routes' own gate." },
  { id: "graphics.denoising", path: "PhysX.graphics.denoising", namespace: "graphics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias group over OIDN + reconstruction routes; capability probes stay EXPERIMENTAL." },
  { id: "graphics.reconstruction", path: "PhysX.graphics.reconstruction", namespace: "graphics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of PhysX.reconstruction; no new upscale implementation." },
  { id: "graphics.materials", path: "PhysX.graphics.materials", namespace: "graphics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of PhysX.materials; identical frozen route group, no new implementation." },
  { id: "graphics.presets", path: "PhysX.graphics.presets", namespace: "graphics",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias over the existing graphics preset names/keys/resolvers; hardware probing is advisory." },
  { id: "chemistry.cantera", path: "PhysX.chemistry.cantera", namespace: "chemistry",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the existing Cantera-compatible chemistry routes; no new solver." },
  { id: "animation.skeleton", path: "PhysX.animation.skeleton", namespace: "animation",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the one advanced animation controller; no second animation engine." },
  { id: "animation.ik", path: "PhysX.animation.ik", namespace: "animation",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the one advanced animation controller; no new numerical solver." },
  { id: "animation.retargeting", path: "PhysX.animation.retargeting", namespace: "animation",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the one advanced animation controller; no new retargeting implementation." },
  { id: "animation.stateMachine", path: "PhysX.animation.stateMachine", namespace: "animation",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the one advanced animation controller; no second state machine." },
  { id: "animation.clip", path: "PhysX.animation.clip", namespace: "animation",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the existing clip controller/sampler routes; no new implementation." },
  { id: "audio.spatial", path: "PhysX.audio.spatial", namespace: "audio",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the real spatial audio route; no AudioContext is forced and no new mixer is introduced." },
  { id: "audio.buses", path: "PhysX.audio.buses", namespace: "audio",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the native Web Audio mixer bus route; no replacement mixer." },
  { id: "editor.entities", path: "PhysX.editor.entities", namespace: "editor",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of the existing entity composer route; metadata is advisory, never authoritative physics state." },
  { id: "entities.compose", path: "PhysX.entities.compose", namespace: "editor",
    status: "EXPOSED BUT NOT FULLY QUALIFIED", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/m31-a-facade-aliases-selftest.mjs"),
    limitation: "Alias of PhysX.editor.composeEntity; identical frozen route, no new composition engine." },
  { id: "raw.call", path: "PhysX.raw.call", namespace: "raw",
    status: "RAW UPSTREAM ACCESS", exposure: "RAW LOADER",
    verification: none("src/sdk.ts#callSubsystem"),
    limitation: "Passes arguments through to upstream unchanged; accepts no arbitrary native pointer." },
  { id: "access.tiers", path: "PhysX.access", namespace: "access",
    status: "VERIFIED CALLABLE", exposure: "PUBLIC FACADE",
    verification: selftest("packages/physx-web/scripts/verify-package.mjs"),
    limitation: "SIMPLE/ADVANCED/RAW entry aliases; no separate implementation is hidden here." },
]);

const API_EXPOSURES: readonly ApiExposure[] = Object.freeze([
  "PUBLIC FACADE", "RAW LOADER", "STATUS ONLY",
] as const);

const VERIFICATION_KINDS: readonly ApiVerification["kind"][] = Object.freeze([
  "gate", "selftest", "none",
] as const);

/** Explicit backend classification for each unresolved route. A missing binding
 *  means upstream exists but no safe browser binding is exposed; a backend
 *  unsupported route means no implementation exists on the named backend. */
const UNSUPPORTED_ROUTE_BACKENDS: Readonly<Record<string, BackendKind>> = Object.freeze({
  "joints.status": "cpu-wasm",
  "vehicles.status": "cpu-wasm",
  "destruction.status": "native-cuda",
  "effects.hardwareRayTracing": "webgpu",
});

/** All counts are computed directly from `API_INVENTORY_ENTRIES` so totals can
 *  never drift from the entries they describe. */
export function computeApiInventoryStats(): ApiInventoryStats {
  const byStatus = Object.fromEntries(API_STATUSES.map(s => [s, 0])) as Record<ApiStatus, number>;
  const byExposure = Object.fromEntries(API_EXPOSURES.map(e => [e, 0])) as Record<ApiExposure, number>;
  const byVerification = Object.fromEntries(
    VERIFICATION_KINDS.map(k => [k, 0]),
  ) as Record<ApiVerification["kind"], number>;

  for (const entry of API_INVENTORY_ENTRIES) {
    byStatus[entry.status] += 1;
    byExposure[entry.exposure] += 1;
    byVerification[entry.verification.kind] += 1;
  }
  return { total: API_INVENTORY_ENTRIES.length, byStatus, byExposure, byVerification };
}

/** One record per unresolved route, with its applicable backend and reason.
 *  Derived from the inventory entries; the backend is an explicit classification
 *  because the entry itself records only status + evidence. */
export function collectUnsupportedRoutes(): readonly UnsupportedRoute[] {
  return Object.freeze(
    API_INVENTORY_ENTRIES
      .filter(e => e.status === "MISSING BINDING" || e.status === "BACKEND UNSUPPORTED")
      .map(e => ({
        id: e.id,
        path: e.path,
        namespace: e.namespace,
        status: e.status as "MISSING BINDING" | "BACKEND UNSUPPORTED",
        backend: UNSUPPORTED_ROUTE_BACKENDS[e.id] ?? "none",
        reason: e.limitation,
        evidence: e.verification.evidence,
      })),
  );
}

export function getApiInventory(): ApiInventory {
  return {
    format: "physx-web-api-inventory-v1",
    version: VERSION,
    statuses: API_STATUSES,
    entries: API_INVENTORY_ENTRIES,
    stats: computeApiInventoryStats(),
    unsupportedRoutes: collectUnsupportedRoutes(),
  };
}
