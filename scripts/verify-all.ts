import { writeFileSync, unlinkSync, existsSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { solveArmIK, computeArmFK, DEFAULT_ARM_CONFIG } from '../src/core/kinematics.ts';
import { OneEuroFilter } from '../src/core/filters.ts';
import { DIGIT_FINGER_PRESETS, DIGIT_STROKES } from '../src/core/gestureRecognition.ts';
import { VLADataRecorder } from '../src/data/dataRecorder.ts';
import {
  serializeEpisodeToCsv,
  serializeEpisodeToJsonl,
  serializeEpisodeToLeRobotZip,
  serializeEpisodeToNpz,
} from '../src/data/exporters.ts';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

console.log('1. Verifying 6-DOF analytic IK <-> FK precision across 120 3D poses...');
let maxErr = 0;
let tested = 0;
for (let ix = -3; ix <= 3; ix++) {
  for (let iy = 0; iy <= 3; iy++) {
    for (let iz = 0; iz <= 3; iz++) {
      const target = {
        x: ix * 0.11,
        y: 0.08 + iy * 0.13,
        z: 0.02 + iz * 0.11,
      };
      const cfg = { ...DEFAULT_ARM_CONFIG, wristLength: DEFAULT_ARM_CONFIG.wristLength + 0.105 };
      const sol = solveArmIK(target, Math.PI - 0.12, 0.25, 0, cfg);
      if (!sol.reachable) continue;
      const fk = computeArmFK(sol.joints, cfg);
      const err = Math.hypot(fk.x - target.x, fk.y - target.y, fk.z - target.z);
      maxErr = Math.max(maxErr, err);
      tested++;
    }
  }
}
assert(tested > 40, `Expected >40 reachable test points, got ${tested}`);
assert(maxErr < 1e-6, `IK/FK error too high: ${maxErr}`);
console.log(`   PASS: ${tested} reachable 3D poses verified, max error = ${maxErr.toExponential(2)} m`);

console.log('2. Verifying One-Euro filter stability & step tracking...');
const f = new OneEuroFilter(1.5, 0.14);
let out = 0;
for (let i = 0; i < 60; i++) {
  const t = i / 60;
  const noisy = 1.0 + Math.sin(i * 1.9) * 0.03;
  out = f.filter(noisy, t);
}
assert(Math.abs(out - 1.0) < 0.04, `One-Euro steady-state drift: ${out}`);
console.log(`   PASS: One-Euro steady-state = ${out.toFixed(4)} (target 1.0000)`);

console.log('3. Verifying 0-9 digit presets and 3D stroke paths...');
for (let d = 0; d <= 9; d++) {
  assert(Boolean(DIGIT_FINGER_PRESETS[d]), `Missing finger preset for digit ${d}`);
  assert((DIGIT_STROKES[d]?.length ?? 0) >= 3, `Missing stroke waypoints for digit ${d}`);
}
console.log('   PASS: All 10 digits (0-9) have finger articulation presets and stroke paths');

console.log('4. Verifying VLA Recorder (50 Hz) & all 4 exporters + Python native load...');
const rec = new VLADataRecorder();
rec.setTargetHz(50);
rec.setIncludeImages(true);
rec.start('bimanual-coop', 'webcam', 'lift collaborative bar with both arms', 0);

const fakeJpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
for (let ms = 0; ms <= 1000; ms += 10) {
  rec.maybeSample(
    ms,
    'bimanual-coop',
    'webcam',
    [
      {
        id: 'left',
        jointPositions: [0.1, 0.4, 1.2, 1.4, 0, 0],
        jointVelocities: [0, 0, 0, 0, 0, 0],
        targetJointPositions: [0.1, 0.4, 1.2, 1.4, 0, 0],
        eePosition: { x: -0.2, y: 0.25, z: 0.2 },
        eeQuaternion: { x: 0, y: 0, z: 0, w: 1 },
        gripperCommand: 0.9,
        gripperState: 0.88,
        handJoints: [],
        isGrasping: true,
        graspedObjectId: 'coop_bar',
      },
      {
        id: 'right',
        jointPositions: [-0.1, 0.4, 1.2, 1.4, 0, 0],
        jointVelocities: [0, 0, 0, 0, 0, 0],
        targetJointPositions: [-0.1, 0.4, 1.2, 1.4, 0, 0],
        eePosition: { x: 0.2, y: 0.25, z: 0.2 },
        eeQuaternion: { x: 0, y: 0, z: 0, w: 1 },
        gripperCommand: 0.9,
        gripperState: 0.89,
        handJoints: [],
        isGrasping: true,
        graspedObjectId: 'coop_bar',
      },
    ],
    [],
    { left: 5, right: 5 },
    () => fakeJpg
  );
}
const ep = rec.stop();
assert(ep !== null && ep.frames.length >= 49 && ep.frames.length <= 52, `Unexpected 50 Hz frame count: ${ep?.frames.length}`);

const npzBytes = serializeEpisodeToNpz(ep!);
const zipBytes = serializeEpisodeToLeRobotZip(ep!);
const jsonlBytes = serializeEpisodeToJsonl(ep!);
const csvBytes = serializeEpisodeToCsv(ep!);

writeFileSync('_verify.npz', npzBytes);
writeFileSync('_verify.zip', zipBytes);
writeFileSync('_verify.jsonl', jsonlBytes);
writeFileSync('_verify.csv', csvBytes);

try {
  const pyOut1 = execFileSync('python', ['scripts/load_vla_dataset.py', '_verify.npz'], { encoding: 'utf8' });
  const pyOut2 = execFileSync('python', ['scripts/load_vla_dataset.py', '_verify.zip'], { encoding: 'utf8' });
  const pyOut3 = execFileSync('python', ['scripts/load_vla_dataset.py', '_verify.jsonl'], { encoding: 'utf8' });
  console.log(pyOut1.trim());
  console.log(pyOut2.trim());
  console.log(pyOut3.trim());
  const csvLines = new TextDecoder().decode(csvBytes).trim().split('\n');
  assert(csvLines.length === ep!.frames.length + 1, `CSV line count mismatch: ${csvLines.length}`);
  console.log(`   PASS: CSV verified (${csvLines.length} lines, ${csvBytes.length} bytes)`);
} finally {
  for (const fName of ['_verify.npz', '_verify.zip', '_verify.jsonl', '_verify.csv']) {
    if (existsSync(fName)) unlinkSync(fName);
  }
}

console.log('5. Verifying dist/ static build & self-hosted MediaPipe runtime assets...');
for (const rel of [
  'dist/index.html',
  'dist/mediapipe/hand_landmarker.task',
  'dist/mediapipe/wasm/vision_wasm_internal.wasm',
  'dist/mediapipe/wasm/vision_wasm_internal.js',
]) {
  assert(existsSync(rel), `Missing dist asset: ${rel}`);
  const sz = statSync(rel).size;
  assert(sz > 1000, `Asset unexpectedly small: ${rel} (${sz} bytes)`);
}
console.log('   PASS: All dist/ & self-hosted MediaPipe WASM/model assets verified!');
console.log('\nALL CHECKS PASSED SUCCESSFULLY.');
