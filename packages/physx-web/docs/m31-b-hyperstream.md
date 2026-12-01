# Adaptive delivery and startup profiling

`PhysX.assets.chooseAdaptiveDelivery` (also exposed under `PhysX.streaming`)
returns an inspectable estimate using caller-provided asset sizes, available
representations, network bandwidth and latency, decode throughput, priority,
cache status and memory budget. It recommends eager loading when its predicted
extra wait is within the caller's tolerance. The estimate is not a transfer
manager. `selectAdaptiveRepresentations(manifest, decision, representations)`
applies its choices only to explicitly supplied identity, gzip or Zstandard URLs
while retaining canonical digests. Pass the returned manifest to the existing
delivery manager. This does not bundle HTTP requests.

The existing progressive loader still checks exact SHA-256 and supports its
bounded queue, IndexedDB cache, recovery and lossless compression. Its telemetry
now reports sums of per-operation elapsed network, decompression, hashing and
persistent-cache times; operations may overlap, so these sums are not additive
wall-clock startup time. A cache time can include integrity revalidation.
The IndexedDB cache uses a small metadata store for eviction and migrates v1
entries in the upgrade transaction. Payload reads use read-only transactions;
recency touches are queued separately and are therefore eventually consistent.
Meshoptimizer vertex streams are decoded without quantization or filters,
using an optional worker and the same canonical-byte verification. Zstandard
and gzip continue to be supported. The benchmark server can serve runtime
JavaScript using Node's Brotli encoder with `--runtime-br`; production hosts
must configure their own compression and runtime caching.
`load(id, signal, { priority, deadlineMs })` can prioritize queued work; an
earlier `performance.now()` deadline wins, then larger priority, with FIFO
ordering for ties. A newly urgent waiter promotes an existing queued request.
The queue has a configurable `maxPending` and fails with a capacity error when
full; callers must retry or reduce production. Active downloads are not
preempted. Region prerequisites receive higher priority than optional prefetch.

For a rigid-only WebGPU workload, pass `{ deferFluid: true }` to
`renderInterop.initializeWebGPUDevice`. The default behavior is unchanged. If
fluid is subsequently needed, call `await backend.loadFluid()` on the backend
returned by `getDeviceBackend(device)` before the synchronous
`scene.createFluidDomain()`. This defers an optional module; it does not alter
physics settings or simulation fidelity.

The small benchmark's first browser session pays device and shader initialization
costs regardless of loading mode. `scripts/m31_b_counterbalanced.mjs` runs both
orders in fresh profiles; the results below use localhost and shaped networking.

## Qualification run (2026-12-01)

Medium and large tiers used four serial fresh browser profiles in counterbalanced
order P/E/E/P. The local server capped aggregate delivery at 2,000,000 B/s with
40 ms added latency and at most two concurrent transfers. Runtime JavaScript used
Brotli Q4. Fixture, simulation and render settings were identical. Eager,
progressive and IndexedDB-warm modes produced the same initial rendered-frame
SHA-256: `e3177eb9fd1f5268071a6873c098405479ed05eb051befae50d578adb392d02c`.

| Tier | Canonical / encoded assets | Progressive first playable | Eager first playable | Warm cache | Asset bytes before playable |
| --- | ---: | ---: | ---: | ---: | ---: |
| Small | 50,937 B / 1,304 B | 1.22–6.86 s; median 2.39 s | 0.70–4.02 s; median 2.56 s | 0.73–1.09 s | 452 / 1,304 / 0 B |
| Medium | 24,060,022 B / 8,030,256 B | 0.73–3.40 s; median 1.99 s | 8.67–16.08 s; median 9.49 s | 0.95–1.29 s | 452 B |
| Large | 124,723,318 B / 40,610,346 B | 1.20–4.72 s; median 3.00 s | 35.34–41.22 s; median 37.08 s | 1.01–2.02 s | 452 B |

Small total network bytes to first playable were 1.177 MB progressive and
1.179 MB eager. Under the shaped link, the policy estimated progressive lower
than eager for the small fixture in all four trials; the separate policy
selftest selects eager for small fixtures under high-bandwidth/low-latency
inputs. Automatic-mode first-playable was not measured. Medium total network
bytes to first playable were 1.16 MB progressive versus 9.20 MB eager. Large
was 1.17 MB versus 41.79 MB. Large progressive startup was 12.4x faster by
counterbalanced medians. Fixtures are locally generated geometry,
RGBA8 textures, PCM WAV and keyframe records, not third-party media.

Small frame-time p95 was 31.7–46.1 ms progressive and 31.6–41.6 ms eager; its
largest intervals reached 1.33 s in cold GPU-start runs. Large progressive
frame-time p95 was 45.8–68.4 ms (median 63.2 ms), versus
108.6–137.4 ms eager (median 120.6 ms). Progressive maximum measured frame
intervals ranged 286 ms–1.90 s, with 80–142 intervals over 50 ms per run. The
streaming-stall acceptance is NOT MET: the event still has frequent >50 ms
intervals and a highly variable spike. This headless benchmark times serial
simulation/readback/render calls, not display-vsync presentation. Large peak
reported JS heap was 334–523 MB; user-agent memory samples were about 171–296
MB. Maximum sampled Chrome process-tree working set was about 1.70 GB; shared
pages can be counted twice and GPU-driver memory is excluded. GPU-fenced
throughput was 16.8–30.1 completed frames/s on the reported Intel gen-12lp
adapter. Its exact model was not exposed; MX450 is unqualified.

An opt-in `--gpu-profile` run measured 21 shader-module calls at 3–5 ms total,
15 asynchronous compute-pipeline calls at 908 ms total on the cold progressive
sample (largest 131 ms), and 3 render-pipeline calls below 1 ms. Later modes in
the same process took 19–23 ms total for compute-pipeline calls. The backend
caches pipeline objects after first use; WebGPU exposes no portable persistent
pipeline-object cache. Cold compilation remains a startup spike. In the profiled
sample GPU-device readiness was 2.90 s, first physics step 4.04 s, and render
submission 4.22 s. WASM and physics cooking were not used by this fixture.

The runtime-cache restart gate used two separate Chrome processes with the same
profile: runtime transfer fell from 177,335 bytes and zero hits to zero bytes
and 43/43 hits. Browser cache/recovery checks passed offline reuse, v1 migration,
corrupt-payload recovery, interrupted Range resumption, exact Zstandard and
Meshoptimizer reconstruction, and a 275 B incremental update. Production cache
headers and negotiation remain the deployer's responsibility.

## Closure status

**M31.B remains PARTIAL.** Verified: adaptive policy/API, priority/deadline
scheduling and backpressure, metadata-only eviction, persistent-cache reuse and
recovery, exact lossless decoding, bounded texture uploads, lazy optional fluid
loading, strict package build, and substantial constrained-network first-playable
improvement on medium and large generated fixtures.

Remaining blockers:

- The streaming frame-stall goal remains unmet. Per-phase measurements inside
  physics step/readback/render intervals are not separated, leaving non-startup
  spike sources unresolved.
- No locked pre-change package/harness run isolates the delta from each
  optimization. Eager/progressive results establish a delivery comparison, not
  the individual before/after impact of every code change.
- The adaptive demo's real automatic-mode first-playable behavior is not yet
  measured. Under the shaped small fixture it chose progressive, while the
  policy selftest selects eager under a high-bandwidth/low-latency estimate.
- No externally licensed representative media set was benchmarked; the bounded
  geometry/texture/audio/keyframe fixtures were generated locally.
- Cold compute-pipeline creation dominates the first physics step; no
  prewarm optimization was implemented. Only one Intel gen-12lp adapter was
  qualified. NVIDIA MX450 and other devices remain unqualified.

Benchmark JSON under `build/m32-3-play-*` is local evidence and is not shipped.
No lossy setting is enabled; canonical-byte and GPU texture readback checks
passed.
