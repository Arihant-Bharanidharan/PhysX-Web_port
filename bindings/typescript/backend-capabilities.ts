/** Backend capability report shared by CPU-WASM, native CUDA, and WebGPU providers. */
export type BackendKind = "cpu-wasm" | "native-cuda" | "webgpu";

export interface BackendCapabilities {
  backend: BackendKind;
  available: boolean;
  physicsFeatures: readonly string[];
  /** True only when the WebGPU AABB candidate-pair path has passed M18 validation. */
  supportsWebgpuBroadphase?: boolean;
  /** Experimental standalone sphere/sphere penetration probe; not scene-integrated. */
  supportsWebgpuSphereSpherePenetrationProbe?: boolean;
  /** Exact default-shader classification parity; does not imply custom-filter support. */
  supportsWebgpuDefaultSimulationFilterProbe?: boolean;
  /** Narrow tested geometry set only; output is penetration data, not contact manifolds. */
  supportsWebgpuFilteredPrimitivePenetrationProbe?: boolean;
  /** Sphere/sphere emits one world-space point matched against PxGenerateContacts; not a manifold claim. */
  supportsWebgpuSphereSphereContactPointProbe?: boolean;
  /** Sphere/sphere, sphere/capsule, and exterior sphere/box points only; not complete manifolds. */
  supportsWebgpuPrimitiveContactPointProbe?: boolean;
  computeFeatures: readonly string[];
  limits: Readonly<Record<string, number>>;
  device?: Readonly<Record<string, string>>;
  unavailableReason?: string;
}
