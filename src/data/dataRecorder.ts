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
import type { Capture } from './capture';
import { rotationDelta } from '../core/motion';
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
 * multi-episode WebHand archive.
 */
export const ready = new WeakMap<RecordedEpisode, Promise<void>>();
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
  environment: Record<string, unknown> = {};
  resolution = [320, 180];
  inputTimeMs?: number;
  availableMs?: number;
  tracking?: TelemetryFrame['tracking'];
  clutch = false;
  landmarks = false;
  private origin = 0;
  private serial = 0;
  private boundary?: TelemetryFrame;
  // Keep the next sample deadline and previous state across disk rotations.
  continueSegment(last: TelemetryFrame, t: number) {
    const due = this.nextSampleTimeMs,
      origin = this.origin,
      serial = this.serial;
    this.start(this.sceneId, this.dof, this.controlMode, this.languageInstruction, t);
    this.origin = origin;
    this.serial = serial;
    this.boundary = last;
    this.nextSampleTimeMs = due;
    this.nextImageTimeMs = due;
  }
  private refs: Record<string, string> = {};
  private times: Record<string, number> = {};
  private poses: Record<string, number[]> = {};
  private jobs: Promise<void>[] = [];
  private failed = 0;
  public get pending() {
    return this.jobs.length;
  }
  public async flush() {
    await Promise.all(this.jobs);
  }
  public onStop?: (ep: RecordedEpisode) => void;
  public get count() {
    return this.frames.length;
  }
  public get duration() {
    return (this.frames.at(-1)?.timestampMs ?? 0) / 1000;
  }
  public get memory() {
    return this.activeImageBytes;
  }
  public get dropped() {
    return this.failed;
  }

  private frames: TelemetryFrame[] = [];
  private images = new Map<string, Uint8Array>();
  private queue: RecordedEpisode[] = [];
  private storedBytes = new WeakMap<RecordedEpisode, number>();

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
    if (!this.recording && this.episodeId === episodeId) {
      this.frames = [];
      this.images = new Map();
      this.activeImageBytes = 0;
    }
    this.queue = this.queue.filter((ep) => ep.meta.episodeId !== episodeId);
  }

  public clearQueue(): void {
    this.recording = false;
    this.frames = [];
    this.images = new Map();
    this.jobs = [];
    this.activeImageBytes = 0;
    this.queue = [];
  }

  public start(
    sceneId: SceneId,
    dof: ArmDOF,
    controlMode: ControlMode,
    instruction: string,
    nowMs: number,
  ): void {
    this.sceneId = sceneId;
    this.dof = dof;
    this.controlMode = controlMode;
    this.languageInstruction = instruction.trim();
    this.episodeId = `episode_${String(this.episodeCounter).padStart(6, '0')}`;
    this.frames = [];
    this.images = new Map();
    this.activeImageBytes = 0;
    this.refs = {};
    this.times = {};
    this.poses = {};
    this.failed = 0;
    this.jobs = [];
    this.startTimeMs = nowMs;
    this.origin = nowMs;
    this.serial = 0;
    this.boundary = undefined;
    this.inputTimeMs = undefined;
    this.availableMs = undefined;
    this.tracking = undefined;
    this.lastSampleTimeMs = nowMs;
    this.nextSampleTimeMs = nowMs;
    this.nextImageTimeMs = nowMs;
    this.recording = true;
  }

  public stop(reason = 'manual'): RecordedEpisode | null {
    if (!this.recording) return null;
    this.recording = false;
    const ep = this.buildCurrentEpisode();
    if (ep) {
      ep.meta.reason = reason;
      this.queue.push(ep);
      const pending = this.jobs;
      this.jobs = [];
      ready.set(
        ep,
        Promise.all(pending).then(() => {
          let lost = 0;
          const missing = new Set<string>();
          for (const f of ep.frames)
            for (const [k, v] of Object.entries(f.images ?? {})) {
              if (!ep.images.has(v)) {
                missing.add(v);
                delete f.images![k];
                delete f.imageTimes?.[k];
                delete f.cameraPoses?.[k];
                if (k === 'exterior') f.imageExteriorRef = undefined;
                if (k === 'wrist') f.imageWristRef = undefined;
              }
            }
          lost = missing.size;
          ep.meta.droppedImages = lost;
          let total = 0;
          for (const b of ep.images.values()) total += b.byteLength;
          this.storedBytes.set(ep, total);
          ep.meta.includeImages = ep.images.size > 0;
          ep.meta.includeWristImage = ep.frames.some((f) => !!f.imageWristRef);
        }),
      );
      this.onStop?.(ep);
      this.episodeCounter++;
    }
    return ep;
  }

  public due(nowMs: number) {
    return this.recording && nowMs + 0.0001 >= this.nextSampleTimeMs;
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
    captureDualRgb?: () => Capture | { exterior: Uint8Array | null; wrist: Uint8Array | null },
  ): boolean {
    if (!this.recording) return false;
    const intervalMs = 1000 / this.targetHz;
    if (!this.due(nowMs)) return false;
    if (this.frames.length && nowMs <= this.lastSampleTimeMs) return false;

    const dtMs = !this.frames.length && !this.boundary ? 0 : nowMs - this.lastSampleTimeMs;
    this.lastSampleTimeMs = nowMs;
    this.nextSampleTimeMs = Math.max(nowMs + intervalMs * 0.25, this.nextSampleTimeMs + intervalMs);

    const stepIndex = this.frames.length;
    const padIdx = String(stepIndex).padStart(6, '0');
    const stamp = Number((nowMs - this.startTimeMs).toFixed(3));
    if (this.includeImages && captureDualRgb && (!this.rgbMaxHz || nowMs + 0.0001 >= this.nextImageTimeMs)) {
      const period = 1000 / (this.rgbMaxHz || this.targetHz);
      this.nextImageTimeMs = Math.max(nowMs + period * 0.25, this.nextImageTimeMs + period);
      const request = captureDualRgb();
      const asyncCapture = 'result' in request;
      const names = asyncCapture ? request.cameras : ['exterior', 'wrist'];
      const images = this.images,
        refs: Record<string, string> = {};
      for (const k of names) {
        refs[k] =
          'images/' +
          this.episodeId +
          '/observation.images.' +
          k +
          '/frame_' +
          padIdx +
          (k === 'depth_mm' ? '.u16' : '.jpg');
        this.times[k] = stamp;
      }
      this.refs = refs;
      this.poses = asyncCapture ? request.poses : {};
      const save = (data: Record<string, Uint8Array | null>) => {
        for (const k of names) {
          const b = data[k];
          if (b?.length) {
            images.set(refs[k], b);
            if (images === this.images) this.activeImageBytes += b.byteLength;
          } else if (images === this.images) this.failed++;
        }
      };
      if (asyncCapture) this.jobs.push(request.result.then(save, () => save({})));
      else save(request);
    }
    const prior = this.frames.at(-1) ?? this.boundary;
    this.boundary = undefined;
    const sampled = arms.map((a, i) => {
      const b = prior?.arms[i];
      const d: ArmTelemetry['deltaEeAction'] = b
        ? [
            a.eePosition.x - b.eePosition.x,
            a.eePosition.y - b.eePosition.y,
            a.eePosition.z - b.eePosition.z,
            ...rotationDelta(b.eeQuaternion, a.eeQuaternion),
            a.gripperCommand,
          ]
        : [0, 0, 0, 0, 0, 0, a.gripperCommand];
      return { ...a, deltaEeAction: d };
    });
    this.frames.push({
      stepIndex,
      sampleId: this.serial++,
      sessionMs: Number((nowMs - this.origin).toFixed(3)),
      clutch: this.clutch,
      subtask: taskEval.taskSuccess
        ? 'complete'
        : arms.some((a) => a.isGrasping)
          ? 'carrying'
          : objects.some((o) => o.inTargetZone)
            ? 'placed'
            : 'approach',
      timestampMs: Number((nowMs - this.startTimeMs).toFixed(3)),
      dtMs: Number(dtMs.toFixed(3)),
      sceneId,
      dof,
      controlMode,
      languageInstruction: this.languageInstruction,
      reward: taskEval.reward,
      taskSuccess: taskEval.taskSuccess,
      articulated,
      arms: sampled,
      objects,
      recognizedDigits,
      images: { ...this.refs },
      imageTimes: { ...this.times },
      cameraPoses: { ...this.poses },
      inputTimeMs:
        this.inputTimeMs !== undefined && this.inputTimeMs <= nowMs
          ? Number((this.inputTimeMs - this.startTimeMs).toFixed(3))
          : undefined,
      availableMs:
        this.availableMs !== undefined && this.availableMs <= nowMs
          ? Number((this.availableMs - this.startTimeMs).toFixed(3))
          : undefined,
      tracking:
        this.tracking &&
        Object.fromEntries(
          Object.entries(this.tracking).map(([k, h]) => [
            k,
            h && {
              ...h,
              landmarks: this.landmarks && h.observed ? h.landmarks : [],
              worldLandmarks: this.landmarks && h.observed ? h.worldLandmarks : undefined,
              seenMs: h.seenMs === undefined ? undefined : h.seenMs - this.startTimeMs,
            },
          ]),
        ),
      imageExteriorRef: this.refs.exterior,
      imageWristRef: this.refs.wrist,
    });

    return true;
  }

  public getEstimatedRamMB(): number {
    let bytes = this.recording
      ? this.activeImageBytes + this.frames.length * (this.controlMode === 'webcam' ? 18000 : 4500)
      : 0;
    for (const ep of this.queue) {
      bytes += ep.frames.length * (ep.meta.controlMode === 'webcam' ? 18000 : 4500);
      const stored = this.storedBytes.get(ep);
      if (stored !== undefined) bytes += stored;
      else for (const buf of ep.images.values()) bytes += buf.byteLength;
    }
    return Number((bytes / (1024 * 1024)).toFixed(2));
  }

  public getStats(nowMs: number): RecorderStats {
    const durationSec =
      this.frames.length > 1
        ? (this.frames[this.frames.length - 1].timestampMs - this.frames[0].timestampMs) / 1000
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
    let energy = 0,
      duration = 0;
    for (let i = 1; i < this.frames.length; i++) {
      const dt = this.frames[i].dtMs / 1000;
      if (!dt) continue;
      this.frames[i].arms.forEach((arm, k) =>
        arm.jointVelocities.forEach((v, j) => {
          const dv = v - this.frames[i - 1].arms[k].jointVelocities[j];
          energy += (dv * dv) / dt;
          duration += dt;
        }),
      );
    }
    return Math.round(100 / (1 + Math.sqrt(energy / Math.max(0.0001, duration)) / 18));
  }

  public buildCurrentEpisode(): RecordedEpisode | null {
    if (this.frames.length === 0) return null;
    const first = this.frames[0];
    const last = this.frames[this.frames.length - 1];
    const durationSec = Math.max(0.001, (last.timestampMs - first.timestampMs) / 1000);
    const effectiveHz =
      this.frames.length > 1 ? Number(((this.frames.length - 1) / durationSec).toFixed(2)) : this.targetHz;

    const sceneMeta = SCENES.find((s) => s.id === this.sceneId);
    const armNames = first.arms.map((a) => a.id);

    const stateDim = first.arms.reduce(
      (sum, a) => sum + a.jointPositions.length * 2 + 7 + 1 + a.handJoints.length,
      0,
    );
    const actionDim = first.arms.reduce(
      (sum, a) => sum + a.targetJointPositions.length + 1 + a.handJoints.length,
      0,
    );
    const deltaActionDim = first.arms.length * 7;
    const hasWrist = this.frames.some((f) => Boolean(f.imageWristRef));

    const meta: EpisodeMetadata = {
      episodeId: this.episodeId,
      schemaVersion: 'webhand-vla-6.0',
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
      taskSuccess: last.taskSuccess,
      finalReward: last.reward,
      smoothnessScore: this.computeSmoothnessScore(),
      createdAtIso: new Date().toISOString(),
      includeImages: this.images.size > 0,
      includeWristImage: hasWrist,
      imageWidth: this.resolution[0],
      imageHeight: this.resolution[1],
      environment: this.environment,
      cameraNames: Object.keys(this.refs),
      stateDim,
      actionDim,
      deltaActionDim,
      armNames,
    };

    return {
      meta,
      frames: [...this.frames],
      images: this.images,
    };
  }
}
