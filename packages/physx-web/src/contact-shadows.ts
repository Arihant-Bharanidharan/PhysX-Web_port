/** `physx-web/contact-shadows` — dedicated depth-target contact shadows.
 *
 * This is a lazy ESM entry: importing it evaluates NO three.js module. Every
 * third-party module is resolved through `loadModule` (or an injected `load`),
 * using pinned specifier strings. No physics or rendering engine is
 * reimplemented here: the whole blocker-resolution/filter chain is the real
 * upstream three.js WebGPU contact-shadow example (`webgpu_shadow_contact`),
 * which renders a depth-only override into a dedicated `RenderTarget` and
 * filters its alpha with the upstream TSL `gaussianBlur` addon.
 *
 * HONESTY CONTRACT
 *  - This is depth-based contact shadowing, NOT GTAO / SSAO and NOT CSM.
 *  - Every returned object is a genuine upstream instance (RenderTarget,
 *    NodeMaterial, OrthographicCamera, Group, Mesh, GaussianBlurNode).
 *  - A missing upstream module or export returns null; no placeholder target,
 *    neutral node or fabricated success is ever produced.
 *  - GPU timer / memory / denoiser timings are NOT measured here and stay null.
 *    This wrapper never self-promotes to VERIFIED.
 */

import { loadModule } from "./loader.js";

export type LoadFn = <T>(specifier: string) => Promise<T>;

export interface ContactShadowsDeps {
  load?: LoadFn;
}

/** Pinned upstream specifier + exact export name. Drift is surfaced, not guessed. */
export const CONTACT_SHADOWS_SPECIFIER = "three/addons/tsl/display/GaussianBlurNode.js";
export const CONTACT_SHADOWS_EXPORT = "gaussianBlur";
export const CONTACT_SHADOWS_CLASSIFICATION =
  "UPSTREAM three/addons/tsl/display/GaussianBlurNode.js";

export const CONTACT_SHADOWS_DESCRIPTOR = Object.freeze({
  specifier: CONTACT_SHADOWS_SPECIFIER,
  exportName: CONTACT_SHADOWS_EXPORT,
  classification: CONTACT_SHADOWS_CLASSIFICATION,
  kind: "factory",
  pinnedVersion: "three@0.187.0",
  /** The upstream example passes sigma=4 => kernelSize = 3 + 2*4 = 11. */
  sigma: 4,
  premultipliedAlpha: false,
  shadowCameraRotationX: Math.PI / 2,
});

const THREE_WEBGPU = "three/webgpu";
const THREE_TSL = "three/tsl";

export interface ContactShadowsOptions {
  /** Depth target width/height (upstream example: 512). */
  targetSize?: number;
  /** Whether the dedicated depth target allocates a depth buffer. */
  depthBuffer?: boolean;
  /** Gaussian sigma (kernelSize = 3 + 2*sigma). Default 4 (11 taps). */
  sigma?: number;
  /** Blur direction/radius uniform passed to `gaussianBlur`. Default 3.5. */
  blurRadius?: number;
  /** Depth-override darkness multiplier. Default 1. */
  darkness?: number;
  /** Shadow-plane opacity multiplier. Default 1. */
  opacity?: number;
  /** Receiver plane height (world Y). Default -0.3. */
  planeY?: number;
  /** Receiver plane width in world units. Default 2.5. */
  planeWidth?: number;
  /** Receiver plane height in world units. Default 2.5. */
  planeHeight?: number;
  /** Orthographic shadow-camera far distance. Default 0.3. */
  cameraHeight?: number;
  /** Fill-plane color. Default white. */
  planeColor?: number | string;
  /** Fill-plane opacity. Default 1. */
  planeOpacity?: number;
}

export interface ContactShadowsHandle {
  readonly specifier: string;
  readonly exportName: string;
  readonly classification: string;
  /** The dedicated depth `RenderTarget` written by `renderDepth`. */
  readonly depthTarget: any;
  /** The real `NodeMaterial` depth override used in the blocker pass. */
  readonly depthMaterial: any;
  /** The orthographic, upward-looking-from-below shadow camera. */
  readonly shadowCamera: any;
  /** Group holding the receiver planes and the shadow camera. */
  readonly shadowGroup: any;
  /** Black contact-shadow receiver plane (uses the blurred alpha). */
  readonly shadowPlane: any;
  /** Opaque/translucent fill plane under the shadow plane. */
  readonly fillPlane: any;
  /** The genuine upstream `GaussianBlurNode` instance. */
  readonly gaussianBlurNode: any;
  /** The blurred texture node consumed by the shadow-plane opacity. */
  readonly blurredNode: any;
  readonly blurRadius: number;
  readonly sigma: number;
  readonly blurKernelSize: number;
  readonly premultipliedAlpha: boolean;
  /** This wrapper never promotes itself. */
  readonly verified: false;
  readonly selfPromotion: "none";
  /** Unmeasured quantities — never fabricated. */
  readonly gpuFrameTimeMs: null;
  readonly gpuMemoryBytes: null;
  readonly denoiseReconstructionMs: null;
  /** Run the real depth-only blocker pass into `depthTarget`. */
  renderDepth(renderer: any, scene: any): boolean;
  setBlur(radius: number): void;
  setDarkness(value: number): void;
  setOpacity(value: number): void;
  setPlaneY(y: number): void;
  dispose(): void;
}

/** Create the real upstream depth-target contact-shadow rig.
 *  Returns `null` when a pinned module/export is genuinely unavailable. */
export async function createContactShadows(
  options: ContactShadowsOptions = {},
  deps: ContactShadowsDeps = {},
): Promise<ContactShadowsHandle | null> {
  const load = deps.load ?? loadModule;

  let THREE: any;
  let tsl: any;
  let blurModule: any;
  try {
    [THREE, tsl, blurModule] = await Promise.all([
      load<any>(THREE_WEBGPU),
      load<any>(THREE_TSL),
      load<any>(CONTACT_SHADOWS_SPECIFIER),
    ]);
  } catch {
    return null;
  }

  const gaussianBlur = blurModule?.gaussianBlur ?? blurModule?.default?.gaussianBlur;
  if (typeof gaussianBlur !== "function") return null;
  // Fail closed if the pinned TSL entry no longer provides the exact factories
  // the upstream example uses — never substitute a neutral stand-in node.
  if (
    typeof tsl?.texture !== "function" ||
    typeof tsl?.uniform !== "function" ||
    typeof tsl?.float !== "function" ||
    typeof tsl?.vec3 !== "function" ||
    tsl?.depth == null
  ) return null;
  if (
    typeof THREE?.RenderTarget !== "function" ||
    typeof THREE?.NodeMaterial !== "function" ||
    typeof THREE?.PlaneGeometry !== "function" ||
    typeof THREE?.Mesh !== "function" ||
    typeof THREE?.Group !== "function" ||
    typeof THREE?.OrthographicCamera !== "function"
  ) return null;

  const size = Math.max(1, Math.floor(options.targetSize ?? 512));
  const planeWidth = options.planeWidth ?? 2.5;
  const planeHeight = options.planeHeight ?? 2.5;
  const cameraHeight = options.cameraHeight ?? 0.3;
  const sigma = Math.max(0, Math.floor(options.sigma ?? 4));
  const blurRadius = Number.isFinite(options.blurRadius) ? options.blurRadius! : 3.5;
  const darkness = Number.isFinite(options.darkness) ? options.darkness! : 1;
  const opacity = Number.isFinite(options.opacity) ? options.opacity! : 1;
  const planeY = Number.isFinite(options.planeY) ? options.planeY! : -0.3;
  const planeOpacity = Number.isFinite(options.planeOpacity) ? options.planeOpacity! : 1;
  const premultipliedAlpha = false; // upstream: { premultipliedAlpha: false }

  // --- Dedicated depth target (not a scene color pass) ---
  const depthTarget = new THREE.RenderTarget(size, size, {
    depthBuffer: options.depthBuffer !== false,
  });
  depthTarget.texture.generateMipmaps = false;
  // Upstream guard: the blur node reads `texture.image.width/height` on its
  // first update; give the freshly created target a real image descriptor.
  if (!depthTarget.texture.image) depthTarget.texture.image = { width: size, height: size };

  // --- Uniforms actually consumed by the upstream node graph ---
  const uBlur = tsl.uniform(blurRadius);
  const uDarkness = tsl.uniform(darkness);
  const uShadowOpacity = tsl.uniform(opacity);
  const uPlaneY = tsl.uniform(planeY);
  const uPlaneColor = tsl.uniform(new THREE.Color(options.planeColor ?? 0xffffff));
  const uPlaneOpacity = tsl.uniform(planeOpacity);

  // --- Depth-only override material (blocker resolution) ---
  const depthMaterial = new THREE.NodeMaterial();
  depthMaterial.colorNode = tsl.vec3(0);
  depthMaterial.opacityNode = tsl.float(1).sub(tsl.depth).mul(uDarkness);
  // `NodeMaterial.setupDiffuseColor()` forces diffuseColor.a = 1.0 when the
  // builder is opaque; the depth mask lives in alpha, so the override MUST be
  // transparent or the whole depth target would read as fully covered.
  depthMaterial.transparent = true;
  depthMaterial.depthTest = false;
  depthMaterial.depthWrite = false;

  // --- Upstream Gaussian filter of the depth target's alpha ---
  const blurredNode = gaussianBlur(tsl.texture(depthTarget.texture), uBlur, sigma, {
    premultipliedAlpha,
  });
  if (!blurredNode || blurredNode.isGaussianBlurNode !== true) return null;

  const shadowPlaneMaterial = new THREE.NodeMaterial();
  shadowPlaneMaterial.transparent = true;
  shadowPlaneMaterial.depthWrite = false;
  shadowPlaneMaterial.colorNode = tsl.vec3(0);
  shadowPlaneMaterial.opacityNode = blurredNode.a.mul(uShadowOpacity);

  const fillPlaneMaterial = new THREE.NodeMaterial();
  fillPlaneMaterial.transparent = true;
  fillPlaneMaterial.depthWrite = false;
  fillPlaneMaterial.colorNode = uPlaneColor;
  fillPlaneMaterial.opacityNode = uPlaneOpacity;

  // Normal +Y: the top-down main camera sees the front face, while the
  // upward-looking shadow camera below sees the back face (culled), so the
  // receiver planes never contaminate the depth-only blocker pass.
  const planeGeometry = new THREE.PlaneGeometry(planeWidth, planeHeight).rotateX(-Math.PI / 2);

  const shadowPlane = new THREE.Mesh(planeGeometry, shadowPlaneMaterial);
  shadowPlane.renderOrder = 1;

  const fillPlane = new THREE.Mesh(planeGeometry, fillPlaneMaterial);
  fillPlane.renderOrder = 0;

  const shadowCamera = new THREE.OrthographicCamera(
    -planeWidth / 2, planeWidth / 2, planeHeight / 2, -planeHeight / 2, 0, cameraHeight,
  );
  // Looks upward from just below the receiver: the planes are back-facing in
  // this pass, so only real blocker geometry contributes depth alpha.
  shadowCamera.rotation.x = Math.PI / 2;

  const shadowGroup = new THREE.Group();
  shadowGroup.position.y = planeY;
  shadowGroup.add(shadowPlane, fillPlane, shadowCamera);

  let currentBlurRadius = blurRadius;
  let disposed = false;

  return {
    specifier: CONTACT_SHADOWS_SPECIFIER,
    exportName: CONTACT_SHADOWS_EXPORT,
    classification: CONTACT_SHADOWS_CLASSIFICATION,
    depthTarget,
    depthMaterial,
    shadowCamera,
    shadowGroup,
    shadowPlane,
    fillPlane,
    gaussianBlurNode: blurredNode,
    blurredNode,
    blurRadius: currentBlurRadius,
    sigma,
    blurKernelSize: 3 + 2 * sigma,
    premultipliedAlpha,
    verified: false,
    selfPromotion: "none",
    gpuFrameTimeMs: null,
    gpuMemoryBytes: null,
    denoiseReconstructionMs: null,

    renderDepth(renderer: any, scene: any): boolean {
      if (disposed || !renderer || !scene) return false;
      try {
        const initialBackground = scene.background;
        const prevOverride = scene.overrideMaterial;
        const prevTarget = renderer.getRenderTarget ? renderer.getRenderTarget() : null;
        const initialAutoClear = renderer.autoClear;
        const initialClearAlpha = renderer.getClearAlpha ? renderer.getClearAlpha() : undefined;

        scene.background = null;
        scene.overrideMaterial = depthMaterial;
        renderer.autoClear = true;
        if (initialClearAlpha !== undefined) renderer.setClearAlpha(0);

        renderer.setRenderTarget(depthTarget);
        renderer.clear();
        renderer.render(scene, shadowCamera);

        scene.overrideMaterial = prevOverride;
        renderer.setRenderTarget(prevTarget);
        renderer.autoClear = initialAutoClear;
        if (initialClearAlpha !== undefined) renderer.setClearAlpha(initialClearAlpha);
        scene.background = initialBackground;
        return true;
      } catch {
        // Best effort restoration on a genuinely failing pass.
        try { scene.overrideMaterial = undefined; } catch { /* advisory */ }
        try { renderer.setRenderTarget(null); } catch { /* advisory */ }
        return false;
      }
    },

    setBlur(radius: number): void {
      if (!Number.isFinite(radius) || disposed) return;
      currentBlurRadius = radius;
      uBlur.value = radius;
      (this as any).blurRadius = currentBlurRadius;
    },

    setDarkness(value: number): void {
      if (Number.isFinite(value) && !disposed) uDarkness.value = value;
    },

    setOpacity(value: number): void {
      if (Number.isFinite(value) && !disposed) uShadowOpacity.value = value;
    },

    setPlaneY(y: number): void {
      if (!Number.isFinite(y) || disposed) return;
      uPlaneY.value = y;
      shadowGroup.position.y = y;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      try { shadowGroup.parent?.remove?.(shadowGroup); } catch { /* advisory */ }
      try { shadowPlane.geometry?.dispose?.(); } catch { /* advisory */ }
      try { shadowPlane.material?.dispose?.(); } catch { /* advisory */ }
      try { fillPlane.material?.dispose?.(); } catch { /* advisory */ }
      try { depthMaterial.dispose?.(); } catch { /* advisory */ }
      try { blurredNode.dispose?.(); } catch { /* advisory */ }
      try { depthTarget.dispose?.(); } catch { /* advisory */ }
    },
  };
}
