# Examples

Every snippet imports only the `physx-web` package. Repository `examples/webgpu-*`
directories are internal gate harnesses that import repo-internal paths; they are
not copy-ready public labs.

## Box dropping onto a plane

```js
import { createPhysics } from "physx-web";

const physics = await createPhysics();
await physics.addGroundPlane();
const body = await physics.addBox({
  position: [0, 3, 0],
  halfExtents: [0.5, 0.5, 0.5],
  mass: 1,
});
for (let i = 0; i < 120; i++) await physics.step(1 / 60);
console.log((await physics.getBodies()).find((b) => b.id === body.id));
await physics.dispose();
```

## Raycast and body state

```js
import { createPhysics } from "physx-web";

const physics = await createPhysics();
await physics.addGroundPlane();
await physics.addSphere({ position: [0, 1, 0], radius: 1, mass: 1 });
await physics.step(1 / 60);

const hit = await physics.raycast([0, 1, 5], [0, 1, -5]);
if (hit?.hit) {
  // QueryHit.body is a numeric id; setVelocity takes a BodyHandle. Resolve
  // the handle from the body state (BodyState extends BodyHandle) first.
  const target = (await physics.getBodies()).find((b) => b.id === hit.body);
  if (target) await physics.setVelocity(target, [1, 0, 0]);
}
console.log(await physics.getBodies());
await physics.dispose();
```

## Checkpoint round-trip

```js
import { createPhysics } from "physx-web";

const physics = await createPhysics();
await physics.addGroundPlane();
await physics.addBox({ position: [0, 2, 0], halfExtents: [0.5, 0.5, 0.5], mass: 1 });
const checkpoint = await physics.createCheckpoint();
await physics.step(1 / 60);
await physics.restoreCheckpoint(checkpoint);
const snapshot = await physics.serialize(); // Uint8Array
console.log("bytes:", snapshot.byteLength);
await physics.dispose();
```

## Explicit WebGPU backend

```js
import { createPhysics, BackendUnavailableError } from "physx-web";

try {
  const physics = await createPhysics({ backend: "webgpu" });
  console.log(physics.backendDetail);
  await physics.dispose();
} catch (err) {
  if (err instanceof BackendUnavailableError) {
    console.error("WebGPU unavailable; no silent WASM downgrade:", err.message);
  } else throw err;
}
```

## Transactional editor scene

```js
import { createEditor } from "physx-web/editor";

const editor = await createEditor();
editor.beginTransaction("add pair");
const a = editor.createBody({ position: [0, 1, 0], halfExtents: [0.5, 0.5, 0.5] });
const b = editor.createBody({ position: [2, 1, 0], halfExtents: [0.5, 0.5, 0.5] });
editor.commitTransaction();

editor.undo();                 // both bodies removed, generation restored
editor.redo();                 // both bodies back
editor.updateBody(a, { position: [0, 3, 0] });
const doc = editor.serialize();
await editor.dispose();
```

## Chemistry capability check

```ts
import { capabilitiesFor, assertCapability, PXW_CHEM_CAPS, PXW_CHEM_BACKEND } from "physx-web/chemistry";

const gpu = capabilitiesFor(PXW_CHEM_BACKEND.NATIVE_GPU);
console.log(gpu); // { backend: 1, caps: 0x080d, withheld: [...] }

// Throws CapabilityError when the bit is not advertised.
assertCapability(PXW_CHEM_BACKEND.NATIVE_GPU, PXW_CHEM_CAPS.THERMO);
```

## Advanced scene and formats

```js
import { createAdvancedScene, getFormats, subsystems } from "physx-web/advanced";

const formats = await getFormats();          // M27_FORMAT, M27_NORMALS_STRATEGY, M27_WGSL_SOURCES
const kernelEngine = await subsystems.kernelEngine();
const scene = await createAdvancedScene();
console.log(formats, typeof kernelEngine, typeof scene);
```
