import { writeFileSync, unlinkSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import {
  solveArmIK,
  computeArmFK,
  computeAdaptiveToolPitch,
  DEFAULT_ARM_CONFIG,
} from '../src/core/kinematics.ts';
import { OneEuroFilter } from '../src/core/filters.ts';
import { computeTiltInvariantPalmScale } from '../src/core/handTracker.ts';
import { DIGIT_FINGER_PRESETS, DIGIT_MULTI_STROKES } from '../src/core/gestureRecognition.ts';
import { VLADataRecorder } from '../src/data/dataRecorder.ts';
import {
  serializeEpisodeToCsv,
  serializeEpisodeToJsonl,
  serializeEpisodeToLeRobotZip,
  serializeEpisodeToNpz,
  serializeMultiEpisodeDatasetZip,
} from '../src/data/exporters.ts';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

console.log('1. Verifying 5-DOF, 6-DOF, and 7-DOF (with swivel) analytic IK <-> FK + tilted forward reach...');
for (const dof of [5, 6, 7] as const) {
  let maxErr = 0;
  let tested = 0;
  let maxForwardZ = -Infinity;

  for (let ix = -3; ix <= 3; ix++) {
    for (let iy = 0; iy <= 3; iy++) {
      for (let iz = 0; iz <= 4; iz++) {
        const target = {
          x: ix * 0.12,
          y: 0.06 + iy * 0.14,
          z: 0.05 + iz * 0.13, // up to z = +0.57 m forward reach!
        };
        const cfg = {
          ...DEFAULT_ARM_CONFIG,
          dof,
          wristLength: DEFAULT_ARM_CONFIG.wristLength + 0.105,
          swivelAngle: dof === 7 ? 0.35 : 0,
        };
        const pitch = computeAdaptiveToolPitch(target, cfg);
        const sol = solveArmIK(target, pitch, 0.25, 0, cfg);
        assert(sol.joints.length === dof, `Expected ${dof} joints, got ${sol.joints.length}`);
        if (!sol.reachable) continue;
        const fk = computeArmFK(sol.joints, cfg);
        const err = Math.hypot(fk.x - target.x, fk.y - target.y, fk.z - target.z);
        maxErr = Math.max(maxErr, err);
        maxForwardZ = Math.max(maxForwardZ, target.z);
        tested++;
      }
    }
  }
  assert(tested > 60, `Expected >60 reachable points for ${dof}-DOF, got ${tested}`);
  assert(maxErr < 1e-5, `${dof}-DOF IK/FK error too high: ${maxErr}`);
  assert(maxForwardZ >= 0.55, `${dof}-DOF forward reach too limited: ${maxForwardZ}`);
  console.log(
    `   PASS [${dof}-DOF]: ${tested} poses verified, max err = ${maxErr.toExponential(2)} m, max forward Z = +${maxForwardZ.toFixed(2)} m`
  );
}

console.log('2. Verifying One-Euro filter stability & tilt-invariant palm depth scale...');
const f = new OneEuroFilter(1.5, 0.14);
let out = 0;
for (let i = 0; i < 60; i++) {
  out = f.filter(1.0 + Math.sin(i * 1.9) * 0.03, i / 60);
}
assert(Math.abs(out - 1.0) < 0.04, `One-Euro drift: ${out}`);

// Upright palm vs 55-deg forward-pitched palm (palmLen foreshortens by cos(55°)=0.57, palmWidth stays constant!)
const makePalm = (pitchScaleY: number) => {
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  lm[0] = { x: 0.5, y: 0.65, z: 0 };
  lm[5] = { x: 0.415, y: 0.65 - 0.16 * pitchScaleY, z: 0 };
  lm[9] = { x: 0.5, y: 0.65 - 0.2 * pitchScaleY, z: 0 };
  lm[17] = { x: 0.585, y: 0.65 - 0.15 * pitchScaleY, z: 0 };
  return lm;
};
const uprightScale = computeTiltInvariantPalmScale(makePalm(1.0));
const pitchedScale = computeTiltInvariantPalmScale(makePalm(0.57));
const driftRatio = Math.abs(uprightScale - pitchedScale) / uprightScale;
assert(driftRatio < 0.02, `Tilt-invariant depth drifted by ${(driftRatio * 100).toFixed(1)}%`);
console.log(`   PASS: One-Euro=${out.toFixed(4)}, tilt-depth drift=${(driftRatio * 100).toFixed(2)}% (upright=${uprightScale.toFixed(3)}, pitched=${pitchedScale.toFixed(3)})`);

console.log('3. Verifying multi-stroke 0-9 numerals and finger presets...');
for (let d = 0; d <= 9; d++) {
  assert(Boolean(DIGIT_FINGER_PRESETS[d]), `Missing finger preset for ${d}`);
  const strokes = DIGIT_MULTI_STROKES[d];
  assert(Array.isArray(strokes) && strokes.length >= 1, `Missing strokes for ${d}`);
  const totalPts = strokes.reduce((s, st) => s + st.length, 0);
  assert(totalPts >= 20, `Digit ${d} has too few points (${totalPts})`);
}
assert(DIGIT_MULTI_STROKES[4].length === 2, 'Digit 4 must have 2 disconnected strokes');
assert(DIGIT_MULTI_STROKES[5].length === 2, 'Digit 5 must have 2 disconnected strokes');
console.log('   PASS: All 10 numerals (0-9) verified with dense multi-stroke paths');

console.log('4. Verifying 7-DOF Kitchen VLA Dual-Camera Recorder (50 Hz state + 15 Hz RGB decoupling) + Python native loader...');
const rec = new VLADataRecorder();
rec.setTargetHz(50);
rec.setRgbMaxHz(0); // Sync test first for full 51 RGB frames, then test 15 Hz decoupling on ep2!
rec.setIncludeImages(true);
rec.start('kitchen-vla', 7, 'webcam', 'pick up the carrot and place it into the ceramic bowl', 0);

const fakeExtJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
const fakeWristJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x11, 0xff, 0xd9]);

for (let ms = 0; ms <= 1000; ms += 10) {
  rec.maybeSample(
    ms,
    'kitchen-vla',
    7,
    'webcam',
    [
      {
        id: 'main',
        dof: 7,
        jointPositions: [0.1, 0.4, 0.2, 1.2, -0.1, 1.3, 0.05],
        jointVelocities: [0, 0, 0, 0, 0, 0, 0],
        targetJointPositions: [0.1, 0.4, 0.2, 1.2, -0.1, 1.3, 0.05],
        eePosition: { x: 0.28, y: 0.12, z: 0.26 },
        eeQuaternion: { x: 0, y: 0, z: 0, w: 1 },
        eeEuler: { x: 0, y: 0, z: 0 },
        deltaEeAction: [0.002, -0.001, 0.003, 0, 0, 0, 0.95],
        gripperCommand: 0.95,
        gripperState: 0.92,
        handJoints: [],
        isGrasping: true,
        graspedObjectId: 'carrot_01',
      },
    ],
    [],
    { left: null, right: null },
    { reward: ms >= 800 ? 1.0 : 0.15, taskSuccess: ms >= 800 },
    { drawerOpen: ms >= 600 ? 0.85 : 0, buttonPressed: ms >= 800 },
    () => ({ exterior: fakeExtJpg, wrist: fakeWristJpg })
  );
}
const ep = rec.stop();
assert(ep !== null && ep.frames.length >= 49 && ep.frames.length <= 52, `Unexpected frame count: ${ep?.frames.length}`);
assert(ep!.meta.taskSuccess === true && ep!.meta.includeWristImage === true, 'Expected taskSuccess + dual wrist image');

// Record a second episode at 50 Hz proprioception with 15 Hz decoupled RGB subsampling!
rec.setRgbMaxHz(15);
rec.start('kitchen-vla', 7, 'webcam', 'open the kitchen drawer and toggle the power button', 0);
for (let ms = 0; ms <= 400; ms += 20) {
  rec.maybeSample(
    ms,
    'kitchen-vla',
    7,
    'webcam',
    ep!.frames[0].arms,
    [],
    { left: null, right: null },
    { reward: 0.5, taskSuccess: true },
    { drawerOpen: 1.0, buttonPressed: true },
    () => ({ exterior: fakeExtJpg, wrist: fakeWristJpg })
  );
}
const ep2 = rec.stop();
assert(ep2 !== null && rec.getQueue().length === 2, 'Expected 2 episodes in queue');
assert(ep2!.frames.length === 21 && ep2!.images.size < 21 * 2, `Expected RGB subsampling (<42 images), got ${ep2!.images.size}`);
assert(rec.getEstimatedRamMB() > 0, 'Expected positive RAM footprint estimate');
console.log(`   PASS: Decoupled RGB subsampling verified (ep2: ${ep2!.frames.length} state frames, ${ep2!.images.size} RGB files, RAM=${rec.getEstimatedRamMB()} MB)`);

const npzBytes = serializeEpisodeToNpz(ep!);
const zipBytes = serializeEpisodeToLeRobotZip(ep!);
const multiZipBytes = serializeMultiEpisodeDatasetZip(rec.getQueue());
const jsonlBytes = serializeEpisodeToJsonl(ep!);
const csvBytes = serializeEpisodeToCsv(ep!);

writeFileSync('_verify.npz', npzBytes);
writeFileSync('_verify.zip', zipBytes);
writeFileSync('_verify_multi.zip', multiZipBytes);
writeFileSync('_verify.jsonl', jsonlBytes);
writeFileSync('_verify.csv', csvBytes);

try {
  console.log(execFileSync('python', ['scripts/load_vla_dataset.py', '_verify.npz'], { encoding: 'utf8' }).trim());
  console.log(execFileSync('python', ['scripts/load_vla_dataset.py', '_verify.zip'], { encoding: 'utf8' }).trim());
  console.log(execFileSync('python', ['scripts/load_vla_dataset.py', '_verify_multi.zip'], { encoding: 'utf8' }).trim());
  console.log(execFileSync('python', ['scripts/load_vla_dataset.py', '_verify.jsonl'], { encoding: 'utf8' }).trim());
  const csvLines = new TextDecoder().decode(csvBytes).trim().split('\n');
  assert(csvLines.length === ep!.frames.length + 1, `CSV line count mismatch: ${csvLines.length}`);
  console.log(`   PASS: CSV & 2-Episode Multi-Dataset ZIP verified (${multiZipBytes.length} bytes)`);
} finally {
  for (const fn of ['_verify.npz', '_verify.zip', '_verify_multi.zip', '_verify.jsonl', '_verify.csv']) {
    if (existsSync(fn)) unlinkSync(fn);
  }
}

console.log('5. Verifying dist/ static build & self-hosted MediaPipe runtime assets...');
for (const rel of [
  'dist/index.html',
  'dist/mediapipe/hand_landmarker.task',
  'dist/mediapipe/wasm/vision_wasm_internal.wasm',
]) {
  assert(existsSync(rel) && statSync(rel).size > 1000, `Missing/empty dist asset: ${rel}`);
}
console.log('\nALL V4 CHECKS PASSED SUCCESSFULLY.');
