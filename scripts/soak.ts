// Accelerated logical clock test. No camera, JPEG encoder or GPU is benchmarked.
import assert from 'node:assert/strict';
import { ready, VLADataRecorder } from '../src/data/dataRecorder';
import { RobotArm } from '../src/robotics/RobotArm';
const recorder = new VLADataRecorder();
recorder.setTargetHz(100);
recorder.setRgbMaxHz(15);
const arm = new RobotArm({ id: 'main', dof: 6 });
const sample = arm.getTelemetry();
let rows = 0,
  images = 0;
recorder.start('office-vla', 6, 'mouse', 'stress test', 0);
for (let seg = 0; seg < 360; seg++) {
  for (let i = 0; i < 2000; i++) {
    recorder.maybeSample(
      seg * 20000 + i * 10,
      'office-vla',
      6,
      'mouse',
      [{ ...sample, eePosition: { x: 0.1 * Math.cos(i / 200), y: 0.22, z: 0.22 } }],
      [],
      { left: null, right: null },
      { reward: 0, taskSuccess: false },
      undefined,
      () => ({
        cameras: ['exterior', 'wrist'],
        poses: {},
        result: Promise.resolve({ exterior: new Uint8Array(2048), wrist: new Uint8Array(2048) }),
      }),
    );
  }
  const ep = recorder.stop('segment')!;
  await ready.get(ep);
  const last = ep.frames.at(-1)!;
  assert.equal(last.sampleId, (seg + 1) * 2000 - 1);
  assert.equal(last.sessionMs, (seg + 1) * 20000 - 10);
  if (seg) assert.equal(ep.frames[0].dtMs, 10);
  if (seg < 359) recorder.continueSegment(last, last.sessionMs!);
  assert.equal(ep.meta.droppedImages, 0);
  assert.equal(ep.frames.length, 2000);
  rows += ep.frames.length;
  images += ep.images.size;
  recorder.removeEpisode(ep.meta.episodeId);
  assert.equal(recorder.getEstimatedRamMB(), 0);
  assert.equal(recorder.hasData(), false);
}
assert.equal(rows, 720000);
assert.equal(images, 216000);
console.log('2 simulated hours:', rows, 'state samples,', images, 'synthetic camera buffers, 360 segments.');
