import assert from 'node:assert/strict';
import { RobotArm } from '../src/robotics/RobotArm';
import { computeAdaptiveToolPitch } from '../src/core/kinematics';
import { rotationDelta, servo, profiles } from '../src/core/motion';
import { Arena, seeded } from '../src/scenes/arena';
import { VLADataRecorder, ready } from '../src/data/dataRecorder';
import { WorkspaceObjectManager } from '../src/robotics/WorkspaceObjects';
import { serializeMultiEpisodeDatasetZip, groupEpisodes } from '../src/data/exporters';
import { Group } from 'three';
import type { ArmDOF } from '../src/types';

const drive = (arm: RobotArm, x: number, y: number, z: number, tilt = 0) => {
  const target = { x, y, z };
  arm.setTargetPose(target, computeAdaptiveToolPitch(target, arm.config), 0.15, tilt);
};
for (const dof of [5, 6, 7] as const) {
  for (const tool of ['gripper', 'dexterous', 'pen'] as const) {
    const a = new RobotArm({ id: 'main', dof, endEffector: tool });
    let max = 0;
    for (const x of [-0.3, -0.05, -0.001, 0.001, 0.13, 0.26]) {
      for (const z of [0.11, 0.24, 0.34]) {
        for (const y of [0.06, 0.28]) {
          drive(a, x, y, z, dof === 6 ? 0.23 : 0);
          const t = a.getTelemetry();
          a.applyReplayState(t.targetJointPositions, 0.2);
          max = Math.max(max, a.getTcpWorldPosition().distanceTo(a.goal));
        }
      }
    }
    console.log(dof, tool, 'scene TCP worst mm', max * 1000);
    assert(max < 0.001);
  }
}
const arm = new RobotArm({ id: 'main', dof: 7 });
drive(arm, -0.001, 0.28, 0.18);
arm.applyReplayState(arm.getTelemetry().targetJointPositions, 0.1);
drive(arm, 0.001, 0.28, 0.18);
let excursion = 0;
for (let i = 0; i < 100; i++) {
  arm.update(0.01);
  excursion = Math.max(excursion, arm.getTcpWorldPosition().distanceTo(arm.goal));
}
console.log('7-DOF crossing mm', excursion * 1000);
assert(excursion < 0.0022);
for (const key of ['swift', 'balanced', 'precise'] as const) {
  let p = 0,
    v = 0,
    a = 0;
  for (let i = 0; i < 500; i++) {
    const next = servo(p, v, a, i < 100 ? 2 : -1, 0.01, key);
    const cap = profiles[key];
    assert(Math.abs(next.v) <= cap.speed && Math.abs(next.a) <= cap.accel + 1e-6);
    assert(Math.abs(next.a - a) <= cap.jerk * 0.01 + 1e-6);
    ({ p, v, a } = next);
  }
  assert(Math.abs(p + 1) < 1e-4);
}
const r = rotationDelta({ x: 0, y: 0, z: 0.99996, w: 0.00873 }, { x: 0, y: 0, z: -0.99996, w: 0.00873 });
assert(Math.abs(r[2] - 0.03492) < 0.0001);
const world = new WorkspaceObjectManager();
const prize = world.addObject({
  id: 'p',
  shape: 'trophy',
  label: 'prize',
  color: 0xffdd00,
  position: [0.1, 0.04, 0.3],
});
world.addTargetZone({ id: 'goal', position: [0.1, 0, 0.3], depth: 0.2, width: 0.2 });
const arena = new Arena();
arena.begin('claw-arcade', world, new Group(), 100);
prize.inTargetZone = true;
prize.lifted = true;
arena.award(300, 'claw-arcade', world, [arm]);
assert.equal(arena.score, 0);
arena.tick(3101);
arena.award(3101, 'claw-arcade', world, [arm]);
assert.equal(arena.score, 300);
arena.tick(63100);
arena.points.clear();
arena.award(63101, 'claw-arcade', world, [arm]);
assert.equal(arena.score, 300);
assert.equal(arena.phase, 'finished');
assert.equal(seeded('hi')(), seeded('hi')());
const rec = new VLADataRecorder();
const collect = async (dof: ArmDOF, hz: number) => {
  const robot = new RobotArm({ id: 'main', dof });
  rec.setTargetHz(hz);
  rec.setRgbMaxHz(15);
  rec.start('kitchen-vla', dof, 'mouse', 'pick', 0);
  for (let ms = 0; ms <= 1000; ms += 10) {
    const t = robot.getTelemetry();
    t.eePosition.x = ms * 0.00012;
    rec.maybeSample(
      ms,
      'kitchen-vla',
      dof,
      'mouse',
      [t],
      [],
      { left: null, right: null },
      { reward: 0, taskSuccess: ms === 200 },
      undefined,
      () => ({
        cameras: ['exterior', 'wrist'],
        poses: {},
        result: Promise.resolve({ exterior: new Uint8Array([1]), wrist: new Uint8Array([2]) }),
      }),
    );
  }
  const ep = rec.stop()!;
  await ready.get(ep);
  assert.equal(ep.frames.length, hz + 1);
  assert.equal(ep.meta.taskSuccess, false);
  assert.equal(ep.meta.droppedImages, 0);
  assert(Math.abs(ep.frames.reduce((v, f) => v + f.arms[0].deltaEeAction[0], 0) - 0.12) < 1e-6);
  assert(ep.frames.every((f) => ep.images.has(f.imageWristRef!)));
  return ep;
};
for (const hz of [5, 10, 15, 20, 30, 50, 60, 100]) await collect(6, hz);
await collect(7, 30);
assert.equal(groupEpisodes(rec.getQueue()).length, 9);
assert.throws(() => serializeMultiEpisodeDatasetZip(rec.getQueue()), /Incompatible/);
await world.usePhysics(true);
for (let i = 0; i < 100; i++) world.update([], 0.01);
assert(prize.inTargetZone);
world.clear();
const tower = new WorkspaceObjectManager();
tower.stacking = true;
tower.addTargetZone({ id: 'stack', position: [0, 0, 0.25], width: 0.24, depth: 0.24 });
for (let i = 0; i < 6; i++) {
  const block = tower.addObject({
    id: 'cube' + i,
    label: 'cube',
    shape: 'cube',
    color: 0x22ccaa,
    size: 0.082,
    position: [0, (i + 0.5) * 0.082, 0.25],
  });
  block.lifted = true;
}
await tower.usePhysics(true);
for (let i = 0; i < 180; i++) tower.update([], 0.01);
assert(tower.objects.every((o) => o.inTargetZone));
tower.clear();
console.log('V5 motion, scoring, timestamps, labels, mixed batches and physics passed.');
