# Limitations

These boundaries are **extended and explicit**. They are drawn from production
source and audited evidence, not from planning documents. A capability not
listed here as supported should be treated as unverified.

## Chemistry

- **Cross-GPU verification is open beyond the recorded device.** Native-GPU
  chemistry evidence is limited to a single NVIDIA MX450 (compute capability
  7.5) with GRI-Mech 3.0 (53 species / 325 reactions, batch `n=12`). No
  cross-GPU result is claimed.
- **No distinct browser WASM-GPU chemistry route exists.** `BROWSER_GPU` and
  `WASM_HOST` (mask `0x180f` each) run the same generated WGSL mechanism; the
  WASM host is the `DETAILED_CPU` compatibility path, not a separate
  GPU-through-WASM solver.
- **`SURFACE_KINETICS` (`0x20`) is unclaimed on every backend**, including
  `CANTERA_ORACLE` (`0x1fdf`). No backend mask contains that bit.
- **The sensitivity partial derivative `ddX` is unvalidated and reported with
  `claimed: false`.** The advanced oracle's Jacobian FD self-check validates
  the analytic T and concentration columns; `ddX` is reported but deliberately
  not claimed.
- **TChem analytic-Jacobian FD self-check has known column behavior.** The P
  column is zero by construction; the T column is convention-sensitive and
  step-size independent; the Y (concentration) columns are FD-exact. Upstream
  `pxwChemJacobian` is bound but unadvertised on the four gas-phase backends,
  so it must not be advertised as a verified Newton/gradient input there.
- **`ReactorNet` is never pickled.** Checkpoint/replay uses serialization-based
  explicit state capture only: phase state + volume + `syncState()` +
  `reinitialize()`. Do not assume a reactor network object itself can be
  persisted.
- **The proposed `0x2000` device-buffer ABI bit is not defined or implemented.**
  This binding marshals host SoA buffers only; do not promote the bit or assume
  device-buffer ownership.
- **`CANTERA_ORACLE` is Node-only by default**, and the Cantera bridge reports
  the kinetics Jacobian as `UNSUPPORTED`; verified Jacobians come from the
  advanced Cantera path, not that bridge.

## Physics and packaging

- **No JavaScript physics fallback.** Advanced features dispatch to WGSL compute
  on a real WebGPU device or to native C++ through the C ABI. Failed
  preconditions report `available: false` with an `unavailableReason` rather
  than a CPU simulation.
- **WebGPU requires a secure context and `navigator.gpu`.** Probe flags and
  capability descriptions are deliberately narrow; they do not imply broad
  custom-filter or full-manifold support.
- **No default export and no milestone barrel.** All symbols are named exports
  from the declared package subpaths.
- **Distinct code paths must not be conflated.** The synchronous native/WASM C
  ABI, the TypeScript cwrap facade, and the WebGPU backend are separate; none
  is a wrapper around another.
- **The built `dist/` directory was absent at the audited tree** (HEAD
  `95e9d53aedc9872a3938901d239c9b46d7798681`). The declared export subpaths
  point into `dist/`, so runtime behavior must be confirmed against a real
  published build.

## Evidence honesty

- Gate names cited throughout these docs (for example `M27_RENDER_INTEROP_PASS`,
  `M28_USER_WGSL_PHYSICS_PASS`, `PHYSX_CHEMISTRY_JACOBIAN_PASS`) are
  **script-defined terminal markers** whose literal presence was verified in
  source. They are not execution results.
- Documented run logs predate the audited HEAD and are cited with provenance
  only; no hardware result beyond the single MX450 record is asserted.
- **No gate was executed to produce this documentation set.** No build, pack,
  publish, commit, or browser verification was performed by this lane.

The machine-readable form of these boundaries is available as
`KNOWN_LIMITATIONS` from `physx-web/capabilities`.

```js
import { KNOWN_LIMITATIONS, GATE_MARKERS } from "physx-web/capabilities";

console.log(KNOWN_LIMITATIONS); // explicit, extended boundaries
console.log(GATE_MARKERS);      // script-defined markers, not results
```
