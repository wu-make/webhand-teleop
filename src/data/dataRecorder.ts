import type {
  ArmDOF,
  ArmTelemetry,
  ArticulatedStateTelemetry,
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
  queueCount: number;
  estimatedRamMB: number;
}

/**
 * Multi-Episode configurable-Hz (5–100 Hz) VLA dataset recorder.
 * Maintains an in-memory Episode Queue so researchers can record batches of trajectories,
 * replay & prune bad demonstrations, and export either individual episodes or a unified
 * multi-episode LeRobot v2.1 dataset archive.
 */
export class VLADataRecorder {
  private recording = false;
  private targetHz = 30;
  /** Max RGB capture rate in Hz (0 = match state targetHz) */
  private rgbMaxHz = 15;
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
  private nextImageTimeMs = 0;
  private activeImageBytes = 0;
  private lastExtRef: string | undefined;
  private lastWristRef: string | undefined;

  private frames: TelemetryFrame[] = [];
  private images = new Map<string, Uint8Array>();
  private queue: RecordedEpisode[] = [];

  public setTargetHz(hz: number): void {
    this.targetHz = clamp(Math.round(hz), 5, 100);
  }

  public setRgbMaxHz(hz: number): void {
    this.rgbMaxHz = hz <= 0 ? 0 : clamp(Math.round(hz), 5, 60);
  }

  public getRgbMaxHz(): number {
    return this.rgbMaxHz;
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
    return this.frames.length > 0 || this.queue.length > 0;
  }

  public getQueue(): RecordedEpisode[] {
    return this.queue;
  }

  public removeEpisode(episodeId: string): void {
    this.queue = this.queue.filter((ep) => ep.meta.episodeId !== episodeId);
  }

  public clearQueue(): void {
    this.recording = false;
    this.frames = [];
    this.images.clear();
    this.activeImageBytes = 0;
    this.queue = [];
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
    this.activeImageBytes = 0;
    this.lastExtRef = undefined;
    this.lastWristRef = undefined;
    this.startTimeMs = nowMs;
    this.lastSampleTimeMs = nowMs;
    this.nextSampleTimeMs = nowMs;
    this.nextImageTimeMs = nowMs;
    this.recording = true;
  }

  public stop(): RecordedEpisode | null {
    if (!this.recording) return this.queue[this.queue.length - 1] ?? this.buildCurrentEpisode();
    this.recording = false;
    const ep = this.buildCurrentEpisode();
    if (ep) {
      this.queue.push(ep);
      this.episodeCounter++;
    }
    return ep;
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
    articulated?: ArticulatedStateTelemetry,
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
      const shouldCaptureRgb = this.rgbMaxHz === 0 || nowMs >= this.nextImageTimeMs;
      if (shouldCaptureRgb) {
        if (this.rgbMaxHz > 0) {
          const imgInterval = 1000 / this.rgbMaxHz;
          this.nextImageTimeMs = Math.max(nowMs + imgInterval * 0.25, this.nextImageTimeMs + imgInterval);
        }
        const { exterior, wrist } = captureDualRgb();
        if (exterior && exterior.length > 0) {
          imageExteriorRef = `images/${this.episodeId}/observation.images.exterior/frame_${padIdx}.jpg`;
          this.images.set(imageExteriorRef, exterior);
          this.activeImageBytes += exterior.byteLength;
          this.lastExtRef = imageExteriorRef;
        }
        if (wrist && wrist.length > 0) {
          imageWristRef = `images/${this.episodeId}/observation.images.wrist/frame_${padIdx}.jpg`;
          this.images.set(imageWristRef, wrist);
          this.activeImageBytes += wrist.byteLength;
          this.lastWristRef = imageWristRef;
        }
      } else {
        // Zero-order hold reference to latest captured RGB frame when proprioception Hz > RGB Hz
        imageExteriorRef = this.lastExtRef;
        imageWristRef = this.lastWristRef;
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
      articulated,
      arms,
      objects,
      recognizedDigits,
      imageExteriorRef,
      imageWristRef,
    });

    return true;
  }

  public getEstimatedRamMB(): number {
    let bytes = this.activeImageBytes + this.frames.length * 900;
    for (const ep of this.queue) {
      bytes += ep.frames.length * 900;
      for (const buf of ep.images.values()) bytes += buf.byteLength;
    }
    return Number((bytes / (1024 * 1024)).toFixed(2));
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
      queueCount: this.queue.length,
      estimatedRamMB: this.getEstimatedRamMB(),
    };
  }

  private computeSmoothnessScore(): number {
    if (this.frames.length < 3) return 100;
    let accelSum = 0;
    let samples = 0;
    for (let i = 1; i < this.frames.length; i++) {
      const prev = this.frames[i - 1].arms[0]?.jointVelocities;
      const cur = this.frames[i].arms[0]?.jointVelocities;
      if (!prev || !cur) continue;
      for (let j = 0; j < Math.min(prev.length, cur.length); j++) {
        accelSum += Math.abs(cur[j] - prev[j]);
        samples++;
      }
    }
    const meanDeltaV = samples > 0 ? accelSum / samples : 0;
    return Math.round(clamp(100 - meanDeltaV * 24, 40, 100));
  }

  public buildCurrentEpisode(): RecordedEpisode | null {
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

    const stateDim = first.arms.reduce(
      (sum, a) => sum + a.jointPositions.length * 2 + 7 + 1 + a.handJoints.length,
      0
    );
    const actionDim = first.arms.reduce(
      (sum, a) => sum + a.targetJointPositions.length + 1 + a.handJoints.length,
      0
    );
    const deltaActionDim = first.arms.length * 7;
    const hasWrist = this.frames.some((f) => Boolean(f.imageWristRef));

    const meta: EpisodeMetadata = {
      episodeId: this.episodeId,
      schemaVersion: 'webhand-vla-3.0',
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
      smoothnessScore: this.computeSmoothnessScore(),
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
      frames: [...this.frames],
      images: new Map(this.images),
    };
  }
}
