import { Quaternion, Vector3 } from 'three';
import type { Quat, Vec3 } from '../types';
import { computeArmFK, solveArmIK, type ArmKinematicsConfig } from './kinematics';
import { clamp } from './filters';

export const FLANGE = 0.014;
export const profiles = {
  swift: { response: 78, speed: 6.6, accel: 142, jerk: 12500, smooth: 0.16 },
  balanced: { response: 55, speed: 5.2, accel: 92, jerk: 7800, smooth: 0.45 },
  precise: { response: 33, speed: 2.6, accel: 38, jerk: 2900, smooth: 0.72 },
};
export type Profile = keyof typeof profiles;
export const near = (angle: number, ref: number) =>
  ref + Math.atan2(Math.sin(angle - ref), Math.cos(angle - ref));
const X = new Vector3(1, 0, 0),
  Y = new Vector3(0, 1, 0);
function rotation(q: number[], base: number) {
  const axes = q.length === 7 ? [Y, X, Y, X, Y, X, Y] : [Y, X, X, X, Y, X];
  const rot = new Quaternion().setFromAxisAngle(Y, base);
  const tmp = new Quaternion();
  q.forEach((a, i) => rot.multiply(tmp.setFromAxisAngle(axes[i], a)));
  return rot;
}

// Position the wrist centre first. Side tilt is independent of roll and pitch.
// At either YXY singularity distribute the free rotation using the last posture.
function spherical(
  point: Vec3,
  pitch: number,
  roll: number,
  side: number,
  cfg: ArmKinematicsConfig,
  tcp: Vec3,
  prev: number[],
) {
  const theta = Math.atan2(point.x - cfg.basePosition.x, point.z - cfg.basePosition.z);
  const desired = new Quaternion()
    .setFromAxisAngle(Y, theta)
    .multiply(new Quaternion().setFromAxisAngle(X, clamp(pitch, 0.15, Math.PI)))
    .multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), clamp(side, -1.1, 1.1)))
    .multiply(new Quaternion().setFromAxisAngle(Y, roll));
  const length = cfg.wristLength + FLANGE + tcp.y;
  const centre = new Vector3().copy(point).sub(new Vector3(0, length, tcp.z).applyQuaternion(desired));
  const model = { ...cfg, wristLength: 0 };
  const seed = solveArmIK(centre, pitch, 0, 0, model).joints;
  const cost = (q: number[]) => q.reduce((s, v, i) => s + (v - prev[i]) ** 2, 0);
  const choices: number[][] = [];
  for (const flip of [0, Math.PI]) {
    const first = [
      near(seed[0] + flip, prev[0]),
      flip ? -seed[1] : seed[1],
      near(seed[2] + flip, prev[2]),
      seed[3],
    ];
    if (first[1] < -1.85 || first[1] > 2.15) continue;
    const rem = rotation([...first, 0, 0, 0], cfg.baseYaw)
      .invert()
      .multiply(desired);
    const axis = Y.clone().applyQuaternion(rem);
    const bend = Math.atan2(Math.hypot(axis.x, axis.z), axis.y);
    const swing = Math.abs(Math.sin(bend)) < 1e-6 ? prev[4] : Math.atan2(axis.x, axis.z);
    for (const f of [0, Math.PI]) {
      const yaw = near(swing + f, prev[4]),
        flex = f ? -bend : bend;
      const end = new Quaternion()
        .setFromAxisAngle(Y, yaw)
        .multiply(new Quaternion().setFromAxisAngle(X, flex))
        .invert()
        .multiply(rem);
      choices.push([...first, yaw, flex, near(2 * Math.atan2(end.y, end.w), prev[6])]);
    }
  }
  const joints = choices.sort((a, b) => cost(a) - cost(b))[0];
  const actual = computeArmFK(joints, model);
  return { joints, error: centre.distanceTo(actual as Vector3) };
}

// Equal end poses admit multiple joint representations. Choose the nearest branch,
// including the two spherical wrist solutions, before filtering joint commands.
export function toolIK(
  point: Vec3,
  pitch: number,
  roll: number,
  tilt: number,
  cfg: ArmKinematicsConfig,
  tcp: Vec3,
  previous: number[],
) {
  if (cfg.dof === 7) return spherical(point, pitch, roll, tilt, cfg, tcp, previous);
  const tail = cfg.wristLength * 0.12 + FLANGE + tcp.y;
  const model = { ...cfg, wristLength: cfg.wristLength + FLANGE + tcp.y };
  const guess = { ...point };
  let best = Infinity,
    joints = previous;
  for (let k = 0; k < 10; k++) {
    const sol = solveArmIK(guess, pitch, roll, tilt, model);
    let q = sol.joints;
    q[4] = near(roll, previous[4]);
    const pos = computeArmFK(q, model);
    const actual = new Vector3(pos.x, pos.y, pos.z);
    if (cfg.dof === 6 && q[5]) {
      const neutral = [...q];
      neutral[5] = 0;
      actual.sub(new Vector3(0, tail, 0).applyQuaternion(rotation(neutral, cfg.baseYaw)));
      actual.add(new Vector3(0, tail, 0).applyQuaternion(rotation(q, cfg.baseYaw)));
    }
    if (tcp.z) actual.add(new Vector3(0, 0, tcp.z).applyQuaternion(rotation(q, cfg.baseYaw)));
    const residual = new Vector3(point.x, point.y, point.z).sub(actual);
    if (residual.length() >= best) break;
    joints = q;
    best = residual.length();
    if (best < 1e-6 || (!tcp.z && !(cfg.dof === 6 && q[5]))) break;
    guess.x += residual.x;
    guess.y += residual.y;
    guess.z += residual.z;
  }
  return { joints, error: best };
}

export function rotationDelta(prev: Quat, curr: Quat) {
  const q = new Quaternion(curr.x, curr.y, curr.z, curr.w)
    .normalize()
    .multiply(new Quaternion(prev.x, prev.y, prev.z, prev.w).normalize().invert());
  const len = Math.hypot(q.x, q.y, q.z);
  const f = len < 1e-9 ? 0 : (2 * Math.atan2(len, Math.abs(q.w)) * Math.sign(q.w || 1)) / len;
  return [q.x * f, q.y * f, q.z * f] as const;
}

// Critically damped servo with bounded acceleration changes. Internal integration
// uses small steps even when a display frame arrives late.
export function servo(p: number, v: number, a: number, target: number, dt: number, profile: Profile) {
  const { response: w, speed, accel, jerk } = profiles[profile];
  const count = Math.ceil(dt * 240),
    h = dt / count;
  for (let i = 0; i < count; i++) {
    const error = target - p;
    const stopSpeed = Math.sqrt(1.35 * accel * Math.abs(error));
    const limit = Math.min(stopSpeed, speed);
    const goal = clamp(w * error * 0.5, -limit, limit);
    const next = clamp((goal - v) * 2 * w, -accel, accel);
    a += clamp(next - a, -jerk * h, jerk * h);
    v = clamp(v + a * h, -speed, speed);
    p += v * h;
  }
  return { p, v, a };
}
