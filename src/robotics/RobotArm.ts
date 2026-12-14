import * as THREE from 'three';
import { DEFAULT_ARM_CONFIG, type ArmKinematicsConfig } from '../core/kinematics';
import { toolIK, rotationDelta, servo, FLANGE, type Profile } from '../core/motion';
import type { ArmDOF, ArmTelemetry, FingerAngles, HandSide, Vec3 } from '../types';
import { clamp, lerp } from '../core/filters';
import { ParallelGripper } from './ParallelGripper';
import { DexterousHand } from './DexterousHand';

export type EndEffectorKind = 'gripper' | 'dexterous' | 'pen';

export interface RobotArmOptions {
  id: 'main' | 'left' | 'right';
  dof?: ArmDOF;
  config?: Partial<ArmKinematicsConfig>;
  endEffector?: EndEffectorKind;
  handSide?: HandSide;
  accentColor?: number;
}

/**
 * High-detail procedural 5 / 6 / 7-DOF articulated robot arm with:
 * - True 7-DOF Franka/Kinova-style redundant upper-arm swivel joint (J3)
 * - Swappable end-effectors (parallel gripper, 16-DOF 5-finger dexterous hand, glowing pen)
 * - Integrated virtual Wrist-Mounted Eye-in-Hand RGB camera for dual-view VLA training data
 */
export class RobotArm {
  public readonly id: 'main' | 'left' | 'right';
  public readonly config: ArmKinematicsConfig;
  public readonly root = new THREE.Group();
  public readonly wristCamera: THREE.PerspectiveCamera;

  private jointNodes: THREE.Group[] = [];
  private jointAxes: Array<'x' | 'y'> = [];
  private toolMount = new THREE.Group();
  private tcpMarker = new THREE.Object3D();

  private gripper: ParallelGripper | null = null;
  private dexterousHand: DexterousHand | null = null;
  private penTipMat: THREE.MeshStandardMaterial | null = null;
  private endEffectorKind: EndEffectorKind;
  private accentColor: number;

  private currentJoints: number[] = [];
  private targetJoints: number[] = [];
  private jointVelocities: number[] = [];
  private gripperCommand = 0;
  private gripperState = 0;
  private isGrasping = false;
  private graspedObjectId: string | null = null;

  private prevTcpPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private accel: number[] = [];
  public profile: Profile = 'balanced';
  public guarded = false;
  public constrained = false;
  private guardElbow = new THREE.Vector3();
  private guardWrist = new THREE.Vector3();
  private guardShoulder = new THREE.Vector3();
  private guardTip = new THREE.Vector3();
  private guardSegment = new THREE.Line3();
  private guardPoint = new THREE.Vector3();

  // Conservative geometric checks for the educational model. The gripper is
  // represented by its TCP and the links by their centrelines.
  private clearance() {
    const e = this.jointNodes[this.config.dof === 7 ? 3 : 2].getWorldPosition(this.guardElbow);
    const w = this.jointNodes[this.config.dof === 7 ? 5 : 3].getWorldPosition(this.guardWrist);
    const s = this.jointNodes[1].getWorldPosition(this.guardShoulder);
    const tip = this.getTcpWorldPosition(this.guardTip);
    const line = this.guardSegment.set(s, e);
    const toolDistance = tip.distanceTo(line.closestPointToPoint(tip, true, this.guardPoint));
    const wristDistance = w.distanceTo(line.closestPointToPoint(w, true, this.guardPoint));
    return Math.min(e.y - 0.047, w.y - 0.032, tip.y - 0.005, toolDistance - 0.073, wristDistance - 0.084);
  }
  public ikError = 0;
  public trackingError = 0;
  public swivel: number | undefined;
  public manual: number[] | null = null;
  public tilt = 0;
  public roll = 0;
  public goal = new THREE.Vector3();
  public hold() {
    this.targetJoints = [...this.currentJoints];
    this.gripperCommand = this.gripperState;
    this.jointVelocities.fill(0);
    this.accel.fill(0);
    this.getTcpWorldPosition(this.goal);
  }
  private hasPrevTcp = false;
  private lastDeltaAction: [number, number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0, 0];

  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();

  constructor(options: RobotArmOptions) {
    this.id = options.id;
    this.accentColor = options.accentColor ?? 0x38bdf8;
    this.endEffectorKind = options.endEffector ?? 'gripper';
    const dof = options.dof ?? options.config?.dof ?? 6;

    this.config = {
      ...DEFAULT_ARM_CONFIG,
      ...options.config,
      dof,
      basePosition: {
        ...DEFAULT_ARM_CONFIG.basePosition,
        ...(options.config?.basePosition ?? {}),
      },
    };

    this.root.position.set(
      this.config.basePosition.x,
      this.config.basePosition.y,
      this.config.basePosition.z,
    );
    this.root.rotation.y = this.config.baseYaw;

    // Wrist-mounted eye-in-hand camera looking down the tool (+Y) axis
    this.wristCamera = new THREE.PerspectiveCamera(68, 320 / 180, 0.03, 12);
    this.wristCamera.position.set(0, 0.015, 0.055);
    this.wristCamera.rotation.set(Math.PI * 0.5 - 0.12, 0, Math.PI);

    this.initJointArrays(dof);
    this.buildGeometry();
    this.setEndEffector(this.endEffectorKind, options.handSide ?? 'right');
    this.applyJointTransforms();
  }

  private initJointArrays(dof: ArmDOF): void {
    const initPose =
      dof === 5
        ? [0, 0.42, 1.32, 1.32, 0]
        : dof === 6
          ? [0, 0.42, 1.32, 1.32, 0, 0]
          : [0, 0.42, 0, 1.32, 0, 1.32, 0];
    this.currentJoints = [...initPose];
    this.targetJoints = [...initPose];
    this.jointVelocities = new Array<number>(dof).fill(0);
  }

  private buildGeometry(): void {
    const { dof, baseHeight: L0, upperArmLength: L1, forearmLength: L2, wristLength: L3 } = this.config;

    const ceramicWhite = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      metalness: 0.22,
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

    this.jointNodes = [];
    this.jointAxes = [];

    // Fixed pedestal mount
    const basePlate = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.128, 0.034, 28), darkAnodized);
    basePlate.position.y = 0.017;
    basePlate.castShadow = true;
    basePlate.receiveShadow = true;
    this.root.add(basePlate);

    const baseRing = new THREE.Mesh(new THREE.TorusGeometry(0.102, 0.0045, 10, 28), accentMat);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.036;
    this.root.add(baseRing);

    // J1: Base Yaw (Y)
    const j1 = new THREE.Group();
    this.root.add(j1);
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.086, L0 - 0.032, 24), ceramicWhite);
    turret.position.y = 0.032 + (L0 - 0.032) * 0.5;
    turret.castShadow = true;
    j1.add(turret);

    // J2: Shoulder Pitch (X)
    const j2 = new THREE.Group();
    j2.position.set(0, L0, 0);
    j1.add(j2);

    const shoulderDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.142, 22), darkAnodized);
    shoulderDrum.rotation.z = Math.PI / 2;
    shoulderDrum.castShadow = true;
    j2.add(shoulderDrum);

    const sCapL = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.004, 10, 22), accentMat);
    sCapL.rotation.y = Math.PI / 2;
    sCapL.position.x = 0.072;
    const sCapR = sCapL.clone();
    sCapR.position.x = -0.072;
    j2.add(sCapL, sCapR);

    if (dof === 7) {
      // 7-DOF structure: lower half of upper arm -> J3 Redundant Swivel Ring (Y) -> upper half -> J4 Elbow (X)
      const lowerUpper = new THREE.Mesh(
        new THREE.CylinderGeometry(0.048, 0.052, L1 * 0.46, 20),
        ceramicWhite,
      );
      lowerUpper.position.y = L1 * 0.25;
      lowerUpper.castShadow = true;
      j2.add(lowerUpper);

      // J3: Upper-Arm Redundant Swivel Roll (Y) at mid-upper-arm
      const j3Swivel = new THREE.Group();
      j3Swivel.position.set(0, L1 * 0.5, 0);
      j2.add(j3Swivel);

      const swivelCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.051, 0.051, 0.044, 22), darkAnodized);
      swivelCollar.castShadow = true;
      j3Swivel.add(swivelCollar);

      const swivelLed = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.004, 10, 22), accentMat);
      swivelLed.rotation.x = Math.PI / 2;
      j3Swivel.add(swivelLed);

      const upperHalf = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.048, L1 * 0.46, 20), ceramicWhite);
      upperHalf.position.y = L1 * 0.25;
      upperHalf.castShadow = true;
      j3Swivel.add(upperHalf);

      // J4: Elbow Pitch (X)
      const j4Elbow = new THREE.Group();
      j4Elbow.position.set(0, L1 * 0.5, 0);
      j3Swivel.add(j4Elbow);
      this.addElbowAndForearmMesh(j4Elbow, L2, ceramicWhite, darkAnodized, brushedSteel, accentMat, true);

      // J5: Forearm Roll (Y) at elbow+L2*0.55
      const j5ForearmRoll = new THREE.Group();
      j5ForearmRoll.position.set(0, L2 * 0.55, 0);
      j4Elbow.add(j5ForearmRoll);

      const fRollCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.041, 0.041, 0.038, 20), darkAnodized);
      j5ForearmRoll.add(fRollCollar);
      const fRollLed = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.0032, 10, 20), accentMat);
      fRollLed.rotation.x = Math.PI / 2;
      j5ForearmRoll.add(fRollLed);

      const forearmUpper = new THREE.Mesh(
        new THREE.CylinderGeometry(0.034, 0.039, L2 * 0.42, 20),
        ceramicWhite,
      );
      forearmUpper.position.y = L2 * 0.22;
      forearmUpper.castShadow = true;
      j5ForearmRoll.add(forearmUpper);

      // J6: Wrist Pitch (X) at remaining L2*0.45
      const j6WristPitch = new THREE.Group();
      j6WristPitch.position.set(0, L2 * 0.45, 0);
      j5ForearmRoll.add(j6WristPitch);

      const wDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.037, 0.09, 18), darkAnodized);
      wDrum.rotation.z = Math.PI / 2;
      wDrum.castShadow = true;
      j6WristPitch.add(wDrum);

      const wNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.027, 0.031, L3 * 0.65, 18), ceramicWhite);
      wNeck.position.y = L3 * 0.34;
      wNeck.castShadow = true;
      j6WristPitch.add(wNeck);

      // J7: Flange Roll (Y)
      const j7Flange = new THREE.Group();
      j7Flange.position.set(0, L3 * 0.72, 0);
      j6WristPitch.add(j7Flange);

      this.addFlangeAndCamera(j7Flange, L3 * 0.28, darkAnodized, brushedSteel, accentMat);

      this.jointNodes = [j1, j2, j3Swivel, j4Elbow, j5ForearmRoll, j6WristPitch, j7Flange];
      this.jointAxes = ['y', 'x', 'y', 'x', 'y', 'x', 'y'];
    } else {
      // 5-DOF and 6-DOF structure
      const upperLink = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.052, L1 - 0.05, 22), ceramicWhite);
      upperLink.position.y = L1 * 0.5;
      upperLink.castShadow = true;
      j2.add(upperLink);

      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.092, L1 * 0.52, 0.018), darkAnodized);
      rib.position.set(0, L1 * 0.48, -0.024);
      j2.add(rib);

      // J3: Elbow Pitch (X)
      const j3 = new THREE.Group();
      j3.position.set(0, L1, 0);
      j2.add(j3);
      this.addElbowAndForearmMesh(j3, L2, ceramicWhite, darkAnodized, brushedSteel, accentMat, false);

      // J4: Wrist Pitch (X)
      const j4 = new THREE.Group();
      j4.position.set(0, L2, 0);
      j3.add(j4);

      const wristDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.037, 0.09, 18), darkAnodized);
      wristDrum.rotation.z = Math.PI / 2;
      wristDrum.castShadow = true;
      j4.add(wristDrum);

      const wristNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.031, L3 * 0.58, 18), ceramicWhite);
      wristNeck.position.y = L3 * 0.29;
      wristNeck.castShadow = true;
      j4.add(wristNeck);

      // J5: Wrist Roll (Y)
      const j5 = new THREE.Group();
      j5.position.set(0, L3 * 0.58, 0);
      j4.add(j5);

      if (dof === 5) {
        this.addFlangeAndCamera(j5, L3 * 0.42, darkAnodized, brushedSteel, accentMat);
        this.jointNodes = [j1, j2, j3, j4, j5];
        this.jointAxes = ['y', 'x', 'x', 'x', 'y'];
      } else {
        const rollCollar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.031, 0.031, L3 * 0.28, 18),
          darkAnodized,
        );
        rollCollar.position.y = L3 * 0.14;
        j5.add(rollCollar);

        const j6 = new THREE.Group();
        j6.position.set(0, L3 * 0.3, 0);
        j5.add(j6);

        this.addFlangeAndCamera(j6, L3 * 0.12, darkAnodized, brushedSteel, accentMat);
        this.jointNodes = [j1, j2, j3, j4, j5, j6];
        this.jointAxes = ['y', 'x', 'x', 'x', 'y', 'x'];
      }
    }
  }

  private addElbowAndForearmMesh(
    elbowGroup: THREE.Group,
    L2: number,
    ceramicWhite: THREE.Material,
    darkAnodized: THREE.Material,
    brushedSteel: THREE.Material,
    accentMat: THREE.Material,
    splitFor7Dof: boolean,
  ): void {
    const elbowDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.122, 20), darkAnodized);
    elbowDrum.rotation.z = Math.PI / 2;
    elbowDrum.castShadow = true;
    elbowGroup.add(elbowDrum);

    const elbowRing = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.0035, 10, 20), accentMat);
    elbowRing.rotation.y = Math.PI / 2;
    elbowRing.position.x = 0.062;
    elbowGroup.add(elbowRing);

    if (splitFor7Dof) {
      const lowerForearm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.039, 0.043, L2 * 0.5, 20),
        ceramicWhite,
      );
      lowerForearm.position.y = L2 * 0.27;
      lowerForearm.castShadow = true;
      elbowGroup.add(lowerForearm);
    } else {
      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.042, L2 - 0.04, 20), ceramicWhite);
      forearm.position.y = L2 * 0.5;
      forearm.castShadow = true;
      elbowGroup.add(forearm);

      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.046, 18), brushedSteel);
      sleeve.position.y = L2 * 0.82;
      elbowGroup.add(sleeve);
    }
  }

  private addFlangeAndCamera(
    parent: THREE.Group,
    height: number,
    darkAnodized: THREE.Material,
    brushedSteel: THREE.Material,
    accentMat: THREE.Material,
  ): void {
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.031, 0.031, Math.max(0.014, height), 18),
      darkAnodized,
    );
    collar.position.y = height * 0.5;
    parent.add(collar);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.032, 0.003, 8, 20), accentMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = height * 0.65;
    parent.add(ring);

    const flange = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.03, 0.014, 18), brushedSteel);
    flange.position.y = height + 0.007;
    parent.add(flange);

    // Physical mini wrist camera pod mounted on flange (+Z side)
    const camBody = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.02, 0.022), darkAnodized);
    camBody.position.set(0, height + 0.012, 0.038);
    parent.add(camBody);
    const camLens = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.008, 12), accentMat);
    camLens.position.set(0, height + 0.024, 0.042);
    parent.add(camLens);

    this.toolMount.position.set(0, height + FLANGE, 0);
    parent.add(this.toolMount);
    this.toolMount.add(this.tcpMarker);
    this.toolMount.add(this.wristCamera);
  }

  public setEndEffector(kind: EndEffectorKind, handSide: HandSide = 'right'): void {
    this.endEffectorKind = kind;
    this.toolMount.clear();
    this.toolMount.add(this.tcpMarker);
    this.toolMount.add(this.wristCamera);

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

  get toolOffset() {
    return [0, FLANGE + this.tcpMarker.position.y, this.tcpMarker.position.z];
  }
  public setTargetPose(
    worldTarget: Vec3,
    toolPitch: number,
    toolRoll: number,
    toolTilt = 0,
    swivelOverride?: number,
  ): void {
    this.goal.set(worldTarget.x, worldTarget.y, worldTarget.z);
    const cfg = {
      ...this.config,
      swivelAngle: swivelOverride ?? this.swivel ?? 0,
    };
    const sol = toolIK(
      worldTarget,
      toolPitch,
      toolRoll + this.roll,
      toolTilt + this.tilt,
      cfg,
      this.tcpMarker.position,
      this.currentJoints,
    );
    this.ikError = sol.error;
    this.targetJoints = sol.joints;
  }

  public setGripperCommand(closure01: number): void {
    this.gripperCommand = clamp(closure01, 0, 1);
  }

  /** Directly applies recorded joint angles and gripper state during 3D episode replay. */
  public applyReplayState(joints: number[], gripperClosure: number, handJoints?: number[]): void {
    const n = Math.min(this.currentJoints.length, joints.length);
    for (let i = 0; i < n; i++) {
      this.currentJoints[i] = joints[i];
      this.targetJoints[i] = joints[i];
    }
    this.accel.fill(0);
    this.jointVelocities.fill(0);
    this.hasPrevTcp = false;
    this.gripperCommand = clamp(gripperClosure, 0, 1);
    this.gripperState = this.gripperCommand;
    if (this.gripper) {
      this.gripper.setClosure(this.gripperState, this.isGrasping);
    }
    if (this.dexterousHand && handJoints && handJoints.length >= 16) {
      this.dexterousHand.applyAngles(
        {
          thumbOpposition: handJoints[0] / 1.15,
          thumbMcp: handJoints[1] / 0.95,
          thumbIp: handJoints[2] / 1.1,
          index: [handJoints[3] / 1.48, handJoints[4] / 1.62, handJoints[5] / 1.18],
          middle: [handJoints[6] / 1.48, handJoints[7] / 1.62, handJoints[8] / 1.18],
          ring: [handJoints[9] / 1.48, handJoints[10] / 1.62, handJoints[11] / 1.18],
          pinky: [handJoints[12] / 1.48, handJoints[13] / 1.62, handJoints[14] / 1.18],
          splay: handJoints[15],
        },
        1.0,
        this.isGrasping,
      );
    }
    this.applyJointTransforms();
  }

  private fingerTargets: number[] = [];
  public setFingerAngles(angles: FingerAngles): void {
    this.fingerTargets = [
      angles.thumbOpposition * 1.15,
      angles.thumbMcp * 0.95,
      angles.thumbIp * 1.1,
      ...[angles.index, angles.middle, angles.ring, angles.pinky].flatMap((f) => [
        f[0] * 1.48,
        f[1] * 1.62,
        f[2] * 1.18,
      ]),
      angles.splay,
    ];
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
    this.penTipMat.emissiveIntensity = active ? 3.2 : 0.7;
  }

  public update(dt: number): void {
    const safeDt = Math.max(1e-4, Math.min(0.1, dt));
    if (this.manual) this.targetJoints = [...this.manual];
    const before = this.manual || this.guarded ? [...this.currentJoints] : null;
    const clearance = before ? this.clearance() : 0;
    this.constrained = false;
    const n = this.currentJoints.length;

    for (let i = 0; i < n; i++) {
      const prev = this.currentJoints[i];
      const { p, v, a } = servo(
        prev,
        this.jointVelocities[i],
        this.accel[i] ?? 0,
        this.targetJoints[i],
        safeDt,
        this.profile,
      );
      this.currentJoints[i] = p;
      this.jointVelocities[i] = v;
      this.accel[i] = a;
    }

    this.gripperState = lerp(
      this.gripperState,
      this.gripperCommand,
      1 - Math.exp(-(this.profile === 'swift' ? 39 : 29) * safeDt),
    );
    if (this.gripper) {
      this.gripper.setClosure(this.gripperState, this.isGrasping);
    }

    this.applyJointTransforms();

    if (before && this.clearance() < Math.min(0, clearance) - 1e-7) {
      this.currentJoints = before;
      this.accel.fill(0);
      this.jointVelocities.fill(0);
      this.applyJointTransforms();
      this.constrained = true;
    }
    // Per-tick motion for telemetry. Recorder and bridge difference their own samples.
    this.getTcpWorldPosition(this.tmpPos);
    this.getTcpWorldQuaternion(this.tmpQuat);
    this.tmpEuler.setFromQuaternion(this.tmpQuat, 'XYZ');

    this.trackingError = this.goal.distanceTo(this.tmpPos);
    if (this.hasPrevTcp) {
      this.lastDeltaAction = [
        Number((this.tmpPos.x - this.prevTcpPos.x).toFixed(5)),
        Number((this.tmpPos.y - this.prevTcpPos.y).toFixed(5)),
        Number((this.tmpPos.z - this.prevTcpPos.z).toFixed(5)),
        ...rotationDelta(this.prevQuat, this.tmpQuat),
        Number(this.gripperCommand.toFixed(4)),
      ];
    }
    this.prevTcpPos.copy(this.tmpPos);
    this.prevQuat.copy(this.tmpQuat);
    this.hasPrevTcp = true;
  }

  private applyJointTransforms(): void {
    for (let i = 0; i < this.jointNodes.length; i++) {
      const axis = this.jointAxes[i];
      const q = this.currentJoints[i] ?? 0;
      if (axis === 'y') {
        this.jointNodes[i].rotation.y = q;
      } else {
        this.jointNodes[i].rotation.x = q;
      }
    }
  }

  public getTcpWorldPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return this.tcpMarker.getWorldPosition(out);
  }

  public getTcpWorldQuaternion(out = new THREE.Quaternion()): THREE.Quaternion {
    return this.tcpMarker.getWorldQuaternion(out);
  }

  // Contact envelope for a pair of virtual pads. The gripper's closing axis is local X.
  public straddles(center: THREE.Vector3, halfWidth: number) {
    if (!this.gripper) return true;
    const p = this.tcpMarker.worldToLocal(center.clone());
    const r = clamp(halfWidth, 0.016, 0.044);
    return Math.abs(p.x) < r * 0.8 && Math.abs(p.y) < 0.024 + r * 0.5 && Math.abs(p.z) < r + 0.008;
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
    this.tmpEuler.setFromQuaternion(this.tmpQuat, 'XYZ');

    return {
      id: this.id,
      dof: this.config.dof,
      tcpTarget: this.manual ? undefined : { x: this.goal.x, y: this.goal.y, z: this.goal.z },
      ikError: this.manual ? undefined : this.ikError,
      trackingError: this.manual ? undefined : this.trackingError,
      jointAccelerations: [...this.accel],
      manual: !!this.manual,
      constrained: this.constrained,
      jointPositions: this.currentJoints.map((v) => Number(v.toFixed(5))),
      jointVelocities: this.jointVelocities.map((v) => Number(v.toFixed(5))),
      targetJointPositions: this.targetJoints.map((v) => Number(v.toFixed(5))),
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
      eeEuler: {
        x: Number(this.tmpEuler.x.toFixed(5)),
        y: Number(this.tmpEuler.y.toFixed(5)),
        z: Number(this.tmpEuler.z.toFixed(5)),
      },
      deltaEeAction: [...this.lastDeltaAction] as [number, number, number, number, number, number, number],
      gripperCommand: Number(this.gripperCommand.toFixed(4)),
      gripperState: Number(this.getGripperClosure().toFixed(4)),
      handJoints: this.dexterousHand
        ? this.dexterousHand.getJointVector16().map((v) => Number(v.toFixed(4)))
        : [],
      targetHandJoints: this.fingerTargets.length ? [...this.fingerTargets] : undefined,
      isGrasping: this.isGrasping,
      graspedObjectId: this.graspedObjectId,
    };
  }
}
