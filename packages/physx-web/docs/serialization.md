# Serialization

`physx-web` has three serialization surfaces: session snapshots, versioned physics
recordings, and editor documents. They are distinct formats; do not mix them.

## Session snapshots and checkpoints

```js
import { createPhysics } from "physx-web";

const physics = await createPhysics();
await physics.addGroundPlane();
await physics.addBox({ position: [0, 2, 0], halfExtents: [0.5, 0.5, 0.5], mass: 1 });

const checkpoint = await physics.createCheckpoint();
await physics.step(1 / 60);
await physics.restoreCheckpoint(checkpoint);

const bytes = await physics.serialize(); // Promise<Uint8Array>
console.log(bytes.byteLength);
await physics.dispose();
```

`createCheckpoint()` returns an opaque `CheckpointHandle` (`{ id, generation }`).
`serialize()` returns `Uint8Array`. The byte layout is an internal versioned binary
format: persist bytes as an opaque blob and do not parse or patch fields. Versioned
binary checkpoints and GPU state snapshot/restore are the underlying mechanisms.

On the advanced WebGPU scene, checkpoint controls are richer:
`createCheckpoint`, `rollbackToFrame`, `forkCheckpoint`, `releaseCheckpoint`,
`getCheckpointStats`, and `setCheckpointMemoryBudget`. Checkpoints are bounded by a
memory budget.

## Recordings (M26 container)

```js
import { loadRecording } from "physx-web/advanced";

// `bytes` is a previously captured Uint8Array recording.
const replay = await loadRecording(bytes);
```

Recordings use a versioned binary container (M26 format) with frame-based branching
and seek. The low-level parser `m26ParseRecording` is module-internal; use
`loadRecording`. Advanced recorder/replay is exposed through the production scene and
subsystem loaders, not through a standalone published schema.

## Editor documents

```ts
import { createEditor, type EditorDocument } from "physx-web/editor";

const editor = await createEditor();
const document: EditorDocument = editor.serialize();
const restored = await createEditor();
restored.load(document); // generation increments
```

The document wrapper is:

```ts
interface EditorDocument {
  format: "physx-web-editor";
  version: 1;
  createdAt: string;
  scene: unknown;
  timeline: unknown;
}
```

Check `format` and `version` before loading. `scene` and `timeline` are opaque payloads;
`bake(fromFrame, toFrame)` returns a `Uint8Array` for a baked frame range.

## Compatibility guidance

- Treat all binary payloads as opaque across package versions. There is no published
  on-disk schema guarantee beyond the explicit `format` and `version` fields on the
  editor document wrapper.
- `serialize()` on a session and `bake()` on an editor are asynchronous vs. synchronous
  respectively; do not assume they produce the same bytes.
- Gate markers associated with these features (`M24_WEBGPU_ROLLBACK_PASS`,
  `M26_PHYSICS_RECORDER_REPLAY_PASS`) are source-defined literals, not results
  executed to produce this documentation. See [limitations](limitations.md).
