# Editor guide

`physx-web/editor` adds a transactional layer over the simple session API. It is
useful for tools that need undo/redo, timeline seeking, and generation-checked
handles.

```ts
import { createEditor, StaleHandleError } from "physx-web/editor";

const editor = await createEditor();
```

`createEditor` accepts the same `PhysicsOptions` as `createPhysics`, including
`backend`, `gravity`, `device`, `nativeHost`, and `wasmFactory`.

## Handles and generation

Editor mutations are synchronous and return `BodyHandle` values. Every handle
carries `{ id, generation, kind }`. A handle created before a topology-changing
commit is stale and throws `StaleHandleError` on use.

```ts
import { createEditor, StaleHandleError } from "physx-web/editor";

const editor = await createEditor();
const handle = editor.createBody({ position: [0, 1, 0], halfExtents: [0.5, 0.5, 0.5] });

editor.beginTransaction("delete body");
editor.destroyBody(handle);
editor.commitTransaction(); // generation increments

try {
  editor.updateBody(handle, { position: [0, 3, 0] });
} catch (err) {
  if (err instanceof StaleHandleError) console.log("handle no longer valid");
}
```

Generations increment on topology-changing commits and on `load()`.
Undo/redo restores both state and generation consistently.

## Transactions, undo, and redo

```ts
const editor = await createEditor();

editor.beginTransaction("add pair");
const a = editor.createBody({ position: [0, 1, 0] });
const b = editor.createBody({ position: [2, 1, 0] });
editor.commitTransaction();

console.log(editor.canUndo, editor.canRedo);
editor.undo();
editor.redo();
editor.rollbackTransaction(); // discard the current open transaction
```

Use `bulkCreateBodies(descs)` and `bulkDestroyBodies(handles)` for batch edits.

## Timeline

```ts
await editor.seek(120);
await editor.replay(0, 120);
const baked: Uint8Array = editor.bake(0, 120);
```

## Document round-trip

```ts
import { createEditor, type EditorDocument } from "physx-web/editor";

const a = await createEditor();
a.createBody({ position: [0, 1, 0] });
const doc: EditorDocument = a.serialize();
console.log(doc.format, doc.version, doc.createdAt); // "physx-web-editor", 1, ISO date

const b = await createEditor();
b.load(doc); // generation increments

const unsubscribe = b.onGenerationChange((generation) => console.log("generation", generation));
unsubscribe();

await a.dispose();
await b.dispose();
```

`EditorDocument` is `{ format: "physx-web-editor", version: 1, createdAt: string,
scene: unknown, timeline: unknown }`. Treat `scene` and `timeline` as opaque; see
[serialization](serialization.md).

## Scope note

The editor adapter is a tool-facing API. It does not expose renderer widgets or a UI
framework binding, and it does not add physics capabilities beyond the underlying
session.
