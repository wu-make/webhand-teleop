import type {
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
 * High-precision configurable-Hz (5–100 Hz) VLA episode recorder.
 * Uses a deterministic fixed-interval accumulator synchronized to performance.now()
 * and captures synchronized proprioception, actions, object poses, language instruction,
 * and optional RGB viewport observations.
 */
export class VLADataRecorder {
  private recording = false;
  private targetHz = 30;
  private includeImages = true;
  private languageInstruction = '';
  private sceneId: SceneId = 'gripper-pick';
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
    controlMode: ControlMode,
    instruction: string,
    nowMs: number
  ): void {
    this.sceneId = sceneId;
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

  /**
   * Called every render frame; records a sample whenever the target-Hz schedule ticks.
   */
  public maybeSample(
    nowMs: number,
    sceneId: SceneId,
    controlMode: ControlMode,
    arms: ArmTelemetry[],
    objects: ObjectTelemetry[],
    recognizedDigits: { left: number | null; right: number | null },
    captureRgb?: () => Uint8Array | null
  ): boolean {
    if (!this.recording) return false;
    const intervalMs = 1000 / this.targetHz;
    if (nowMs < this.nextSampleTimeMs) return false;

    // Advance schedule deterministically without runaway catch-up bursts
    const dtMs = this.frames.length === 0 ? 0 : nowMs - this.lastSampleTimeMs;
    this.lastSampleTimeMs = nowMs;
    this.nextSampleTimeMs = Math.max(nowMs + intervalMs * 0.25, this.nextSampleTimeMs + intervalMs);

    const stepIndex = this.frames.length;
    let imageRef: string | undefined;

    if (this.includeImages && captureRgb) {
      const jpgBytes = captureRgb();
      if (jpgBytes && jpgBytes.length > 0) {
        imageRef = `images/observation.images.top/frame_${String(stepIndex).padStart(6, '0')}.jpg`;
        this.images.set(imageRef, jpgBytes);
      }
    }

    this.frames.push({
      stepIndex,
      timestampMs: Number((nowMs - this.startTimeMs).toFixed(3)),
      dtMs: Number(dtMs.toFixed(3)),
      sceneId,
      controlMode,
      languageInstruction: this.languageInstruction,
      arms,
      objects,
      recognizedDigits,
      imageRef,
    });

    return true;
  }

  public getStats(nowMs: number): RecorderStats {
    const durationSec =
      this.frames.length > 1
        ? (this.frames[this.frames.length - 1].timestampMs) / 1000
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

    // State vector per arm: 6 q + 6 dq + 7 eePose + 1 gripper + N handJoints
    const stateDim = first.arms.reduce(
      (sum, a) => sum + 6 + 6 + 7 + 1 + a.handJoints.length,
      0
    );
    // Action vector per arm: 6 targetQ + 1 gripperCmd + N handJoints
    const actionDim = first.arms.reduce(
      (sum, a) => sum + 6 + 1 + a.handJoints.length,
      0
    );

    const meta: EpisodeMetadata = {
      episodeId: this.episodeId,
      schemaVersion: 'webhand-vla-1.0',
      format: this.format,
      sceneId: this.sceneId,
      embodiment: sceneMeta?.embodiment ?? 'ur6_generic',
      controlMode: this.controlMode,
      languageInstruction: this.languageInstruction || (sceneMeta?.defaultInstruction.en ?? ''),
      targetHz: this.targetHz,
      effectiveHz,
      totalSteps: this.frames.length,
      durationSec: Number(durationSec.toFixed(3)),
      createdAtIso: new Date().toISOString(),
      includeImages: this.images.size > 0,
      imageWidth: 320,
      imageHeight: 180,
      stateDim,
      actionDim,
      armNames,
    };

    return {
      meta,
      frames: this.frames,
      images: this.images,
    };
  }
}
