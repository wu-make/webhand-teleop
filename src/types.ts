export type SceneId =
  | 'kitchen-vla'
  | 'office-vla'
  | 'factory-vla'
  | 'dexterous-hand'
  | 'bimanual-coop'
  | 'gesture-dance'
  | 'digit-studio';

export type ArmDOF = 5 | 6 | 7;

export type GraspPitchMode = 'auto' | 'manual';

export type ControlMode = 'webcam' | 'mouse' | 'demo';

export type ExportFormat = 'lerobot-zip' | 'npz' | 'jsonl' | 'csv';

export type HandSide = 'left' | 'right';

export type Language = 'zh' | 'en';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Landmark3D {
  x: number;
  y: number;
  z: number;
}

/** 16-DOF finger articulation angles (normalized [0, 1] curl + splay) */
export interface FingerAngles {
  thumbOpposition: number;
  thumbMcp: number;
  thumbIp: number;
  index: [number, number, number];
  middle: [number, number, number];
  ring: [number, number, number];
  pinky: [number, number, number];
  splay: number;
}

export interface HandPoseState {
  side: HandSide;
  detected: boolean;
  confidence: number;
  targetPos: Vec3;
  targetEuler: Vec3;
  pinchAmount: number;
  fingers: FingerAngles;
  digit: number | null;
  gestureName: string;
  landmarks: Landmark3D[];
  openness: number;
}

export interface ArmTelemetry {
  id: 'left' | 'right' | 'main';
  dof: ArmDOF;
  /** Variable-length (5, 6, or 7) joint positions in radians */
  jointPositions: number[];
  /** Variable-length (5, 6, or 7) joint velocities in rad/s */
  jointVelocities: number[];
  /** Variable-length (5, 6, or 7) target joint command in radians */
  targetJointPositions: number[];
  /** End-effector world position (meters) */
  eePosition: Vec3;
  /** End-effector world quaternion */
  eeQuaternion: Quat;
  /** End-effector Euler orientation [roll, pitch, yaw] in radians */
  eeEuler: Vec3;
  /** Delta end-effector action [dx, dy, dz, droll, dpitch, dyaw, gripperCmd] for OpenVLA/Octo */
  deltaEeAction: [number, number, number, number, number, number, number];
  /** Gripper command [0=open, 1=closed] */
  gripperCommand: number;
  /** Measured gripper closure [0=open, 1=closed] */
  gripperState: number;
  /** 16-DOF dexterous hand joint vector (radians) */
  handJoints: number[];
  isGrasping: boolean;
  graspedObjectId: string | null;
}

export interface ObjectTelemetry {
  id: string;
  label: string;
  position: Vec3;
  quaternion: Quat;
  grasped: boolean;
  inTargetZone: boolean;
}

export interface TelemetryFrame {
  stepIndex: number;
  timestampMs: number;
  dtMs: number;
  sceneId: SceneId;
  dof: ArmDOF;
  controlMode: ControlMode;
  languageInstruction: string;
  reward: number;
  taskSuccess: boolean;
  arms: ArmTelemetry[];
  objects: ObjectTelemetry[];
  recognizedDigits: { left: number | null; right: number | null };
  /** Fixed third-person exterior camera frame path */
  imageExteriorRef?: string;
  /** Wrist-mounted eye-in-hand camera frame path */
  imageWristRef?: string;
}

export interface EpisodeMetadata {
  episodeId: string;
  schemaVersion: string;
  format: ExportFormat;
  sceneId: SceneId;
  dof: ArmDOF;
  embodiment: string;
  controlMode: ControlMode;
  languageInstruction: string;
  targetHz: number;
  effectiveHz: number;
  totalSteps: number;
  durationSec: number;
  taskSuccess: boolean;
  finalReward: number;
  createdAtIso: string;
  includeImages: boolean;
  includeWristImage: boolean;
  imageWidth: number;
  imageHeight: number;
  stateDim: number;
  actionDim: number;
  deltaActionDim: number;
  armNames: string[];
}

export interface RecordedEpisode {
  meta: EpisodeMetadata;
  frames: TelemetryFrame[];
  /** Captured JPEG bytes keyed by relative path (both exterior and wrist camera) */
  images: Map<string, Uint8Array>;
}
