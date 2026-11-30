# M32 lossless progressive delivery (current scope)

`PhysX.assets.createProgressiveDelivery` and `PhysX.streaming.createProgressiveDelivery`
are the same lazy async function. The loader transports **canonical bytes** to the
existing asset decoders and stages region prerequisites before invoking the
existing M29 world's `activateRegion` method. It is not a renderer, asset
parser, physics engine or second streaming-world scheduler.

```ts
import { PhysX, type DeliveryManifest } from "physx-web";

const manifest: DeliveryManifest = {
  version: 1,
  assets: [{
    id: "collision-0",
    url: "/assets/collision-0.gz",
    sha256: "...64 lowercase hex characters...",
    byteLength: 4096,
    encoding: "gzip",
  }],
  regions: [{ id: "0,0,0", required: ["collision-0"] }],
};
const delivery = await PhysX.assets.createProgressiveDelivery(manifest, {
  maxConcurrent: 2,
  cacheBudgetBytes: 64 * 1024 * 1024,
});
const verified = await delivery.stageRegion("0,0,0");
// Supply verified.required bytes to your existing collision/navigation prep
// and M29 region provider, then wait until M29 reports STAGED.
await prepareM29Region(verified.required);
await delivery.activateRegion("0,0,0", streamingWorld);
```

The manifest hash and length describe the **original byte sequence after
decoding**, not a visually similar representation. Canonical originals should
be retained by the game's build pipeline. `encoding: "gzip"` means a `.gz`
asset served as ordinary bytes; do not also set HTTP `Content-Encoding: gzip`.
`identity` preserves already compressed source files exactly. Asset records
may depend on other records; cycles and missing dependencies are rejected.
Each asset is an independently verifiable chunk, at most 256 MiB. Large
content should be split into separate chunks. The loader uses Web Crypto
SHA-256 and fails closed on missing crypto, incorrect lengths, malformed gzip,
or hash mismatches. It returns copies of verified bytes so a caller cannot
mutate the in-memory cache.

Region `required` entries must include all collision, navigation and other
data needed for authoritative simulation. `stageRegion` returns verified bytes
for the caller's existing decoder/cooker and M29 provider. It does not stage
M29 itself. `activateRegion` loads and verifies required assets, then requires
`world.getRegionResidency(id).state === "STAGED"` before delegating to M29.
It fails closed for an unstaged M29 region. `optional` entries are fetched explicitly with
`prefetchRegion`; they never block simulation activation. Full-fidelity visual
presentation remains the application's decision: wait for optional assets if
they are required for that mode. The loader never substitutes lower-detail
data or changes simulation quality.

The download queue defaults to two concurrent requests, a 64 MiB in-memory
cache, a 128 MiB estimated transient budget, and a 16 MiB maximum chunk.
These are configurable within implementation limits. Transient reservations
estimate up to five times a chunk's decoded size plus 64 KiB; they are a
conservative scheduler bound, not an exact browser memory measurement.
Identical SHA-256 asset identities
reuse cached data; the cache evicts least-recently-used entries and inserts
only after successful verification. `cancel(id)` aborts the matching
content-addressed request, including other callers sharing it. A caller's own
`AbortSignal` only cancels that caller's wait while other callers still need
the same content. Aborted and corrupt responses are not cached. Browser storage can be evicted: persistent
OPFS/IndexedDB storage, quota policy, HTTP range/resume, update manifests,
worker decode, GPU upload backpressure and offline reuse remain open M32 work.

`getTelemetry().transferredBytes` counts encoded payload bytes consumed by
the loader, including integrity-failed payloads. It does not include HTTP
headers and cannot infer wire bytes when the browser transparently decodes
HTTP Content-Encoding. Use Resource Timing or network instrumentation for
browser transfer measurements.

Reproduce the narrow fixtures:

```sh
cd packages/physx-web
npm run build
node scripts/m32-lossless-delivery-selftest.mjs
cd ../..
PHYSX_GATE_BELOW_NORMAL=1 node scripts/m32_delivery_browser_gate.mjs
```

The selftest uses nine deterministic assets in two regions and checks exact
decoded bytes, corruption rejection, immediate queued cancellation, cache ownership and bounded
requests. The browser gate compares eager and progressive loading with fresh
Chrome profiles over localhost and reads `PerformanceResourceTiming` transfer
sizes. Its `prerequisiteReadyMs` is the time to verified bytes plus a stub
activation callback against a state marked STAGED. It does not render a frame
or demonstrate a genuinely playable M29 game. It is a small synthetic fixture,
not an AAA game download model.
