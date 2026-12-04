# Quickstart

## 1. Discover what is available

```js
import { discoverBackends } from "physx-web";

const reports = await discoverBackends();
for (const r of reports) {
  console.log(r.kind, r.available, r.selection, r.reason ?? "");
}
```

`kind` is one of `"webgpu"`, `"cpu-wasm"`, `"native-cpu"`, `"native-cuda"`.

## 2. Create a session

```js
import { createPhysics } from "physx-web";

const physics = await createPhysics({
  backend: "auto",          // default: WebGPU, then WASM (reported)
  gravity: [0, -9.81, 0],
});

console.log(physics.backend);       // selected BackendKind
console.log(physics.backendDetail); // full BackendReport
console.log(physics.generation);    // increments on topology changes
```

## 3. Add bodies

```js
const ground = await physics.addGroundPlane({ mode: "static" });

const box = await physics.addBox({
  position: [0, 2, 0],
  rotation: [0, 0, 0, 1],
  halfExtents: [0.5, 0.5, 0.5],
  mode: "dynamic",
  mass: 1,
});

const ball = await physics.addSphere({ position: [1, 4, 0], radius: 0.5, mass: 1 });
const capsule = await physics.addCapsule({ position: [-1, 3, 0], radius: 0.4, halfHeight: 0.6, mass: 1 });
```

A `BodyHandle` carries `id`, `generation`, and `kind`. Keep it; mutations validate
the generation.

## 4. Step and read state

```js
for (let i = 0; i < 180; i++) await physics.step(1 / 60);

for (const body of await physics.getBodies()) {
  console.log(body.id, body.position, body.linearVelocity, body.angularVelocity);
}

await physics.setVelocity(box, [0, 3, 0]);
```

## 5. Query

```js
const hit = await physics.raycast([0, 3, 6], [0, 3, -6]);
if (hit?.hit) {
  console.log({ body: hit.body, distance: hit.distance, position: hit.position, normal: hit.normal });
}
```

## 6. Checkpoint and restore

```js
const checkpoint = await physics.createCheckpoint();
await physics.step(1 / 60);
await physics.restoreCheckpoint(checkpoint);
```

## 7. Serialize and clean up

```ts
const bytes: Uint8Array = await physics.serialize();
await physics.removeBody(ball);
await physics.removeBody(capsule);
await physics.dispose();
```

See [examples](examples.md) for focused recipes and
[API reference](api-reference.md) for every method and type.
