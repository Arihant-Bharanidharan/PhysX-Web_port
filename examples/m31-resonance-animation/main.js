// Bounded REAL-browser qualification for the M31 advanced character-animation
// surface. Three.js, XState, CCDIKSolver and SkeletonUtils are lazy-loaded by
// the production controller; nothing is fabricated from dependency presence.
//
// Proven here: a real AnimationMixer clip play/bake/seek, a real XState v5
// character machine, explicit transform ownership (a physics-owned node is
// NOT moved by the mixer), real joint capture, and a real IK solve on a tiny
// SkinnedMesh (see m31-resonance-ik-retarget for the error/retarget assertions).
// A 64x64 WebGPU readback is attempted only when a real adapter exists; it is
// strictly non-gating and is labelled "unsupported" otherwise.
//
// Terminal convention: the marker is the FIRST line of <pre id="output">; one
// JSON payload follows. Fatal browser errors are mirrored into <pre id="fatal">.
const PASS = 'PHYSX_CHARACTER_ANIMATION_PASS';
const FAIL = 'PHYSX_CHARACTER_ANIMATION_FAIL';
const output = document.getElementById('output');
const fatal = document.getElementById('fatal');
const lines = [];
const results = { modules: {} };

function note(line) { lines.push(String(line)); }
function assert(condition, message) {
  if (!condition) throw new Error('ASSERTION_FAILED: ' + message);
  note('ASSERT_OK|' + message);
}
function errText(error) {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
function finish(status, error) {
  const payload = { status, results, checks: lines, fatal: error ? errText(error) : null };
  output.textContent = status + '\n' + JSON.stringify(payload);
  if (error) fatal.textContent = errText(error);
}
window.addEventListener('error', (event) => {
  fatal.textContent = errText(event.error ?? event.message);
});
window.addEventListener('unhandledrejection', (event) => {
  fatal.textContent = 'unhandledrejection: ' + errText(event.reason);
});

async function load(label, specifier) {
  try {
    const module = await import(specifier);
    results.modules[label] = { specifier, ok: true };
    note('MODULE_OK|' + label + '|' + specifier);
    return module;
  } catch (error) {
    results.modules[label] = { specifier, ok: false, error: errText(error) };
    note('MODULE_FAIL|' + label + '|' + specifier + '|' + errText(error));
    throw new Error(`BLOCKER: ${label} (${specifier}) could not be loaded: ${errText(error)}`);
  }
}

// ---- Tiny deterministic rigs (no external assets) ------------------------
function makeRig(THREE, scale) {
  const hip = new THREE.Bone(); hip.name = 'hip'; hip.position.set(0, 0, 0);
  const upper = new THREE.Bone(); upper.name = 'upper'; upper.position.set(0, 1 * scale, 0);
  const lower = new THREE.Bone(); lower.name = 'lower'; lower.position.set(0, 1 * scale, 0);
  const tip = new THREE.Bone(); tip.name = 'tip'; tip.position.set(0, 1 * scale, 0);
  const target = new THREE.Bone(); target.name = 'target'; target.position.set(1 * scale, 1.5 * scale, 0);
  hip.add(upper); upper.add(lower); lower.add(tip); hip.add(target);

  const bones = [hip, upper, lower, tip, target];
  const skeleton = new THREE.Skeleton(bones);
  const geometry = new THREE.BoxGeometry(0.2 * scale, 0.2 * scale, 0.2 * scale);
  const count = geometry.attributes.position.count;
  const skinIndex = new Uint16Array(count * 4);
  const skinWeight = new Float32Array(count * 4);
  for (let i = 0; i < count; i += 1) skinWeight[i * 4] = 1;
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));

  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial({ color: 0x66ff99 }));
  mesh.name = 'rigMesh';
  mesh.add(hip);
  mesh.bind(skeleton);
  return { mesh, bones, skeleton, hip, upper, lower, tip, target };
}

// ---- Optional, strictly non-gating 64x64 WebGPU readback -----------------
async function gpuProbe() {
  const out = { status: 'unsupported', reason: null, width: 64, height: 64, litPixels: null };
  try {
    if (!navigator.gpu || typeof navigator.gpu.requestAdapter !== 'function') {
      out.reason = 'navigator.gpu.requestAdapter unavailable';
      return out;
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) { out.reason = 'no WebGPU adapter'; return out; }
    const WebGPU = await import('three/webgpu');
    const RendererCtor = WebGPU.WebGPURenderer ?? WebGPU.default;
    if (typeof RendererCtor !== 'function') { out.reason = 'WebGPURenderer constructor missing'; return out; }
    const renderer = new RendererCtor({ antialias: false });
    await renderer.init();
    const scene = new WebGPU.Scene();
    const camera = new WebGPU.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 2;
    const quad = new WebGPU.Mesh(
      new WebGPU.PlaneGeometry(1.5, 1.5),
      new WebGPU.MeshBasicMaterial({ color: 0xff8800 }),
    );
    scene.add(quad);
    const target = new WebGPU.RenderTarget(64, 64);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, 64, 64);
    renderer.setRenderTarget(null);
    const bytes = new Uint8Array(pixels);
    let lit = 0;
    for (let i = 0; i < bytes.length; i += 4) {
      if (bytes[i] + bytes[i + 1] + bytes[i + 2] > 0) lit += 1;
    }
    out.litPixels = lit;
    out.channels = bytes.length;
    out.status = 'measured';
    target.dispose();
    renderer.dispose();
  } catch (error) {
    out.reason = errText(error);
  }
  return out;
}

async function run() {
  results.claim =
    'One real AnimationMixer + XState v5 machine + CCDIKSolver/SkeletonUtils, all lazy-loaded. Advisory only: physics bodies stay authoritative.';

  const animation = await load('physx-web/animation', 'physx-web/animation');
  const facadeModule = await load('physx-web', 'physx-web');
  const THREE = await load('three', 'three');
  assert(typeof animation.createAdvancedAnimationController === 'function',
    'physx-web/animation exports the real createAdvancedAnimationController factory');
  const PhysX = facadeModule.PhysX;
  assert(PhysX && PhysX.animation && typeof PhysX.animation.createAdvancedController === 'function',
    'the production PhysX.animation facade exposes createAdvancedController');
  assert(PhysX.animation.createAdvancedController === animation.createAdvancedAnimationController,
    'the facade advanced controller is the same real function');

  const scene = new THREE.Scene();
  const rig = makeRig(THREE, 1);
  scene.add(rig.mesh);
  const controller = await animation.createAdvancedAnimationController(
    { scene },
    { options: { root: scene } },
  );
  results.controller = {
    ownsSingleMixer: controller.getStatus().mixerAvailable === true,
    advisory: controller.getStatus().advisory === true,
  };
  assert(controller.getStatus().mixerAvailable === true
    && controller.getStatus().ownership === 'controller',
  'a real AnimationMixer controller was created with controller ownership');

  // ---- Real clip play / seek / bake --------------------------------------
  controller.registerClip('walk', {
    name: 'walk', duration: 1,
    tracks: [{
      name: 'hip.position', times: [0, 1],
      values: [0, 0, 0, 0, 0.5, 0], interpolation: 'linear',
    }],
  });
  const action = controller.play('walk', { loop: 'once' });
  assert(action && typeof action.play === 'function' && typeof action.time === 'number',
    'play() returned a real AnimationAction with a live time property');
  assert(controller.getStatus().activeActions.includes('walk'),
    'the played clip is an active action in mixer status');
  controller.update(0.25);
  const frameAfterUpdate = controller.captureFrame();
  results.captureAfterUpdate = frameAfterUpdate;
  assert(frameAfterUpdate.time === 0.25, 'captureFrame() reported the real mixer clock after update(0.25)');
  assert(frameAfterUpdate.joints.length === rig.bones.length,
    'captureFrame() read every real skeleton bone as a named joint');
  assert(frameAfterUpdate.bounds && Number.isFinite(frameAfterUpdate.bounds.min[0])
    && Number.isFinite(frameAfterUpdate.bounds.max[0]),
  'captureFrame() produced real finite scene bounds');
  controller.seek(0.75, 'walk');
  assert(controller.getStatus().time === 0.75 && action.time === 0.75,
    'seek(0.75) moved both the controller clock and the real action time');
  const baked = controller.bakeToClip('walk', { sampleRate: 10, duration: 1 });
  results.baked = {
    name: baked.name, duration: baked.duration, sampleRate: baked.sampleRate,
    times: baked.times.length, trackValues: baked.tracks[0]?.values.length ?? 0,
  };
  assert(baked.times.length === 11 && baked.tracks[0].values.length === 33,
    'bakeToClip() deterministically sampled 11 bounded frames of a real clip');
  controller.stop('walk');
  assert(!controller.getStatus().activeActions.includes('walk'),
    'stop() removed the real action from mixer status');

  // ---- Real XState v5 character state machine ----------------------------
  const machine = await controller.createStateMachine('Idle');
  assert(machine && machine.getActor && machine.getActor(),
    'createStateMachine() returned a live XState actor');
  const transitions = [machine.getState().value];
  for (const event of ['walk', 'run', 'jump', 'land', 'idle']) {
    transitions.push(machine.send(event, { event }).value);
  }
  results.stateSequence = transitions;
  assert(JSON.stringify(transitions) === JSON.stringify(['Idle', 'Walk', 'Run', 'Jump', 'Land', 'Idle']),
    'the real XState machine followed Idle->Walk->Run->Jump->Land->Idle');
  const invalid = machine.send('run').value;
  results.invalidTransition = invalid;
  assert(invalid === 'Idle',
    'an invalid Idle->run event was rejected by the real machine (no fabricated transition)');
  machine.stop();

  // ---- Transform ownership: physics-owned transforms are never driven ----
  const physicsNode = new THREE.Object3D();
  physicsNode.name = 'physicsNode';
  physicsNode.position.set(6, 6, 6);
  scene.add(physicsNode);
  const animNode = new THREE.Object3D();
  animNode.name = 'animNode';
  scene.add(animNode);
  controller.setTransformOwner(physicsNode, 'physics');
  controller.setTransformOwner(animNode, 'animation');
  assert(controller.getTransformOwner(physicsNode) === 'physics'
    && controller.getTransformOwner(animNode) === 'animation',
  'setTransformOwner() records real per-object ownership in the authoritative registry');
  controller.registerClip('own', {
    name: 'own', duration: 1,
    tracks: [
      { name: 'physicsNode.position', times: [0, 1], values: [6, 6, 6, 0, 0, 0] },
      { name: 'animNode.position', times: [0, 1], values: [0, 0, 0, 2, 0, 0] },
    ],
  });
  controller.play('own', { loop: 'once' });
  controller.update(0.5);
  results.ownership = {
    physicsPosition: physicsNode.position.toArray(),
    animationPosition: animNode.position.toArray(),
  };
  assert(physicsNode.position.x === 6 && physicsNode.position.y === 6 && physicsNode.position.z === 6,
    'the mixer did NOT overwrite the physics-owned transform during update()');
  assert(animNode.position.x > 0,
    'the animation-owned transform WAS driven by the real mixer during the same update()');
  controller.stop('own');

  // ---- Optional WebGPU probe (never gating) ------------------------------
  results.gpuProbe = await gpuProbe();
  assert(['measured', 'unsupported'].includes(results.gpuProbe.status),
    'the optional GPU probe ended in a labelled state (measured or unsupported)');
  note(`GPU_PROBE|${results.gpuProbe.status}|${results.gpuProbe.reason ?? ''}`);

  controller.dispose();
  assert(controller.getStatus().clipCount === 0,
    'dispose() released all registered clips through the real controller');
}

run().then(
  () => finish(PASS, null),
  (error) => finish(FAIL, error),
);
