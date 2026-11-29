// M31.2 independent driver. Runs the REAL browser gate against the auxiliary
// engine lab fixture and verifies the result with Node-side assertions.
// Terminal PASS/FAIL markers are fixture/driver comparison strings only; this
// driver never emits a marker as its own verdict line.
import { runBrowserGate } from './m31_browser_gate.mjs';

const PASS = 'PHYSX_M31_2_AUXILIARY_ENGINE_PASS';
const FAIL = 'PHYSX_M31_2_AUXILIARY_ENGINE_FAIL';

const gate = await runBrowserGate({
  tag: 'm31-2-auxiliary-lab',
  exampleRelPath: 'examples/m31-2-auxiliary-lab',
  passMarker: PASS,
  failMarker: FAIL,
  timeoutMs: 300000,
  query: 'm31_headless=1',
});

console.log('=== M31.2 BROWSER GATE (real run) ===');
console.log(JSON.stringify({
  passed: gate.passed,
  timedOut: gate.timedOut,
  elapsed: gate.elapsed,
  pageUrl: gate.pageUrl,
}, null, 2));
console.log('--- fixture output (textContent) ---');
console.log(gate.text);
console.log('--- browser console lines ---');
console.log((gate.consoleLines || []).join('\n'));
console.log('=== END BROWSER GATE ===');

const problems = [];
function check(condition, message) {
  if (condition) {
    console.log('DRIVER_ASSERT_OK|' + message);
  } else {
    problems.push(message);
    console.log('DRIVER_ASSERT_FAIL|' + message);
  }
}

check(gate.passed === true, 'browser gate reported passed=true');
check(gate.timedOut === false, 'browser gate did not time out');
const text = String(gate.text || '');
check(text.startsWith(PASS), 'fixture textContent starts with the PASS marker');
check(!text.startsWith(FAIL), 'fixture textContent does not start with the FAIL marker');

// The gate requires the marker to be the FIRST line; the JSON payload follows
// on the line after it. Parse from the first newline to end of text.
const newline = text.indexOf('\n');
const jsonPart = newline >= 0 ? text.slice(newline + 1) : '';
let payload = null;
try {
  payload = JSON.parse(jsonPart);
  console.log('DRIVER_ASSERT_OK|fixture emitted parseable JSON after the leading marker line');
} catch (error) {
  problems.push('fixture JSON could not be parsed: ' + error.message);
  console.log('DRIVER_ASSERT_FAIL|fixture JSON could not be parsed: ' + error.message);
}

if (payload) {
  check(payload.status === PASS, 'fixture JSON status equals PASS marker');
  check(payload.fatal === null, 'fixture JSON reports no fatal error');
  check(Array.isArray(payload.checks) && payload.checks.length > 30,
    'fixture JSON contains a substantive assertion log');
  check(!payload.checks.some((line) => String(line).startsWith('FATAL|')),
    'fixture assertion log contains no fatal line');

  const r = payload.results || {};

  // Geometry — real Manifold kernel, honest descriptor.
  check(r.geometry && r.geometry.kernel === 'manifold-3d (WASM)' &&
    r.geometry.status === 'NoError' && r.geometry.valid === true,
  'geometry used real Manifold with status NoError');
  check(r.geometry && r.geometry.volumeA > 0 && r.geometry.surfaceAreaA > 0,
    'geometry returned positive real volume and surface area');
  check(r.geometry && r.geometry.union && r.geometry.subtract && r.geometry.intersect &&
    r.geometry.union.triangleCount > 0 && r.geometry.subtract.volume > 0 && r.geometry.intersect.volume > 0,
  'union/subtract/intersect produced real non-empty results');
  check(r.geometry && r.geometry.collider &&
    r.geometry.collider.kind === 'cooked-triangle-mesh' &&
    r.geometry.collider.body && r.geometry.collider.body.kind === 'triangle-mesh' &&
    Number.isInteger(r.geometry.collider.body.id) &&
    r.geometry.collider.staticOnly === true &&
    r.geometry.collider.triangleCount > 0,
  'createCollider cooked a real static PhysX triangle-mesh with a stable body handle');
  check(r.geometry && r.geometry.raycast && r.geometry.raycast.hit === true &&
    r.geometry.raycast.body === r.geometry.collider.body.id,
  'raycast hit the live cooked boolean mesh and reported its body id');
  check(r.geometry && r.geometry.invalidIndexRejected === true && r.geometry.cookedPhysxShape === true,
    'geometry fails closed on bad indices and reports a genuine cooked PhysX shape');

  // Navigation — real Recast init/build/path/crowd/serialize.
  check(r.navigation && r.navigation.kernel === 'recast-navigation 0.44.0 (WASM)' &&
    r.navigation.initCalled === true,
  'navigation called the real recast init()');
  check(r.navigation && r.navigation.navMeshHandle && r.navigation.navMeshHandle.kind === 'navmesh' &&
    r.navigation.navMeshHandle.generation === 1,
  'navigation build returned a typed stable handle');
  check(r.navigation && r.navigation.path && r.navigation.path.success === true &&
    r.navigation.path.points >= 2,
  'findPath produced a real multi-point path');
  check(r.navigation && r.navigation.nearest && r.navigation.nearest.success === true,
    'nearestPoint produced a real result');
  check(r.navigation && r.navigation.crowdHandle && r.navigation.crowdHandle.kind === 'crowd' &&
    r.navigation.agentHandle && r.navigation.agentHandle.kind === 'agent',
  'crowd and agent handles are real and typed');
  check(r.navigation && r.navigation.adapter && r.navigation.adapter.synchronousUpdate === true &&
    r.navigation.adapter.finalSize === 0,
  'adapter update worked synchronously and removed its entity');
  check(r.navigation && r.navigation.serializedBytes > 0 && r.navigation.deserializedPathSuccess === true,
    'navmesh serialization round-tripped with real path queries');
  check(r.navigation && r.navigation.staleRejection &&
    r.navigation.staleRejection.code === 'NAVIGATION_UNAVAILABLE' &&
    /stale or foreign navmesh handle/.test(String(r.navigation.staleRejection.reason)),
  'foreign navmesh handle failed closed');
  check(r.navigation && r.navigation.advisoryOnly === true,
    'navigation is explicitly advisory-only');

  // Audio — real Web Audio context/buffer, no fabricated running state.
  check(r.audio && r.audio.realAudioContext === true && r.audio.realAudioBuffer === true,
    'audio used a real AudioContext and real AudioBuffer');
  check(r.audio && typeof r.audio.contextStateBefore === 'string' &&
    typeof r.audio.contextStateAfter === 'string' && r.audio.resumed === false,
  'audio reports real context states and never forced resume()');
  check(r.audio && r.audio.sampleRate > 0 && r.audio.soundCount === 1 &&
    r.audio.sourceCount === 1 && r.audio.eventMappingCount === 1,
  'audio registered real buffer/source/event mapping');
  check(r.audio && r.audio.playedVoices === 1 && r.audio.droppedEvents === 1,
  'audio counters reflect real playback attempts');
  check(r.audio && r.audio.masterVolumeInitial === 0.8 && r.audio.masterVolumeAfter === 0.3 &&
    r.audio.finalState === 'closed',
  'audio applied real gain changes and closed the context');

  // Project — real IndexedDB record, real digest, real tamper/restore/delete.
  check(r.project && r.project.backend === 'indexeddb' &&
    /^[0-9a-f]{64}$/.test(String(r.project.digest)) &&
    r.project.digestAlgorithm === 'SHA-256 via Web Crypto',
  'project used indexeddb with a real SHA-256 digest');
  check(r.project && r.project.version === 1 && r.project.bytes > 0 && r.project.listSawProject === true,
    'project save/load/list round-tripped real bytes');
  check(r.project && r.project.versionErrorCode === 'PROJECT_VERSION',
    'version mismatch failed closed with PROJECT_VERSION');
  check(r.project && r.project.integrityErrorCode === 'PROJECT_INTEGRITY' &&
    r.project.integrityObservedActual === 'f'.repeat(64) && r.project.restoreSucceeded === true,
  'tampered real record failed PROJECT_INTEGRITY and was restored');
  check(r.project && r.project.deleteSucceeded === true &&
    r.project.notFoundErrorCode === 'PROJECT_NOT_FOUND',
  'deleted record failed closed with PROJECT_NOT_FOUND');

  // Editor — real backend session, real timeline/bake, stale-handle check.
  check(r.editor && Array.isArray(r.editor.backendReports) && r.editor.backendReports.length === 3 &&
    r.editor.backendReports.every((b) => typeof b.available === 'boolean'),
  'discoverBackends reported all three real backend kinds');
  check(r.editor && r.editor.backendDetailExposedOnAdapter === false &&
    typeof r.editor.backendSelection === 'string' && r.editor.backendSelection.length > 0,
  'editor backend selection is reported without claiming adapter detail');
  check(r.editor && r.editor.explicitNativeRejected &&
    r.editor.explicitNativeRejected.name === 'BackendUnavailableError',
  'explicit native selection failed closed');
  check(r.editor && r.editor.synchronousCreateBody === true &&
    r.editor.handle && r.editor.handle.kind === 'body' && r.editor.handle.generation === 1,
  'createBody was synchronous and returned a stable handle');
  check(r.editor && r.editor.composerStatus &&
    r.editor.composerStatus.authoritative === 'editor-registry' &&
    r.editor.composerStatus.entityCount === 1 && r.editor.composerStatus.annotatedCount === 1,
  'entity composer reports the editor registry authoritative');
  check(r.editor && r.editor.timelineFrameAfterSeek === 2 &&
    Array.isArray(r.editor.checkpointFrames) && r.editor.checkpointFrames.includes(2),
  'seek(2) used real backend stepping/checkpoints');
  check(r.editor && r.editor.bake && r.editor.bake.magic === 'PXWB' && r.editor.bake.bytes > 36,
    'bake produced real PXWB serialized frames');
  check(r.editor && r.editor.frameAfterRewind === 1,
    'rewind restored a real earlier checkpoint');
  check(r.editor && r.editor.staleHandleError &&
    r.editor.staleHandleError.name === 'StaleHandleError' &&
    r.editor.staleHandleError.id === r.editor.handle.id,
  'destroyed handle failed closed with StaleHandleError');
  check(r.editor && r.editor.disposed === true, 'editor disposed its real session');
}

console.log('=== M31.2 DRIVER SUMMARY ===');
console.log(JSON.stringify({ gatePassed: gate.passed, problems, failedAsserts: problems.length }, null, 2));
if (problems.length > 0 || gate.passed !== true) {
  process.exitCode = 1;
}
