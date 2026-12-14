import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { HandPoseState, HandSide, Landmark3D, Vec3 } from '../types';
import { OneEuroFilter, OneEuroVec3Filter, clamp } from './filters';
import {
  computePalmEuler,
  computePinchAmount,
  createNeutralFingers,
  extractFingerAngles,
  recognizeDigitAndGesture,
} from './gestureRecognition';

const HAND_CONNECTIONS: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
];

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
}

export interface TrackerStatus {
  modelLoaded: boolean;
  cameraActive: boolean;
  loading: boolean;
  error: string | null;
  fps: number;
  activeDeviceId: string;
}

/**
 * Tilt-invariant palm scale estimator using the envelope of palm length (0->9),
 * palm width (5->17), and triangle area (0,5,17).
 * Prevents false depth Z retraction when the user pitches or rolls their hand.
 */
export function computeTiltInvariantPalmScale(lm: Landmark3D[]): number {
  if (lm.length < 18) return 0.18;
  const p0 = lm[0];
  const p5 = lm[5];
  const p9 = lm[9];
  const p17 = lm[17];

  const palmLen = Math.hypot(p0.x - p9.x, p0.y - p9.y);
  const palmWidth = Math.hypot(p5.x - p17.x, p5.y - p17.y);
  // 2D cross product magnitude of palm triangle (0, 5, 17)
  const area2 = Math.abs((p5.x - p0.x) * (p17.y - p0.y) - (p5.y - p0.y) * (p17.x - p0.x));
  const areaEquiv = Math.sqrt(area2);

  return Math.max(palmLen, palmWidth * 1.18, areaEquiv * 1.12);
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private videoEl: HTMLVideoElement;
  private overlayCanvas: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D | null;
  private stream: MediaStream | null = null;
  private lastVideoTime = -1;
  private worker?: Worker;
  private busy = false;
  private session = 0;
  public inferenceMs = 0;
  public lastInput = 0;
  public get cameraFps() {
    return this.stream?.getVideoTracks()[0]?.getSettings().frameRate ?? 0;
  }
  public get backend() {
    return this.worker ? 'Worker' : 'Local';
  }
  private spans = { x: 0.4, y: 0.36, z: 0.24, open: 0, closed: 1 };
  private calibration?: number[][];
  private recovering = { left: -1, right: -1 };
  public setPinchFilter(s: number) {
    for (const f of Object.values(this.pinchFilters)) f.setParams(5 - 4 * s, 0.18);
  }
  public calibrate(start: boolean) {
    if (start) {
      this.calibration = [];
      return false;
    }
    const a = this.calibration;
    this.calibration = undefined;
    if (!a || a.length < 20) return false;
    const quant = (i: number, f: number) =>
      a.map((row) => row[i]).sort((x, y) => x - y)[Math.floor((a.length - 1) * f)];
    const range = (i: number) => quant(i, 0.96) - quant(i, 0.04);
    if (range(0) < 0.12 || range(1) < 0.1 || range(2) < 0.035 || range(3) < 0.3) return false;
    this.spans = {
      x: clamp(range(0) / 2, 0.16, 0.5),
      y: clamp(range(1) / 2, 0.14, 0.42),
      z: clamp(range(2) / 2, 0.055, 0.3),
      open: quant(3, 0.04),
      closed: quant(3, 0.96),
    };
    const mid = (i: number) => (quant(i, 0.96) + quant(i, 0.04)) / 2;
    this.centerOffset = { x: mid(0), y: mid(1), palmSize: mid(2) };
    try {
      localStorage.setItem('wh-fit-v5', JSON.stringify([this.spans, this.centerOffset]));
    } catch {}
    return true;
  }
  private async workerStart() {
    if (
      typeof Worker === 'undefined' ||
      typeof createImageBitmap === 'undefined' ||
      typeof OffscreenCanvas === 'undefined'
    )
      return false;
    try {
      const w = new Worker(new URL('./vision.worker.ts', import.meta.url));
      return await new Promise<boolean>((resolve) => {
        const fail = () => {
          clearTimeout(timer);
          w.terminate();
          this.busy = false;
          if (this.worker === w) {
            this.worker = undefined;
            void this.ensureModelLoaded(true);
          }
          resolve(false);
        };
        const timer = setTimeout(fail, 18000);
        w.onerror = fail;
        w.onmessage = ({ data }) => {
          if (data.ready) {
            clearTimeout(timer);
            this.worker = w;
            this.status.modelLoaded = true;
            this.status.loading = false;
            resolve(true);
            return;
          }
          if (data.error) {
            fail();
            return;
          }
          this.busy = false;
          if (!this.status.cameraActive || data.session !== this.session || performance.now() - data.at > 250)
            return;
          this.inferenceMs = data.ms;
          this.consume(data.result, data.at);
        };
        w.postMessage({ base: new URL('./mediapipe/', document.baseURI).href });
      });
    } catch {
      return false;
    }
  }

  public mirrored = true;
  public workspaceGain = 1.0;

  /** Grace period (ms) to preserve smooth tracking across momentary motion-blur dropouts */
  private readonly lossGraceMs = 250;
  private lastSeenMs: Record<HandSide, number> = { left: -9999, right: -9999 };

  private status: TrackerStatus = {
    modelLoaded: false,
    cameraActive: false,
    loading: false,
    error: null,
    fps: 0,
    activeDeviceId: '',
  };

  private centerOffset = { x: 0.5, y: 0.54, palmSize: 0.2 };
  private lastRawPalm: {
    left: { x: number; y: number; s: number } | null;
    right: { x: number; y: number; s: number } | null;
  } = { left: null, right: null };

  private posFilters: Record<HandSide, OneEuroVec3Filter> = {
    left: new OneEuroVec3Filter(1.5, 0.14),
    right: new OneEuroVec3Filter(1.5, 0.14),
  };
  private eulerFilters: Record<HandSide, OneEuroVec3Filter> = {
    left: new OneEuroVec3Filter(1.4, 0.08),
    right: new OneEuroVec3Filter(1.4, 0.08),
  };
  private pinchFilters: Record<HandSide, OneEuroFilter> = {
    left: new OneEuroFilter(2.0, 0.15),
    right: new OneEuroFilter(2.0, 0.15),
  };

  private hands: Record<HandSide, HandPoseState> = {
    left: this.createDefaultHand('left', { x: -0.26, y: 0.28, z: 0.18 }),
    right: this.createDefaultHand('right', { x: 0.26, y: 0.28, z: 0.18 }),
  };

  private fpsCounter = 0;
  private fpsWindowStart = performance.now();

  constructor(videoEl: HTMLVideoElement, overlayCanvas: HTMLCanvasElement) {
    this.videoEl = videoEl;
    this.overlayCanvas = overlayCanvas;
    this.overlayCtx = overlayCanvas.getContext('2d');
    try {
      const [sp, ctr] = JSON.parse(localStorage.getItem('wh-fit-v5') || '[]');
      if (sp?.x > 0 && sp.y > 0 && sp.z > 0 && sp.closed > sp.open && Number.isFinite(ctr?.palmSize)) {
        this.spans = sp;
        this.centerOffset = ctr;
      }
    } catch {}
    this.setFilterStrength(0.45);
    this.setPinchFilter(0.45);
  }

  private createDefaultHand(side: HandSide, pos: Vec3): HandPoseState {
    return {
      side,
      detected: false,
      confidence: 0,
      targetPos: { ...pos },
      targetEuler: { x: 0, y: 0, z: 0 },
      pinchAmount: 0,
      fingers: createNeutralFingers(0.15),
      digit: null,
      gestureName: 'Idle',
      landmarks: [],
      openness: 0.85,
    };
  }

  public setFilterStrength(smoothness01: number): void {
    const minCutoff = 3.2 - smoothness01 * 2.4;
    const beta = 0.22 - smoothness01 * 0.15;
    this.posFilters.left.setParams(minCutoff, beta);
    this.posFilters.right.setParams(minCutoff, beta);
    this.eulerFilters.left.setParams(minCutoff, beta * 0.6);
    this.eulerFilters.right.setParams(minCutoff, beta * 0.6);
  }

  public getStatus(): TrackerStatus {
    return { ...this.status };
  }

  public getHands(): Record<HandSide, HandPoseState> {
    return this.hands;
  }

  public async listVideoDevices(): Promise<CameraDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${idx + 1}`,
        }));
    } catch {
      return [];
    }
  }

  public recenter(): void {
    const sample = this.lastRawPalm[this.lastSeenMs.right >= this.lastSeenMs.left ? 'right' : 'left'];
    if (sample) {
      this.centerOffset = { x: sample.x, y: sample.y, palmSize: clamp(sample.s, 0.11, 0.36) };
    } else {
      this.centerOffset = { x: 0.5, y: 0.54, palmSize: 0.2 };
    }
    this.posFilters.left.reset();
    this.posFilters.right.reset();
  }

  public async ensureModelLoaded(skipWorker = false): Promise<boolean> {
    if (this.worker || this.landmarker) return true;
    if (!skipWorker && (await this.workerStart())) return true;
    this.status.loading = true;
    this.status.error = null;

    const wasmPaths = ['./mediapipe/wasm'];
    const modelPaths = ['./mediapipe/hand_landmarker.task'];

    let vision = null;
    let lastErr: unknown = null;

    for (const wasmPath of wasmPaths) {
      try {
        vision = await FilesetResolver.forVisionTasks(wasmPath);
        break;
      } catch (err) {
        lastErr = err;
      }
    }

    if (!vision) {
      this.status.loading = false;
      this.status.error = `WASM init failed: ${String(lastErr)}`;
      return false;
    }

    for (const modelAssetPath of modelPaths) {
      for (const delegate of ['GPU', 'CPU'] as const) {
        try {
          this.landmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: { modelAssetPath, delegate },
            runningMode: 'VIDEO',
            numHands: 2,
            minHandDetectionConfidence: 0.52,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.48,
          });
          this.status.modelLoaded = true;
          this.status.loading = false;
          return true;
        } catch (err) {
          lastErr = err;
        }
      }
    }

    this.status.loading = false;
    this.status.error = `Hand model load failed: ${String(lastErr)}`;
    return false;
  }

  public async startCamera(deviceId?: string): Promise<boolean> {
    this.status.error = null;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.status.error = 'Camera API requires HTTPS or localhost.';
      return false;
    }

    if (this.stream) {
      this.stopCamera();
    }

    this.status.loading = true;
    try {
      const videoConstraints: MediaTrackConstraints = {
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 60 },
      };
      if (deviceId) {
        videoConstraints.deviceId = { exact: deviceId };
      } else {
        videoConstraints.facingMode = 'user';
      }

      this.stream = await navigator.mediaDevices.getUserMedia({
        video: videoConstraints,
        audio: false,
      });

      const activeTrack = this.stream.getVideoTracks()[0];
      this.status.activeDeviceId = activeTrack?.getSettings()?.deviceId ?? deviceId ?? '';

      this.videoEl.srcObject = this.stream;
      await this.videoEl.play();
      this.overlayCanvas.width = this.videoEl.videoWidth || 640;
      this.overlayCanvas.height = this.videoEl.videoHeight || 480;
      this.status.cameraActive = true;

      const ok = await this.ensureModelLoaded();
      if (!ok) {
        this.stopCamera();
        return false;
      }
      return true;
    } catch (err) {
      this.status.loading = false;
      this.status.cameraActive = false;
      this.status.error = err instanceof Error ? err.message : String(err);
      return false;
    }
  }

  public stopCamera(): void {
    this.session++;
    this.lastVideoTime = -1;
    this.calibration = undefined;
    for (const k of ['left', 'right'] as const) {
      this.posFilters[k].reset();
      this.eulerFilters[k].reset();
      this.pinchFilters[k].reset();
    }
    this.lastRawPalm = { left: null, right: null };
    this.lastInput = 0;
    this.busy = false;
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    this.videoEl.srcObject = null;
    this.status.cameraActive = false;
    this.status.fps = 0;
    this.hands.left.detected = false;
    this.hands.right.detected = false;
    this.lastSeenMs.left = -9999;
    this.lastSeenMs.right = -9999;
    if (this.overlayCtx) {
      this.overlayCtx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
    }
  }

  public update(nowMs: number): void {
    if (nowMs - this.lastInput > this.lossGraceMs) {
      this.status.fps = 0;
      if (this.hands.left.detected || this.hands.right.detected) {
        this.hands.left.detected = this.hands.right.detected = false;
        this.drawOverlay();
      }
    }
    if (!this.status.cameraActive || this.busy || this.videoEl.readyState < 2) {
      return;
    }
    if (this.videoEl.currentTime === this.lastVideoTime) {
      return;
    }
    this.lastVideoTime = this.videoEl.currentTime;

    if (this.worker) {
      const worker = this.worker,
        session = this.session;
      this.busy = true;
      void createImageBitmap(this.videoEl)
        .then((bitmap) => {
          if (session !== this.session || worker !== this.worker) {
            bitmap.close();
            this.busy = false;
            return;
          }
          worker.postMessage({ bitmap, at: nowMs, session }, [bitmap]);
        })
        .catch(() => {
          this.busy = false;
        });
      return;
    }
    if (!this.landmarker) return;
    const begin = performance.now();
    const result = this.landmarker.detectForVideo(this.videoEl, nowMs);
    this.inferenceMs = performance.now() - begin;
    this.consume(result, nowMs);
  }

  private consume(result: ReturnType<HandLandmarker['detectForVideo']>, nowMs: number) {
    this.lastInput = nowMs;

    this.fpsCounter++;
    if (nowMs - this.fpsWindowStart >= 600) {
      this.status.fps = Math.round((this.fpsCounter * 1000) / (nowMs - this.fpsWindowStart));
      this.fpsCounter = 0;
      this.fpsWindowStart = nowMs;
    }

    const seen: Record<HandSide, boolean> = { left: false, right: false };
    const nowSec = nowMs / 1000;

    const lmList = result.landmarks ?? [];
    const worldList = result.worldLandmarks ?? [];
    const handednessList = result.handedness ?? [];

    for (let i = 0; i < lmList.length; i++) {
      const lm = lmList[i] as Landmark3D[];
      const wlm = (worldList[i] ?? lm) as Landmark3D[];
      const cat = handednessList[i]?.[0];
      const rawName = (cat?.categoryName ?? 'Right').toLowerCase();
      const score = cat?.score ?? 0.9;

      let side: HandSide = rawName === 'left' ? 'right' : 'left';
      if (!this.mirrored) {
        side = rawName === 'left' ? 'left' : 'right';
      }
      const dist = (s: HandSide) => {
        const prev = this.hands[s].landmarks[0];
        return prev && nowMs - this.lastSeenMs[s] < 240 ? Math.hypot(prev.x - lm[0].x, prev.y - lm[0].y) : 1;
      };
      const alt = side === 'left' ? 'right' : 'left';
      if (!seen[alt] && dist(alt) < 0.14 && dist(alt) + 0.08 < dist(side)) side = alt;
      if (seen[side]) {
        side = side === 'left' ? 'right' : 'left';
      }
      seen[side] = true;
      if (!this.hands[side].detected && this.lastSeenMs[side] > 0) {
        this.recovering[side] = nowMs;
        this.eulerFilters[side].reset(this.hands[side].targetEuler);
        this.pinchFilters[side].reset(this.hands[side].pinchAmount);
      }
      this.lastSeenMs[side] = nowMs;

      const px = (lm[0].x + lm[5].x + lm[9].x + lm[17].x) / 4;
      const py = (lm[0].y + lm[5].y + lm[9].y + lm[17].y) / 4;
      const palmSize = computeTiltInvariantPalmScale(lm);
      this.lastRawPalm[side] = { x: px, y: py, s: palmSize };

      const gain = this.workspaceGain,
        spans = this.spans;
      const normX = (this.mirrored ? this.centerOffset.x - px : px - this.centerOffset.x) * 2.0;
      const normY = (this.centerOffset.y - py) * 2.0;
      const normZ = (palmSize - this.centerOffset.palmSize) * 2.9;

      const rawTarget: Vec3 = {
        x: clamp((normX * 0.48 * gain * 0.4) / spans.x, -0.62, 0.62),
        y: clamp(0.28 + (normY * 0.36 * gain * 0.36) / spans.y, 0.035, 0.7),
        z: clamp(0.2 + (normZ * 0.36 * gain * 0.24) / spans.z, -0.1, 0.54),
      };

      const filteredPos = this.posFilters[side].filter(rawTarget, nowSec);
      const rawEuler = computePalmEuler(wlm, this.mirrored);
      const filteredEuler = this.eulerFilters[side].filter(rawEuler, nowSec);

      const amount = computePinchAmount(wlm);
      if (i === 0) this.calibration?.push([px, py, palmSize, amount]);
      const rawPinch = clamp((amount - spans.open) / (spans.closed - spans.open), 0, 1);
      if (this.recovering[side] >= 0) {
        const u = clamp((nowMs - this.recovering[side]) / 220, 0, 1);
        for (const key of ['x', 'y', 'z'] as const)
          filteredPos[key] = this.hands[side].targetPos[key] * (1 - u) + filteredPos[key] * u;
        if (u >= 1) this.recovering[side] = -1;
      }
      const filteredPinch = clamp(this.pinchFilters[side].filter(rawPinch, nowSec), 0, 1);

      const fingers = extractFingerAngles(wlm);
      const { digit, gestureName, openness } = recognizeDigitAndGesture(wlm, fingers, filteredPinch);

      this.hands[side] = {
        side,
        detected: true,
        confidence: score,
        targetPos: filteredPos,
        targetEuler: filteredEuler,
        pinchAmount: filteredPinch,
        fingers,
        digit,
        gestureName,
        landmarks: lm,
        openness,
      };
    }

    // 250 ms Grace Hold prevents abrupt tracking stalls across brief blur frames
    for (const side of ['left', 'right'] as const) {
      if (!seen[side]) {
        const elapsed = nowMs - this.lastSeenMs[side];
        if (elapsed > this.lossGraceMs) {
          this.hands[side].detected = false;
          this.hands[side].landmarks = [];
        } else {
          this.hands[side].confidence = Math.max(0.1, 1 - elapsed / this.lossGraceMs);
        }
      }
    }

    this.drawOverlay();
  }

  private drawOverlay(): void {
    const ctx = this.overlayCtx;
    if (!ctx) return;
    const w = this.overlayCanvas.width;
    const h = this.overlayCanvas.height;
    ctx.clearRect(0, 0, w, h);

    for (const side of ['left', 'right'] as const) {
      const hand = this.hands[side];
      if (!hand.detected || hand.landmarks.length < 21) continue;

      const color = side === 'left' ? '#38bdf8' : '#10b981';
      const lm = hand.landmarks;
      const toX = (nx: number) => (this.mirrored ? (1 - nx) * w : nx * w);
      const toY = (ny: number) => ny * h;

      ctx.strokeStyle = color;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(toX(lm[a].x), toY(lm[a].y));
        ctx.lineTo(toX(lm[b].x), toY(lm[b].y));
      }
      ctx.stroke();

      for (let i = 0; i < lm.length; i++) {
        const x = toX(lm[i].x);
        const y = toY(lm[i].y);
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        ctx.fillStyle = isTip ? '#f8fafc' : color;
        ctx.beginPath();
        ctx.arc(x, y, isTip ? 4.2 : 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      const wx = clamp(toX(lm[0].x) - 36, 8, w - 110);
      const wy = clamp(toY(lm[0].y) + 18, 22, h - 10);
      const tag = `${side.toUpperCase()} · ${hand.digit !== null ? `#${hand.digit}` : hand.gestureName}`;
      ctx.font = '600 12px "JetBrains Mono", monospace';
      const tw = ctx.measureText(tag).width + 14;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.fillRect(wx, wy - 14, tw, 20);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.strokeRect(wx, wy - 14, tw, 20);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(tag, wx + 7, wy);
    }
  }
}
