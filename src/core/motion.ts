import { Quaternion, Vector3 } from 'three';
import type { Quat, Vec3 } from '../types';
import { computeArmFK, solveArmIK, type ArmKinematicsConfig } from './kinematics';
import { clamp } from './filters';

export const FLANGE = 0.014;
export const profiles = {
  swift: { response: 39, speed: 6, accel: 84, jerk: 5600, smooth: 0.16 },
  balanced: { response: 27, speed: 4.8, accel: 55, jerk: 2900, smooth: 0.45 },
  precise: { response: 18, speed: 2.6, accel: 31, jerk: 1300, smooth: 0.72 },
};
export type Profile = keyof typeof profiles;
export const near = (angle: number, ref: number) => ref + Math.atan2(Math.sin(angle - ref), Math.cos(angle - ref));
const X = new Vector3(1, 0, 0),
  Y = new Vector3(0, 1, 0);
function rotation(q: number[], base: number) {
  const axes = q.length === 7 ? [Y, X, Y, X, Y, X, Y] : [Y, X, X, X, Y, X];
  const rot = new Quaternion().setFromAxisAngle(Y, base);
  const tmp = new Quaternion();
  q.forEach((a, i) => rot.multiply(tmp.setFromAxisAngle(axes[i], a)));
  return rot;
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
  const tail = cfg.wristLength * 0.12 + FLANGE + tcp.y;
  const model = { ...cfg, wristLength: cfg.wristLength + FLANGE + tcp.y };
  const guess = { ...point };
  let best = Infinity,
    joints = previous;
  for (let k = 0; k < 10; k++) {
    const sol = solveArmIK(guess, pitch, roll, tilt, model);
    let q = sol.joints;
    if (cfg.dof === 7) {
      // Preserve tool roll in world space even when J5 passes through +/- pi.
      const theta = Math.atan2(guess.x - cfg.basePosition.x, guess.z - cfg.basePosition.z);
      const desired = new Quaternion()
        .setFromAxisAngle(Y, theta)
        .multiply(new Quaternion().setFromAxisAngle(X, sol.effectivePitch))
        .multiply(new Quaternion().setFromAxisAngle(Y, roll));
      q[6] = 0;
      const residual = rotation(q, cfg.baseYaw).invert().multiply(desired);
      q[6] = 2 * Math.atan2(residual.y, residual.w);
      const candidates = [q, [q[0] + Math.PI, -q[1], q[2] + Math.PI, ...q.slice(3)]];
      const cost = (a: number[]) => a.reduce((v, n, i) => v + (n - previous[i]) ** 2, 0);
      q = candidates
        .flatMap((a) => [a, [...a.slice(0, 4), a[4] + Math.PI, -a[5], a[6] + Math.PI]])
        .map((a) => a.map((n, i) => (i === 1 || i === 3 || i === 5 ? n : near(n, previous[i]))))
        .filter((a) => a[1] >= -1.85 && a[1] <= 2.15)
        .sort((a, b) => cost(a) - cost(b))[0];
    } else {
      q[4] = near(q[4], previous[4]);
    }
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
