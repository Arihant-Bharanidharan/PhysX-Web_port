# M32 WASM handle lookup cache

The scalar WASM SDK caches its C-handle to public-handle lookup until the
handle table changes. Creation, removal, clear and restore invalidate it;
session disposal releases it. Simulation and solver configuration are unchanged.

On the i5-11320H laptop, Node 22.4.0, `scripts/m32_wasm_benchmark.mjs
--bodies 512 --trials 500 --warmup 50`, the original median/p95/p99 was
0.2838/0.6287/1.1945 ms. Three cached runs measured median 0.0714, 0.1042,
and 0.0870 ms, with p95 0.1596, 0.2584, and 0.2604 ms. Each timed operation
reads body states and raycasts after the same warm-up; all checksums were
9750.000357627869 and checkpoint byte round trips passed. These are
single-process SDK access measurements, not physics step throughput; host
load varies. Both versions retained a 17,039,360-byte WASM heap and had zero
timed WASM malloc/free calls. The cache retains one map per session.

`scripts/m32-handle-cache-test.mjs` checks mutation invalidation and rejection
of a removed handle. Independent review identified pre-existing limitations:
cross-session handles can share ids/generations, checkpoint restore may report
success on a zero C ABI return and does not restore topology, and body removal
does not check native destruction before discarding its JS handle. These are
not qualified by this optimization's tests.
