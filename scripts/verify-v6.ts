import assert from 'node:assert/strict';
import { HandTracker } from '../src/core/handTracker';
import { VLADataRecorder } from '../src/data/dataRecorder';
import { RobotArm } from '../src/robotics/RobotArm';
import { computeAdaptiveToolPitch as pitch } from '../src/core/kinematics';
import { profiles } from '../src/core/motion';
import { SceneManager } from '../src/scenes/SceneManager';
import { WorkspaceObjectManager } from '../src/robotics/WorkspaceObjects';
import { Group } from 'three';
import { Arena, makeCourse } from '../src/scenes/arena';
const m = Object.create(SceneManager.prototype);
const w = new WorkspaceObjectManager();
m.objects = w;
m.currentSceneId = 'bimanual-coop';
w.addObject({
  id: 'coop_bar',
  label: 'collaborative_bar',
  shape: 'bar',
  color: 0x6366f1,
  position: [0, 0.03, 0.24],
  requiresBimanual: true,
});

m.arms = ['left', 'right'].map(
  (id, i) => new RobotArm({ id, dof: 6, config: { basePosition: { x: i ? 0.38 : -0.38, y: 0, z: -0.26 } } }),
);
for (const [y, pinch] of [
  [0.04, 0.01],
  [0.04, 0.9],
  [0.2, 0.9],
]) {
  for (let i = 0; i < 140; i++) {
    const hand = (x) => ({
      detected: true,
      targetPos: { x, y, z: 0.16 },
      targetEuler: { x: 0, y: 0, z: 0 },
      pinchAmount: pinch,
    });
    m.updateBimanualScene('webcam', { left: hand(-0.04), right: hand(-0.28) });
    for (const a of m.arms) a.update(0.01);
    w.update(m.arms, 0.01);
  }
}
assert(!m.getTaskRewardAndSuccess().taskSuccess, 'same-end pickup');
w.resetObjects();
for (let i = 0; i < 400; i++) {
  const h = {
    targetPos: { x: 0, y: i < 220 ? 0.04 : 0.23, z: 0.16 },
    detected: true,
    pinchAmount: i > 160 ? 0.95 : 0,
    targetEuler: { x: 0, y: 0, z: 0 },
  };
  m.updateBimanualScene('webcam', { left: h, right: h });
  for (const a of m.arms) a.update(0.01);
  w.update(m.arms, 0.01);
}
assert(m.getTaskRewardAndSuccess().taskSuccess, 'opposing grips should work');
const wr = new WorkspaceObjectManager();
const g = new Group();
makeCourse('relay', wr, g);
const arena = new Arena();
arena.begin('relay', wr, g, 0);
for (let i = 0; i < 3; i++) {
  const t = 3000 + 3000 * (i + 1);
  const o = wr.objects[i];
  Object.assign(o, { delivered: true, lifted: true, inTargetZone: true });
  o.mesh.position.set(0.38, 0.04, 0.32);
  arena.tick(t);
  arena.award(t, 'relay', wr, m.arms);
}
arena.tick(20000);
arena.award(20000, 'relay', wr, m.arms);
assert.equal(arena.phase, 'finished');
const wc = new WorkspaceObjectManager();
m.currentSceneId = 'kitchen-vla';
m.objects = wc;
for (const [i, shape] of ['carrot', 'tomato', 'pepper', 'mug', 'spoon'].entries())
  wc.addObject({
    id: shape + '_01',
    label: shape,
    shape,
    color: 0x00ff00,
    position: [-0.2 + i * 0.05, 0.04, 0.3],
  });
wc.addTargetZone({
  id: 'ceramic_bowl',
  position: [0.28, 0, 0.3],
  width: 0.23,
  depth: 0.23,
  color: 0xffffff,
  style: 'bowl',
});
for (const correct of [true, false]) {
  const buttonPressed = correct;
  m.kitchenUnit = { getState: () => ({ drawerOpen: 0, buttonPressed }) };
  wc.objects[0].lifted = correct;
  wc.objects.forEach((o, i) =>
    o.mesh.position.set(
      (correct ? i === 0 : i === 1 || i === 2) ? 0.28 : -0.2 + i * 0.05,
      o.halfHeight,
      i === 1 ? 0.24 : i === 2 ? 0.36 : 0.3,
    ),
  );
  for (let j = 0; j < 40; j++) wc.update([], 0.01);
  assert.equal(m.getTaskRewardAndSuccess().reward, correct ? 1 : 0);
}
{
  const v = (x = 0, y = 0, z = 0) => ({ x, y, z });
  const a = new RobotArm({ id: 'main', dof: 6 });
  const m = Object.assign(Object.create(SceneManager.prototype), {
    profile: 'balanced',
    arms: [a],
    simTime: 0,
    offset: { left: v(), right: v() },
    depthOffset: 0,
    twoHands: true,
    currentSceneId: 'kitchen-vla',
    mousePos: v(),
    mouseBias: v(),
    objects: { update: () => ({}) },
    reticles: {},
    dropLines: {},
  });
  let last;
  for (const [y, pinch, detected] of [
    [0.28, 0.8, true],
    [0.4, 0.8, true],
    [0.4, 0, true],
    [0.4, 0.8, false],
  ]) {
    const h = {
      left: { targetPos: v(-0.2, y, 0.12), targetEuler: v(), pinchAmount: pinch, detected: true },
      right: { targetPos: v(0.2, 0.22, 0.16), targetEuler: v(), pinchAmount: 0.1, detected },
    };
    m.update(0.01, 'webcam', h);
    if (!pinch) assert(a.goal.distanceTo(last) < 0.002);
    if (!detected) assert(a.getTelemetry().gripperCommand < 0.5);
    last = a.goal.clone();
  }
}
for (const [w, h] of [
  [640, 480],
  [1280, 720],
  [480, 480],
]) {
  let z;
  for (const angle of [0, 30, 45, 60, 90]) {
    let t = (angle * Math.PI) / 180;
    const f = (x, y) => ({
      x: 0.5 + (((x * Math.cos(t) - y * Math.sin(t)) / w) * h) / 480,
      y: 0.54 + (x * Math.sin(t) + y * Math.cos(t)) / 480,
      z: 0,
    });
    let pts = Array.from({ length: 21 }, (_, i) => f(i, 0));
    pts[0] = f(0, 65);
    pts[9] = f(0, -35);
    pts[5] = f(-40, -15);
    pts[17] = f(40, -15);
    let tracker = new HandTracker({ videoWidth: w, videoHeight: h }, { getContext: () => null });
    tracker.consume({ landmarks: [pts], handedness: [[{ categoryName: 'Left', score: 0.97 }]] }, 1000);
    const hand = tracker.getHands().right.detected ? tracker.getHands().right : tracker.getHands().left;
    z ??= hand.targetPos.z;
    assert(Math.abs(hand.targetPos.z - z) < 0.001);
    if (angle === 0) {
      hand.digit = 3;
      tracker.consume({ landmarks: [] }, 1300);
      assert.equal(tracker.getHands()[hand.side].digit, null);
    }
  }
}
for (const dof of [6, 7])
  for (const y of [0.06, 0.22, 0.28])
    for (const profile of ['balanced', 'swift']) {
      let a;
      const set = (x) => {
        const p = { x, y, z: 0.24 };
        a.setTargetPose(p, pitch(p, a.config), 0, 0);
      };
      const s = profiles[profile].smooth;
      let data = { dof, y, profile };
      for (const mode of ['stepServo', 'stepAll', 'sine']) {
        a = new RobotArm({ id: 'main', dof });
        a.profile = profile;
        const tracker = new HandTracker({}, { getContext: () => null });
        tracker.setFilterStrength(s);
        const f = tracker.posFilters.right;
        let t0,
          err = [],
          staticMax = 0;
        for (let i = -100, j = -30; i < 600; i++) {
          const raw = (t) => (t < 0 ? 0 : mode === 'sine' ? 0.12 * Math.sin(Math.PI * t) : 0.1);
          if (i === -100) {
            set(0);
            a.applyReplayState(a.getTelemetry().targetJointPositions, 0.04);
          }
          if (i * 30 >= j * 100) {
            const q = f.filter({ x: raw(j / 30) / 1.12, y: 0.22, z: 0.16 }, 2 + j / 30);
            set(mode === 'stepServo' ? raw(j / 30) : q.x * 1.12);
            j++;
          }
          a.update(0.01);
          const p = a.getTcpWorldPosition();
          if (i >= 0) {
            staticMax = Math.max(staticMax, a.ikError);
            if (!t0 && p.x >= 0.09) t0 = (i + 1) * 10;
          }
          if (i >= 200) err.push(1000 * Math.hypot(p.x - raw(i / 100), p.y - y, p.z - 0.24));
        }
        err.sort((a, b) => a - b);
        if (mode === 'sine')
          Object.assign(data, { p95_mm: +err[380].toFixed(2), staticMax_mm: +(1000 * staticMax).toFixed(4) });
        else data[mode] = t0;
      }
      console.log(data);
      assert(data.p95_mm <= 30);
      if (profile === 'swift') assert(data.stepAll <= 150);
    }
const a = new RobotArm({ id: 'main', dof: 7 });
const p = { x: 0.12, y: 0.22, z: 0.24 };
const pose = (t) => {
  a.setTargetPose(p, pitch(p, a.config), 0, t);
  a.applyReplayState(a.getTelemetry().targetJointPositions, 0.04);
  assert(a.goal.distanceTo(a.getTcpWorldPosition()) < 0.001);
  return a.getTcpWorldQuaternion().clone();
};
assert(Math.abs(pose(0).angleTo(pose(Math.PI / 18)) - Math.PI / 18) < 0.001);
{
  const a = new RobotArm({ id: 'main', dof: 6 }),
    rec = new VLADataRecorder();
  const start = (t) => rec.start('kitchen-vla', 6, 'webcam', 'test', t);
  const step = (t) =>
    rec.maybeSample(
      t,
      'kitchen-vla',
      6,
      'webcam',
      [a.getTelemetry()],
      [],
      { left: null, right: null },
      { reward: 0, taskSuccess: false },
    );
  rec.setTargetHz(100);
  start(0);
  rec.inputTimeMs = 100;
  for (let t = 10; t <= 100; t += 10) step(t);
  const fs = rec.stop().frames;
  assert(fs.every((f) => f.inputTimeMs === undefined || f.inputTimeMs <= f.timestampMs));
  for (const hz of [5, 15, 30, 50, 100]) {
    rec.setTargetHz(hz);
    start(0);
    let first;
    for (let t = 0; t <= 20300; t += 10) {
      if (rec.due(t)) step(t);
      if (rec.duration >= 20) {
        first = rec.stop('segment').frames;
        rec.continueSegment(first.at(-1), t);
      }
    }
    const tail = rec.stop().frames;
    assert(Math.abs(tail[0].dtMs - 1000 / hz) < 10);
    assert.equal(tail[0].sampleId, first.length);
  }
}
{
  const h = new HandTracker({ videoWidth: 640, videoHeight: 480 }, { getContext: () => null });
  const points = (x) =>
    Array.from({ length: 21 }, (_, i) => ({ x: x + i * 0.001, y: 0.4 + i * 0.005, z: 0 }));
  const time = performance.now() + 1000;
  h.consume(
    {
      landmarks: [points(0.25), points(0.73)],
      handedness: [[{ categoryName: 'Left' }], [{ categoryName: 'Right' }]],
    },
    time,
  );
  assert.equal(h.sampleAt(time - 1).at, undefined);
  h.consume(
    {
      landmarks: [points(0.75), points(0.26)],
      handedness: [[{ categoryName: 'Left' }], [{ categoryName: 'Left' }]],
    },
    time + 35,
  );
  assert.equal(h.sampleAt(time + 20).hands.right.landmarks[0].x, 0.25);
  assert.equal(h.sampleAt(time + 40).hands.right.landmarks[0].x, 0.26);
  assert.equal(h.sampleAt(time + 300).hands.right.detected, false);
}
console.log('V6 tracking, sampling, scoring and bimanual regression checks passed');

{
  const a = new RobotArm({ id: 'main', dof: 6 });
  const world = new WorkspaceObjectManager();
  world.strict = true;
  const p = { x: 0.1, y: 0.04, z: 0.2 };
  const o = world.addObject({
    id: 'block',
    label: 'cube',
    shape: 'cube',
    color: 0x4499dd,
    position: [0.1, 0.04, 0.2],
  });
  for (const x of [-0.2, 0.1]) {
    a.setTargetPose({ ...p, x }, pitch({ ...p, x }, a.config), 0, 0);
    a.applyReplayState(a.getTelemetry().targetJointPositions, 0.99);
    world.update([a], 0.01);
  }
  assert(!o.graspedBy, 'pre-closed pass must not pick up');
  for (const grip of [0, 0.95]) {
    a.applyReplayState(a.getTelemetry().targetJointPositions, grip);
    world.update([a], 0.01);
  }
  assert(o.graspedBy, 'aligned closure should grip');
}
