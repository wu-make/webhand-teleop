export type SceneId =
  | 'gripper-pick'
  | 'dexterous-hand'
  | 'bimanual-coop'
  | 'gesture-dance'
  | 'digit-studio';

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

/** 16-DOF finger articulation angles (radians, normalized [0, 1] curl + splay) */
export interface FingerAngles {
  /** Thumb CMC abduction / opposition [0..1] */
  thumbOpposition: number;
  /** Thumb MCP bend [0..1] */
  thumbMcp: number;
  /** Thumb IP bend [0..1] */
  thumbIp: number;
  /** Index [mcp, pip, dip] bend [0..1] */
  index: [number, number, number];
  /** Middle [mcp, pip, dip] bend [0..1] */
  middle: [number, number, number];
  /** Ring [mcp, pip, dip] bend [0..1] */
  ring: [number, number, number];
  /** Pinky [mcp, pip, dip] bend [0..1] */
  pinky: [number, number, number];
  /** Finger spread / splay [0..1] */
  splay: number;
}

export interface HandPoseState {
  side: HandSide;
  detected: boolean;
  confidence: number;
  /** Mapped workspace target position in meters */
  targetPos: Vec3;
  /** End-effector orientation (roll, pitch, yaw in radians) */
  targetEuler: Vec3;
  /** Continuous gripper command: 0 = fully open, 1 = fully closed */
  pinchAmount: number;
  /** Full 16-DOF finger articulation */
  fingers: FingerAngles;
  /** Recognized finger digit (0..9) or null */
  digit: number | null;
  /** Recognized high-level gesture label */
  gestureName: string;
  /** Raw normalized landmarks (21 points) when webcam active */
  landmarks: Landmark3D[];
  /** Palm openness [0..1] for expressive/dance control */
  openness: number;
}

export interface ArmTelemetry {
  id: 'left' | 'right' | 'main';
  /** 6-DOF joint positions in radians */
  jointPositions: [number, number, number, number, number, number];
  /** 6-DOF joint velocities in rad/s */
  jointVelocities: [number, number, number, number, number, number];
  /** Target 6-DOF joint command in radians */
  targetJointPositions: [number, number, number, number, number, number];
  /** End-effector world position (meters) */
  eePosition: Vec3;
  /** End-effector world quaternion */
  eeQuaternion: Quat;
  /** Gripper command [0=open, 1=closed] */
  gripperCommand: number;
  /** Measured gripper closure [0=open, 1=closed] */
  gripperState: number;
  /** 16-DOF dexterous hand joint vector (radians) */
  handJoints: number[];
  /** Whether an object is currently grasped */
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
  controlMode: ControlMode;
  languageInstruction: string;
  arms: ArmTelemetry[];
  objects: ObjectTelemetry[];
  recognizedDigits: { left: number | null; right: number | null };
  /** Optional RGB observation frame (JPEG Data URL or filename reference) */
  imageRef?: string;
}

export interface EpisodeMetadata {
  episodeId: string;
  schemaVersion: string;
  format: ExportFormat;
  sceneId: SceneId;
  embodiment: string;
  controlMode: ControlMode;
  languageInstruction: string;
  targetHz: number;
  effectiveHz: number;
  totalSteps: number;
  durationSec: number;
  createdAtIso: string;
  includeImages: boolean;
  imageWidth: number;
  imageHeight: number;
  stateDim: number;
  actionDim: number;
  armNames: string[];
}

export interface RecordedEpisode {
  meta: EpisodeMetadata;
  frames: TelemetryFrame[];
  /** Optional captured JPEG bytes keyed by relative imageRef path */
  images: Map<string, Uint8Array>;
}
