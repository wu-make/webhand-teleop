export type SceneId =
  | 'kitchen-vla'
  | 'office-vla'
  | 'factory-vla'
  | 'dexterous-hand'
  | 'bimanual-coop'
  | 'tower'
  | 'sort'
  | 'relay'
  | 'precision'
  | 'chef'
  | 'gravity'
  | 'factory'
  | 'claw-arcade'
  | 'piano-stage'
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
  observed?: boolean;
  worldLandmarks?: Landmark3D[];
  seenMs?: number;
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
  jointPositions: number[];
  jointVelocities: number[];
  jointAccelerations?: number[];
  tcpTarget?: Vec3;
  ikError?: number;
  trackingError?: number;
  manual?: boolean;
  constrained?: boolean;
  targetJointPositions: number[];
  eePosition: Vec3;
  eeQuaternion: Quat;
  eeEuler: Vec3;
  deltaEeAction: [number, number, number, number, number, number, number];
  gripperCommand: number;
  gripperState: number;
  handJoints: number[];
  targetHandJoints?: number[];
  isGrasping: boolean;
  graspedObjectId: string | null;
}

export interface ObjectTelemetry {
  id: string;
  label: string;
  position: Vec3;
  quaternion: Quat;
  grasped: boolean;
  graspedBy?: string[];
  lifted?: boolean;
  delivered?: boolean;
  settledSec?: number;
  inTargetZone: boolean;
}

export interface ArticulatedStateTelemetry {
  drawerOpen: number; // 0 = closed, 1 = fully open
  buttonPressed: boolean;
}

export interface TelemetryFrame {
  stepIndex: number;
  sampleId?: number;
  sessionMs?: number;
  availableMs?: number;
  clutch?: boolean;
  tracking?: Partial<Record<HandSide, HandPoseState>>;
  subtask?: string;
  timestampMs: number;
  dtMs: number;
  sceneId: SceneId;
  dof: ArmDOF;
  controlMode: ControlMode;
  languageInstruction: string;
  reward: number;
  taskSuccess: boolean;
  articulated?: ArticulatedStateTelemetry;
  arms: ArmTelemetry[];
  objects: ObjectTelemetry[];
  recognizedDigits: { left: number | null; right: number | null };
  imageTimes?: Record<string, number>;
  images?: Record<string, string>;
  cameraPoses?: Record<string, number[]>;
  inputTimeMs?: number;
  imageExteriorRef?: string;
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
  smoothnessScore: number; // 0-100 trajectory quality score (joint acceleration heuristic)
  createdAtIso: string;
  includeImages: boolean;
  includeWristImage: boolean;
  imageWidth: number;
  imageHeight: number;
  stateDim: number;
  actionDim: number;
  deltaActionDim: number;
  armNames: string[];
  environment?: Record<string, unknown>;
  cameraNames?: string[];
  droppedImages?: number;
  reason?: string;
}

export interface RecordedEpisode {
  meta: EpisodeMetadata;
  frames: TelemetryFrame[];
  images: Map<string, Uint8Array>;
}
