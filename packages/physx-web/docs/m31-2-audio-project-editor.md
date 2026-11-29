# M31.2 — optional audio, project persistence, and additive editor composition

This document describes the three shipped files for M31.2 Lane E:

| File | Role |
|---|---|
| `packages/physx-web/src/audio.ts` | Optional positional audio facade over Web Audio (`createSpatialAudio`, `src/audio.ts:506`). |
| `packages/physx-web/src/project.ts` | Versioned project persistence over OPFS/IndexedDB (`createProjectStore`, `src/project.ts:499`). |
| `packages/physx-web/src/editor.ts` | **Append-only** advisory entity composer (`createEntityComposer`, `src/editor.ts:537`). |
| `packages/physx-web/scripts/m31-2-audio-project-selftest.mjs` | Deterministic Node selftest for all three. |

All three are optional layers. They do not import each other, do not call `fetch()`, do not require a
server, and do not introduce a JavaScript physics fallback. The editor changes are strictly additive:
the pre-existing `editor.ts` bytes and export lines are an exact prefix of the working copy; the
selftest enforces this from `git show HEAD:...`.

## 1. Spatial audio (`audio.ts`)

### Contract

- The `AudioContext` is injected through `deps.createAudioContext` (`src/audio.ts:129`). With no
  injection, a global `AudioContext` / `webkitAudioContext` is used. With neither, creation fails
  closed with `AudioCapabilityError` (`code === "AUDIO_CAPABILITY"`, `capability === "AudioContext"`).
- Sounds are caller-supplied `AudioBuffer`-like values (`duration`, `numberOfChannels`, plus any
  host-specific data). The module never decodes, fetches, or synthesises audio itself.
- The graph is `BufferSource -> per-source GainNode -> PannerNode -> master GainNode -> destination`
  (created at `src/audio.ts:327`, `src/audio.ts:340`, `src/audio.ts:533`). The master gain is created
  once per context; every source owns its gain and panner.
- Listener and panner positions accept modern `AudioParam`s (`positionX/Y/Z`, `forwardX/Y/Z`,
  `upX/Y/Z`) or the legacy `setPosition()` / `setOrientation()` pair (`src/audio.ts:198`,
  `src/audio.ts:211`). If neither is available, creation/update raises `AudioCapabilityError`.
- Handles are frozen `{ id, generation, kind: "spatial-source" }` records. Mutating a stale handle
  raises `AudioStateError` (`code === "AUDIO_STATE"`); `removeSource()` returns `false` for an
  already-removed or stale handle rather than throwing (`src/audio.ts:353`).
- `mapEvent(event, soundId)` maps a logical event to a registered sound and an existing source.
  `emitEvent()` returns a voice id, or `null` when the event is unmapped or has no playable source;
  every such miss increments `droppedEvents` in `getStatus()`.
- `play()` / `emitEvent()` return opaque monotonically increasing voice ids. Voices are removed by
  `stop(voiceId)`, by `onended`, by `removeSource()`, or by `close()`; `getStatus()` reports
  `activeVoices`, `playedVoices`, and `droppedEvents`.
- `suspend()` / `resume()` / `close()` await the injected context's lifecycle methods. `close()` is
  idempotent; after closing, all operations that require an open context raise `AudioStateError`.
  Supplying an already-closed context to `createSpatialAudio()` also raises `AudioStateError`.
- Invalid vectors (`TypeError`) and negative/non-finite volumes (`RangeError`) are rejected before
  touching the context. A missing/invalid buffer raises `AudioCapabilityError`.

### Example

```ts
import { createSpatialAudio } from "./src/audio.js";

const audio = await createSpatialAudio(
  {
    masterVolume: 0.8,
    sounds: { bell: decodedBufferFromHost },
    eventMap: { impact: "bell" },
    listenerPosition: [0, 1.6, 0],
  },
  { createAudioContext: () => new AudioContext() },
);
const source = audio.addSource({ soundId: "bell", position: [4, 0, -2], volume: 0.5 });
const voice = audio.emitEvent("impact"); // plays through `source`
audio.stop(voice!);
audio.removeSource(source);               // false on a repeated call
await audio.close();
```

## 2. Project persistence (`project.ts`)

### Contract

- `createProjectStore(options)` probes `navigator.storage.getDirectory()` (OPFS) and `indexedDB.open`.
  OPFS wins when both exist; otherwise IndexedDB is selected. If neither exists, creation throws
  `ProjectCapabilityError` (`code === "PROJECT_CAPABILITY"`) — no silent fallback.
- `options.backend` (`"opfs" | "indexeddb"`) is a **hard** choice: an explicit backend whose platform
  API is missing throws instead of downgrading to the other one.
- SHA-256 comes from `crypto.subtle.digest("SHA-256", bytes)`, or from an injected
  `options.digest(bytes) => hex` function (`src/project.ts:141`). The digest must be 64 lowercase
  hexadecimal characters; anything else raises `ProjectCapabilityError`. With no injected digest and
  no `crypto.subtle`, creation fails closed.
- `save()` writes an envelope `{ format: "physx-web-project", version, digest, data (base64),
  updatedAt }` (`src/project.ts:183`). Objects are canonicalised by stable key ordering before
  encoding, so logically equal objects with different key insertion order produce the same digest.
- `load()` verifies format, optional requested version, base64 syntax, and the recomputed digest.
  Mismatches fail closed with `ProjectIntegrityError` / `ProjectVersionError`. `load()` returns a
  `Uint8Array` view plus `text()` and `json<T>()` helpers.
- Names must match `/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/` and must not contain `..`
  (`ProjectError`, code `PROJECT_NAME`). Versions must be integers `>= 1`.
- `list()` returns entries sorted by name; `delete()` returns `false` when nothing was stored and
  `true` on removal; `load()` of a missing name raises `ProjectNotFoundError`.
- `getStatus()` reports the selected backend, OPFS/IndexedDB availability and probe reasons,
  digest availability, and the last recorded failure string.

### Example

```ts
import { createProjectStore } from "./src/project.js";

const store = await createProjectStore({ backend: "opfs" }); // hard backend choice
const saved = await store.save("scene.01", { bodies: [], frame: 0 }, { version: 1 });
const loaded = await store.load("scene.01", { version: 1 }); // rejects on version mismatch
console.log(saved.digest === loaded.digest, loaded.json());
```

### Error codes

| Class | `code` | Meaning |
|---|---|---|
| `ProjectCapabilityError` | `PROJECT_CAPABILITY` | Missing platform API, invalid digest, or failed write. |
| `ProjectVersionError` | `PROJECT_VERSION` | Requested/stored version mismatch or invalid version. |
| `ProjectIntegrityError` | `PROJECT_INTEGRITY` | Envelope format, base64, or digest mismatch. |
| `ProjectNotFoundError` | `PROJECT_NOT_FOUND` | No stored project under that name. |
| `ProjectError` | `PROJECT_NAME` / `PROJECT_ENCODING` | Invalid name or stored payload encoding. |

## 3. Additive editor composition (`editor.ts`)

`createEntityComposer(adapter)` (`src/editor.ts:537`) attaches advisory audio/nav/visual metadata to
entities that **already exist** in the authoritative editor registry. It never creates, destroys, or
relocates physics bodies; simulation and timeline data still come only from the real backend adapter.

- Added exports: `EntityAudioMetadata`, `EntityNavMetadata`, `EntityVisualMetadata`,
  `EntityMetadata`, `ComposedEntity`, `EntityComposerStatus`, `EntityComposer`, and
  `createEntityComposer` (`src/editor.ts:379`–`src/editor.ts:540`).
- Every call re-reads `adapter.serialize()` and validates `handle.id`, `generation`, and `kind`
  against `scene.bodies`. A mismatch raises `StaleHandleError` (a `TypeError` for structurally invalid
  handles). Metadata is cloned on input and output so callers cannot mutate composer state.
- Metadata stored against an older generation is treated as absent when composing;
  `getStatus()` reports `authoritative: "editor-registry"`, the adapter generation, total entity
  count, and annotated count.
- The appended block adds no imports and leaves every pre-existing export line byte-for-byte intact.

```ts
import { createEntityComposer } from "./src/editor.js";

const composer = createEntityComposer(editorAdapter);
composer.setMetadata(bodyHandle, {
  audio: { soundId: "bell", event: "impact", volume: 0.5 },
  nav: { walkable: true },
  visual: { visible: true, tint: [1, 0, 0] },
});
console.log(composer.getStatus()); // authoritative: "editor-registry"
```

## 4. Verification (actually executed)

Environment: Node `v22.4.0`, TypeScript `npx tsc --version` → `Version 5.6.3`
(installed locally with `npm install --no-save typescript@5.6.3`; no tracked package/config file changed).

Command (strict, isolated typecheck):

```powershell
npx tsc --noEmit --strict --skipLibCheck --target ES2022 --module NodeNext --moduleResolution NodeNext packages/physx-web/src/audio.ts packages/physx-web/src/project.ts packages/physx-web/src/editor.ts; Write-Output "tsc-exit=$LASTEXITCODE"
```

Observed output:

```text
tsc-exit=0
```

Command (deterministic selftest):

```powershell
node packages/physx-web/scripts/m31-2-audio-project-selftest.mjs; Write-Output "selftest-exit=$LASTEXITCODE"
```

Observed output:

```text
[ok] headless sources contain no fetch() or absolute dev paths
[ok] editor.ts existing bytes are verbatim; additions are append-only
[ok] all pre-existing editor export lines are unchanged and ordered
[ok] new additive editor exports exist at runtime
[ok] audio fails closed when no AudioContext is injectable or global
[ok] audio graph routes master -> source gain -> panner and applies listener state
[ok] source lifecycle owns opaque generation-checked handles
[ok] event mapping and voice lifecycle are fully observable
[ok] audio validation, stale handles and closed state fail loudly
[ok] legacy listener setters are supported when AudioParams are absent
[ok] project prefers OPFS and reports explicit capability status
[ok] project save/load is digest-stable for logically equal payloads
[ok] project rejects version, name and integrity violations
[ok] project explicit backends never silently downgrade
[ok] IndexedDB fallback performs save/list/load/delete
[ok] injected Web Crypto subtle.digest works without an injected digest function
[ok] entity composer annotates authoritative registry bodies only
[ok] entity composer rejects stale/mismatched handles and invalid adapters
SELFTEST PASS (18 checks)
selftest-exit=0
```

The selftest transpiles the TypeScript sources in-process, writes them (plus minimal compile-only
companions for `editor.ts`) to an OS temp directory, and drives injected in-memory fakes for
`AudioContext`, OPFS, IndexedDB, and Web Crypto. It performs no network I/O and launches no browser.
Browser verification of the real Web Audio / OPFS / IndexedDB implementations remains a separate,
still-required step after integration into a host page.

## 5. Known limits

- `audio.ts` does not decode or load sound assets; the host must supply `AudioBuffer`-like values.
- HRTF distance settings are written to the panner as plain properties; the facade does not implement
  occlusion, reverb, or physics-driven doppler.
- `project.ts` stores one envelope per name; there is no transaction across multiple names.
- The editor composer is advisory only and is not persisted by either store automatically.
- No WebGPU, pthread, or CUDA work is included; those remain out of scope for this milestone.
