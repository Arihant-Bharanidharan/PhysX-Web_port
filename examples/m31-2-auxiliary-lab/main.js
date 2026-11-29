// Deterministic M31.2 auxiliary-engine fixture.
// Emits a leading marker line followed by one JSON object into <pre id="output">.
// Every assertion runs against real platform/vendor modules in a real browser:
// Manifold WASM, Recast WASM, Web Audio, IndexedDB/Web Crypto, and a real
// PhysX backend session through the editor adapter. No mocks, no JS physics fallback.
import { createPhysics } from 'physx-web';
import * as geometry from 'physx-web/geometry';
import * as navigation from 'physx-web/navigation';
import * as audio from 'physx-web/audio';
import * as project from 'physx-web/project';
import * as editor from 'physx-web/editor';
import * as recastCore from '@recast-navigation/core';

const PASS = 'PHYSX_M31_2_AUXILIARY_ENGINE_PASS';
const FAIL = 'PHYSX_M31_2_AUXILIARY_ENGINE_FAIL';
const output = document.getElementById('output');
const fatal = document.getElementById('fatal');
const lines = [];
const results = {};

function note(line) { lines.push(String(line)); }
function assert(condition, message) {
  if (!condition) throw new Error('ASSERTION_FAILED: ' + message);
  note('ASSERT_OK|' + message);
}
function errText(error) {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
function codeOf(error) {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
}
function finish(status, error) {
  const payload = { status, results, checks: lines, fatal: error ? errText(error) : null };
  // The gate matches with text.startsWith(passMarker), so the marker MUST be
  // the first line of textContent. The JSON payload follows on subsequent lines.
  output.textContent = status + '\n' + JSON.stringify(payload);
  if (error) fatal.textContent = errText(error);
}

window.addEventListener('error', (event) => {
  fatal.textContent = errText(event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  fatal.textContent = 'unhandledrejection: ' + errText(event.reason);
});

/* ------------------------- IndexedDB helpers ------------------------------- */

function idbRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}
function idbDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}
function openProjectDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('physx-web-projects', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'name' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('indexedDB.open failed'));
  });
}

/* --------------------------- geometry check -------------------------------- */

async function checkGeometry() {
  const engine = await geometry.createGeometryEngine();
  const a = {
    vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1],
    indices: [0, 2, 1, 0, 1, 3, 2, 0, 3, 1, 2, 3],
  };
  const b = {
    vertices: [0.3, 0, 0, 1.3, 0, 0, 0.3, 1, 0, 0.3, 0, 1],
    indices: [0, 2, 1, 0, 1, 3, 2, 0, 3, 1, 2, 3],
  };
  const validation = await engine.validate(a);
  assert(validation.valid === true && validation.status === 'NoError',
    'geometry.validate reports real Manifold status NoError');

  const volumeA = await engine.volume(a);
  const areaA = await engine.surfaceArea(a);
  assert(Number.isFinite(volumeA) && volumeA > 0, 'geometry.volume returns a positive finite measure');
  assert(Number.isFinite(areaA) && areaA > 0, 'geometry.surfaceArea returns a positive finite measure');

  const union = await engine.union(a, b);
  const subtract = await engine.subtract(a, b);
  const intersect = await engine.intersect(a, b);
  for (const [name, value] of [['union', union], ['subtract', subtract], ['intersect', intersect]]) {
    assert(value.valid === true && value.status === 'NoError', `geometry.${name} succeeded with NoError`);
    assert(value.vertices instanceof Float32Array && value.indices instanceof Uint32Array,
      `geometry.${name} returns typed vertices/indices`);
  }
  assert(union.volume > volumeA * 0.99 && union.volume < volumeA * 2.01,
    'geometry.union volume is bounded between one and two tetrahedra');
  assert(subtract.volume > 0 && subtract.volume < volumeA, 'geometry.subtract removes the overlap');
  assert(intersect.volume > 0 && intersect.volume < volumeA, 'geometry.intersect returns the real overlap');

  // Cook the REAL Manifold boolean result into a genuine PhysX collision shape
  // through a real scalar-WASM session, then raycast it to prove the actor is
  // live in the simulation (not a descriptor). Static-only is preserved.
  const session = await createPhysics({ backend: 'wasm' });
  let collider, rayHit, invalidIndexRejected = false;
  try {
    collider = await engine.createCollider(union, session);
    assert(collider.kind === 'cooked-triangle-mesh', 'createCollider cooks a real triangle-mesh shape');
    assert(collider.body.kind === 'triangle-mesh' && Number.isInteger(collider.body.id),
      'cooked collider carries a real triangle-mesh body handle');
    assert(collider.staticOnly === true, 'triangle-mesh collider is honestly marked static-only');

    // Cast through the centre of the boolean mesh's XY footprint. The real
    // double-sided static actor must register a hit with its own body id.
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < union.vertices.length; i += 3) {
      minX = Math.min(minX, union.vertices[i]); maxX = Math.max(maxX, union.vertices[i]);
      minZ = Math.min(minZ, union.vertices[i + 2]); maxZ = Math.max(maxZ, union.vertices[i + 2]);
    }
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    rayHit = await session.raycast([cx, 10, cz], [cx, -10, cz]);
    assert(rayHit && rayHit.hit === true, 'raycast hits the real cooked boolean triangle mesh');
    assert(rayHit.body === collider.body.id, 'raycast hit reports the cooked collider body id');

    try {
      await engine.createCollider({ vertices: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 99] }, session);
    } catch (error) {
      invalidIndexRejected = /out of range/.test(errText(error));
    }
    assert(invalidIndexRejected, 'createCollider rejects out-of-range indices');
  } finally {
    await session.dispose();
  }

  results.geometry = {
    kernel: 'manifold-3d (WASM)',
    status: validation.status,
    valid: validation.valid,
    volumeA,
    surfaceAreaA: areaA,
    union: { volume: union.volume, vertexCount: union.vertices.length / 3, triangleCount: union.indices.length / 3 },
    subtract: { volume: subtract.volume },
    intersect: { volume: intersect.volume },
    collider: {
      kind: collider.kind,
      body: { id: collider.body.id, generation: collider.body.generation, kind: collider.body.kind },
      vertexCount: collider.vertexCount,
      triangleCount: collider.triangleCount,
      staticOnly: collider.staticOnly,
    },
    raycast: rayHit ? { hit: rayHit.hit, body: rayHit.body, distance: rayHit.distance } : null,
    invalidIndexRejected,
    cookedPhysxShape: true,
  };
}

/* --------------------------- navigation check ------------------------------ */

async function checkNavigation() {
  assert(typeof recastCore.init === 'function', 'recast core exports a real init()');
  await recastCore.init();
  note('ASSERT_OK|await recastCore.init() completed');

  const nav = await navigation.createNavigation();
  const positions = [-5, 0, -5, 5, 0, -5, 5, 0, 5, -5, 0, 5];
  // Counter-clockwise winding when viewed from +y so the surface normal points
  // up; a downward-facing quad is non-walkable and generateSoloNavMesh fails.
  const indices = [0, 2, 1, 0, 3, 2];
  // Real Recast config keys. Friendly aliases (cellSize/agentHeight/...) are
  // silently ignored by generateSoloNavMesh, which reads cs/ch/walkable* etc.
  const config = {
    cs: 0.2, ch: 0.2, walkableSlopeAngle: 45, walkableHeight: 5,
    walkableRadius: 1, walkableClimb: 2, minRegionArea: 0, mergeRegionArea: 4,
  };
  const navMesh = await nav.build({ positions, indices, config });
  assert(navMesh.__kind === 'navmesh' && Number.isInteger(navMesh.id) && navMesh.generation === 1,
    'navigation.build returns a typed stable navmesh handle');

  const path = await nav.findPath(navMesh, [-4, 0, -4], [4, 0, 4]);
  assert(path.success === true && path.path.length >= 2, 'findPath returns a real multi-point path');
  const first = path.path[0];
  const last = path.path[path.path.length - 1];
  assert(Math.abs(first[0] + 4) < 1 && Math.abs(last[0] - 4) < 1,
    'findPath endpoints match the requested corners');

  const nearest = await nav.nearestPoint(navMesh, [0, 1, 0]);
  assert(nearest.success === true && nearest.point.every(Number.isFinite),
    'nearestPoint returns a real finite navmesh point');

  const crowd = await nav.crowd({ maxAgents: 8, maxAgentRadius: 1 });
  assert(crowd.__kind === 'crowd', 'navigation.crowd returns a typed crowd handle');
  const agent = nav.addAgent(crowd, [-4, 0, -4], { radius: 0.3, height: 1, maxSpeed: 2 });
  assert(agent.__kind === 'agent', 'navigation.addAgent returns a typed agent handle');
  nav.update(crowd, 0.1);
  note('ASSERT_OK|navigation.update(crowd, 0.1) stepped the real crowd');

  const adapter = nav.createAdapter(crowd);
  const adapterAgent = await adapter.addAgent(101, [-3, 0, -3], { radius: 0.3, height: 1, maxSpeed: 2 });
  assert(adapterAgent.__kind === 'agent' && adapter.size === 1,
    'adapter.addAgent binds one caller-owned entity handle');
  assert(adapter.getAgentHandle(101)?.id === adapterAgent.id, 'adapter.getAgentHandle resolves the binding');
  const adapterPos = adapter.getPosition(101);
  assert(Array.isArray(adapterPos) && adapterPos.every(Number.isFinite),
    'adapter.getPosition returns a real crowd position');
  adapter.update(0.1);
  note('ASSERT_OK|adapter.update(0.1) ran synchronously with a resolved crowd');
  assert(adapter.removeAgent(101) === true && adapter.size === 0, 'adapter.removeAgent clears the binding');

  const bytes = await nav.serialize(navMesh);
  assert(bytes instanceof Uint8Array && bytes.byteLength > 0, 'serialize produced real navmesh bytes');
  const restored = await nav.deserialize(bytes);
  assert(restored.__kind === 'navmesh' && restored.id !== navMesh.id,
    'deserialize produced a distinct navmesh handle');
  const restoredPath = await nav.findPath(restored, [-4, 0, -4], [4, 0, 4]);
  assert(restoredPath.success === true, 'deserialized navmesh supports real path queries');

  let stale = null;
  try {
    await nav.findPath({ id: 999999, generation: 1, __kind: 'navmesh' }, [0, 0, 0], [1, 0, 1]);
  } catch (error) {
    stale = { name: error.name, code: codeOf(error), reason: error.reason };
  }
  assert(stale?.code === 'NAVIGATION_UNAVAILABLE' && /stale or foreign navmesh handle/.test(stale.reason),
    'foreign navmesh handle fails closed with NAVIGATION_UNAVAILABLE');

  results.navigation = {
    kernel: 'recast-navigation 0.44.0 (WASM)',
    initCalled: true,
    navMeshHandle: { id: navMesh.id, generation: navMesh.generation, kind: navMesh.__kind },
    config,
    path: { success: path.success, points: path.path.length, first, last },
    nearest: { success: nearest.success, point: nearest.point, polyRef: nearest.polyRef },
    crowdHandle: { id: crowd.id, kind: crowd.__kind },
    agentHandle: { id: agent.id, kind: agent.__kind },
    adapter: { synchronousUpdate: true, entityId: 101, position: adapterPos, finalSize: adapter.size },
    serializedBytes: bytes.byteLength,
    deserializedHandleId: restored.id,
    deserializedPathSuccess: restoredPath.success,
    staleRejection: stale,
    advisoryOnly: true,
  };
}

/* ------------------------------ audio check -------------------------------- */

async function checkAudio() {
  const ctx = new AudioContext();
  const buffer = ctx.createBuffer(1, 4410, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < channel.length; i += 1) {
    channel[i] = Math.sin((2 * Math.PI * 440 * i) / ctx.sampleRate) * 0.2;
  }
  const contextStateBefore = ctx.state;
  const spatial = await audio.createSpatialAudio({
    masterVolume: 0.8,
    sounds: { ping: buffer },
    sources: [{ id: 'emitter', soundId: 'ping', position: [1, 2, 3], volume: 0.5 }],
    eventMap: { impact: 'ping' },
    listenerPosition: [0, 0, 0],
    listenerOrientation: { forward: [0, 0, -1], up: [0, 1, 0] },
  }, { createAudioContext: () => ctx });

  const initial = spatial.getStatus();
  assert(['running', 'suspended', 'closed'].includes(initial.state), 'audio state is a real reported state');
  assert(typeof initial.contextState === 'string', 'contextState is the real AudioContext.state string');
  assert(initial.sampleRate > 0 && initial.sampleRate === ctx.sampleRate, 'sampleRate comes from the real AudioContext');
  assert(initial.sourceCount === 1 && initial.soundCount === 1 && initial.eventMappingCount === 1,
    'real AudioBuffer source, sound and event mapping are registered');
  assert(initial.masterVolume === 0.8, 'master volume applied to the real gain node');

  const voice = spatial.emitEvent('impact');
  assert(Number.isInteger(voice) && voice > 0, 'emitEvent plays a real mapped AudioBufferSourceNode');
  assert(spatial.emitEvent('unmapped') === null, 'unmapped event returns null without fabricating a voice');
  const afterPlay = spatial.getStatus();
  assert(afterPlay.playedVoices === 1 && afterPlay.droppedEvents === 1,
    'played/dropped counters reflect real playback attempts');

  const source = { id: 1, generation: 1, kind: 'spatial-source' };
  spatial.setSourcePosition(source, [4, 5, 6]);
  spatial.setListenerPosition([1, 1, 1]);
  spatial.setListenerOrientation([1, 0, 0], [0, 1, 0]);
  spatial.setMasterVolume(0.3);
  const moved = spatial.getStatus();
  assert(moved.listenerPosition.join(',') === '1,1,1' && moved.listenerForward.join(',') === '1,0,0',
    'listener position/orientation updated on the real AudioListener');
  assert(moved.masterVolume === 0.3, 'master volume updated on the real gain node');

  assert(spatial.stop(voice) === true, 'stop() stopped the real voice');
  assert(spatial.removeSource(source) === true, 'removeSource() removed the real source nodes');
  await spatial.close();
  const closed = spatial.getStatus();
  assert(closed.state === 'closed', 'close() closed the real AudioContext');
  const contextStateAfter = ctx.state;

  results.audio = {
    engine: 'Web Audio platform API',
    realAudioContext: true,
    realAudioBuffer: true,
    contextStateBefore,
    contextStateAfter,
    reportedState: initial.state,
    sampleRate: initial.sampleRate,
    masterVolumeInitial: initial.masterVolume,
    masterVolumeAfter: moved.masterVolume,
    sourceCount: initial.sourceCount,
    soundCount: initial.soundCount,
    eventMappingCount: initial.eventMappingCount,
    playedVoices: afterPlay.playedVoices,
    droppedEvents: afterPlay.droppedEvents,
    listenerPosition: moved.listenerPosition,
    listenerForward: moved.listenerForward,
    finalState: closed.state,
    resumed: false,
  };
}

/* ----------------------------- project check ------------------------------- */

async function checkProject() {
  const name = 'm31_2_lab_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  const store = await project.createProjectStore({ backend: 'indexeddb' });
  const status = store.getStatus();
  assert(status.backend === 'indexeddb', 'explicit backend indexeddb selected without silent fallback');

  const saved = await store.save(name, { milestone: 'M31.2', bodies: 3 }, { version: 1 });
  assert(/^[0-9a-f]{64}$/.test(saved.digest), 'save produced a real lowercase SHA-256 digest');
  const digest = saved.digest;
  assert(saved.version === 1 && saved.bytes > 0 && saved.backend === 'indexeddb',
    'save returned a truthful project entry');

  const loaded = await store.load(name, { version: 1 });
  const parsed = loaded.json();
  assert(parsed.milestone === 'M31.2' && parsed.bodies === 3, 'load round-tripped the real payload');
  assert(loaded.digest === digest, 'load reports the unchanged stored digest');
  const listing = await store.list();
  assert(listing.some((entry) => entry.name === name), 'list() contains the stored project');

  let versionError = null;
  try { await store.load(name, { version: 2 }); } catch (error) { versionError = { code: codeOf(error), name: error.name }; }
  assert(versionError?.code === 'PROJECT_VERSION', 'wrong version fails closed with PROJECT_VERSION');

  const db = await openProjectDb();
  let original = null;
  try {
    const readTx = db.transaction('projects', 'readonly');
    original = await idbRequest(readTx.objectStore('projects').get(name));
    assert(original && original.name === name, 'the real IndexedDB record was read');

    const tamperTx = db.transaction('projects', 'readwrite');
    const tampered = { ...original, digest: 'f'.repeat(64) };
    tamperTx.objectStore('projects').put(tampered);
    await idbDone(tamperTx);

    let integrityError = null;
    try { await store.load(name); } catch (error) {
      integrityError = { code: codeOf(error), expected: error.expected, actual: error.actual };
    }
    assert(integrityError?.code === 'PROJECT_INTEGRITY' && integrityError.actual === digest,
      'tampered real record fails closed with PROJECT_INTEGRITY');

    const restoreTx = db.transaction('projects', 'readwrite');
    restoreTx.objectStore('projects').put(original);
    await idbDone(restoreTx);
    assert((await store.load(name)).json().milestone === 'M31.2', 'restored record loads again');
  } finally {
    db.close();
  }

  assert((await store.delete(name)) === true, 'delete() removed the real record');
  let missing = null;
  try { await store.load(name); } catch (error) { missing = { code: codeOf(error), name: error.name }; }
  assert(missing?.code === 'PROJECT_NOT_FOUND', 'deleted record fails closed with PROJECT_NOT_FOUND');

  results.project = {
    backend: status.backend,
    name,
    digest,
    digestAlgorithm: 'SHA-256 via Web Crypto',
    version: saved.version,
    bytes: saved.bytes,
    listSawProject: true,
    versionErrorCode: versionError.code,
    integrityErrorCode: 'PROJECT_INTEGRITY',
    integrityObservedActual: 'f'.repeat(64),
    restoreSucceeded: true,
    deleteSucceeded: true,
    notFoundErrorCode: missing.code,
  };
}

/* ------------------------------ editor check ------------------------------- */

async function checkEditor() {
  const reports = await editor.discoverBackends();
  assert(Array.isArray(reports) && reports.length === 3
    && reports.every((r) => typeof r.available === 'boolean'),
    'discoverBackends reports the real backend set without inference');
  const reportSummary = reports.map((r) => ({
    kind: r.kind, selection: r.selection, available: r.available, reason: r.reason ?? null,
  }));

  let nativeRejection = null;
  try { await editor.createPhysics({ backend: 'native' }); } catch (error) {
    nativeRejection = { name: error.name, code: codeOf(error) };
  }
  assert(nativeRejection?.name === 'BackendUnavailableError',
    'explicit native selection fails closed without an injected host');

  const adapter = await editor.createEditor({ backend: 'auto' });
  // The real WebGPU backend only supports sphere and plane shapes (verified
  // production descriptor); a sphere desc selects addSphere rather than the
  // unavailable addBox, so this exercises a genuinely supported shape.
  const handle = adapter.createBody({ position: [0, 0, 0], radius: 1 });
  assert(Number.isInteger(handle.id) && handle.generation === 1 && handle.kind === 'body',
    'createBody is synchronous and returns a stable body handle');

  const composer = editor.createEntityComposer(adapter);
  const composed = composer.setMetadata(handle, {
    audio: { soundId: 'ping', event: 'impact', volume: 0.5 },
    nav: { agentId: 'n1', area: 'walkable', walkable: true },
    visual: { meshId: 'sphere', material: 'steel', visible: true, tint: [1, 0, 0] },
  });
  assert(composed.generation === handle.generation && composed.metadata.audio.soundId === 'ping'
    && composed.metadata.nav.walkable === true && composed.metadata.visual.visible === true,
    'composer.setMetadata annotates the live registry entity');
  const updated = composer.updateMetadata(handle, { visual: { visible: false } });
  assert(updated.metadata.visual.visible === false && updated.metadata.audio.soundId === 'ping',
    'composer.updateMetadata merges without dropping other advisory sections');
  const composerStatus = composer.getStatus();
  assert(composerStatus.authoritative === 'editor-registry' && composerStatus.entityCount === 1
    && composerStatus.annotatedCount === 1,
    'composer status declares the editor registry authoritative');

  await adapter.seek(2);
  const atTwo = adapter.document;
  assert(atTwo.timeline.frame === 2 && atTwo.timeline.checkpointFrames.includes(2),
    'seek(2) stepped the real backend and recorded checkpoints');
  const baked = await adapter.bake(0, 2);
  const magic = new TextDecoder().decode(baked.slice(0, 4));
  assert(magic === 'PXWB' && baked.byteLength > 36,
    'bake(0, 2) produced real serialized backend frames with PXWB magic');
  await adapter.seek(1);
  assert(adapter.document.timeline.frame === 1, 'seek(1) restored a real earlier checkpoint');

  adapter.destroyBody(handle);
  let stale = null;
  try { composer.get(handle); } catch (error) {
    stale = { name: error.name, id: error.id, generation: error.generation, expected: error.expected };
  }
  assert(stale?.name === 'StaleHandleError' && stale.id === handle.id,
    'destroyed handle is rejected by the composer with StaleHandleError');

  await adapter.dispose();
  note('ASSERT_OK|editor.dispose() completed');

  results.editor = {
    backendReports: reportSummary,
    backendSelection: 'auto (resolved by the real createPhysics/discovery path)',
    backendDetailExposedOnAdapter: false,
    explicitNativeRejected: nativeRejection,
    synchronousCreateBody: true,
    handle: { id: handle.id, generation: handle.generation, kind: handle.kind },
    composerStatus,
    metadataSections: ['audio', 'nav', 'visual'],
    timelineFrameAfterSeek: 2,
    checkpointFrames: atTwo.timeline.checkpointFrames,
    bake: { magic, bytes: baked.byteLength, fromFrame: 0, toFrame: 2 },
    frameAfterRewind: 1,
    staleHandleError: stale,
    disposed: true,
  };
}

async function run() {
  await checkGeometry();
  await checkNavigation();
  await checkAudio();
  await checkProject();
  await checkEditor();
  finish(PASS, null);
}

run().catch((error) => {
  finish(FAIL, error);
});
