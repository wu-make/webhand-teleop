import type { Vec3 } from '../types';
import { clamp } from './filters';

export type JointVector6 = [number, number, number, number, number, number];

export interface ArmKinematicsConfig {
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
  /** Joint limits [min, max] in radians */
  jointLimits: [number, number][];
}

export const DEFAULT_ARM_CONFIG: ArmKinematicsConfig = {
  baseHeight: 0.17,
  upperArmLength: 0.42,
  forearmLength: 0.38,
  wristLength: 0.145,
  basePosition: { x: 0, y: 0, z: -0.22 },
  baseYaw: 0,
  jointLimits: [
    [-Math.PI * 0.95, Math.PI * 0.95], // J1 Base Yaw
    [-1.45, 1.55],                      // J2 Shoulder Pitch
    [0.12, 2.65],                       // J3 Elbow Pitch (elbow-up)
    [-2.5, 2.5],                        // J4 Wrist Pitch
    [-Math.PI, Math.PI],                // J5 Wrist Roll
    [-Math.PI, Math.PI],                // J6 Flange Twist
  ],
};

export interface IKSolution {
  joints: JointVector6;
  reachable: boolean;
  wristCenterLocal: Vec3;
}

/**
 * Exact analytic 6-DOF inverse kinematics for a cobot-style articulated arm
 * (Y-up right-handed coordinate frame matching Three.js).
 *
 * Joint axes in arm-local frame:
 *  - J1: yaw around +Y (0 faces +Z)
 *  - J2: pitch around +X from +Y toward +Z
 *  - J3: elbow pitch around +X (positive bends forward/down)
 *  - J4: wrist pitch around +X
 *  - J5: wrist roll around local +Y (along tool axis)
 *  - J6: tool flange pitch/yaw trim
 */
export function solveArmIK(
  worldTarget: Vec3,
  desiredToolPitch: number,
  desiredToolRoll: number,
  desiredToolYaw: number,
  cfg: ArmKinematicsConfig
): IKSolution {
  // 1. Transform target into arm base frame
  const dx = worldTarget.x - cfg.basePosition.x;
  const dy = worldTarget.y - cfg.basePosition.y;
  const dz = worldTarget.z - cfg.basePosition.z;

  const cosB = Math.cos(-cfg.baseYaw);
  const sinB = Math.sin(-cfg.baseYaw);
  const lx = dx * cosB + dz * sinB;
  const ly = dy;
  const lz = -dx * sinB + dz * cosB;

  // 2. Base yaw J1 (faces target in XZ plane)
  const horizDist = Math.hypot(lx, lz);
  const rawQ1 = horizDist > 1e-4 ? Math.atan2(lx, lz) : 0;
  const q1 = clamp(rawQ1, cfg.jointLimits[0][0], cfg.jointLimits[0][1]);

  // Project target onto J1 vertical plane (r along arm forward, y upward)
  const sin1 = Math.sin(q1);
  const cos1 = Math.cos(q1);
  const rTarget = lx * sin1 + lz * cos1;
  const yTarget = ly;

  // 3. Compute spherical wrist center by backing off L3 along desired tool pitch
  // Tool axis points along (sin(pitch), cos(pitch)) in the (r, y) plane:
  //   pitch = PI      -> pointing straight down (-Y)
  //   pitch = PI/2    -> pointing straight forward (+r)
  const wr = rTarget - cfg.wristLength * Math.sin(desiredToolPitch);
  const wh = yTarget - cfg.baseHeight - cfg.wristLength * Math.cos(desiredToolPitch);

  // 4. Planar 2-link Law of Cosines for J2 & J3 (elbow-up solution)
  const L1 = cfg.upperArmLength;
  const L2 = cfg.forearmLength;
  const rMin = Math.abs(L1 - L2) + 0.04;
  const rMax = L1 + L2 - 0.012;

  const distRaw = Math.hypot(wr, wh);
  const reachable = distRaw >= rMin && distRaw <= rMax;
  const d = clamp(distRaw, rMin, rMax);

  const scale = distRaw > 1e-5 ? d / distRaw : 1;
  const wrClamped = wr * scale;
  const whClamped = wh * scale;

  const cosElbow = clamp((d * d - L1 * L1 - L2 * L2) / (2 * L1 * L2), -1, 1);
  const rawQ3 = Math.acos(cosElbow);
  const q3 = clamp(rawQ3, cfg.jointLimits[2][0], cfg.jointLimits[2][1]);

  const alpha = Math.atan2(wrClamped, whClamped);
  const cosBeta = clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1);
  const beta = Math.acos(cosBeta);
  const rawQ2 = alpha - beta;
  const q2 = clamp(rawQ2, cfg.jointLimits[1][0], cfg.jointLimits[1][1]);

  // 5. Wrist orientation (J4 pitch, J5 roll, J6 yaw trim)
  const rawQ4 = desiredToolPitch - (q2 + q3);
  const q4 = clamp(rawQ4, cfg.jointLimits[3][0], cfg.jointLimits[3][1]);
  const q5 = clamp(desiredToolRoll, cfg.jointLimits[4][0], cfg.jointLimits[4][1]);
  const q6 = clamp(desiredToolYaw, cfg.jointLimits[5][0], cfg.jointLimits[5][1]);

  return {
    joints: [q1, q2, q3, q4, q5, q6],
    reachable,
    wristCenterLocal: { x: 0, y: whClamped + cfg.baseHeight, z: wrClamped },
  };
}

/**
 * Forward kinematics returning world-space TCP position (for verification & telemetry).
 */
export function computeArmFK(joints: JointVector6, cfg: ArmKinematicsConfig): Vec3 {
  const [q1, q2, q3, q4] = joints;
  const L0 = cfg.baseHeight;
  const L1 = cfg.upperArmLength;
  const L2 = cfg.forearmLength;
  const L3 = cfg.wristLength;

  const r =
    L1 * Math.sin(q2) +
    L2 * Math.sin(q2 + q3) +
    L3 * Math.sin(q2 + q3 + q4);
  const y =
    L0 +
    L1 * Math.cos(q2) +
    L2 * Math.cos(q2 + q3) +
    L3 * Math.cos(q2 + q3 + q4);

  const lx = r * Math.sin(q1);
  const lz = r * Math.cos(q1);

  const cosB = Math.cos(cfg.baseYaw);
  const sinB = Math.sin(cfg.baseYaw);

  return {
    x: cfg.basePosition.x + lx * cosB + lz * sinB,
    y: cfg.basePosition.y + y,
    z: cfg.basePosition.z - lx * sinB + lz * cosB,
  };
}
