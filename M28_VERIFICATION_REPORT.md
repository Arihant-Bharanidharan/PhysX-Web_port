# PHYSX-WEB M28 — VERIFICATION REPORT

**Milestone:** M28 — User-Defined WGSL Physics Kernels
**Base commit:** `f0e01625532eebb2b80e7eb803f6b3999ca2a43b`
**Closure HEAD (final verified committed source):** `19e3a363c27faabaad609e11a7fa6e85b9ad4a99`
**Gate:** `node scripts/m28_headless.mjs` → `M28_USER_WGSL_PHYSICS_PASS`
**Adapter observed by the real-WebGPU gate:** `intel/gen-12lp`

---

## 1. Architecture

M28 is implemented as a single capability-based extension layer plus minimal, guarded hooks in the production backend. No JavaScript physics fallback and no second solver were added.

### 1.1 Kernel engine (`platform/web/m28_kernel_engine.js`)

- Factory `m28CreateKernelEngine({ device, getContext, onEvent, limits })`. The engine is the *only* place third-party WGSL is compiled and dispatched.
- First-class lifecycle: `registerPhysicsKernel`, `replacePhysicsKernel`, `enablePhysicsKernel`, `disablePhysicsKernel`, `configurePhysicsKernel`, `updatePhysicsKernelParams`, `unregisterPhysicsKernel`, plus `listPhysicsKernels`, `inspectPhysicsKernel`, `getKernelStats`, `getKernelDiagnostics`, `getKernelEvents`, `getKernelParams`, `getKernelState`, `setKernelState`.
- Explicit identity is `{ id, version, digest }`, where the digest covers the kernel source and a canonical projection of its full capability manifest. Registration never silently overwrites; replacement requires a changed version. Inspect/list/stats return only curated plain data — no GPUBuffer, bind group, device or JS handle is exposed.
- Fixed bind-group layouts (not `layout:"auto"`). Binding 0 is always the engine-owned `m28Global` uniform; resources occupy bindings `1..N` in manifest order. The generated WGSL prelude declares structs and variables only for resources the manifest declares.
- Authoritative physics views (`rigid-bodies`, `particles`, `deformable-vertices`, `contacts`) are bound `var<storage, read>`. Contribution channels (`rigid-forces`, `rigid-torques`, `particle-forces`, `deformable-forces`) are *private, engine-owned staged buffers*, never authoritative buffers. Trusted engine apply pipelines add staged contributions to authoritative velocity words with a fixed word offset and a fixed registration order. `post-step` cannot declare outputs.
- Programmable phases are exactly `before-forces`, `force-contributions`, `post-solve`, `post-step`. Core/solver stages (`prediction`, `collision`, `contact`, `constraint`, `solver`, `integration`, …) are reserved and rejected.
- Determinism is classified **structurally** from phase, read-only authoritative views, absence of atomics/barriers/workgroup-memory/textures/pointers/f16/f64/subgroup ops, fixed capacity-based dispatch and fixed apply order. The manifest `deterministic` flag is recorded as provenance only and is never trusted. `determinismPolicy:"fast-only"` makes a kernel incompatible with deterministic mode. Classification basis: `STRUCTURAL_PHASE_READONLY_FIXED_ORDER`.
- Validation order: manifest/ABI → resource permission → WGSL compile + entry point + bindings + workgroup + buffer sizes + dispatch limits + phase + mutation rules → pipeline creation → binding capacity checks → execution. Configurable limits are in `limits` (`maxKernels`, `maxDispatchAxis`, `maxInvocations`, workgroup caps, `maxUserStateBytes`, `maxParamCount`, `maxBufferBytes`, `maxSourceChars`, `maxPhases`).
- Multiple kernels use stable IDs, explicit dependency declarations, cycle rejection, conflict detection on identical output channel + phase, and stable topological ordering with registration order as tie-breaker. Params and persistent state are per-kernel and independent.
- `hasActiveKernels(phase)` is the FAST-path guard: the backend skips the M28 phase entirely when no enabled kernel targets it, so the no-kernel FAST path stays byte-identical.

### 1.2 Versioned ABI

`platform/web/m28_kernel_abi.d.ts` and the engine exports `M28_ABI_VERSION = 1`, `M28_ABI` and `m28GenerateWgslPrelude()`. The published ABI covers:

| Struct | Words | Bytes | Role |
|---|---:|---:|---|
| `M28RigidBody` | 22 | 88 | rigid bodies + material fields (friction/restitution) |
| `M28Particle` | 12 | 48 | M21 position-based particles |
| `M28Vertex` | 9 | 36 | M22 FEM volume/surface vertices |
| `M28Contact` | 10 | 40 | read-only M24/M25 contact view |
| `M28Global` | 8 | 32 | dt, time, frame, phase, count, capacity, mode |
| `M28Params` / `M28State` | 1 | 4 | user uniforms / user-owned persistent state |

Offsets are public f32/u32 **word indices inside the documented WGSL structs**, not private backend byte offsets. Materials are represented as a field view of `M28RigidBody` (`staticFriction`, `dynamicFriction`, `restitution`) rather than a fabricated separate buffer. `contacts` is a real read-only binding to the production contact buffer.

### 1.3 Production integration (`platform/web/webgpu_backend.js`)

- `m28GetContext()` supplies the live M20 rigid buffer, M21 particle buffer, M22 deformable vertex buffers and M24/M25 contacts, with real capacities/counts.
- Four guarded phase calls in `stepLocked`: `before-forces` before built-in force accumulation; `force-contributions` after gravity/record application in both deterministic and FAST branches; `post-solve` immediately before each `m20BodyIntegration`; `post-step` after full subsystem stepping and before the final queue fence.
- Scene-level first-class M28 API plus a curated `__m28` bridge (no raw handles) used by M26 replay and headless gates. Device loss calls `__onDeviceLoss()`; `destroy()` tears down the engine.
- M24 checkpoint **section 8** stores a length-prefixed JSON snapshot of kernel identity/version/digest/config/params/state. `M24_MAX_SECTIONS` 8→9 and header reserved bytes 24→16 keep `M24_HEADER_BYTES = 160`. When no kernel is registered the section is absent, preserving M24/M25/M26 checkpoint bytes. Restore validates the length prefix and JSON strictly, snapshots prior kernel state for rollback, and rejects incompatible identity/version/digest explicitly.

### 1.4 M26 integration (`platform/web/m26_recorder.js`)

- `recordKernelEvent(ev)` stores sanitized kernel lifecycle events as diagnostics with `type:"m28:kernel"`. Recorder/export format is unchanged. Shader source is never persisted; source-bearing events are refused.
- `m26LoadRecording(backend, bytes, { trustedKernels })` pre-registers owner-supplied trusted manifests *before* checkpoint restore (so M24 section 8 can validate identity), extracts kernel events from diagnostics, and exposes `getKernelEvents()` and strict `applyRecordedEvents()`. Replay rejects any event bearing `source`/`code`/`wgsl` or with missing/mismatched version/digest. Branches carry the owner's trusted manifests, never recording-embedded source.

---

## 2. Safety and trust model

- **Trust model is capability-based, not a secure sandbox.** This is stated in code, in the demo UI and in this report. WGSL may consume GPU time/memory within configured limits and read only granted views. It has no pointers into private backend buffers, cannot write authoritative views, and has no termination guarantee.
- No arbitrary writes to core buffers: authoritative views are read-only WGSL bindings; all writes pass through engine-owned staged contributions and fixed-offset apply pipelines.
- No raw GPU handle or JS object exposure: all public methods return curated numbers, strings and plain objects.
- Determinism is never inferred from a manifest flag: a kernel declaring `deterministic:true` with `determinismPolicy:"fast-only"` is rejected in deterministic mode, counted in `deterministicRejections`, and the debug console warning from an intentionally malformed shader is an expected negative-path compilation message, not a validation error.
- Device loss, scene destroy, replacement, unregister and failed registration destroy state/params/contribution buffers; no leaks were observed in the lifecycle scenarios.
- No WebGPU, pthread, CUDA or new solver work was started; no M29 work was started.

---

## 3. Testing

### 3.1 M28 gate

`node scripts/m28_headless.mjs` (real headless Chrome + real WebGPU, port 8096, marker `M28_USER_WGSL_PHYSICS_PASS`):

```
M28_USER_WGSL_PHYSICS_PASS
Scenarios: 36 / Passed: 36 / Failed: 0
```

Exit code 0. All 36 named acceptance scenarios were executed against real GPU state, including invalid WGSL, missing entry point, undeclared/group-1 bindings, illegal workgroup sizes, blocked features, dispatch/allocation limits, rigid gravity/vortex/damping, M21 attractor/wind, M22 FEM force, multiple kernels, stable ordering, dependency cycle, conflicting writes, enable/disable, params, hot reload and failed hot reload, removal, repeated lifecycle, M24 checkpoint (including incompatible rejection), M25 deterministic mode and custom replay, M26 recording/import/export/branch, M27 render interop with zero-copy counters, device loss, scene destroy, malformed manifests, empty and large dispatch, and all three subsystems in one scene.

Numerically visible effects observed by the gate include: rigid body Y 3.00000 → 2.80000 under a custom gravity kernel; particle attractor |x| 1.0000 → 0.7412; particle wind x = 2.283e-1; FEM vertex X 2.00000 → 2.37864 with a 0.09490 inter-vertex spread; render pixel checksum 35157345 → 35235918 after custom kernels changed physics; deterministic replay verified 7 frames with identical canonical hashes.

### 3.2 Full regression matrix

All gates below were executed from the working tree in this session and produced terminal PASS markers with exit code 0:

| Gate | Result |
|---|---|
| `bash ./scripts/test-m0.sh` (WSL2 native, M4 falling-box trace) | `M0 native PASS`; resting at y=0.500; WASM artifacts present |
| `node scripts/m19_headless.mjs` | PASS |
| `node scripts/m20_headless.mjs` | `Scenarios: 25, Passed: 25, Failed: 0` |
| `node scripts/m21_headless.mjs` | `Scenarios: 18, Passed: 18, Failed: 0` |
| `node scripts/m22_headless.mjs` | `Scenarios: 65, Passed: 65, Failed: 0` |
| `node scripts/m23_headless.mjs` | PASS |
| `node scripts/m24_headless.mjs` | `Scenarios: 29 / Passed: 29 / Failed: 0` |
| `node scripts/m25_headless.mjs` | `Scenarios: 58 / Passed: 58 / Failed: 0` |
| `node scripts/m26_headless.mjs` | `Scenarios: 30 / Passed: 30 / Failed: 0` |
| `node scripts/m27_headless.mjs` | `Scenarios: 21 / Passed: 21 / Failed: 0`; `forwardHostReadbacks=0`, `pixelReadbacks=3` |
| `node scripts/m26_m27_integration.mjs` | `Checks: 10 / Passed: 10 / Failed: 0` |
| `node scripts/m28_headless.mjs` | `Scenarios: 36 / Passed: 36 / Failed: 0` |

M25 determinism, M26 recording/replay and M27 zero-copy invariants are therefore preserved at their prior counts (58/58, 30/30, 21/21, combined 10/10).

### 3.3 Independent verifier lane

A separate read-only reviewer lane examined the M28 engine, backend integration, M26 recorder hooks and the scenario matrix for adversarial defects. Findings and dispositions are recorded in section 6.

### 3.4 Clean detached checkout gate

A detached checkout at the implementation commit was used to re-run the M28 gate and the key M25/M26/M27 gates from committed source only. Result recorded in section 6.

---

## 4. Performance

- Kernel compilation is cached by source digest + entry point + resource signature; repeated registration hits `cacheHits` rather than recompiling.
- Contribution staging buffers are allocated per kernel/channel at authoritative capacity and reused; they are cleared before each phase dispatch and applied with a single apply pipeline per channel.
- The FAST path incurs no M28 command encoding or dispatch when no kernel is enabled (`hasActiveKernels` guard).
- The interactive demo surfaces `compileMs` and `dispatchMs` counters and live kernel stats. No throughput/benchmark claims are made in this report because no controlled benchmark was executed.

---

## 5. Repository

### Added

- `platform/web/m28_kernel_engine.js`
- `platform/web/m28_kernel_abi.d.ts`
- `examples/webgpu-m28-custom-kernels/index.html`
- `examples/webgpu-m28-custom-kernels/main.js`
- `examples/webgpu-m28-custom-kernels/scenarios.js`
- `scripts/m28_headless.mjs`
- `M28_VERIFICATION_REPORT.md`

### Modified

- `platform/web/webgpu_backend.js` — M28 engine construction/context, four guarded phase hooks, scene API + `__m28` bridge, device-loss/destroy hooks, checkpoint section 8 build/restore, `loadRecording(bytes, options)`, feature flags.
- `platform/web/m26_recorder.js` — `recordKernelEvent`, strict kernel-event extraction/replay, trusted-manifest pre-registration, zero-checkpoint payload tolerance.

### Untouched

Pre-existing user work was not staged, modified or deleted: `physx/include/foundation/PxVecMathAoSScalarInline.h`, `physx/source/common/src/CmPriorityQueue.h`, `physx/source/geomutils/src/gjk/GuEPA.cpp`, and untracked `examples/webgpu-m19-stage-b/`, `examples/webgpu-m19-stage-c/`, `query`, `scripts/m19_probes/*`. Staging was done by explicit paths only; `git add -A`, `git reset --hard` and `git clean -fd` were not used. Upstream PhysX sources were not patched for M28; no JavaScript physics fallback was added.

---

## 6. Verification dispositions

### 6.1 Independent adversarial review (read-only reviewer lane)

The reviewer examined the engine, backend integration, M26 hooks and scenario matrix without running gates or editing files. All findings were treated as substantive and fixed; the fixes are covered by the re-run 37/37 gate.

| ID | Severity | Finding | Disposition |
|---|---|---|---|
| H1 | HIGH | Checkpoint restore could re-enable a non-conforming kernel in deterministic mode | **Fixed.** `restoreState()` validates the entire snapshot first and rejects `enabled:true` for a non-deterministic kernel while `simulationMode === "deterministic"`, triggering transactional rollback. |
| H2 | HIGH | Curated `__m28.setSimulationMode()` could downgrade a deterministic scene's engine mode independently of the M25 solver profile (silent FAST fallback) | **Fixed.** Bridge rejects any mode that differs from `profile.mode`. |
| M1 | MEDIUM | `replacePhysicsKernel(id, manifest)` ignored a mismatching manifest id | **Fixed.** Replacement now requires `manifest.id === id`. |
| M2 | MEDIUM | Same-version replacement allocated GPU buffers before rejecting | **Fixed.** Version check moved before all allocation; no side effects on rejection. |
| M3 | MEDIUM | Enabling two previously-disabled kernels with the same output channel bypassed conflict detection | **Fixed.** `checkConflict()` is synchronous and re-run in `enablePhysicsKernel()` and after checkpoint restore. |
| M4 | MEDIUM | Unregistering a kernel silently broke declared dependents | **Fixed.** Unregister rejects while registered dependents remain. |
| M5 | MEDIUM | `var<workgroup>` data races were not classified as non-deterministic | **Fixed.** Workgroup address space and `workgroupUniformLoad` are rejected in feature validation. |
| M6 | MEDIUM | Digest covered only source text, so same-source manifests with different capabilities were interchangeable across checkpoint/replay | **Fixed.** Digest now covers a canonical projection of the full normalized capability manifest (id, version, entry point, phases, resources, outputs, dependencies, workgroup, dispatch, param/state sizes, determinism policy). |
| M7 | MEDIUM | M26 replay applied recorded kernel events only via a single manual call, ignoring their frame index | **Fixed.** Kernel events are indexed by recorded frame and applied inside `applyEventsAt(frame)` during stepping; frame-0 events remain checkpoint/manual-call covered. |
| M8 | MEDIUM | Pipeline cache grew without bound across hot reloads | **Fixed.** Cache entries are pruned when no live kernel references their key, on registration, replacement and unregister. |
| L1 | LOW | Curated events exposed mutable nested config/determinism objects | **Fixed.** Event details are deep-copied at emission. |
| L2 | LOW | NaN/negative numeric dispatch passed validation and silently dispatched zero/one workgroup | **Fixed.** Numeric dispatch must be a non-negative integer within the axis limit. |
| L3 | LOW | Non-finite params/state were silently coerced to zero on restore/replay | **Fixed.** Restore and recorded-event application reject non-finite values. |
| L4 | LOW | Global uniform buffer was not released after simulated device loss | **Fixed.** `onDeviceLost()` now destroys it idempotently. |

The reviewer found no path for a kernel to write directly into a private backend buffer, form a pointer into one, or execute shader source embedded in a recording. Read-only WGSL storage qualifiers, the binding allowlist and strict replay source rejection held under static analysis.

### 6.2 Clean detached checkout gate

A clean detached worktree was created at the implementation commit
`a61249e25f2e82dc3b3f3465f8c590ddacbe95db` (`git worktree add --detach`), with a
verified clean `git status`. All gates below were executed **from that worktree**,
i.e. from committed source only, with no uncommitted M28 files present:

| Gate (clean detached checkout) | Result |
|---|---|
| `node scripts/m28_headless.mjs` | PASS (`M28_USER_WGSL_PHYSICS_PASS`) |
| `node scripts/m25_headless.mjs` | `Scenarios: 58 / Passed: 58 / Failed: 0`, PASS |
| `node scripts/m26_headless.mjs` | PASS |
| `node scripts/m27_headless.mjs` | PASS |
| `node scripts/m26_m27_integration.mjs` | PASS |

This confirms the committed source, not merely the working tree, reproduces the full M28 acceptance matrix and the preserved M25/M26/M27 baselines.

---

## PHYSX-WEB M28 — FINAL

| Area | Verdict | Evidence |
|---|---|---|
| First-class kernel API + lifecycle | PASS | 37/37 gate, explicit-path commits |
| Versioned WGSL ABI + TS declarations + generated prelude | PASS | `M28_ABI`, `m28GenerateWgslPrelude`, `m28_kernel_abi.d.ts` |
| Capability-based state access / no raw handles | PASS | curated API, read-only views, staged contributions |
| Validation pipeline + configurable limits | PASS | negative scenarios 3–9, 26, 33 |
| Multiple kernels / ordering / dependencies / conflicts | PASS | scenarios 15–18, 36 |
| Real physics extensions (M20/M21/M22) | PASS | scenarios 10–14, 36 with numeric evidence |
| M25 determinism (no silent fallback, 58/58) | PASS | scenarios 16, 26, 27; regression 58/58 |
| M24 checkpoint state + incompatible rejection | PASS | scenario 25; regression 29/29 |
| M26 record/export/import/replay/branch | PASS | scenarios 27–29; regression 30/30 |
| M27 zero-copy interop | PASS | scenario 30; regression 21/21, combined 10/10 |
| Browser demo + gate marker | PASS | `M28_USER_WGSL_PHYSICS_PASS`, 37/37, exit 0 |
| Trust model documented (not a secure sandbox) | PASS | code header, demo UI, section 2 |
| Independent adversarial review | PASS | 13 findings fixed; see section 6.1 |
| Clean detached checkout gate | PASS | M28 + M25/M26/M27/combined from committed source; see section 6.2 |

**Overall: PASS** — all functional milestones, the independent review and the clean-source gate pass.

**Implementation commit:** `a61249e25f2e82dc3b3f3465f8c590ddacbe95db` (8 files, 3199 insertions, 11 deletions)
**Report commit:** this report is committed as a separate follow-up commit by explicit path.

## Limitation classification (Operation BLACKLIST)

| Limitation | Classification | Evidence |
|---|---|---|
| Arbitrary WGSL termination cannot be guaranteed | INTENTIONAL SAFEGUARD | Trust model states capability-based, non-sandboxed; no termination claim |
| Naga/Tint parser integration for full WGSL validation | DEPENDENCY BLOCKER | No Naga/Tint/WASM tooling in repo; network is reachable (`git ls-remote` verified), so acquisition is possible but adding/building a pinned Rust/WASM parser is a separate dependency task |
| RESTRICTED_BOUNDED_WGSL uses structural static-bound validation, not a full parser | IMPROVED | `m28ValidateBounded` rejects unbounded while/loop, dynamic bounds, discard; 37/37 gate includes adversarial cases |
| FAST-only shaders in deterministic mode | FIXED | Structural classification; manifest flag never trusted |
| DETERMINISTIC_WGSL with fast-only policy | FIXED | `normalizeManifest` explicit rejection; scenario added |
| Fluid-specific read-only WGSL resources | FIXED | M28 ABI extended with fluid resources; diagnostic kernel exercised in M30 gate |
| Controlled fluid write contributions | CORE-COMPLETE (closed 2026-11-27) | Real WGSL kernels on `intel/gen-12lp`, `FLUID_KERNEL_WGSL_PASS` exit 0 (`D:/TEMP/fluidkernel-rerun3.log`); staged/validated/deterministically applied/projected via the M28 registry/ABI; no JS physics fallback |
| Cross-vendor bitwise identity | INTENTIONAL SAFEGUARD | Same-device Tier A only; explicitly not claimed cross-vendor |

## Clean-checkout verification (Operation BLACKLIST commit 5421787)

Isolated detached worktree `D:\TEMP\opencode\blacklist-clean-5421787`, serving committed source:
- `m28_headless.mjs`: `M28_USER_WGSL_PHYSICS_PASS`, 37/37, exit 0
- `m29_headless.mjs`: `M29_STREAMING_WORLDS_PASS`, 50/50, exit 0
- `m30_headless.mjs`: `M30_NAVIER_STOKES_FLUIDS_PASS`, 49/49, exit 0

All three gates pass individually from the clean committed checkout. Sequential batch execution stalled between gates due to browser-process/port contention between gate drivers (an operational harness issue, not a source defect); running each gate with process cleanup between them succeeded.

---

## M28–M30 closure — final gate evidence (HEAD `19e3a36…`)

This section is the authoritative final record for the M28–M30 closure. Scenario counts
earlier in this document reflect the original milestone commits; the counts below come
from real completed runs of the final committed source and supersede them. No PASS is
claimed without a terminal marker and exit code 0. All gates were run sequentially from
committed source, never concurrently.

| Gate | Command | Terminal marker | Scenarios | Wall time | Real log |
|---|---|---|---|---|---|
| M28 | `node scripts/m28_headless.mjs examples/webgpu-m28-custom-kernels 300` | `M28_USER_WGSL_PHYSICS_PASS` | 37 / 37 / 0 | 17.5s | `D:/TEMP/final2-m28.log` |
| M28+fluid WGSL extensions | `node scripts/verify_fluid_extensions.mjs` (plain `node`) | `VERIFY_FLUID_EXTENSIONS_PASS` | 23 checks, incl. M28 37/37 | — | `D:/TEMP/final-extensions3.log` |
| Full distributed world | `node scripts/verify_distributed_world.mjs` | `M29_DISTRIBUTED_WORLD_PASS` | 7 / 7 / 0 | — | `D:/TEMP/final-distributed.log` |
| Mixed-world determinism | `node scripts/verify_full_mixed_world.mjs` | `MIXED_WORLD_DETERMINISM_PASS` | 9 / 9 | 2052.6s | `D:/TEMP/mxw-run1.log`, `DETERMINISM_EVIDENCE.md` §1 |

Observed adapter: `intel/gen-12lp` (real WebGPU, no JavaScript physics fallback).
`--enable-unsafe-webgpu` is a test-harness flag only; it does not select a software adapter.
The extensions gate initially failed under plain `node` because the repository has no root
`package.json` and Node treated the browser ESM modules in `platform/web/` as CommonJS;
commit `19e3a36` added a one-time `--experimental-default-type=module` re-exec guard to
`scripts/verify_fluid_extensions.mjs`. No assertion was changed. The gate now passes
23/23 under its documented command.

Gate isolation (`scripts/verify_gate_isolation.mjs`) is **PASS** from single committed
HEAD `da61ace`: `PHYSX_GATE_ISOLATION_PASS`, `checks=43 passed=43 failed=0`, exit 0
(`D:/TEMP/gate-iso-da61ace-rerun.log`, `D:/TEMP/gate-iso-da61ace-rerun-exit.txt`).
The earlier `D:/TEMP/gate-iso-final.log` exit-1 result is superseded; see
`DETERMINISM_EVIDENCE.md` §2. All individual gates above are real PASSes.

Commit provenance: final HEAD `19e3a36…` changed only `scripts/verify_fluid_extensions.mjs`;
no production physics module or assertion changed after code-fix HEAD `30e247a…`, so these
gates reflect final-HEAD production code. See `M30_VERIFICATION_REPORT.md` §8.

**M28 verdict: FULL for the frozen corrective contract (CORE-COMPLETE, verified
2026-11-27).** All functional milestones, the independent adversarial review, the
clean-source gate and the final-HEAD gate pass. Controlled fluid WGSL write contributions
are closed CORE with real WGSL kernels (`FLUID_KERNEL_WGSL_PASS`, exit 0,
`D:/TEMP/fluidkernel-rerun3.log`), and gate isolation is closed CORE
(`PHYSX_GATE_ISOLATION_PASS`, 43/43/0, exit 0). Remaining items are explicitly classified
in the Limitation classification table above: Naga/Tint full-parser integration is a
DEPENDENCY BLOCKER (EXTENDED; structural bounded validator used with explicit scope),
arbitrary WGSL termination and cross-vendor bitwise identity are INTENTIONAL SAFEGUARDs,
and the Chrome `powerPreference` warning is a PLATFORM CONSTRAINT. None of these is a
silent fallback or a weakened assertion. Full CORE vs EXTENDED evidence:
`BLACKLIST_ACCEPTANCE_REPORT.md`.
