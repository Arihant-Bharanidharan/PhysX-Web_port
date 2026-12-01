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
| Large | 124,723,318 B / 40,610,346 B | 0.56–2.62 s; median 1.54 s | 33.05–33.76 s; median 33.22 s | 0.50–1.09 s; median 0.54 s | 452 B |

Small total network bytes to first playable were 1.177 MB progressive and
1.179 MB eager. Under the shaped link, the policy estimated progressive lower
than eager for the small fixture in all four trials; the separate policy
selftest selects eager for small fixtures under high-bandwidth/low-latency
inputs. Automatic-mode first-playable was not measured. Medium total network
bytes to first playable were 1.16 MB progressive versus 9.20 MB eager. Large
was 1.17 MB versus 41.79 MB. Large progressive startup was 21.5x faster by
the completed four-leg counterbalanced medians. Fixtures are locally generated geometry,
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

### M31.B latency follow-up (2026-12-01)

Implementation adds per-device, per-entry-point in-flight promise caching for
M24/M25 pipelines, including M20 rigid and M25 coupling kernels. Rejected
compilations clear their cache entry for retry. `scene.preparePipelines()` compiles
the measured gameplay kernels without dispatching simulation work; LIGHTSPEED
starts preparation after first-region activation and overlaps it with visual
setup. The profiled large run observed all 18 compute-pipeline calls before the
first playable frame and zero afterward. Cold results varied: one run spent
1,749 ms in pipeline preparation and summed asynchronous pipeline promise times
to 6,944 ms; another spent 272 ms in preparation and summed 758 ms. These sums
overlap and are API wait durations, not GPU CPU-time. Later same-process mode
samples summed 157 ms and 67 ms. WebGPU persistent binaries are not assumed.

The delivery API now accepts `{ urgent: true }`; required M29-region loads use
it. An urgent load can interrupt only a lower-priority active transfer with a
declared encoded length, retain a bounded partial response, and resume through a
validated HTTP byte range. Exact SHA-256 verification remains after decoding.
The targeted interruption test observed three requests, one preemption, one
range resume, zero integrity failures, and exact canonical bytes. Existing
deadline-ordering and adaptive-policy selftests also pass.

Automatic-mode browser runs selected progressive on the measured constrained
connection for all tiers: small 2.648 s, medium 2.704 s, and large 2.395 s to
first playable; each loaded 452 asset bytes before gameplay. A small-tier test
with a 100 MB/s, 1 ms estimator input selected and executed eager mode in
2.620 s, loading all 50,937 canonical bytes before play. The adaptive-policy
selftest independently selects eager for small high-bandwidth input and
progressive for a large asset.

Four of four counterbalanced observations completed on the locked
124,723,318 B generated fixture in P/E/E/P order. Progressive first-playable
was 2.511, 0.555, 0.574, and 2.620 s (median 1.543 s); eager was 33.107,
33.052, 33.326, and 33.760 s (median 33.217 s); warm was 0.528, 0.499,
1.091, and 0.554 s (median 0.541 s). Asset bytes before play were 452 B
progressive, 40,610,346 B eager, and 0 B warm. The completed fourth
progressive-first leg measured 2.620 s progressive, 33.760 s eager, and
0.554 s warm under the same 2 MB/s, 40 ms link. All twelve mode observations
retained render SHA-256
`e3177eb9fd1f5268071a6873c098405479ed05eb051befae50d578adb392d02c`.

Progressive large-tier frame-work p95 values in the three completed trials were
32.3, 29.5, and 30.5 ms (median 30.5 ms), compared with the prior report's 63.2
ms median. The final profiled run recorded a 50.5 ms frame-work p95, 66.6 ms
RAF-interval p95, 535 ms maximum RAF interval, and 63 RAF intervals over 50 ms
across 942 frames. Therefore the requested no-streaming-stalls-over-50-ms
target is **NOT MET**. Attribution shows the 535 ms interval included a 306 ms
first-frame GPU fence, 129 ms render submission, and a 130 ms main-thread long
task; another 405 ms interval included a 397 ms simulation step. Other stalls
overlapped asset requests and GPU uploads, but overlap is not proof of cause.
GC timing is unavailable in this Chrome build. The generated fixture's
simulation/readback costs and the remaining upload/network correlation need
further isolation before claiming a streaming-specific maximum.

The package built with strict TypeScript; the targeted lossless-delivery,
preemption, scheduling, and region-provider tests passed. Fresh package
creation and offline installation in a clean consumer passed. The M31.C WASM
changes are integrated at the current HEAD and type-check; no separate
types/runtime conflict remains. No MX450 was available; only an Intel
gen-12lp adapter was observed. Fixtures remain generated geometry, textures,
audio, and keyframes; no licensed third-party media or AAA-game performance is
claimed.

### Terminal A–D stall isolation (2026-12-01)

The large fixture was replayed in two fresh-profile orders, A/B/C/D and
D/C/B/A, with one Chrome/WebGPU process at a time. Each condition ran the same
123-frame trajectory (`f4046face627e7a981395dbf0a60751267b7bb93a346ffbc14edcf311c3d5cf7`)
and produced the same initial rendered-frame SHA-256 shown above. Conditions:
A all assets fetched, decoded, parsed, and uploaded before measured frames; B
33 optional assets downloaded without delivery decode or additional region
uploads; C those 33 assets loaded and decoded through delivery without GPU
uploads; D production prefetch, parse, upload, and activation. Collision data
was staged before measured frames in every condition. A includes full residency
setup in its 8.05–8.27 s playable time; B/C/D reached play in 2.95–3.85 s
with 1,083 manager-reported startup bytes. B transferred 40,609,263 encoded
asset bytes; C and D processed the 40,610,346 B canonical tier through the
delivery path.

| Condition | RAF p95 | Max RAF gap | Gaps >50 ms (123 frames) | Simulation p95 | State-readback p95 | Peak JS heap |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| A resident | 33.5–33.6 ms | 917–950 ms | 1–2 | 22.4–22.7 ms | 6.2–6.7 ms | 167–189 MiB |
| B download | 50.0–66.5 ms | 833–900 ms | 6–9 | 28.3–44.7 ms | 6.3–7.9 ms | 58–58 MiB |
| C decode | 150 ms | 850–900 ms | 26–33 | 91.4–109.8 ms | 29.2–30.1 ms | 309–313 MiB |
| D production | 150.1–199.9 ms | 800–867 ms | 31–33 | 84.6–108.5 ms | 61.0–68.3 ms | 410–490 MiB |

A's maximums are cold first-frame events, not streaming regressions: they
overlapped a 270–326 ms first GPU-completion wait and up to 401 ms simulation
and 127 ms render-submit work. Post-startup GPU completion fences had 4–6 ms
p95 latency. B adds a smaller stall count while downloading. C and D add
substantially more >50 ms gaps, higher simulation/readback times, and much
larger heaps. This establishes a streaming-workload regression against the
resident baseline, but not the cause of each gap: many C/D intervals overlap
slow simulation or state readback, and the GPU-upload preparation windows span
several yielded frames. The bounded uploader submitted 114 writes per full run,
capped each write at 1 MiB, and spent 138–148 ms cumulatively in write
submission. Long-task observation was inconsistent and GC timing unavailable.
The browser's `measureUserAgentSpecificMemory` API was unavailable; the table
therefore reports only the sampled `performance.memory` JS heap high-water mark.
Gzip used browser `DecompressionStream`; `workerDecodes` stayed at zero.
Aggregate decompression was 1.47–1.67 s in C and 1.04–1.08 s in D. Summed
persistent-cache operation time overlaps requests and was 2.55–3.71 s in C/D.

A 16 MiB in-memory LRU experiment reduced peak JS heap 18–32% in C/D, but
failed the existing warm-cache reuse gate and was reverted. A per-asset gzip
Worker experiment improved decode-only phase p95 in one sample, but the full
production run recorded more >50 ms intervals and longer main-thread tasks; it
was removed as an unverified tradeoff.

A single `maxConcurrent:1` production trial lowered RAF p95 to 116.6 ms and the
maximum to 567 ms, but still had 45 intervals above 50 ms; parsing took longer
and the result was not repeated. Production concurrency remains 2.

The clean packaged-consumer gate exercises the public streaming facade with
custom fetch/cache overrides, budgets, explicit decoder modes, priority and
urgent scheduling, actual transfer preemption and validated Range resumption,
cache clearing, telemetry, and a `PhysX.streaming` region provider. It passed
from an offline-installed tarball. Package verification passed 16/16 checks;
the clean consumer passed 11/11; lossless delivery, scheduling, preemption,
and provider tests passed. The three protected dirty PhysX files remain
untouched.

**M31.B remains PARTIAL.** The mandatory zero streaming-induced >50 ms target
is not met: C/D recorded 26–33 such intervals versus 1–2 resident-only. Gzip
decoding is not worker-based, and the contribution of decoding, persistent
cache, simulation, readback, and uploads remains insufficiently isolated to
claim a fix. MX450 remains unqualified; only Intel gen-12lp was observed.
Benchmark JSON under `build/m32-3-play-*` is local evidence and is not shipped.
No lossy setting is enabled; canonical-byte and GPU texture readback checks
passed.

### M31.B memory and latency closure (2026-12-01)

The delivery manager now routes gzip through its existing bounded decoder
worker by default when the browser supports module workers and
`DecompressionStream`; `{ gzipMode: 'main' }` retains an explicit fallback and
`{ gzipMode: 'worker' }` fails closed when worker support is absent. The worker
receives the complete transfer buffer by ownership transfer, feeds it into
`DecompressionStream` as a single `ReadableStream` chunk (without constructing
a full-input `Blob` copy), allocates exactly the manifest-declared canonical
output once, copies each decoded chunk into that fixed output as it arrives,
checks its exact length, and transfers the output back. Existing SHA-256
verification still precedes cache insertion and delivery. Zstandard and
Meshoptimizer share the same worker lifecycle and transfer accounting.

The verified buffer lifetime is: network chunks are temporarily held until the
transfer completes; one exact assembled transfer buffer is produced and the
chunk references are released; worker-compatible buffers are transferred
without a second full-input copy; one canonical output buffer is decoded and
hashed; the in-memory content-addressed cache retains that manager-owned
buffer without cloning; IndexedDB still makes its isolated durable copy; and
each public caller receives its own copy. The decoded output is bounded by the
manifest byte length. Preempted partial ranges retain only the bounded chunks
needed for validated resumption. The worker high-water counter measures the
compressed input plus declared output reservations across active workers; it
does not include browser codec internals. Chrome does not expose worker-local
heap, and `measureUserAgentSpecificMemory()` was unavailable in this run, so
the worker value below is an accounted buffer reservation rather than a claim
of total worker-process memory.

The same large generated fixture was replayed in counterbalanced A/B/C/D and
D/C/B/A order, one WebGPU browser at a time, at 2 MB/s and 80 ms emulated
latency. Each mode produced the same 123-frame trajectory SHA-256
`f4046face627e7a981395dbf0a60751267b7bb93a346ffbc14edcf311c3d5cf7` and
rendered-frame SHA-256
`e3177eb9fd1f5268071a6873c098405479ed05eb051befae50d578adb392d02c`.
Numbers below are medians of the two counterbalanced observations; individual
values are in the local `build/m32-3-play-JYJdYQ/isolation/` JSON artifacts.

| Mode | RAF p95 | RAF gaps >50 ms / 123 frames | Largest RAF gap | Simulation p95 | State readback p95 | Peak JS heap | GPU-completed FPS | Post-start fence p95 | Worker decode evidence |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| A resident | 49.95 ms | 4 | 775 ms | 28.95 ms | 6.4 ms | 202 MiB | 24.60 | 4.05 ms | 37 / 124,723,318 B |
| B download only | 50.15 ms | 8.5 | 375 ms | 32.35 ms | 8.95 ms | 45.8 MiB | 25.17 | 5.45 ms | 4 / 18,169 B (initial scene only) |
| C download + decode | 75.1 ms | 25.5 | 383 ms | 51.55 ms | 17.2 ms | 179 MiB | 21.26 | 5.8 ms | 37 / 124,723,318 B |
| D full production preparation | 91.75 ms | 35 | 383 ms | 60.1 ms | 27.3 ms | 308 MiB | 18.82 | 4.9 ms | 37 / 124,723,318 B |

The measured incremental regression is material: C versus download-only B adds
25 ms RAF p95 and 17 gaps over 50 ms; D versus C adds 16.65 ms p95 and 9.5
gaps. Decode completion is worker-only in C/D (37 worker decodes, zero main
thread decodes), but simulation and state-readback p95 also rise substantially.
This supports CPU/memory contention from full-asset preparation, even with
main-thread decoding removed. Post-start fences remain around 4–6 ms p95, so
the data does not support attributing the C/D difference to sustained GPU
completion latency. D's upload submission measured 171–213 ms cumulatively
across the run; that sum spans all yielded preparation work and does not
establish upload time as the cause of individual RAF gaps. The A runs still
show cold/baseline long gaps (600–950 ms), so raw maximum gaps alone are not
attributable to streaming. The tested >50 ms acceptance remains unmet.

Worker decoded bytes matched the complete 124,723,318 B canonical tier in C/D.
The active transferred-input-plus-output reservation peaked at 11,105,075 B
(10.59 MiB) in C/D and returned to zero after work; B peaked at 17,621 B.
Sampled `performance.memory` heap peaks were 179 MiB in C and 308 MiB in D,
down from the preceding zero-gzip-worker C (309–313 MiB) and D (410–490 MiB)
observations. These heap and historical comparisons are browser-specific and
do not include a separately measured worker heap or GPU driver allocation.
Cold-profile IndexedDB operation-time sums were 2.05–2.38 s for C/D and
overlap concurrent requests; they are not wall-clock cache latency. The
targeted browser cache gate passed offline persistent reuse, corrupt-entry
repair, v1 migration, quota eviction, Zstandard and Meshoptimizer worker
reconstruction, incremental chunk reuse (275 B transferred), and interrupted
Range recovery (49,152 canonical bytes, 2 requests). The same-profile runtime
restart gate passed 45/45 warm hits with zero runtime bytes after a cold
45-request, 200,884-byte load.

`npm run typecheck`, `npm run build`, package verification (16/16), the clean
packaged Node consumer (11/11), lossless delivery, scheduling, urgent
preemption, and M29 provider selftests passed. The browser isolation driver now
fails if C/D do not report real worker decodes, transferred output bytes, a
nonzero bounded reservation peak, zero outstanding worker buffers at completion,
and actual background assets decoded. MX450 and worker-private heap remain
unqualified/unobservable in this environment. **M31.B remains PARTIAL** because
streaming still adds frequent >50 ms gaps; no new concurrency or simulation
settings were selected from these measurements.

## Final contention closure attempt (2026-12-01)

The adaptive scheduler now uses an explicit frame telemetry contract, integrated/discrete/desktop resource profiles, a reserved foreground lane, compressed-plus-decoded in-flight byte limits, per-request starvation deadlines, and a timer that retries deferred work even when no RAF callback arrives. After a deadline, a 300 ms bounded progress window admits consecutive chunks. Once frame reports have been absent for a full starvation interval, new background requests proceed as idle work. The public controls remain on the unified delivery API. The frame-policy self-test covers pressure throttling, recovery, foreground service, byte limits, starvation release, and idle restart.

The locked generated large fixture was rerun on Windows Chrome/WebGPU in fixed and adaptive modes, each with forward A/B/C/D and reverse D/C/B/A order, one browser at a time. The fixture used `hardwareConcurrency=8`, `deviceMemory=16 GiB`, forced `integrated` profile, total concurrency 3, configured background ceiling 2, and the same trajectory and rendering setup. The profiler settings supplied 2 MB/s and 80 ms to the adaptive estimator; browser transfer shaping was not independently enforced. All observations kept trajectory digest `f4046face627e7a981395dbf0a60751267b7bb93a346ffbc14edcf311c3d5cf7` and frame digest `e3177eb9fd1f5268071a6873c098405479ed05eb051befae50d578adb392d02c`.

| Mode | First playable median | Background completion median | RAF p95 median | RAF intervals >50 ms / 123 frames | Largest RAF gap median | Simulation p95 median | State readback p95 median | Peak JS heap median |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A resident | 4.6–5.2 s | — | 33–50 ms | 1–11 | 400–883 ms | 20.7–28.9 ms | 5.9–7.5 ms | ~164 MiB |
| B download only | 1.0–1.4 s | 0.42–0.69 s | 33–50 ms | 1–6 | 283–367 ms | 23–35 ms | 6–9 ms | 42–54 MiB |
| C download + decode, fixed | 0.99–1.29 s | 2.25 s | 66.7 ms | 19.5 | 350 ms | 44.8 ms | 13.8 ms | 174 MiB |
| C download + decode, adaptive | 1.31–2.93 s | 5.52 s | 75.1 ms | 34.5 | 475 ms | 51.9 ms | 16.7 ms | 170 MiB |
| D full preparation, fixed | 0.98–1.06 s | 4.19 s | 100 ms | 26 | 308 ms | 53.6 ms | 16.1 ms | 329 MiB |
| D full preparation, adaptive | 1.36–1.81 s | 9.29 s | 83.4 ms | 29.5 | 392 ms | 44.7 ms | 24.5 ms | 286 MiB |

The 50 ms criterion remains unmet: adaptive C/D still recorded 20–36 gaps above 50 ms and did not reduce them against fixed mode. D's adaptive RAF p95 improved by about 17 ms, but its gap count increased and median preparation time more than doubled. C regressed on both RAF p95 and gap count. The timer and idle-release changes prevent indefinite deferral; they do not yet produce an acceptable overall performance tradeoff.

Process CPU was sampled from the spawned Chrome process tree with `Get-Process` CPU-time deltas, normalized across eight logical processors. During fixed C/D the forward samples averaged 27.8%/24.4% total capacity, with reverse samples 28.2%/22.5%; worker wall-busy time was about 1.16–1.55 s while decoding 118.9 MiB canonical output. Adaptive CPU varied from 4.4% to 24.8% in C/D across the two orders. This supports additional CPU activity during decode, but it does not prove that CPU or shared-memory bandwidth caused the simulation/readback changes. Windows exposes no DRAM bandwidth counter here. JS heap peaked around 174 MiB for fixed C and 311–347 MiB for fixed D; Chrome process working set was about 0.89–1.28 GiB. `measureUserAgentSpecificMemory()` was unavailable, so worker-private heap and GPU-driver allocations remain unmeasured; the worker input/output reservation peaked at 5.3–10.6 MiB. Measured post-start GPU completion-fence p95 was 3.9–8.1 ms in the representative C/D forward runs, with maxima 4.9–22.7 ms. Stall attribution remained mixed: fixed D had preparation overlap for 8 of 25 long gaps and long tasks for 5; adaptive D had no recorded preparation overlap and one long task, while the remaining gaps still exceeded the acceptance threshold. Resource-request overlap is correlation, not proof of cause.

The updated fresh package passed strict TypeScript, build, 16/16 package checks, and an 11/11 clean packed Node/WASM consumer. The packaged browser isolation passed both orders with exact trajectory/frame hashes and 33 worker decodes of 124,705,149 B in C/D. Frame-policy, scheduling, urgent-preemption, lossless-delivery, M29 region-provider, Range-resume, and adaptive-estimator self-tests passed. **M31.B remains PARTIAL**: the requested frame-stall acceptance target is still not met, worker-private memory and shared-memory bandwidth cannot be measured with the available browser/OS telemetry, and the tested GPU configuration is the current Intel integrated path only; MX450 qualification is not established by this run.

## Root-cause closure attempt (2026-12-01)

The SDK now defaults to the previously measured fixed background policy; adaptive remains an explicit public option. This reflects the locked comparison above: adaptive D increased median background completion from 4.19 s to 9.29 s without reducing the >50 ms gap count (26 to 29.5), while adaptive C worsened both p95 and gap count. The change retains the developer override and does not alter integrity, persistence, or preemption.

Chrome DevTools Protocol traces were captured for fixed A/B/C/D and reverse D/C/B/A runs with main-thread, V8 GC, renderer scheduler, compositor/GPU, memory, and loading categories. Long traces contain main-thread work attributed to GPU upload code (individual nested events around 58–122 ms), IndexedDB callbacks (up to about 72 ms), and WebGPU command-buffer/flush events on the GPU thread (up to about 404 ms). These events overlap and trace durations include nested work; they do not by themselves establish which operation caused an individual RAF gap. GC pause observations were highly variable between traces (CrRendererMain maxima from about 24 to 99 ms); worker GC maxima were about 2.5 ms. This does not establish GC as the dominant cause.

Controlled fixed-D runs disabled IndexedDB persistence and, separately, optional remote-region GPU uploads. The no-IDB run removed IndexedDB timing as expected but did not consistently reduce RAF p95 or >50 ms gaps against the two baseline runs. Skipping the optional remote uploads also did not improve p95/gap count. These small repeated trials were noisy and show neither operation as the demonstrated dominant stall cause. Allocation/copy and browser scheduling could not be isolated with available browser telemetry. `measureUserAgentSpecificMemory()` did not provide worker-private heap; process working set is not a reliable per-worker or GPU allocation measure.

The Windows Performance Recorder CPU/GPU profile was attempted, but WPR refused to start with policy error `0xc5585011` (“Failed to enable the policy to profile system performance”). `xperf`, WPA, PerfView, and Intel PCM were unavailable. Consequently CPU scheduling and shared-memory bandwidth were not measured with a native profiler in this environment.

The demo's Three.js path awaits `world.step()` and then reads authoritative body state every frame to update the rendered body/camera and drive collision/region logic. The existing M27 GPU-resident renderer interop belongs to a separate renderer API and cannot be consumed by this Three.js renderer directly. A tentative reusable readback-buffer/fence change was tested, had no repeatable measured benefit, and was reverted. No correctness-preserving readback optimization is claimed.

**Closure remains PARTIAL.** Fixed scheduling is restored as the default and Chrome tracing plus controlled operation-disable evidence are available, but no single background operation was causally isolated as dominant, no measurable latency fix was established, and the pre-existing steady-state requirement of no streaming-induced stalls above 50 ms remains unmet. No claim is made that all >50 ms intervals are streaming-induced: resident runs also show long baseline gaps. The next useful evidence requires a successful native profiler or a lower-overhead per-operation browser experiment; this does not qualify the current build for the requested stall acceptance.
