import type { ArmDOF, Vec3 } from '../types';
import { clamp } from './filters';

export interface ArmKinematicsConfig {
  dof: ArmDOF;
  /** Base pedestal height to shoulder axis (meters) */
  baseHeight: number;
  /** Upper arm link length L1 (meters) */
  upperArmLength: number;
  /** Forearm link length L2 (meters) */
  forearmLength: number;
  /** Wrist-to-TCP offset along tool axis L3 (meters) */
  wristLength: number;
  /** World base origin */
  basePosition: Vec3;
  /** Base yaw rotation around +Y (radians) */
  baseYaw: number;
  /** 7-DOF null-space swivel angle (radians, rotates elbow plane around shoulder-wrist axis) */
  swivelAngle: number;
}

export const DEFAULT_ARM_CONFIG: ArmKinematicsConfig = {
  dof: 6,
  baseHeight: 0.19,
  upperArmLength: 0.48,
  forearmLength: 0.44,
  wristLength: 0.15,
  basePosition: { x: 0, y: 0, z: -0.28 },
  baseYaw: 0,
  swivelAngle: 0,
};

export interface IKSolution {
  /** Joint angles in radians (length 5, 6, or 7 matching cfg.dof) */
  joints: number[];
  reachable: boolean;
  effectivePitch: number;
}

/**
 * Computes an adaptive, natural tool approach pitch based on target reach distance and height.
 * Close/low targets favor top-down grasping (~165 deg), while forward-extended targets
 * smoothly tilt into an angled/horizontal approach (~105–135 deg) to maximize workspace reach.
 */
export function computeAdaptiveToolPitch(
  worldTarget: Vec3,
  cfg: ArmKinematicsConfig,
  handPitchOffsetRad = 0
): number {
  const dx = worldTarget.x - cfg.basePosition.x;
  const dz = worldTarget.z - cfg.basePosition.z;
  const radialDist = Math.hypot(dx, dz);
  const maxReach = cfg.upperArmLength + cfg.forearmLength;

  // Normalize radial reach ratio [0.2 .. 1.05]
  const reachRatio = clamp((radialDist - 0.22) / (maxReach * 0.85), 0, 1);

  // Near base: ~168 deg (2.93 rad, near-vertical); Far forward: ~106 deg (1.85 rad, angled forward grasp)
  const basePitch = 2.93 - reachRatio * 1.08;
  // Slightly tilt forward as hand rises higher off the table
  const heightAdj = clamp((worldTarget.y - 0.16) * 0.45, -0.15, 0.35);

  return clamp(basePitch - heightAdj + handPitchOffsetRad, 1.25, Math.PI);
}

/**
 * Exact analytic inverse kinematics supporting 5-DOF, 6-DOF, and 7-DOF articulated arms.
 *
 * Coordinate convention (Three.js right-handed, Y-up, +Z forward):
 * - 5-DOF: [J1 baseYaw(Y), J2 shoulderPitch(X), J3 elbowPitch(X), J4 wristPitch(X), J5 toolRoll(Y)]
 * - 6-DOF: [J1 baseYaw(Y), J2 shoulderPitch(X), J3 elbowPitch(X), J4 wristPitch(X), J5 wristRoll(Y), J6 flangePitch/Tilt(X)]
 * - 7-DOF: [J1 baseYaw(Y), J2 shoulderPitch(X), J3 upperArmSwivel(Y), J4 elbowPitch(X), J5 forearmRoll(Y), J6 wristPitch(X), J7 flangeRoll(Y)]
 *
 * Notice how the 7-DOF arm includes a true redundant upper-arm swivel joint (J3) whose
 * null-space rotation is compensated by J1/J2/J5 so the TCP still hits the exact 3D target!
 */
export function solveArmIK(
  worldTarget: Vec3,
  desiredToolPitch: number,
  desiredToolRoll: number,
  desiredToolTilt: number,
  cfg: ArmKinematicsConfig
): IKSolution {
  const L0 = cfg.baseHeight;
  const L1 = cfg.upperArmLength;
  const L2 = cfg.forearmLength;
  const L3 = cfg.wristLength;

  // 1. Transform target into base-local coordinates
  const dx = worldTarget.x - cfg.basePosition.x;
  const dy = worldTarget.y - cfg.basePosition.y;
  const dz = worldTarget.z - cfg.basePosition.z;

  const cosB = Math.cos(-cfg.baseYaw);
  const sinB = Math.sin(-cfg.baseYaw);
  const lx = dx * cosB + dz * sinB;
  const ly = dy;
  const lz = -dx * sinB + dz * cosB;

  const horizDist = Math.hypot(lx, lz);
  const q1Base = clamp(horizDist > 1e-4 ? Math.atan2(lx, lz) : 0, -Math.PI * 0.95, Math.PI * 0.95);

  const sin1 = Math.sin(q1Base);
  const cos1 = Math.cos(q1Base);
  const rTarget = lx * sin1 + lz * cos1;
  const yTarget = ly;

  // 2. Back off L3 along desired tool pitch in the arm's vertical plane
  // Tool axis points along (sin(pitch), cos(pitch)) in (r, y)
  const pitch = clamp(desiredToolPitch, 0.15, Math.PI);
  const wr = rTarget - L3 * Math.sin(pitch);
  const wh = yTarget - L0 - L3 * Math.cos(pitch);

  // 3. Exact 2-link Law of Cosines for shoulder & elbow (elbow-up)
  const rMin = Math.abs(L1 - L2) + 0.04;
  const rMax = L1 + L2 - 0.01;
  const distRaw = Math.hypot(wr, wh);
  const reachable = distRaw >= rMin && distRaw <= rMax;
  const d = clamp(distRaw, rMin, rMax);

  const scale = distRaw > 1e-5 ? d / distRaw : 1;
  const wrC = wr * scale;
  const whC = wh * scale;

  const cosElbow = clamp((d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1);
  const qElbow = clamp(Math.acos(cosElbow), 0.1, 2.7);

  const alpha = Math.atan2(wrC, whC);
  const cosBeta = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const beta = Math.acos(cosBeta);
  const qShoulder = clamp(alpha - beta, -1.55, 1.65);

  const qWristPitch = clamp(pitch - (qShoulder + qElbow), -2.55, 2.55);
  const qRoll = clamp(desiredToolRoll, -Math.PI, Math.PI);
  const qTilt = clamp(desiredToolTilt, -1.1, 1.1);

  if (cfg.dof === 5) {
    // 5-DOF: BaseYaw, ShoulderPitch, ElbowPitch, WristPitch, ToolRoll
    return {
      joints: [q1Base, qShoulder, qElbow, qWristPitch, qRoll],
      reachable,
      effectivePitch: pitch,
    };
  }

  if (cfg.dof === 6) {
    // 6-DOF: BaseYaw, ShoulderPitch, ElbowPitch, WristPitch, WristRoll, FlangeTilt
    return {
      joints: [q1Base, qShoulder, qElbow, qWristPitch, qRoll, qTilt],
      reachable,
      effectivePitch: pitch,
    };
  }

  // 7-DOF Redundant Arm (Franka / Kinova SRS kinematic structure):
  // Exact 3D spherical-shoulder + elbow-swivel decomposition around the shoulder-to-wrist vector!
  // Shoulder is at (0, L0, 0), Wrist center in local frame is W = (wrC*sin(q1Base), whC, wrC*cos(q1Base)).
  // Rotating the elbow around unit axis u = W / |W| by swivelAngle keeps W EXACT while swinging the elbow in null-space!
  const swivel = clamp(cfg.swivelAngle, -0.75, 0.75);

  // Compute exact 3D wrist vector W relative to shoulder
  const wx = wrC * sin1;
  const wy = whC;
  const wz = wrC * cos1;

  // Nominal elbow position (swivel = 0) relative to shoulder
  const rElb0 = L1 * Math.sin(qShoulder);
  const e0x = rElb0 * sin1;
  const e0y = L1 * Math.cos(qShoulder);
  const e0z = rElb0 * cos1;

  // Rodrigues rotation of E0 around unit axis u = W / d by angle `swivel`
  const ux = wx / d;
  const uy = wy / d;
  const uz = wz / d;
  const cosS = Math.cos(swivel);
  const sinS = Math.sin(swivel);
  const uDotE = ux * e0x + uy * e0y + uz * e0z;

  // u x e0
  const cx = uy * e0z - uz * e0y;
  const cy = uz * e0x - ux * e0z;
  const cz = ux * e0y - uy * e0x;

  const ex = e0x * cosS + cx * sinS + ux * uDotE * (1 - cosS);
  const ey = e0y * cosS + cy * sinS + uy * uDotE * (1 - cosS);
  const ez = e0z * cosS + cz * sinS + uz * uDotE * (1 - cosS);

  // Extract J1 (base yaw) and J2 (shoulder pitch) from upper-arm vector E = (ex, ey, ez)
  const j1 = clamp(Math.atan2(ex, ez), -Math.PI, Math.PI);
  const j2 = clamp(Math.atan2(Math.hypot(ex, ez), ey), -1.85, 2.15);

  // Express forearm vector F = W - E in the upper-arm frame (after Ry(j1) * Rx(j2))
  // Inverse of Ry(j1)*Rx(j2) is Rx(-j2)*Ry(-j1)
  const fx = wx - ex;
  const fy = wy - ey;
  const fz = wz - ez;

  const c1 = Math.cos(-j1);
  const s1 = Math.sin(-j1);
  const f1x = fx * c1 + fz * s1;
  const f1y = fy;
  const f1z = -fx * s1 + fz * c1;

  const c2 = Math.cos(-j2);
  const s2 = Math.sin(-j2);
  const f2x = f1x;
  const f2y = f1y * c2 - f1z * s2;
  const f2z = f1y * s2 + f1z * c2;

  // J3 (upper-arm roll around local +Y) aligns forearm into the +Z plane of J4 (elbow pitch around +X)
  const j3 = clamp(Math.atan2(f2x, f2z), -Math.PI, Math.PI);
  const j4 = clamp(Math.atan2(Math.hypot(f2x, f2z), f2y), 0.08, 2.85);

  // Desired tool axis in base-local frame: T = (sin(pitch)*sin(q1Base), cos(pitch), sin(pitch)*cos(q1Base))
  const tx = Math.sin(pitch) * sin1;
  const ty = Math.cos(pitch);
  const tz = Math.sin(pitch) * cos1;

  // Transform desired tool axis T into forearm frame (after Ry(j1)*Rx(j2)*Ry(j3)*Rx(j4))
  // Apply inverse chain: Rx(-j4)*Ry(-j3)*Rx(-j2)*Ry(-j1)
  const t1x = tx * c1 + tz * s1;
  const t1y = ty;
  const t1z = -tx * s1 + tz * c1;

  const t2x = t1x;
  const t2y = t1y * c2 - t1z * s2;
  const t2z = t1y * s2 + t1z * c2;

  const c3 = Math.cos(-j3);
  const s3 = Math.sin(-j3);
  const t3x = t2x * c3 + t2z * s3;
  const t3y = t2y;
  const t3z = -t2x * s3 + t2z * c3;

  const c4 = Math.cos(-j4);
  const s4 = Math.sin(-j4);
  const t4x = t3x;
  const t4y = t3y * c4 - t3z * s4;
  const t4z = t3y * s4 + t3z * c4;

  // J5 (forearm roll around +Y) aligns tool axis into +Z plane of J6 (wrist pitch around +X)
  const j5 = clamp(Math.atan2(t4x, t4z), -Math.PI, Math.PI);
  const j6 = clamp(Math.atan2(Math.hypot(t4x, t4z), t4y), -Math.PI, Math.PI);
  const j7 = clamp(qRoll - j5 * 0.5, -Math.PI, Math.PI);

  return {
    joints: [j1, j2, j3, j4, j5, j6, j7],
    reachable,
    effectivePitch: pitch,
  };
}

function rotY(v: Vec3, a: number): Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}

function rotX(v: Vec3, a: number): Vec3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return { x: v.x, y: v.y * c - v.z * s, z: v.y * s + v.z * c };
}

/**
 * Exact forward kinematics matching the 5-DOF, 6-DOF, and 7-DOF 3D joint hierarchy.
 */
export function computeArmFK(joints: number[], cfg: ArmKinematicsConfig): Vec3 {
  const L0 = cfg.baseHeight;
  const L1 = cfg.upperArmLength;
  const L2 = cfg.forearmLength;
  const L3 = cfg.wristLength;

  let localTcp: Vec3;

  if (cfg.dof === 7) {
    const [j1, j2, j3, j4, j5, j6] = joints;
    // Build from TCP backwards through the exact kinematic chain:
    // Base(0,L0,0) -> Ry(j1) -> Rx(j2) -> [L1 along Y] -> Ry(j3) -> Rx(j4) -> [L2 along Y] -> Ry(j5) -> Rx(j6) -> [L3 along Y]
    let p: Vec3 = { x: 0, y: L3, z: 0 };
    p = rotX(p, j6);
    p = rotY(p, j5);
    p.y += L2;
    p = rotX(p, j4);
    p = rotY(p, j3);
    p.y += L1;
    p = rotX(p, j2);
    p = rotY(p, j1);
    p.y += L0;
    localTcp = p;
  } else {
    // 5-DOF and 6-DOF share the same positional chain (J6 in 6-DOF is flange tilt at TCP)
    const [q1, q2, q3, q4] = joints;
    const r =
      L1 * Math.sin(q2) +
      L2 * Math.sin(q2 + q3) +
      L3 * Math.sin(q2 + q3 + q4);
    const y =
      L0 +
      L1 * Math.cos(q2) +
      L2 * Math.cos(q2 + q3) +
      L3 * Math.cos(q2 + q3 + q4);
    localTcp = { x: r * Math.sin(q1), y, z: r * Math.cos(q1) };
  }

  const rotated = rotY(localTcp, cfg.baseYaw);
  return {
    x: cfg.basePosition.x + rotated.x,
    y: cfg.basePosition.y + rotated.y,
    z: cfg.basePosition.z + rotated.z,
  };
}
