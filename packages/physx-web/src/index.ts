/** `physx-web` — SIMPLE entry point.
 *
 * Five-minute API: discover backends, create one session, add bodies, step.
 * Every backend is real (WebGPU / scalar WASM / injected native host); there is
 * no JavaScript physics fallback anywhere in this package.
 *
 * OPERATION GENESIS: `PhysX` is the one unified handle for the complete engine.
 * The original M31 named exports below are preserved unchanged — importing
 * `createPhysics`, `discoverBackends` and friends still works exactly as before.
 */

export { VERSION as version } from "./version.js";
export { discoverBackends } from "./discovery.js";
export { getCapabilities } from "./capabilities.js";
export { BackendUnavailableError, CapabilityError, StaleHandleError } from "./errors.js";
export { createPhysics } from "./session.js";
export { PhysX } from "./sdk.js";
export type { PhysXSDK } from "./sdk.js";
export type * from "./types.js";
