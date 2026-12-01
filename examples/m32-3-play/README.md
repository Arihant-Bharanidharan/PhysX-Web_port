# Streamed WebGPU world

From the repository root, run `node scripts/m32_3_play_gate.mjs`. It creates a
fresh local package consumer and a small, losslessly compressed three-region
world in an ignored `build/m32-3-play-*` directory, then runs the serial browser
integration check. The log identifies that directory in its page URL.

To play it interactively, start `node scripts/m19_local_server.js . 8088` and
open `http://127.0.0.1:8088/examples/m32-3-play/?fixture=NAME`, replacing
`NAME` with the generated directory name. Use WASD or the arrow keys. Chrome
must expose WebGPU; physics and rendering share one GPU device.

The gate compares the same scene at cold progressive, cold eager, and warm
asset-cache startup. Asset byte counts exclude SDK and renderer modules; the
separate Resource Timing count includes requested same-origin resources. Heap
numbers are browser-reported JavaScript heap samples. When supported, one
user-agent memory snapshot is taken after gameplay; it is not a peak or total
process/GPU memory measure. On Windows the runner also samples the sum of the
Chrome process-tree working sets across the complete three-mode run; shared
pages may be counted more than once and GPU driver memory is excluded. The runs are sequential in one browser, so GPU shader and driver caches
and run order can affect latency; they do not establish a speedup. Frame timing
includes physics, readback, rendering, and an explicit GPU queue-completion
wait. The fixture is intentionally small and is not a production game benchmark.

## Recorded local run

On Intel `gen-12lp` WebGPU, a fresh packaged consumer ran the same 123-frame
trajectory in all three modes. Progressive, eager, and warm-cache respectively
transferred 452, 1,304, and 0 asset bytes before the first playable frame. The
complete cold asset transfer was 1,304 bytes for 50,937 canonical bytes; this
highly repetitive fixture is not representative compression evidence. The
respective first-playable times were 4,505, 1,255, and 1,820 ms, and peak sampled
JavaScript heaps were 20.6, 21.7, and 31.0 MB. In the same order, the largest
observed frame gaps were 1,744, 230, and 208 ms; the GPU-completed frame rates
were 21.5, 30.1, and 30.8 frames/s. The first run incurred cold GPU setup and
the samples are not controlled speedup evidence. Total browser/driver memory
was not measured.

The trajectory moved the player from x=1 to x=12.22, observed a collision
velocity of 0.93 after requesting 8 units/s, and activated the next M29 region
before crossing its boundary. WebGPU render-target readback contained 53
distinct colors. The cache/recovery gate separately verified a deliberately
interrupted browser transfer, exact SHA-256 reconstruction, and a 275-byte
incremental Zstandard transfer after an unchanged chunk was cached.

The targeted M32.2 equivalence gate additionally measured 15 GPU-completed
steps after five warmups. On this run, fast-mode baseline/optimized throughput
was 18.0/109.0 steps/s and deterministic throughput was 72.0/101.9 steps/s;
the two sampled body states matched exactly in each mode. These single,
sequential samples are not a statistically controlled hardware speedup claim.

A separate instrumented run recorded post-game user-agent memory snapshots of
21.0, 21.0, and 21.0 MB for progressive, eager, and warm respectively. Across
the entire three-mode run, 23 operating-system samples yielded a maximum sum
of Chrome process working sets of 1.21 GB. That sum may double-count shared
pages, excludes GPU driver allocations, and is not a per-mode or exact peak.
