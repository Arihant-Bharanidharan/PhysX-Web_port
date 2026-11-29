// M31 Browser Lab — exercises ONLY the FROZEN public physx-web API surface.
// Specifiers resolve through the import map in index.html. There are no
// repository-internal imports, no renderer, and no physics fallback here.
// No verification gate was run to produce this file.

import {
  version,
  discoverBackends,
  createPhysics,
  getCapabilities,
  BackendUnavailableError,
  CapabilityError,
  StaleHandleError,
} from "physx-web";
import { renderInterop } from "physx-web/advanced";
import { createEditor } from "physx-web/editor";
import {
  CAPABILITY_INVENTORY,
  CHEMISTRY_VERIFIED_MASKS,
  CHEMISTRY_WITHHELD_NATIVE_GPU,
  KNOWN_LIMITATIONS,
  GATE_MARKERS,
  discoverBackends as discoverBackendsFromCapabilities,
  getCapabilities as getCapabilitiesFromCapabilities,
} from "physx-web/capabilities";

// ---------------------------------------------------------------------------
// Output helpers — results are rendered as DOM text / JSON only.
// ---------------------------------------------------------------------------
const el = (id) => document.getElementById(id);

function setStatus(text) { el("status").textContent = text; }

function setOut(id, text) { el(id).textContent = text; }

function appendOut(id, text) {
  const node = el(id);
  node.textContent += `${text}\n`;
  node.scrollTop = node.scrollHeight;
}

function toPlain(value, seen = new WeakSet()) {
  if (value === null || typeof value !== "object") {
    if (typeof value === "bigint") return `${value}n`;
    if (typeof value === "function") return `[function ${value.name || "anonymous"}]`;
    return value;
  }
  if (value instanceof Uint8Array) {
    return { type: "Uint8Array", byteLength: value.byteLength, head: Array.from(value.slice(0, 16)) };
  }
  if (value instanceof Error) return { name: value.name, message: value.message };
  if (seen.has(value)) return "[circular]";
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => toPlain(item, seen));
  const record = {};
  for (const key of Object.keys(value)) {
    try { record[key] = toPlain(value[key], seen); }
    catch (error) { record[key] = `[unreadable: ${error?.message ?? error}]`; }
  }
  return record;
}

function json(value) { return JSON.stringify(toPlain(value), null, 2); }

function describeError(error) {
  if (error instanceof BackendUnavailableError) return `BackendUnavailableError: ${error.message}`;
  if (error instanceof CapabilityError) return `CapabilityError: ${error.message}`;
  if (error instanceof StaleHandleError) return `StaleHandleError: ${error.message}`;
  return `${error?.name || "Error"}: ${error?.message ?? String(error)}`;
}

async function run(outId, label, operation) {
  try {
    const value = await operation();
    if (value !== undefined) appendOut(outId, `${label}: ${json(value)}`);
    setStatus(`${label}: ok`);
    return { ok: true, value };
  } catch (error) {
    appendOut(outId, `${label} FAILED: ${describeError(error)}`);
    setStatus(`${label} FAILED — see #${outId}`);
    return { ok: false, error };
  }
}

// ---------------------------------------------------------------------------
// Shared state.
// ---------------------------------------------------------------------------
let discoveryReports = [];
let session = null;
let handles = null;
let checkpoint = null;
let editor = null;
let firstEditorHandle = null;
let editorSnapshot = null;
let offGeneration = null;

const selectedBackend = () => document.querySelector('input[name="backend"]:checked').value;

// Backend kind from the frozen BackendSelection -> BackendKind mapping.
function ensureExplicitBackendAvailable(selection) {
  if (selection === "auto") return; // auto may select WASM, reported explicitly later
  const kind = selection === "wasm" ? "cpu-wasm" : selection;
  const report = discoveryReports.find((item) => item.kind === kind);
  if (!report || !report.available) {
    const reason = report?.reason ? report.reason : "no available report";
    throw new BackendUnavailableError(selection, reason);
  }
}

// ---------------------------------------------------------------------------
// 1. Backend discovery.
// ---------------------------------------------------------------------------
async function refreshDiscovery() {
  setOut("discovery", "");
  const result = await run("discovery", "physx-web.discoverBackends()", async () => {
    discoveryReports = await discoverBackends();
    return discoveryReports;
  });
  if (!result.ok) return;
  const crossCheck = await run("discovery", "physx-web/capabilities.discoverBackends()", async () => {
    const reports = await discoverBackendsFromCapabilities();
    return reports.map((report) => ({
      kind: report.kind,
      available: report.available,
      selection: report.selection,
      reason: report.reason ?? null,
    }));
  });
  if (!crossCheck.ok) return;
  appendOut("discovery", "Legend: explicit webgpu/wasm requests fail closed when unavailable; auto reports its selection.");
}

// ---------------------------------------------------------------------------
// 2. Capabilities inventory + advanced format constants (no device).
// ---------------------------------------------------------------------------
async function refreshCapabilities() {
  await run("capabilities", "getCapabilities() from physx-web", async () => {
    const capability = getCapabilities();
    const capabilityFromInventoryModule = getCapabilitiesFromCapabilities();
    return { sdkVersion: version, capability, capabilityFromInventoryModule };
  });
  await run("capabilities", "physx-web/capabilities inventory", () => ({
    CAPABILITY_INVENTORY,
    CHEMISTRY_VERIFIED_MASKS,
    CHEMISTRY_WITHHELD_NATIVE_GPU,
    KNOWN_LIMITATIONS,
    GATE_MARKERS,
  }));
  await run("capabilities", "physx-web/advanced renderInterop.getFormats()", async () => {
    const formats = await renderInterop.getFormats();
    return Object.keys(formats ?? {});
  });
}

// ---------------------------------------------------------------------------
// 3. Simple physics session.
// ---------------------------------------------------------------------------
async function createSession() {
  await run("session", "createPhysics()", async () => {
    if (session) await session.dispose();
    const selection = selectedBackend();
    ensureExplicitBackendAvailable(selection);
    session = await createPhysics({ backend: selection, gravity: [0, -9.81, 0] });
    handles = null;
    checkpoint = null;
    if (selection === "auto") {
      appendOut("session",
        `auto selected ${session.backend} explicitly (not silent): ` +
        `${session.backendDetail?.reason ?? "no reason supplied"}`);
    }
    return {
      requested: selection,
      backend: session.backend,
      backendDetail: session.backendDetail,
      generation: session.generation,
    };
  });
}

async function seedScene() {
  await run("session", "seed scene", async () => {
    if (!session) throw new Error("Create a session first.");
    const ground = await session.addGroundPlane({ position: [0, 0, 0], mode: "static" });
    const box = await session.addBox({
      position: [0, 4, 0], halfExtents: [0.5, 0.5, 0.5], mode: "dynamic", mass: 1,
    });
    const sphere = await session.addSphere({
      position: [1.5, 6, 0], radius: 0.4, mode: "dynamic", mass: 0.6,
    });
    const capsule = await session.addCapsule({
      position: [-1.5, 7, 0], radius: 0.35, halfHeight: 0.6, mode: "dynamic", mass: 0.8,
    });
    await session.setVelocity(box, [0.5, 0, 0]);
    handles = { ground, box, sphere, capsule };
    return handles;
  });
}

async function stepSession(count) {
  await run("session", `step ${count} frame(s)`, async () => {
    if (!session) throw new Error("Create a session first.");
    for (let i = 0; i < count; i += 1) await session.step(1 / 60);
    return { framesStepped: count, generation: session.generation };
  });
}

// ---------------------------------------------------------------------------
// 4. Editor adapter.
// ---------------------------------------------------------------------------
async function initEditor() {
  await run("editor", "createEditor()", async () => {
    if (editor) await editor.dispose();
    editor = await createEditor({ backend: selectedBackend() });
    firstEditorHandle = null;
    editorSnapshot = null;
    offGeneration?.();
    offGeneration = editor.onGenerationChange((generation) => {
      appendOut("editor", `[onGenerationChange] generation=${generation}`);
    });
    return { generation: editor.generation, canUndo: editor.canUndo, canRedo: editor.canRedo };
  });
}

function requireEditor() {
  if (!editor) throw new Error("Create an editor first.");
  return editor;
}

// ---------------------------------------------------------------------------
// Wire up controls.
// ---------------------------------------------------------------------------
el("refresh-discovery").addEventListener("click", refreshDiscovery);
el("refresh-capabilities").addEventListener("click", refreshCapabilities);

el("create-session").addEventListener("click", async () => {
  await createSession();
  if (session) await seedScene();
});
el("step-once").addEventListener("click", () => stepSession(1));
el("step-ten").addEventListener("click", () => stepSession(10));
el("list-bodies").addEventListener("click", () => run("session", "getBodies()", async () => {
  if (!session) throw new Error("Create a session first.");
  return session.getBodies();
}));
el("raycast").addEventListener("click", () => run("session", "raycast()", async () => {
  if (!session) throw new Error("Create a session first.");
  return session.raycast([0, 5, 0], [0, -5, 0]);
}));
el("make-checkpoint").addEventListener("click", () => run("session", "createCheckpoint()", async () => {
  if (!session) throw new Error("Create a session first.");
  checkpoint = await session.createCheckpoint();
  return checkpoint;
}));
el("restore-checkpoint").addEventListener("click", () => run("session", "restoreCheckpoint()", async () => {
  if (!session) throw new Error("Create a session first.");
  if (!checkpoint) throw new Error("Create a checkpoint first.");
  await session.restoreCheckpoint(checkpoint);
  return { restored: checkpoint, bodies: await session.getBodies() };
}));
el("serialize").addEventListener("click", () => run("session", "serialize()", async () => {
  if (!session) throw new Error("Create a session first.");
  return session.serialize();
}));
el("dispose-session").addEventListener("click", () => run("session", "dispose()", async () => {
  if (!session) throw new Error("No session to dispose.");
  await session.dispose();
  session = null;
  handles = null;
  checkpoint = null;
  return "session disposed";
}));

el("editor-init").addEventListener("click", initEditor);
el("editor-create").addEventListener("click", () => run("editor", "createBody()", () => {
  const handle = requireEditor().createBody({
    position: [0, 2, 0], halfExtents: [0.25, 0.25, 0.25], mode: "dynamic", mass: 1,
  });
  if (!firstEditorHandle) firstEditorHandle = handle;
  return handle;
}));
el("editor-update").addEventListener("click", () => run("editor", "updateBody(first handle)", () => {
  const editorApi = requireEditor();
  if (!firstEditorHandle) throw new Error("Create a body first.");
  editorApi.updateBody(firstEditorHandle, { position: [0, 3, 0] });
  return { handle: firstEditorHandle, generation: editorApi.generation };
}));
el("editor-transaction").addEventListener("click", () => run("editor", "commitTransaction()", () => {
  const editorApi = requireEditor();
  editorApi.beginTransaction("add two bodies");
  const a = editorApi.createBody({ position: [1, 3, 0], radius: 0.3, mode: "dynamic", mass: 1 });
  const b = editorApi.createBody({ position: [-1, 3, 0], radius: 0.3, mode: "dynamic", mass: 1 });
  editorApi.commitTransaction();
  return { created: [a, b], generation: editorApi.generation };
}));
el("editor-rollback").addEventListener("click", () => run("editor", "rollbackTransaction()", () => {
  const editorApi = requireEditor();
  editorApi.beginTransaction("doomed body");
  const doomed = editorApi.createBody({ position: [0, 8, 0], radius: 0.2, mode: "dynamic", mass: 1 });
  editorApi.rollbackTransaction();
  return { rolledBackHandle: doomed, generation: editorApi.generation };
}));
el("editor-stale").addEventListener("click", async () => {
  const result = await run("editor", "stale handle demo", () => {
    const editorApi = requireEditor();
    const doomed = editorApi.createBody({ position: [0, 9, 0], radius: 0.2, mode: "dynamic", mass: 1 });
    editorApi.destroyBody(doomed);
    editorApi.updateBody(doomed, { position: [0, 0, 0] });
    return "handle was NOT rejected";
  });
  if (result.ok) {
    appendOut("editor", "Unexpected: a destroyed handle was accepted (contract violation).");
  } else if (result.error instanceof StaleHandleError) {
    appendOut("editor", "Expected StaleHandleError: generation validation rejected the stale handle.");
  }
});
el("editor-undo").addEventListener("click", () => run("editor", "undo()", () => {
  const editorApi = requireEditor();
  editorApi.undo();
  return { canUndo: editorApi.canUndo, canRedo: editorApi.canRedo, generation: editorApi.generation };
}));
el("editor-redo").addEventListener("click", () => run("editor", "redo()", () => {
  const editorApi = requireEditor();
  editorApi.redo();
  return { canUndo: editorApi.canUndo, canRedo: editorApi.canRedo, generation: editorApi.generation };
}));
el("editor-generation").addEventListener("click", () => run("editor", "generation state", () => {
  const editorApi = requireEditor();
  return { generation: editorApi.generation, canUndo: editorApi.canUndo, canRedo: editorApi.canRedo };
}));
el("editor-seek").addEventListener("click", () => run("editor", "seek(0)", async () => {
  await requireEditor().seek(0);
  return "seek(0) completed";
}));
el("editor-replay").addEventListener("click", () => run("editor", "replay(0, 2)", async () => {
  await requireEditor().replay(0, 2);
  return "replay(0, 2) completed";
}));
el("editor-snapshot").addEventListener("click", () => run("editor", "serialize() snapshot", () => {
  editorSnapshot = requireEditor().serialize();
  return editorSnapshot;
}));
el("editor-load").addEventListener("click", () => run("editor", "load(snapshot)", () => {
  const editorApi = requireEditor();
  if (!editorSnapshot) throw new Error("Snapshot the document first.");
  editorApi.load(editorSnapshot);
  return { generation: editorApi.generation, document: editorApi.document };
}));
el("editor-serialize").addEventListener("click", () => run("editor", "serialize() document", () => {
  return requireEditor().serialize();
}));
el("editor-dispose").addEventListener("click", () => run("editor", "editor dispose()", async () => {
  const editorApi = requireEditor();
  offGeneration?.();
  offGeneration = null;
  await editorApi.dispose();
  editor = null;
  firstEditorHandle = null;
  return "editor disposed";
}));

// Initial discovery on page load; nothing is silently assumed about backends.
setStatus(`physx-web ${version} loaded. Querying backends…`);
refreshDiscovery();
