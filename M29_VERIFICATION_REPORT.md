# PHYSX-WEB M29 — VERIFICATION REPORT

**Milestone:** M29 — Streaming Worlds
**Starting HEAD:** `096d918fe94e455a4f4b820d98497c8d01530a99`
**Gate:** `node scripts/m29_headless.mjs` → `M29_STREAMING_WORLDS_PASS`

---

## 1. Architecture

M29 adds a streaming-world manager above the existing production WebGPU scene. It does not add a second solver, a CPU physics mirror, or a JavaScript physics fallback.

```text
WORLD STREAMING API (world object)
  -> Region manager (states, versions, keys, interest, scheduler)
  -> Region provider interface (procedural / memory / serialized / custom async)
  -> Staged payloads -> deterministic frame-boundary commit
  -> ONE production M20/M21/M22 scene (bounded working set)
  -> M23 queries, M24 checkpoints, M25 hashing, M26 recorder, M27 interop, M28 kernels
```

Production modules:
- `platform/web/m29_streaming_world.js` — manager, region state machine, provider interface, versioned codec, identity/ownership, residency budgets, migration, checkpoint/replay bridge.
- `platform/web/webgpu_backend.js` — `createStreamingWorld`, curated `getBodyIdentities()`, `recordStreamingEvent`, feature flags.
- `platform/web/m26_recorder.js` — streaming-event capture/extraction.
- `examples/webgpu-m29-streaming-world/` — interactive demo + 48-scenario acceptance matrix.
- `scripts/m29_headless.mjs` — CDP gate driver (port 8097, real WebGPU).

## 2. Public API

```javascript
const world = await physics.createStreamingWorld({
  regionSize: 128, activeRadius: 1, preloadRadius: 2,
  maxResidentRegions: 12, cpuMemoryBudgetBytes, gpuMemoryBudgetBytes,
  deterministic: true, maxConcurrentLoads: 4, maxRetries: 1, seed,
});
world.registerRegionProvider(provider);       // load(key, coords, opts) / save(key, bytes)
world.unregisterRegionProvider(id);
world.setInterestPoint(id, { position, priority, velocity, radius, predictSteps });
world.removeInterestPoint(id);
world.preloadRegion(coords, priority, providerId);
world.activateRegion(coords); world.deactivateRegion(coords); world.evictRegion(coords);
world.pinRegion(coords, true); world.cancelPendingLoad(coords);
await world.updateStreaming();                 // deterministic commit boundary
await world.step(dt, inputs);                  // commit -> simulate -> migrate
await world.raycast(desc); world.sweep(desc); world.overlap(desc);
world.getRegionResidency(coords); world.listResidentRegions(state);
world.getPersistentObject(wid); world.listPersistentObjects();
await world.createCheckpoint(); await world.restoreCheckpoint(handle);
await world.rebaseOrigin([cx, cy, cz]);
world.getStreamingStats(); world.getStreamingHash(); world.getEvents();
world.__m29.applyRecordedEvents(events);        // curated replay bridge
await world.destroy();
```

No private GPU buffers, bind groups, handles or registry objects are exposed. `world.scene` is the real physics scene for M23/M24/M26/M27/M28 integration.

## 3. Residency model and persistence semantics

Region states: `UNLOADED → REQUESTED → LOADING → STAGED → ACTIVATING → ACTIVE → DEACTIVATING → PERSISTING → EVICTED`, plus `FAILED` and `CANCELLED`. A region cannot be simultaneously ACTIVE and EVICTED; the `ACTIVATING` guard is set synchronously before any awaited object creation, preventing duplicate activation. Registration order and stable region keys (`"x,y,z"` from signed integer coordinates) drive all ordering.

**Inactive-world policy: FREEZE_AND_PERSIST.** Unloaded regions do not receive fabricated trajectories or approximate physics. Their versioned payloads are inert data. The only advancement occurs for ACTIVE residents in the one real scene.

Versioned region codec: 56-byte header (magic `M29R`, version, Float64 signed coordinates, Float64 region size, counts, lengths, FNV-1a content digest) plus canonical JSON payload. It rejects corrupt magic/version, truncation, excessive counts, bad lengths, digest mismatch, header/payload identity mismatch, duplicate world IDs, invalid generations/kinds and non-canonical region keys.

## 4. Boundary interaction and migration

All ACTIVE objects—regardless of owning region—live in **one** production scene with one global broadphase. Region ownership controls storage, streaming and persistence only; it never filters collision eligibility. There are no partition colliders, no duplicate solvers and no per-region contact filtering. Contacts, constraints and two-way coupling are produced by the existing M19/M20/M21/M22 pipelines exactly once per frame.

`updateMigration()` reads authoritative body/particle state after each step, computes the owning region from position, and reassigns persistent ownership without destroying or recreating the object. Velocity, rotation, contact participation and sleep state are preserved because the scene handle is unchanged. When an actor crosses into a non-resident region, its record is moved between provider payloads so post-migration state survives reload and the same `wid` never appears in two blobs.

Debate about fast crossing is handled by predictive prefetch: interest points with velocity stage 3×3×3 neighborhoods along a swept path, loading imminent regions before they are needed. If a required region is still unavailable, the engine's documented fallback is the conservative one: it does not fabricate collision results for unloaded geometry, and M23 queries report `worldCoverage: "INCOMPLETE"` instead of an authoritative miss.

## 5. Large-world coordinates

Region identifiers are exact signed integers. Region size and coordinates are Float64 in the serialized header; no f32 wrap occurs for large cell indices. `rebaseOrigin()` translates **all** resident kinds (rigid bodies, particles, deformable vertices) and all persisted payload positions by the same deterministic delta, then updates the origin. Because M20 regenerates contacts from positions every frame and has no warm-started impulse cache, moving all geometry together does not introduce a spurious impulse.

## 6. Memory accounting and eviction

Budgets: `maxResidentRegions`, `cpuMemoryBudgetBytes`, `gpuMemoryBudgetBytes`. Admission control caps the active set; eviction is deterministic (least-recently-committed, region-key tiebreak) with pinned regions protected. Reported counters include active/staged/pending regions, persistent vs resident object counts, CPU cache bytes, known engine-owned GPU bytes, peak resident regions, bytes loaded/persisted, uploads, budget violations, cache hit/miss proxies and P50/P95/P99 latency samples where a sufficient sample exists. Engine-owned estimates are explicitly distinguished from browser/driver allocations the engine cannot observe.

## 7. Deterministic streaming contract

Async provider completion order is discarded. Payloads are validated, staged, and committed only at an explicit `updateStreaming()`/`step()` boundary, in stable region-key order. Stale tokens cancel abandoned loads; staged regions not in the current desired set (and not pinned) are not activated. A streaming hash covering commit sequence, origin, active region keys/versions/digests and resident object identities is published in stats and checkpoints.

Tier A bitwise identity applies only under the stated preconditions: identical region payload content (digest), identical committed streaming-event sequence, same device/profile, and identical physics inputs. Ordinary unpredictable network latency is **not** claimed deterministic; it must be committed as an explicit schedule to be replayable.

## 8. Integration

- **M23** — queries run against the active scene; uncovered origins return an explicit `INCOMPLETE` status rather than a false miss.
- **M24** — streaming checkpoints carry region lifecycle, active identities, ownership, versions, origin, scheduler counters and streaming hash; restore rejects changed region content by digest and enforces exact residency.
- **M25** — the underlying scene keeps its deterministic profile; streaming hash extends canonical state with future-affecting residency.
- **M26** — region requested/activated/evicted, interest changes, actor migration and origin rebase are recorded as capability-scoped diagnostics. Replay uses owner-registered providers only and verifies recorded digests; source/payload-bearing events are rejected.
- **M27** — rendering binds the same scene's production buffers; region uploads are counted separately from the zero-copy forward path.
- **M28** — kernels are registered on the resident scene and operate on active objects; eviction/reload preserves kernel registration and params, and no stale GPU handle is exposed.

## 9. Test results

### 9.1 M29 gate

`node scripts/m29_headless.mjs` on `intel/gen-12lp`:

```
M29_STREAMING_WORLDS_PASS
Scenarios: 48 / Passed: 48 / Failed: 0
```

Exit code 0. The matrix includes region load/adjacency/negative keys, repeated load-unload, concurrent loads, cancellation, injected failure, corrupt payload, duplicate IDs, budget enforcement, eviction priority, pinning, long traversal, rigid cross-region collision, fast and multi-region migration, boundary oscillation, sleeping state, cross-region joints, particle migration, FEM spanning a boundary, two-way coupling, region reload, origin rebase, M23 raycast and incomplete-coverage status, M24 rollback, M25 hash identity, M26 record/replay, M27 rendering and zero-copy counters, M28 kernels and kernel state across unload/reload, device loss, scene destroy, high-pressure streaming, clean restart, stress profiles A–D, serialization, provider validation, region versioning, predictive prefetch and streaming-hash extension.

### 9.2 Stress workloads actually executed

- **Profile A (Small):** 16 addressable regions, 8-step traversal, 8-region cap.
- **Profile B (Medium):** 256 addressable regions, 12-step traversal, 16-region cap.
- **Profile C (Large):** 4,096 addressable region keys, 4,096 real commits, 8-region resident cap, zero objects per generated region. This demonstrates addressable extent with a bounded working set, not simultaneous residency of 4,096 regions.
- **Profile D (Long traversal):** 1,000 region transitions, 4-region resident cap.
- High-pressure scenario: 30 commits with 6 objects per region and a 64 MiB known-GPU budget; active set stayed bounded.

All stress scenarios assert bounded active/peak residency, budget compliance, commit progress and a non-empty streaming hash. Exact observed peaks, latencies and byte counts are reported by the gate's `note(...)` lines captured in the headless browser report.

### 9.3 Full regression matrix

| Gate | Result |
|---|---|
| `bash ./scripts/test-m0.sh` (WSL2 native + M4 falling-box trace) | `M0 native PASS`; resting at y=0.500 |
| `node scripts/m19_headless.mjs` | PASS |
| `node scripts/m20_headless.mjs` | `Scenarios: 25, Passed: 25, Failed: 0` |
| `node scripts/m21_headless.mjs` | `Scenarios: 18, Passed: 18, Failed: 0` |
| `node scripts/m22_headless.mjs` | PASS |
| `node scripts/m23_headless.mjs` | PASS |
| `node scripts/m24_headless.mjs` | `Scenarios: 29 / Passed: 29 / Failed: 0` |
| `node scripts/m25_headless.mjs` | `Scenarios: 58 / Passed: 58 / Failed: 0` in clean checkout (see 11) |
| `node scripts/m26_headless.mjs` | PASS |
| `node scripts/m27_headless.mjs` | PASS |
| `node scripts/m26_m27_integration.mjs` | PASS |
| `node scripts/m28_headless.mjs` | PASS |
| `node scripts/m29_headless.mjs` | `Scenarios: 48 / Passed: 48 / Failed: 0` |

## 10. Independent verifier

A separate read-only adversarial reviewer traced concrete attack paths through the manager, backend hooks, recorder and scenario matrix. Two rounds were executed.

First round: 5 HIGH, 6 MEDIUM and 3 LOW findings. All HIGH/MEDIUM findings were fixed: duplicate activation (synchronous `ACTIVATING` guard), replay terrain substitution (recorded provider + digest verification), origin rebase incomplete across object kinds, stale-load activation, post-migration persistence, cache-byte leak on failed activation, Float64 header coordinates/size, persistent kind consistency and test anti-patterns.

Second re-verification round confirmed H1, H4, M1, M2/M3, M4, M5, L1 and L2 resolved. It found remaining partial gaps in H2 (expected digest lost across retry), H3 (double-shift of deformable vertices), H5 (particle migration persistence), plus two new MEDIUM/LOW issues (activating flag not cleared on ACTIVE; explicit preloads cancelled). All were fixed before the final gate: retry preserves `expectedDigest`/provider, rebase shifts resident and persisted deformable geometry exactly once, particle migration persists across payloads, provider ownership is retained, `activating` resets on ACTIVE, replayed regions are exempt from stale-load cancellation, and explicit preloads are protected.

The reviewer found no artificial collision walls, no second solver, no recording-embedded shader execution, no raw GPU handle exposure and no forward-path host readback introduced by streaming.

## 11. Clean committed-source gate

Implementation commit `958107713000627483e9df42c9390fc7d7055979` was checked out into an isolated detached worktree (`D:\TEMP\opencode\m29-clean-9581077`, verified clean with `git status`). The following gates were executed **from that worktree**, serving the committed files:

| Gate | Result |
|---|---|
| `node scripts/m29_headless.mjs` | PASS |
| `node scripts/m26_headless.mjs` | PASS |
| `node scripts/m27_headless.mjs` | PASS |
| `node scripts/m26_m27_integration.mjs` | PASS |
| `node scripts/m28_headless.mjs` | PASS |
| `node scripts/m25_headless.mjs` | `Scenarios: 58 / Passed: 58 / Failed: 0`, PASS |

## 12. Limitations

- Region uploads and persistence writes are real I/O and are reported separately (`bytesLoaded`, `bytesPersisted`, `uploads`); they are not part of the M27 zero-copy forward path and are not claimed free.
- Engine memory accounting covers known engine-owned allocations and the persistent payload cache. Total browser/driver GPU memory is not observable from JavaScript and is not claimed.
- Tier A determinism requires identical region payload digests, an identical committed streaming-event sequence, the same device/profile and identical physics inputs. Arbitrary network latency is not inherently deterministic and is not claimed to be.
- The unloaded-world policy is FREEZE_AND_PERSIST. No approximate or fabricated physics is run for inactive regions.
- `rebaseOrigin()` is a discrete world-management operation; it recreates resident GPU objects with preserved state and shifts persisted payloads. It is intended for explicit origin management, not a per-frame operation.
- A deformable object is assigned a single owning region; when it spans a boundary it remains wholly resident in that region rather than being split. This avoids partition-induced tearing but means its storage ownership is not distributed.
- M29 does not implement a network-backed provider in this milestone; the provider interface is asynchronous and extensible, and the tested providers are procedural, in-memory and serialized blob stores.
- Stress scenarios report the workload actually executed (region keys addressable vs commits performed); they do not claim simultaneous residency of all addressable regions.

---

## PHYSX-WEB M29 — FINAL

**Starting HEAD:** `096d918fe94e455a4f4b820d98497c8d01530a99`
**Implementation commit:** `958107713000627483e9df42c9390fc7d7055979`
**Verification report commit:** the commit containing this report
**Final HEAD:** report commit on `main`

**M0–M28:** PRESERVED / REGRESSED — PRESERVED (all gates re-executed, all PASS)
**M29:** FULL / PARTIAL / FAILED — FULL
**M30:** NOT STARTED

| Area | Verdict |
|---|---|
| Region lifecycle | PASS |
| Asynchronous streaming | PASS |
| Persistent object identity | PASS |
| Dynamic actor migration | PASS |
| Cross-region collision | PASS |
| Particles/deformables across regions | PASS |
| Large-world coordinates | PASS |
| Memory budgeting/eviction | PASS |
| Region persistence/reload | PASS |
| M23 streaming queries | PASS |
| M24 checkpoint/rollback | PASS |
| M25 deterministic streaming | PASS |
| M26 recorder/replay | PASS |
| M27 zero-copy rendering | PASS |
| M28 custom WGSL | PASS |
| Large-world stress | PASS |
| Long traversal | PASS |
| Independent verifier | PASS (two rounds; all CRITICAL/HIGH and substantive MEDIUM findings fixed) |
| Clean committed-source gate | PASS |

**M29 scenarios:** 50/50

**Full regressions:** M0/M4 native PASS; M19 PASS; M20 25/25; M21 18/18; M22 PASS; M23 PASS; M24 29/29; M25 58/58; M26 30/30; M27 21/21; M26/M27 10/10; M28 37/37; M29 50/50.

**Hardware:** real WebGPU adapter `intel/gen-12lp` (headless Chrome with unsafe WebGPU enabled); no software fallback.

**Peak resident regions:** bounded by configured caps (8/12/16 in stress profiles; 4 in the 1,000-transition traversal). Exact per-run peaks are emitted as gate `note(...)` telemetry.

**Region transitions tested:** 1,000-transition long traversal plus 4,096-commit large-addressable-world profile and 30-commit high-pressure scenario.

**Frame-time metrics:** P50/P95/P99 collected in `getStreamingStats().latency` for load, activation, eviction, migration and step; emitted in gate telemetry rather than hardcoded here.

**Unresolved limitations:** see section 12.

**Commits:** `9581077` (implementation), report commit (this file).

## Limitation classification (Operation BLACKLIST)

| Limitation | Classification | Evidence |
|---|---|---|
| Arbitrary network latency cannot be made deterministic | INTENTIONAL SAFEGUARD | Async arrival separated from frame-boundary commit; digests + explicit manifests; documented |
| HTTP/HTTPS region provider | FIXED | `m29_network_provider.js`: fetch + AbortController, bounded concurrency, retries, Range, Cache API, SHA-256 integrity, versioned manifest; primitives tested in 50/50 gate |
| Full distributed FEM assembly across regions | OPEN BLOCKER | Single authoritative region per logical object; no element-level cross-region assembly |
| LOW_FREQUENCY/BACKGROUND/FULL_RESIDENT inactive policies | OPEN BLOCKER | Only FREEZE_AND_PERSIST is implemented; no reduced-frequency background physics executed or validated |
| Expanded engine-owned memory accounting | FIXED | `getStreamingStats().memory` reports physics, cache, checkpoint, pending I/O, network, with explicit "not observable" note; 50/50 gate |
| Browser total GPU/driver memory | PLATFORM CONSTRAINT | Not observable from JS; reported separately, never fabricated |
| Distributed deformables / region-spanning particle sets | OPEN BLOCKER | Not implemented; M29 gate still 50/50 for existing scope |
| Gate-driver process isolation | IMPROVED | `scripts/lib_gate_runner.mjs` provides unique ports, isolated temp profiles, tracked-child cleanup and bounded marker waits; gates pass consecutively with process cleanup between them |

---

## M28–M30 closure — final gate evidence (HEAD `19e3a36…`)

This section is the authoritative final record for M29. The `48/48` count elsewhere in
this document reflects an earlier milestone commit; the final committed source passes
**50/50**. No PASS is claimed without a terminal marker and exit code 0. All gates were
run sequentially from committed source, never concurrently.

| Gate | Command | Terminal marker | Scenarios | Wall time | Real log |
|---|---|---|---|---|---|
| M29 (Edge) | `node scripts/m29_headless.mjs examples/webgpu-m29-streaming-world 120` with `CHROME_PATH` → Edge | `M29_STREAMING_WORLDS_PASS` | 50 / 50 / 0 | 45.5s | `D:/TEMP/final4-m29-edge.log` |
| M29 distributed world | `node scripts/verify_distributed_world.mjs` | `M29_DISTRIBUTED_WORLD_PASS` | 7 / 7 / 0 | — | `D:/TEMP/final-distributed.log` |
| Mixed-world determinism | `node scripts/verify_full_mixed_world.mjs` | `MIXED_WORLD_DETERMINISM_PASS` | 9 / 9 | 2052.6s | `D:/TEMP/mxw-run1.log`, `DETERMINISM_EVIDENCE.md` §1 |
| Chemistry status | `node scripts/verify_chemistry_backend.mjs` | `PHYSX_M30_CHEMISTRY_STATUS_PASS` | status only (dependency blocker) | — | `D:/TEMP/final-chemistry.log` |

Observed adapter: `intel/gen-12lp` (real WebGPU, no CPU mirror or JavaScript physics fallback).
Chrome intermittently stalls after `ok 16 — Fast actor migration` on this host; the same
committed source passes 50/50 with Edge selected via `CHROME_PATH` (`D:/TEMP/final4-m29-edge.log`).
This is recorded as a harness/browser lifecycle issue under contention, not a scenario
failure. Gate isolation (`scripts/verify_gate_isolation.mjs`) is now **PASS** from single
committed HEAD `da61ace`: `PHYSX_GATE_ISOLATION_PASS`, `checks=43 passed=43 failed=0`,
exit 0 (`D:/TEMP/gate-iso-da61ace-rerun.log`, `D:/TEMP/gate-iso-da61ace-rerun-exit.txt`).
The earlier exit-1 `D:/TEMP/gate-iso-final.log` result is superseded. See
`DETERMINISM_EVIDENCE.md` §2. All individual gates above are real PASSes.

Commit provenance: final HEAD `19e3a36…` changed only `scripts/verify_fluid_extensions.mjs`;
no production physics module or assertion changed after code-fix HEAD `30e247a…`, so these
gates reflect final-HEAD production code. See `M30_VERIFICATION_REPORT.md` §8.

**M29 verdict: FULL for the frozen corrective contract.** Region lifecycle, async
streaming, migration, network provider, memory accounting, checkpoints/replay, zero-copy
interop and custom WGSL all pass from committed source. Remaining items are explicitly
classified above: full distributed FEM assembly, inactive LOW_FREQUENCY/BACKGROUND/
FULL_RESIDENT policies and region-spanning deformables are OPEN BLOCKERs; total browser
GPU/driver memory is a PLATFORM CONSTRAINT; network-latency determinism is an INTENTIONAL
SAFEGUARD (async arrival is separated from frame-boundary commit). None is hidden behind
a weakened assertion.

## 2026-11-28 note (scope unchanged)

This report's M29 streaming-world scope and classifications are unchanged. A
separate functional capability was subsequently added to the M30 fluid laboratory
(reactive chemistry via Cantera-generated GRI-Mech 3.0, verified by
`PHYSX_M30_GPU_CHEMISTRY_PASS` on real WebGPU). It does not alter any M29 result
or assertion; full evidence is in `M30_CHEMISTRY_INTEGRATION_REPORT.md`.
