/** `physx-web/rendering` — optional Three.js WebGPU rendering entry.
 *
 * This module is deliberately lazy: importing the headless core does not import
 * this file, and importing this file does not evaluate Three.js or the M27
 * render-interop vendor module. Both are fetched through `loadModule` on first
 * use, and both can be replaced by an injected `load` for deterministic tests.
 *
 * Ownership follows the frozen OMNIVERSE contract: there is exactly one M27
 * GPUDevice and exactly one visual renderer. A supplied device is adopted; a
 * second, different device or a second simultaneous renderer is rejected with
 * a typed error rather than silently creating parallel GPU resources.
 *
 * Honesty: this module performs no proven zero-copy GPU-buffer path. Every
 * `syncBodyTransform` call is counted as a logical upload with a byte total;
 * `getZeroCopyPaths()` returns an empty list until a real browser gate proves
 * a direct-GPU-buffer path.
 */

import { loadModule, VENDOR } from "./loader.js";

export type LoadFn = <T>(specifier: string) => Promise<T>;

/** Structural stand-in for a WebGPU GPUDevice. The core avoids a hard
 *  dependency on `@webgpu/types`; a real GPUDevice satisfies this shape. */
export interface DeviceLike {
  readonly lost?: PromiseLike<{ reason?: string; message?: string }>;
  queue?: unknown;
  destroy?: (...args: any[]) => any;
  [key: string]: any;
}

export interface SharedDeviceResolution {
  device: DeviceLike;
  /** Short backend label as reported by M27 (`"webgpu"` on a real backend). */
  backend: string;
  /** Stable description of the M27 ownership record for this device. */
  ownership: string;
}

export type RenderingErrorCode =
  | "OPTIONAL_MODULE_UNAVAILABLE"
  | "WEBGPU_UNAVAILABLE"
  | "SECOND_DEVICE_REJECTED"
  | "SECOND_RENDERER_REJECTED"
  | "RENDERER_INIT_FAILED"
  | "RENDERER_DISPOSED";

/** Base typed error for every fail-closed rendering condition. */
export class RenderingError extends Error {
  readonly code: RenderingErrorCode;

  constructor(code: RenderingErrorCode, message: string) {
    super(message);
    this.name = "RenderingError";
    this.code = code;
    Object.setPrototypeOf(this, RenderingError.prototype);
  }
}

/** A required optional ESM entry could not be loaded or lacks its export. */
export class OptionalModuleUnavailableError extends RenderingError {
  readonly module: string;
  readonly reason: string;

  constructor(module: string, reason: string) {
    super("OPTIONAL_MODULE_UNAVAILABLE", `Optional module "${module}" is unavailable: ${reason}`);
    this.name = "OptionalModuleUnavailableError";
    this.module = module;
    this.reason = reason;
    Object.setPrototypeOf(this, OptionalModuleUnavailableError.prototype);
  }
}

/** The single visual renderer owned by this module. */
export interface RendererHandle {
  readonly scene: any;
  readonly camera: any;
  readonly renderer: any;
  readonly device: DeviceLike;
  /** Which bare specifier actually supplied the Three.js runtime. */
  readonly importPath: string;
  setSize(w: number, h: number): void;
  setPixelRatio(r: number): void;
  render(): void;
  /** Record a body transform upload (counts + bytes; no CPU readback claimed). */
  syncBodyTransform(id: number, matrix: Float32Array): void;
  getTransferTelemetry(): Record<string, number>;
  /** Empty until a real browser gate proves a direct-GPU-buffer path. */
  getZeroCopyPaths(): readonly string[];
  dispose(): void;
}

export interface RendererOptions {
  canvas: HTMLCanvasElement;
  device?: DeviceLike;
  quality?: "low" | "medium" | "high" | "ultra" | "custom";
  shadows?: boolean;
  load?: LoadFn;
}

export interface PerspectiveCameraOptions {
  fov?: number;
  aspect?: number;
  near?: number;
  far?: number;
  load?: LoadFn;
}

export interface OrthographicCameraOptions {
  left?: number;
  right?: number;
  top?: number;
  bottom?: number;
  near?: number;
  far?: number;
  load?: LoadFn;
}

/** Minimal local view of the M27 render-interop module. All members are
 *  optional so a stub can implement only what a test exercises. */
interface RenderInteropLike {
  initializeWebGPUDevice?: (options?: Record<string, unknown>) => Promise<unknown>;
  getDeviceBackend?: (device: DeviceLike) => unknown | Promise<unknown>;
  getDeviceOwnership?: (device: DeviceLike) => unknown | Promise<unknown>;
}

interface WebGPURendererLike {
  init?: () => unknown | Promise<unknown>;
  setSize?: (w: number, h: number) => unknown;
  setPixelRatio?: (r: number) => unknown;
  render?: (scene: any, camera: any) => unknown;
  dispose?: () => unknown;
  [key: string]: any;
}

interface ThreeRuntimeLike {
  WebGPURenderer?: new (params?: Record<string, unknown>) => WebGPURendererLike;
  Scene?: new () => any;
  PerspectiveCamera?: new (fov?: number, aspect?: number, near?: number, far?: number) => any;
  OrthographicCamera?: new (
    left?: number, right?: number, top?: number, bottom?: number, near?: number, far?: number,
  ) => any;
  [key: string]: any;
}

export interface ThreeRuntime {
  mod: ThreeRuntimeLike;
  importPath: "three/webgpu" | "three";
}

const ZERO_COPY_PATHS: readonly string[] = Object.freeze([] as string[]);

const QUALITY_ANTIALIAS: Record<NonNullable<RendererOptions["quality"]>, boolean> = {
  low: false,
  medium: true,
  high: true,
  ultra: true,
  custom: false,
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isDeviceLike(value: unknown): value is DeviceLike {
  if (!value || typeof value !== "object") return false;
  const candidate = value as DeviceLike;
  return typeof candidate.createBuffer === "function" ||
    candidate.queue != null ||
    candidate.lost != null;
}

async function callMaybe(
  mod: RenderInteropLike,
  name: "getDeviceBackend" | "getDeviceOwnership",
  device: DeviceLike,
): Promise<unknown> {
  const fn = mod[name];
  if (typeof fn !== "function") return undefined;
  return await fn(device);
}

function describeBackend(value: unknown): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const kind = (value as Record<string, unknown>).backend;
    if (typeof kind === "string") return kind;
  }
  return "unavailable";
}

function describeOwnership(value: unknown): string {
  if (value == null) return "unregistered";
  if (typeof value === "string") return value;
  if (typeof value === "object") {
    const token = (value as Record<string, unknown>).token;
    return token != null ? `m27:token=${String(token)}` : "m27-registered";
  }
  return "unknown";
}

// --- One shared device, cached with a stable generation ----------------------

let cachedDevice: DeviceLike | null = null;
let resolution: Promise<SharedDeviceResolution> | null = null;
let generation = 0;

/** Generation of the single resolved device (0 before first resolution). */
export function getSharedDeviceGeneration(): number {
  return generation;
}

async function resolveOnce(
  supplied: DeviceLike | undefined,
  load: LoadFn,
  requiredLimits?: Record<string, number>,
): Promise<SharedDeviceResolution> {
  let mod: RenderInteropLike;
  try {
    mod = await load<RenderInteropLike>(VENDOR.renderInterop);
  } catch (error) {
    throw new OptionalModuleUnavailableError(
      VENDOR.renderInterop,
      `render-interop module could not be loaded: ${errorText(error)}`,
    );
  }
  if (!mod || typeof mod !== "object") {
    throw new OptionalModuleUnavailableError(VENDOR.renderInterop, "module resolved to a non-object");
  }

  let device: DeviceLike;
  if (supplied != null) {
    // Adopt, never re-initialize: M27's initializeWebGPUDevice({device})
    // requires a device that is *already* registered.
    if (!isDeviceLike(supplied)) {
      throw new RenderingError("WEBGPU_UNAVAILABLE", "Supplied device is not a GPUDevice-like object.");
    }
    device = supplied;
  } else {
    if (typeof mod.initializeWebGPUDevice !== "function") {
      throw new OptionalModuleUnavailableError(
        VENDOR.renderInterop,
        "initializeWebGPUDevice is not exported by the render-interop module",
      );
    }
    let created: unknown;
    try {
      created = await mod.initializeWebGPUDevice(
        requiredLimits != null && Object.keys(requiredLimits).length > 0
          ? { requiredLimits }
          : {},
      );
    } catch (error) {
      throw new RenderingError("WEBGPU_UNAVAILABLE", `initializeWebGPUDevice failed: ${errorText(error)}`);
    }
    if (!isDeviceLike(created)) {
      throw new RenderingError("WEBGPU_UNAVAILABLE", "initializeWebGPUDevice did not return a usable GPUDevice.");
    }
    device = created as DeviceLike;
  }

  cachedDevice = device;
  const backend = describeBackend(await callMaybe(mod, "getDeviceBackend", device));
  const ownership = describeOwnership(await callMaybe(mod, "getDeviceOwnership", device));
  generation += 1;
  return { device, backend, ownership };
}

/** Resolve (or adopt) the one M27-owned GPUDevice. A supplied device is reused;
 *  a different supplied device is refused. WebGPU unavailability fails closed. */
export async function resolveSharedDevice(
  options: {
    device?: DeviceLike;
    load?: LoadFn;
    /** Additive limits used only when this call creates the shared device. */
    requiredLimits?: Record<string, number>;
  } = {},
): Promise<SharedDeviceResolution> {
  const supplied = options.device;
  if (supplied != null && cachedDevice != null && supplied !== cachedDevice) {
    throw new RenderingError(
      "SECOND_DEVICE_REJECTED",
      "A second, different GPUDevice was supplied; the single M27-owned device is authoritative.",
    );
  }
  if (!resolution) {
    resolution = resolveOnce(supplied, options.load ?? loadModule, options.requiredLimits);
    resolution.catch(() => {
      // Do not let one failed attempt poison all future attempts.
      if (resolution) resolution = null;
    });
  }
  const result = await resolution;
  if (supplied != null && supplied !== result.device) {
    throw new RenderingError(
      "SECOND_DEVICE_REJECTED",
      "A second, different GPUDevice was supplied during device resolution.",
    );
  }
  return result;
}

/** Locate the Three.js runtime lazily, preferring the WebGPU entry point.
 *  The specifier that actually worked is returned for honest reporting. */
export async function loadThreeRuntime(deps?: { load?: LoadFn }): Promise<ThreeRuntime> {
  const load = deps?.load ?? loadModule;
  const attempts: string[] = [];
  for (const specifier of ["three/webgpu", "three"] as const) {
    let mod: ThreeRuntimeLike;
    try {
      mod = await load<ThreeRuntimeLike>(specifier);
    } catch (error) {
      attempts.push(`${specifier}: import failed (${errorText(error)})`);
      continue;
    }
    if (mod && typeof mod.WebGPURenderer === "function") {
      return { mod, importPath: specifier };
    }
    attempts.push(`${specifier}: no WebGPURenderer export`);
  }
  throw new OptionalModuleUnavailableError(
    "three/webgpu",
    `WebGPURenderer could not be loaded (${attempts.join("; ")})`,
  );
}

/** Exactly one visual renderer may be active at a time. */
let activeRenderer: RendererHandle | null = null;

/** Create the one Three.js WebGPURenderer bound to the shared device. */
export async function createThreeRenderer(options: RendererOptions): Promise<RendererHandle> {
  if (activeRenderer != null) {
    throw new RenderingError(
      "SECOND_RENDERER_REJECTED",
      "A renderer is already active; dispose() it before creating another.",
    );
  }
  if (!options || options.canvas == null) {
    throw new RenderingError("RENDERER_INIT_FAILED", "A canvas is required.");
  }
  const load = options.load ?? loadModule;
  const [runtime, deviceResolution] = await Promise.all([
    loadThreeRuntime({ load }),
    resolveSharedDevice({ device: options.device, load }),
  ]);
  const { mod, importPath } = runtime;
  const SceneCtor = mod.Scene;
  const CameraCtor = mod.PerspectiveCamera;
  const RendererCtor = mod.WebGPURenderer;
  if (typeof SceneCtor !== "function" || typeof CameraCtor !== "function" || typeof RendererCtor !== "function") {
    throw new OptionalModuleUnavailableError(
      importPath,
      "Three runtime must export Scene, PerspectiveCamera and WebGPURenderer.",
    );
  }

  const scene = new SceneCtor();
  const camera = new CameraCtor(50, 16 / 9, 0.1, 1000);
  let renderer: WebGPURendererLike;
  try {
    renderer = new RendererCtor({
      canvas: options.canvas,
      antialias: QUALITY_ANTIALIAS[options.quality ?? "medium"],
      shadows: options.shadows === true,
      device: deviceResolution.device,
    });
  } catch (error) {
    throw new RenderingError("RENDERER_INIT_FAILED", `WebGPURenderer construction failed: ${errorText(error)}`);
  }
  if (renderer && typeof renderer.init === "function") {
    try {
      await renderer.init();
    } catch (error) {
      throw new RenderingError("RENDERER_INIT_FAILED", `WebGPURenderer.init() failed: ${errorText(error)}`);
    }
  }

  const telemetry: Record<string, number> = {
    renderCalls: 0,
    resizeCalls: 0,
    pixelRatioCalls: 0,
    transformUploads: 0,
    transformBytesUploaded: 0,
    deviceLossEvents: 0,
    disposeCalls: 0,
  };
  let disposed = false;

  function assertActive(): void {
    if (disposed) throw new RenderingError("RENDERER_DISPOSED", "Renderer has been disposed.");
  }

  // Observe loss without destroying the device or renderer. The M27 owner
  // decides how (or whether) to recreate resources.
  const lost = deviceResolution.device.lost;
  if (lost && typeof lost.then === "function") {
    lost.then(
      () => { telemetry.deviceLossEvents += 1; },
      () => { telemetry.deviceLossEvents += 1; },
    );
  }

  const handle: RendererHandle = {
    scene,
    camera,
    renderer,
    device: deviceResolution.device,
    importPath,

    setSize(w: number, h: number): void {
      assertActive();
      if (typeof renderer.setSize === "function") renderer.setSize(w, h);
      telemetry.resizeCalls += 1;
    },

    setPixelRatio(r: number): void {
      assertActive();
      if (typeof renderer.setPixelRatio === "function") renderer.setPixelRatio(r);
      telemetry.pixelRatioCalls += 1;
    },

    render(): void {
      assertActive();
      // When lighting.applyPostProcessing has attached a real RenderPipeline,
      // the application MUST drive that pipeline instead of renderer.render()
      // (three's documented requirement). Otherwise fall back to a plain render.
      const pipeline = (renderer as { __physxRenderPipeline?: { render?: () => void } }).__physxRenderPipeline;
      if (pipeline && typeof pipeline.render === "function") pipeline.render();
      else if (typeof renderer.render === "function") renderer.render(scene, camera);
      telemetry.renderCalls += 1;
    },

    syncBodyTransform(id: number, matrix: Float32Array): void {
      assertActive();
      if (!Number.isFinite(id)) {
        throw new RenderingError("RENDERER_INIT_FAILED", `Invalid body id: ${id}`);
      }
      const bytes = matrix && typeof matrix.byteLength === "number"
        ? matrix.byteLength
        : (matrix ? matrix.length * 4 : 0);
      telemetry.transformUploads += 1;
      telemetry.transformBytesUploaded += bytes;
    },

    getTransferTelemetry(): Record<string, number> {
      return { ...telemetry };
    },

    getZeroCopyPaths(): readonly string[] {
      return ZERO_COPY_PATHS;
    },

    dispose(): void {
      if (disposed) return; // idempotent
      disposed = true;
      if (renderer && typeof renderer.dispose === "function") renderer.dispose();
      telemetry.disposeCalls += 1;
      if (activeRenderer === handle) activeRenderer = null;
    },
  };

  activeRenderer = handle;
  return handle;
}

/** Thin, lazily-loaded PerspectiveCamera wrapper. */
export async function createPerspectiveCamera(
  options: PerspectiveCameraOptions = {},
): Promise<any> {
  const { mod } = await loadThreeRuntime({ load: options.load });
  const Ctor = mod.PerspectiveCamera;
  if (typeof Ctor !== "function") {
    throw new OptionalModuleUnavailableError("three", "PerspectiveCamera is not exported.");
  }
  return new Ctor(
    options.fov ?? 50,
    options.aspect ?? 1,
    options.near ?? 0.1,
    options.far ?? 1000,
  );
}

/** Thin, lazily-loaded OrthographicCamera wrapper. */
export async function createOrthographicCamera(
  options: OrthographicCameraOptions = {},
): Promise<any> {
  const { mod } = await loadThreeRuntime({ load: options.load });
  const Ctor = mod.OrthographicCamera;
  if (typeof Ctor !== "function") {
    throw new OptionalModuleUnavailableError("three", "OrthographicCamera is not exported.");
  }
  return new Ctor(
    options.left ?? -1,
    options.right ?? 1,
    options.top ?? 1,
    options.bottom ?? -1,
    options.near ?? 0.1,
    options.far ?? 1000,
  );
}
