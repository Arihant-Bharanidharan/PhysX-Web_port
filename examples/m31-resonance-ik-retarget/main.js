// Bounded REAL-browser qualification for the M31 IK / retarget surface.
//
// Proven here, never inferred from dependency presence:
//   1. CCDIKSolver genuinely reduces a measurable end-effector error on a real
//      SkinnedMesh (beforeError > afterError, afterError < 0.05).
//   2. SkeletonUtils.retarget produces a real retargeted AnimationClip with
//      non-zero source/target joint counts and a finite measured joint error.
//   3. A physics-owned BONE is never overwritten by the animation mixer, while
//      an animation-owned transform is genuinely driven in the same update.
//   4. captureFrame() reads real named joints and finite bounds from both rigs.
//
// Terminal convention: the marker is the FIRST line of <pre id="output">; one
// JSON payload follows. Fatal browser errors are mirrored into <pre id="fatal">.
const PASS = 'PHYSX_ANIMATION_IK_RETARGET_PASS';
const FAIL = 'PHYSX_ANIMATION_IK_RETARGET_FAIL';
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

  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial({ color: 0x88aaff }));
  mesh.name = scale === 1 ? 'sourceMesh' : 'targetMesh';
  mesh.add(hip);
  mesh.bind(skeleton);
  return { mesh, bones, skeleton, hip, upper, lower, tip, target };
}

async function run() {
  results.claim =
    'Real CCDIKSolver + SkeletonUtils.retarget + XState controller; no JS replacement IK, no fabricated joint or error.';

  const animation = await load('physx-web/animation', 'physx-web/animation');
  const facadeModule = await load('physx-web', 'physx-web');
  const THREE = await load('three', 'three');
  assert(typeof animation.createAdvancedAnimationController === 'function',
    'physx-web/animation exports the real createAdvancedAnimationController factory');
  const PhysX = facadeModule.PhysX;
  assert(PhysX && PhysX.animation && typeof PhysX.animation.createAdvancedController === 'function',
    'the production PhysX.animation facade exposes createAdvancedController');

  const scene = new THREE.Scene();
  const source = makeRig(THREE, 1);
  const target = makeRig(THREE, 1.3);
  scene.add(source.mesh);
  scene.add(target.mesh);
  const controller = await animation.createAdvancedAnimationController(
    { scene },
    { options: { root: scene } },
  );

  // ---- Real CCDIKSolver solve on the source rig --------------------------
  const handle = await controller.createIK({
    mesh: source.mesh,
    target: source.target,
    effector: source.tip,
    joints: [source.lower, source.upper],
    iterations: 40,
    maxDistance: 0.01,
  });
  results.ikHandle = {
    id: handle.id,
    hasSolver: !!handle.solver && typeof handle.solver.update === 'function',
    chainLength: handle.chain.joints?.length ?? null,
  };
  assert(Number.isInteger(handle.id) && handle.id > 0, 'createIK() allocated a real positive handle id');
  assert(results.ikHandle.hasSolver, 'createIK() built a real CCDIKSolver with an update() method');
  const solve = controller.solveIK(handle);
  results.ikSolve = solve;
  assert(Number.isFinite(solve.beforeError) && Number.isFinite(solve.afterError),
    'solveIK() returned finite measured before/after errors');
  assert(solve.beforeError > solve.afterError,
    `the real IK solve reduced end-effector error (${solve.beforeError.toFixed(4)} -> ${solve.afterError.toFixed(4)})`);
  assert(solve.afterError < 0.05,
    `the real IK solve converged below 0.05 (${solve.afterError.toFixed(4)})`);
  assert(solve.iterations === 40 && solve.solved === true,
    'the reported iteration count and solved flag match the real solve result');
  assert(Math.abs(solve.endEffectorError - solve.afterError) < 1e-12,
    'endEffectorError is the same real measurement as afterError');

  // ---- Real SkeletonUtils.retarget between two rigs ----------------------
  const clip = new THREE.AnimationClip('sourceWalk', 1, [
    new THREE.VectorKeyframeTrack('hip.position', [0, 1], [0, 0, 0, 0, 0.2, 0]),
  ]);
  const retargeted = await controller.retargetClip(clip, source.mesh, target.mesh, {
    preservePosition: true, hip: 'hip',
  });
  results.retarget = {
    jointError: retargeted.jointError,
    sourceJointCount: retargeted.sourceJointCount,
    targetJointCount: retargeted.targetJointCount,
    clipName: retargeted.clip?.name ?? null,
    trackCount: Array.isArray(retargeted.clip?.tracks) ? retargeted.clip.tracks.length : 0,
  };
  assert(retargeted.sourceJointCount === source.bones.length
    && retargeted.targetJointCount === target.bones.length
    && retargeted.sourceJointCount > 0 && retargeted.targetJointCount > 0,
  'retargetClip() counted the real bones of both skinned rigs');
  assert(Number.isFinite(retargeted.jointError) && retargeted.jointError >= 0,
    'retargetClip() measured a real finite joint error from bone world transforms');
  assert(retargeted.clip && Array.isArray(retargeted.clip.tracks)
    && retargeted.clip.tracks.length > 0,
  'SkeletonUtils.retargetClip produced a real clip with keyframe tracks');

  // ---- A physics-owned BONE is never driven by the mixer -----------------
  const lockedBone = new THREE.Bone();
  lockedBone.name = 'lockedBone';
  lockedBone.position.set(4, 0, 0);
  scene.add(lockedBone);
  const freeBone = new THREE.Bone();
  freeBone.name = 'freeBone';
  scene.add(freeBone);
  controller.setTransformOwner(lockedBone, 'physics');
  controller.setTransformOwner(freeBone, 'animation');
  assert(controller.getTransformOwner(lockedBone) === 'physics'
    && controller.getTransformOwner(freeBone) === 'animation',
  'the ownership registry records a physics-owned bone and an animation-owned bone');
  controller.registerClip('lock', {
    name: 'lock', duration: 1,
    tracks: [
      { name: 'lockedBone.position', times: [0, 1], values: [4, 0, 0, 0, 0, 0] },
      { name: 'freeBone.position', times: [0, 1], values: [0, 0, 0, 2, 0, 0] },
    ],
  });
  controller.play('lock', { loop: 'once' });
  controller.update(0.5);
  results.ownership = {
    lockedBone: lockedBone.position.toArray(),
    freeBone: freeBone.position.toArray(),
  };
  assert(lockedBone.position.x === 4 && lockedBone.position.y === 0 && lockedBone.position.z === 0,
    'the mixer did NOT overwrite the physics-owned bone during update()');
  assert(freeBone.position.x > 0,
    'the animation-owned bone WAS driven by the real mixer during the same update()');
  controller.stop('lock');

  // ---- Real frame capture from both rigs ---------------------------------
  const frame = controller.captureFrame();
  results.frame = {
    time: frame.time,
    jointCount: frame.joints.length,
    names: frame.joints.map((joint) => joint.name),
    bounds: frame.bounds,
  };
  assert(frame.joints.length >= source.bones.length + target.bones.length,
    'captureFrame() read the named world joints of both real skeletons');
  assert(frame.joints.every((joint) => Number.isFinite(joint.position[0])
    && Number.isFinite(joint.position[1]) && Number.isFinite(joint.position[2])),
  'every captured joint carries a real finite world position');
  assert(frame.bounds && Number.isFinite(frame.bounds.min[0])
    && Number.isFinite(frame.bounds.max[0]),
  'captureFrame() produced real finite scene bounds');

  controller.dispose();
  assert(controller.getStatus().clipCount === 0,
    'dispose() released all registered clips through the real controller');
}

run().then(
  () => finish(PASS, null),
  (error) => finish(FAIL, error),
);
