import type {
  ArmDOF,
  ArmTelemetry,
  ControlMode,
  EpisodeMetadata,
  ExportFormat,
  ObjectTelemetry,
  RecordedEpisode,
  SceneId,
  TelemetryFrame,
} from '../types';
import { SCENES } from '../i18n';
import { clamp } from '../core/filters';

export interface RecorderStats {
  recording: boolean;
  targetHz: number;
  effectiveHz: number;
  frameCount: number;
  imageCount: number;
  durationSec: number;
  episodeId: string;
}

/**
 * High-precision configurable-Hz (5–100 Hz) multi-modal VLA episode recorder.
 * Records synchronized proprioception (5/6/7-DOF), absolute & delta EE actions,
 * object poses, language instruction, task reward/success, and dual-view
 * (Fixed Exterior + Wrist Eye-in-Hand) RGB frames.
 */
export class VLADataRecorder {
  private recording = false;
  private targetHz = 30;
  private includeImages = true;
  private languageInstruction = '';
  private sceneId: SceneId = 'kitchen-vla';
  private dof: ArmDOF = 6;
  private controlMode: ControlMode = 'demo';
  private format: ExportFormat = 'lerobot-zip';

  private episodeCounter = 1;
  private episodeId = 'episode_000001';
  private startTimeMs = 0;
  private lastSampleTimeMs = 0;
  private nextSampleTimeMs = 0;

  private frames: TelemetryFrame[] = [];
  private images = new Map<string, Uint8Array>();

  public setTargetHz(hz: number): void {
    this.targetHz = clamp(Math.round(hz), 5, 100);
  }

  public getTargetHz(): number {
    return this.targetHz;
  }

  public setIncludeImages(include: boolean): void {
    this.includeImages = include;
  }

  public getIncludeImages(): boolean {
    return this.includeImages;
  }

  public setLanguageInstruction(text: string): void {
    this.languageInstruction = text.trim();
  }

  public setFormat(fmt: ExportFormat): void {
    this.format = fmt;
  }

  public getFormat(): ExportFormat {
    return this.format;
  }

  public isRecording(): boolean {
    return this.recording;
  }

  public hasData(): boolean {
    return this.frames.length > 0;
  }

  public start(
    sceneId: SceneId,
    dof: ArmDOF,
    controlMode: ControlMode,
    instruction: string,
    nowMs: number
  ): void {
    this.sceneId = sceneId;
    this.dof = dof;
    this.controlMode = controlMode;
    this.languageInstruction = instruction.trim();
    this.episodeId = `episode_${String(this.episodeCounter).padStart(6, '0')}`;
    this.frames = [];
    this.images.clear();
    this.startTimeMs = nowMs;
    this.lastSampleTimeMs = nowMs;
    this.nextSampleTimeMs = nowMs;
    this.recording = true;
  }

  public stop(): RecordedEpisode | null {
    if (!this.recording) return this.buildEpisode();
    this.recording = false;
    if (this.frames.length > 0) {
      this.episodeCounter++;
    }
    return this.buildEpisode();
  }

  public clear(): void {
    this.recording = false;
    this.frames = [];
    this.images.clear();
  }

  public maybeSample(
    nowMs: number,
    sceneId: SceneId,
    dof: ArmDOF,
    controlMode: ControlMode,
    arms: ArmTelemetry[],
    objects: ObjectTelemetry[],
    recognizedDigits: { left: number | null; right: number | null },
    taskEval: { reward: number; taskSuccess: boolean },
    captureDualRgb?: () => { exterior: Uint8Array | null; wrist: Uint8Array | null }
  ): boolean {
    if (!this.recording) return false;
    const intervalMs = 1000 / this.targetHz;
    if (nowMs < this.nextSampleTimeMs) return false;

    const dtMs = this.frames.length === 0 ? 0 : nowMs - this.lastSampleTimeMs;
    this.lastSampleTimeMs = nowMs;
    this.nextSampleTimeMs = Math.max(nowMs + intervalMs * 0.25, this.nextSampleTimeMs + intervalMs);

    const stepIndex = this.frames.length;
    const padIdx = String(stepIndex).padStart(6, '0');
    let imageExteriorRef: string | undefined;
    let imageWristRef: string | undefined;

    if (this.includeImages && captureDualRgb) {
      const { exterior, wrist } = captureDualRgb();
      if (exterior && exterior.length > 0) {
        imageExteriorRef = `images/observation.images.exterior/frame_${padIdx}.jpg`;
        this.images.set(imageExteriorRef, exterior);
      }
      if (wrist && wrist.length > 0) {
        imageWristRef = `images/observation.images.wrist/frame_${padIdx}.jpg`;
        this.images.set(imageWristRef, wrist);
      }
    }

    this.frames.push({
      stepIndex,
      timestampMs: Number((nowMs - this.startTimeMs).toFixed(3)),
      dtMs: Number(dtMs.toFixed(3)),
      sceneId,
      dof,
      controlMode,
      languageInstruction: this.languageInstruction,
      reward: taskEval.reward,
      taskSuccess: taskEval.taskSuccess,
      arms,
      objects,
      recognizedDigits,
      imageExteriorRef,
      imageWristRef,
    });

    return true;
  }

  public getStats(nowMs: number): RecorderStats {
    const durationSec =
      this.frames.length > 1
        ? this.frames[this.frames.length - 1].timestampMs / 1000
        : this.recording
          ? Math.max(0, (nowMs - this.startTimeMs) / 1000)
          : 0;
    const effectiveHz =
      durationSec > 0.05 && this.frames.length > 1
        ? Number(((this.frames.length - 1) / durationSec).toFixed(1))
        : 0;

    return {
      recording: this.recording,
      targetHz: this.targetHz,
      effectiveHz,
      frameCount: this.frames.length,
      imageCount: this.images.size,
      durationSec: Number(durationSec.toFixed(2)),
      episodeId: this.episodeId,
    };
  }

  public buildEpisode(): RecordedEpisode | null {
    if (this.frames.length === 0) return null;
    const first = this.frames[0];
    const last = this.frames[this.frames.length - 1];
    const durationSec = Math.max(0.001, last.timestampMs / 1000);
    const effectiveHz =
      this.frames.length > 1
        ? Number(((this.frames.length - 1) / durationSec).toFixed(2))
        : this.targetHz;

    const sceneMeta = SCENES.find((s) => s.id === this.sceneId);
    const armNames = first.arms.map((a) => a.id);

    // State per arm: dof q + dof dq + 7 eePose + 1 gripper + N handJoints
    const stateDim = first.arms.reduce(
      (sum, a) => sum + a.jointPositions.length * 2 + 7 + 1 + a.handJoints.length,
      0
    );
    // Absolute joint action per arm: dof targetQ + 1 gripperCmd + N handJoints
    const actionDim = first.arms.reduce(
      (sum, a) => sum + a.targetJointPositions.length + 1 + a.handJoints.length,
      0
    );
    // Delta EE action per arm: [dx, dy, dz, droll, dpitch, dyaw, gripperCmd] = 7
    const deltaActionDim = first.arms.length * 7;

    const hasWrist = this.frames.some((f) => Boolean(f.imageWristRef));

    const meta: EpisodeMetadata = {
      episodeId: this.episodeId,
      schemaVersion: 'webhand-vla-2.0',
      format: this.format,
      sceneId: this.sceneId,
      dof: this.dof,
      embodiment: `${this.dof}dof_${sceneMeta?.embodimentPrefix ?? 'arm'}`,
      controlMode: this.controlMode,
      languageInstruction: this.languageInstruction || (sceneMeta?.defaultInstruction.en ?? ''),
      targetHz: this.targetHz,
      effectiveHz,
      totalSteps: this.frames.length,
      durationSec: Number(durationSec.toFixed(3)),
      taskSuccess: this.frames.some((f) => f.taskSuccess),
      finalReward: last.reward,
      createdAtIso: new Date().toISOString(),
      includeImages: this.images.size > 0,
      includeWristImage: hasWrist,
      imageWidth: 320,
      imageHeight: 180,
      stateDim,
      actionDim,
      deltaActionDim,
      armNames,
    };

    return {
      meta,
      frames: this.frames,
      images: this.images,
    };
  }
}
