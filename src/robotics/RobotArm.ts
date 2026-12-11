import * as THREE from 'three';
import {
  DEFAULT_ARM_CONFIG,
  solveArmIK,
  type ArmKinematicsConfig,
  type JointVector6,
} from '../core/kinematics';
import type { ArmTelemetry, FingerAngles, HandSide, Vec3 } from '../types';
import { clamp, lerp } from '../core/filters';
import { ParallelGripper } from './ParallelGripper';
import { DexterousHand } from './DexterousHand';

export type EndEffectorKind = 'gripper' | 'dexterous' | 'pen';

export interface RobotArmOptions {
  id: 'main' | 'left' | 'right';
  config?: Partial<ArmKinematicsConfig>;
  endEffector?: EndEffectorKind;
  handSide?: HandSide;
  accentColor?: number;
}

/**
 * High-detail procedural 6-DOF articulated robot arm with swappable end-effectors
 * (parallel gripper, 16-DOF 5-finger dexterous hand, or glowing 3D stylus pen).
 */
export class RobotArm {
  public readonly id: 'main' | 'left' | 'right';
  public readonly config: ArmKinematicsConfig;
  public readonly root = new THREE.Group();

  private j1Group = new THREE.Group();
  private j2Group = new THREE.Group();
  private j3Group = new THREE.Group();
  private j4Group = new THREE.Group();
  private j5Group = new THREE.Group();
  private j6Group = new THREE.Group();
  private toolMount = new THREE.Group();
  private tcpMarker = new THREE.Object3D();

  private gripper: ParallelGripper | null = null;
  private dexterousHand: DexterousHand | null = null;
  private penTipMat: THREE.MeshStandardMaterial | null = null;
  private endEffectorKind: EndEffectorKind;
  private accentColor: number;

  private currentJoints: JointVector6 = [0, 0.45, 1.35, 1.34, 0, 0];
  private targetJoints: JointVector6 = [0, 0.45, 1.35, 1.34, 0, 0];
  private jointVelocities: JointVector6 = [0, 0, 0, 0, 0, 0];
  private gripperCommand = 0;
  private gripperState = 0;
  private isGrasping = false;
  private graspedObjectId: string | null = null;

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();

  constructor(options: RobotArmOptions) {
    this.id = options.id;
    this.accentColor = options.accentColor ?? 0x38bdf8;
    this.endEffectorKind = options.endEffector ?? 'gripper';
    this.config = {
      ...DEFAULT_ARM_CONFIG,
      ...options.config,
      basePosition: {
        ...DEFAULT_ARM_CONFIG.basePosition,
        ...(options.config?.basePosition ?? {}),
      },
      jointLimits: options.config?.jointLimits ?? DEFAULT_ARM_CONFIG.jointLimits,
    };

    this.root.position.set(
      this.config.basePosition.x,
      this.config.basePosition.y,
      this.config.basePosition.z
    );
    this.root.rotation.y = this.config.baseYaw;

    this.buildGeometry();
    this.setEndEffector(this.endEffectorKind, options.handSide ?? 'right');
    this.applyJointTransforms();
  }

  private buildGeometry(): void {
    const { baseHeight: L0, upperArmLength: L1, forearmLength: L2, wristLength: L3 } = this.config;

    const ceramicWhite = new THREE.MeshStandardMaterial({
      color: 0xe6ebf2,
      metalness: 0.25,
      roughness: 0.3,
    });
    const darkAnodized = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.72,
      roughness: 0.28,
    });
    const brushedSteel = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      metalness: 0.85,
      roughness: 0.22,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: this.accentColor,
      emissive: this.accentColor,
      emissiveIntensity: 0.65,
      metalness: 0.4,
      roughness: 0.25,
    });

    // Fixed pedestal mount
    const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.13, 0.032, 32), darkAnodized);
    basePlate.position.y = 0.016;
    basePlate.castShadow = true;
    basePlate.receiveShadow = true;
    this.root.add(basePlate);

    const baseAccentRing = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.0045, 12, 32), accentMat);
    baseAccentRing.rotation.x = Math.PI / 2;
    baseAccentRing.position.y = 0.034;
    this.root.add(baseAccentRing);

    // J1: Turret (rotates around +Y)
    this.root.add(this.j1Group);
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.088, L0 - 0.03, 28), ceramicWhite);
    turret.position.y = 0.03 + (L0 - 0.03) * 0.5;
    turret.castShadow = true;
    this.j1Group.add(turret);

    // J2: Shoulder joint (at y = L0, rotates around +X)
    this.j2Group.position.set(0, L0, 0);
    this.j1Group.add(this.j2Group);

    const shoulderDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.064, 0.064, 0.145, 24), darkAnodized);
    shoulderDrum.rotation.z = Math.PI / 2;
    shoulderDrum.castShadow = true;
    this.j2Group.add(shoulderDrum);

    const shoulderCapL = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.004, 10, 24), accentMat);
    shoulderCapL.rotation.y = Math.PI / 2;
    shoulderCapL.position.x = 0.073;
    this.j2Group.add(shoulderCapL);

    const shoulderCapR = shoulderCapL.clone();
    shoulderCapR.position.x = -0.073;
    this.j2Group.add(shoulderCapR);

    // Upper arm link (length L1 along +Y)
    const upperLink = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.052, L1 - 0.05, 24), ceramicWhite);
    upperLink.position.y = L1 * 0.5;
    upperLink.castShadow = true;
    this.j2Group.add(upperLink);

    // Side structural ribs on upper arm
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.095, L1 * 0.55, 0.02), darkAnodized);
    rib.position.set(0, L1 * 0.48, -0.025);
    this.j2Group.add(rib);

    // J3: Elbow joint (at y = L1, rotates around +X)
    this.j3Group.position.set(0, L1, 0);
    this.j2Group.add(this.j3Group);

    const elbowDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.125, 24), darkAnodized);
    elbowDrum.rotation.z = Math.PI / 2;
    elbowDrum.castShadow = true;
    this.j3Group.add(elbowDrum);

    const elbowRing = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.0035, 10, 24), accentMat);
    elbowRing.rotation.y = Math.PI / 2;
    elbowRing.position.x = 0.063;
    this.j3Group.add(elbowRing);

    // Forearm link (length L2 along +Y)
    const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.043, L2 - 0.04, 24), ceramicWhite);
    forearm.position.y = L2 * 0.5;
    forearm.castShadow = true;
    this.j3Group.add(forearm);

    const forearmSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.05, 20), brushedSteel);
    forearmSleeve.position.y = L2 * 0.82;
    this.j3Group.add(forearmSleeve);

    // J4: Wrist pitch (at y = L2, rotates around +X)
    this.j4Group.position.set(0, L2, 0);
    this.j3Group.add(this.j4Group);

    const wristDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.092, 20), darkAnodized);
    wristDrum.rotation.z = Math.PI / 2;
    wristDrum.castShadow = true;
    this.j4Group.add(wristDrum);

    const wristNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.032, L3 * 0.58, 20), ceramicWhite);
    wristNeck.position.y = L3 * 0.29;
    wristNeck.castShadow = true;
    this.j4Group.add(wristNeck);

    // J5: Wrist roll (rotates around +Y)
    this.j5Group.position.set(0, L3 * 0.58, 0);
    this.j4Group.add(this.j5Group);

    const rollCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, L3 * 0.32, 20), darkAnodized);
    rollCollar.position.y = L3 * 0.16;
    rollCollar.castShadow = true;
    this.j5Group.add(rollCollar);

    const rollAccent = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.003, 10, 24), accentMat);
    rollAccent.rotation.x = Math.PI / 2;
    rollAccent.position.y = L3 * 0.22;
    this.j5Group.add(rollAccent);

    // J6: Tool flange (at remaining wrist offset)
    this.j6Group.position.set(0, L3 * 0.42, 0);
    this.j5Group.add(this.j6Group);

    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.03, 0.014, 20), brushedSteel);
    flange.position.y = 0.007;
    this.j6Group.add(flange);

    this.toolMount.position.set(0, 0.014, 0);
    this.j6Group.add(this.toolMount);
    this.toolMount.add(this.tcpMarker);
  }

  public setEndEffector(kind: EndEffectorKind, handSide: HandSide = 'right'): void {
    this.endEffectorKind = kind;
    while (this.toolMount.children.length > 0) {
      const child = this.toolMount.children[0];
      if (child === this.tcpMarker) break;
      this.toolMount.remove(child);
    }
    this.toolMount.clear();
    this.toolMount.add(this.tcpMarker);

    this.gripper = null;
    this.dexterousHand = null;
    this.penTipMat = null;

    if (kind === 'gripper') {
      this.gripper = new ParallelGripper(this.accentColor);
      this.toolMount.add(this.gripper.group);
      this.tcpMarker.position.set(0, 0.105, 0);
    } else if (kind === 'dexterous') {
      this.dexterousHand = new DexterousHand(handSide, this.accentColor);
      this.toolMount.add(this.dexterousHand.group);
      this.tcpMarker.position.set(0, 0.125, 0.035);
    } else {
      // Glowing laser/stylus pen end-effector for air-writing & choreography
      const bodyMat = new THREE.MeshStandardMaterial({
        color: 0x1e293b,
        metalness: 0.8,
        roughness: 0.25,
      });
      this.penTipMat = new THREE.MeshStandardMaterial({
        color: this.accentColor,
        emissive: this.accentColor,
        emissiveIntensity: 2.2,
        roughness: 0.2,
      });

      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.022, 0.095, 16), bodyMat);
      barrel.position.y = 0.0475;
      barrel.castShadow = true;
      this.toolMount.add(barrel);

      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.036, 16), this.penTipMat);
      tip.position.y = 0.112;
      this.toolMount.add(tip);

      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.011, 14, 14), this.penTipMat);
      orb.position.y = 0.132;
      this.toolMount.add(orb);

      this.tcpMarker.position.set(0, 0.132, 0);
    }
  }

  public setTargetPose(
    worldTarget: Vec3,
    toolPitch: number,
    toolRoll: number,
    toolYaw: number
  ): void {
    // Include tool TCP length directly in the arm's effective wristLength so
    // the radial back-off stays exact at every base yaw angle q1.
    const tcpLen = this.tcpMarker.position.y;
    const effectiveCfg =
      tcpLen > 0
        ? { ...this.config, wristLength: this.config.wristLength + tcpLen }
        : this.config;
    const sol = solveArmIK(worldTarget, toolPitch, toolRoll, toolYaw, effectiveCfg);
    this.targetJoints = sol.joints;
  }

  public setTargetJoints(joints: JointVector6): void {
    this.targetJoints = [...joints] as JointVector6;
  }

  public setGripperCommand(closure01: number): void {
    this.gripperCommand = clamp(closure01, 0, 1);
  }

  public setFingerAngles(angles: FingerAngles): void {
    if (this.dexterousHand) {
      this.dexterousHand.applyAngles(angles, 0.38, this.isGrasping);
    }
  }

  public setGraspState(grasping: boolean, objectId: string | null): void {
    this.isGrasping = grasping;
    this.graspedObjectId = objectId;
  }

  public setPenGlow(active: boolean, colorHex?: number): void {
    if (!this.penTipMat) return;
    if (colorHex !== undefined) {
      this.penTipMat.color.setHex(colorHex);
      this.penTipMat.emissive.setHex(colorHex);
    }
    this.penTipMat.emissiveIntensity = active ? 3.2 : 0.8;
  }

  public update(dt: number): void {
    const safeDt = Math.max(1e-4, Math.min(0.1, dt));
    // Critically-damped high-bandwidth joint tracking (responsive yet smooth)
    const alpha = 1 - Math.exp(-26 * safeDt);

    for (let i = 0; i < 6; i++) {
      const prev = this.currentJoints[i];
      const next = lerp(prev, this.targetJoints[i], alpha);
      this.jointVelocities[i] = (next - prev) / safeDt;
      this.currentJoints[i] = next;
    }

    this.gripperState = lerp(this.gripperState, this.gripperCommand, 1 - Math.exp(-22 * safeDt));
    if (this.gripper) {
      this.gripper.setClosure(this.gripperState, this.isGrasping);
    }

    this.applyJointTransforms();
  }

  private applyJointTransforms(): void {
    const [q1, q2, q3, q4, q5, q6] = this.currentJoints;
    this.j1Group.rotation.y = q1;
    this.j2Group.rotation.x = q2;
    this.j3Group.rotation.x = q3;
    this.j4Group.rotation.x = q4;
    this.j5Group.rotation.y = q5;
    this.j6Group.rotation.x = q6;
  }

  public getTcpWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.tcpMarker.getWorldPosition(out);
  }

  public getTcpWorldQuaternion(out = new THREE.Quaternion()): THREE.Quaternion {
    this.root.updateMatrixWorld(true);
    return this.tcpMarker.getWorldQuaternion(out);
  }

  public getGripperClosure(): number {
    if (this.dexterousHand) {
      return this.dexterousHand.getAverageCurl();
    }
    return this.gripperState;
  }

  public getTelemetry(): ArmTelemetry {
    this.getTcpWorldPosition(this.tmpPos);
    this.getTcpWorldQuaternion(this.tmpQuat);

    return {
      id: this.id,
      jointPositions: [...this.currentJoints] as JointVector6,
      jointVelocities: [...this.jointVelocities] as JointVector6,
      targetJointPositions: [...this.targetJoints] as JointVector6,
      eePosition: {
        x: Number(this.tmpPos.x.toFixed(5)),
        y: Number(this.tmpPos.y.toFixed(5)),
        z: Number(this.tmpPos.z.toFixed(5)),
      },
      eeQuaternion: {
        x: Number(this.tmpQuat.x.toFixed(5)),
        y: Number(this.tmpQuat.y.toFixed(5)),
        z: Number(this.tmpQuat.z.toFixed(5)),
        w: Number(this.tmpQuat.w.toFixed(5)),
      },
      gripperCommand: Number(this.gripperCommand.toFixed(4)),
      gripperState: Number(this.getGripperClosure().toFixed(4)),
      handJoints: this.dexterousHand
        ? this.dexterousHand.getJointVector16().map((v) => Number(v.toFixed(4)))
        : [],
      isGrasping: this.isGrasping,
      graspedObjectId: this.graspedObjectId,
    };
  }
}
