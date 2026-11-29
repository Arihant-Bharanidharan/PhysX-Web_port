/** `physx-web/advanced` — the complete verified surface without private
 *  imports. Every heavy vendor module is loaded on first use via dynamic
 *  `import()`; the SIMPLE entry and browser bundles that never touch advanced
 *  features do not evaluate these modules. */

export * from "./index.js";

import { loadModule, VENDOR } from "./loader.js";
import type { RenderInteropModule } from "./loader.js";

type AnyRecord = Record<string, any>;

/** Resolve the one M27-registered device/backend for advanced subsystems.
 *  A raw, unregistered GPUDevice is rejected by m27 — never silently switched. */
async function resolveDeviceAndBackend(options: AnyRecord = {}): Promise<{ device: any; backend: any }> {
  const m27 = await loadModule<RenderInteropModule>(VENDOR.renderInterop);
  const device = options.device != null
    ? await m27.initializeWebGPUDevice({ device: options.device })
    : await m27.initializeWebGPUDevice({});
  return { device, backend: m27.getDeviceBackend(device) };
}

function rest(options: AnyRecord = {}): AnyRecord {
  const copy: AnyRecord = { ...options };
  delete copy.device;
  delete copy.backend;
  return copy;
}

export async function requestWebGPUBackend(options: AnyRecord = {}): Promise<any> {
  const module = await loadModule<any>(VENDOR.webgpuBackend);
  return module.requestWebGPUBackend(options);
}

/** Create a real M24/M27 physics scene on a single registered device. */
export async function createAdvancedScene(options: AnyRecord = {}): Promise<any> {
  const m27 = await loadModule<RenderInteropModule>(VENDOR.renderInterop);
  const device = options.device != null
    ? await m27.initializeWebGPUDevice({ device: options.device })
    : await m27.initializeWebGPUDevice({});
  return m27.createPhysicsScene({ device, ...rest(options) });
}

/** Load a versioned M26 recording; version mismatches are rejected by m26. */
export async function loadRecording(bytes: Uint8Array, options: AnyRecord = {}): Promise<any> {
  const module = await loadModule<any>(VENDOR.recorder);
  const backend = options.backend ?? (await resolveDeviceAndBackend(options)).backend;
  return module.m26LoadRecording(backend, bytes, rest(options));
}

export async function createStreamingWorld(options: AnyRecord = {}): Promise<any> {
  const module = await loadModule<any>(VENDOR.streamingWorld);
  const backend = options.backend ?? (await resolveDeviceAndBackend(options)).backend;
  return module.m29CreateStreamingWorld(backend, rest(options));
}

export async function createSparseFluidWorld(options: AnyRecord = {}): Promise<any> {
  const module = await loadModule<any>(VENDOR.sparseFluid);
  const { device } = await resolveDeviceAndBackend(options);
  return module.m30CreateSparseWorld(device, rest(options));
}

/** Zero-copy M27 renderer interop. All methods are lazy and fail closed for
 *  foreign/unregistered devices; `path: "copy"` remains explicitly excluded
 *  from the verified zero-copy claim. */
export const renderInterop = {
  async initializeWebGPUDevice(options: AnyRecord = {}): Promise<any> {
    const module = await loadModule<RenderInteropModule>(VENDOR.renderInterop);
    return module.initializeWebGPUDevice(options);
  },
  async createRenderer(args: { device: any; canvas: any }): Promise<any> {
    const module = await loadModule<RenderInteropModule>(VENDOR.renderInterop);
    return module.createRenderer(args);
  },
  async createRenderInterop(args: {
    device: any; physics: any; renderer: any;
    path?: "direct" | "copy"; materials?: unknown;
  }): Promise<any> {
    const module = await loadModule<RenderInteropModule>(VENDOR.renderInterop);
    return module.createRenderInterop(args);
  },
  async attachSceneToDevice(scene: any, device: any): Promise<any> {
    const module = await loadModule<RenderInteropModule>(VENDOR.renderInterop);
    return module.attachSceneToDevice(scene, device);
  },
  async getDeviceBackend(device: any): Promise<any> {
    const module = await loadModule<RenderInteropModule>(VENDOR.renderInterop);
    return module.getDeviceBackend(device);
  },
  async getDeviceOwnership(device: any): Promise<any> {
    const module = await loadModule<RenderInteropModule>(VENDOR.renderInterop);
    return module.getDeviceOwnership(device);
  },
  async getFormats(): Promise<{
    M27_FORMAT: unknown; M27_NORMALS_STRATEGY: unknown; M27_WGSL_SOURCES: unknown;
  }> {
    const module = await loadModule<any>(VENDOR.renderInterop);
    return {
      M27_FORMAT: module.M27_FORMAT,
      M27_NORMALS_STRATEGY: module.M27_NORMALS_STRATEGY,
      M27_WGSL_SOURCES: module.M27_WGSL_SOURCES,
    };
  },
};

/** Explicit lazy access to every verified subsystem, with full types. */
export const subsystems = {
  recorder: (): Promise<typeof import("./vendor/platform/web/m26_recorder.js")> =>
    loadModule(VENDOR.recorder),
  renderInterop: (): Promise<typeof import("./vendor/platform/web/m27_render_interop.js")> =>
    loadModule(VENDOR.renderInterop),
  kernelEngine: (): Promise<typeof import("./vendor/platform/web/m28_kernel_engine.js")> =>
    loadModule(VENDOR.kernelEngine),
  wgslStructural: (): Promise<typeof import("./vendor/platform/web/m28_wgsl_structural.js")> =>
    loadModule(VENDOR.wgslStructural),
  streamingWorld: (): Promise<typeof import("./vendor/platform/web/m29_streaming_world.js")> =>
    loadModule(VENDOR.streamingWorld),
  networkProvider: (): Promise<typeof import("./vendor/platform/web/m29_network_provider.js")> =>
    loadModule(VENDOR.networkProvider),
  femPartition: (): Promise<typeof import("./vendor/platform/web/m29_fem_partition.js")> =>
    loadModule(VENDOR.femPartition),
  sparseFluid: (): Promise<typeof import("./vendor/platform/web/m30_sparse_fluid.js")> =>
    loadModule(VENDOR.sparseFluid),
  fluidEngine: (): Promise<typeof import("./vendor/platform/web/m30_fluid_engine.js")> =>
    loadModule(VENDOR.fluidEngine),
  numericsReference: (): Promise<typeof import("./vendor/platform/web/m30_numerics_ref.js")> =>
    loadModule(VENDOR.numericsReference),
  broadphaseReference: (): Promise<typeof import("./vendor/platform/web/broadphase_reference.js")> =>
    loadModule(VENDOR.broadphaseReference),
  chemistry: (): Promise<typeof import("./vendor/platform/web/pxw_chemistry.js")> =>
    loadModule(VENDOR.chemistry),
  backend: (): Promise<typeof import("./vendor/platform/web/webgpu_backend.js")> =>
    loadModule(VENDOR.webgpuBackend),
};

/** All versioned format constants from the verified subsystems. */
export async function getFormats(): Promise<Record<string, unknown>> {
  const [recorder, interop, streaming, sparse, fluid] = await Promise.all([
    loadModule<any>(VENDOR.recorder),
    loadModule<any>(VENDOR.renderInterop),
    loadModule<any>(VENDOR.streamingWorld),
    loadModule<any>(VENDOR.sparseFluid),
    loadModule<any>(VENDOR.fluidEngine),
  ]);
  return {
    M26_FORMAT: recorder.M26_FORMAT,
    M27_FORMAT: interop.M27_FORMAT,
    M27_NORMALS_STRATEGY: interop.M27_NORMALS_STRATEGY,
    M27_WGSL_SOURCES: interop.M27_WGSL_SOURCES,
    M29_FORMAT_INFO: streaming.M29_FORMAT_INFO,
    M30S_INFO: sparse.M30S_INFO,
    M30_FORMAT_INFO: fluid.M30_FORMAT_INFO,
  };
}
