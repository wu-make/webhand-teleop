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
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export interface TrackerStatus {
  modelLoaded: boolean;
  cameraActive: boolean;
  loading: boolean;
  error: string | null;
  fps: number;
}

export class HandTracker {
  private landmarker: HandLandmarker | null = null;
  private videoEl: HTMLVideoElement;
  private overlayCanvas: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D | null;
  private stream: MediaStream | null = null;
  private lastVideoTime = -1;

  public mirrored = true;
  public workspaceGain = 1.0;

  private status: TrackerStatus = {
    modelLoaded: false,
    cameraActive: false,
    loading: false,
    error: null,
    fps: 0,
  };

  // Calibration center in normalized camera coordinates
  private centerOffset = { x: 0.5, y: 0.54, palmSize: 0.18 };
  private lastRawPalm: { left: { x: number; y: number; s: number } | null; right: { x: number; y: number; s: number } | null } = {
    left: null,
    right: null,
  };

  // Per-hand One-Euro adaptive filters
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
    left: this.createDefaultHand('left', { x: -0.26, y: 0.28, z: 0.14 }),
    right: this.createDefaultHand('right', { x: 0.26, y: 0.28, z: 0.14 }),
  };

  private fpsCounter = 0;
  private fpsWindowStart = performance.now();

  constructor(videoEl: HTMLVideoElement, overlayCanvas: HTMLCanvasElement) {
    this.videoEl = videoEl;
    this.overlayCanvas = overlayCanvas;
    this.overlayCtx = overlayCanvas.getContext('2d');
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
    // smoothness01 in [0..1]: 0 = ultra-responsive, 1 = very smooth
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

  public recenter(): void {
    const sample = this.lastRawPalm.right ?? this.lastRawPalm.left;
    if (sample) {
      this.centerOffset = { x: sample.x, y: sample.y, palmSize: clamp(sample.s, 0.1, 0.34) };
    } else {
      this.centerOffset = { x: 0.5, y: 0.54, palmSize: 0.18 };
    }
    this.posFilters.left.reset();
    this.posFilters.right.reset();
  }

  public async ensureModelLoaded(): Promise<boolean> {
    if (this.landmarker) return true;
    this.status.loading = true;
    this.status.error = null;

    const wasmPaths = [
      './mediapipe/wasm',
      'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm',
    ];
    const modelPaths = [
      './mediapipe/hand_landmarker.task',
      'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    ];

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
            baseOptions: {
              modelAssetPath,
              delegate,
            },
            runningMode: 'VIDEO',
            numHands: 2,
            minHandDetectionConfidence: 0.55,
            minHandPresenceConfidence: 0.55,
            minTrackingConfidence: 0.5,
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

  public async startCamera(): Promise<boolean> {
    this.status.error = null;
    if (!navigator.mediaDevices?.getUserMedia) {
      this.status.error = 'Camera API requires HTTPS or localhost.';
      return false;
    }

    this.status.loading = true;
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30, max: 60 },
          facingMode: 'user',
        },
        audio: false,
      });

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
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.videoEl.srcObject = null;
    this.status.cameraActive = false;
    this.status.fps = 0;
    this.hands.left.detected = false;
    this.hands.right.detected = false;
    if (this.overlayCtx) {
      this.overlayCtx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
    }
  }

  /**
   * Run hand detection on the latest video frame and update filtered Left/Right HandPoseState.
   */
  public update(nowMs: number): void {
    if (!this.status.cameraActive || !this.landmarker || this.videoEl.readyState < 2) {
      return;
    }
    if (this.videoEl.currentTime === this.lastVideoTime) {
      return;
    }
    this.lastVideoTime = this.videoEl.currentTime;

    const result = this.landmarker.detectForVideo(this.videoEl, nowMs);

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

      // MediaPipe reports handedness assuming a non-mirrored selfie image:
      // when mirrored on screen, MediaPipe's "Left" corresponds to user's physical Right hand.
      let side: HandSide = rawName === 'left' ? 'right' : 'left';
      if (!this.mirrored) {
        side = rawName === 'left' ? 'left' : 'right';
      }
      // If two hands are present and collide on label, assign by screen X position
      if (seen[side]) {
        side = side === 'left' ? 'right' : 'left';
      }
      seen[side] = true;

      // Palm center (average of wrist 0, index MCP 5, middle MCP 9, pinky MCP 17)
      const px = (lm[0].x + lm[5].x + lm[9].x + lm[17].x) / 4;
      const py = (lm[0].y + lm[5].y + lm[9].y + lm[17].y) / 4;
      const palmSize = Math.hypot(lm[0].x - lm[9].x, lm[0].y - lm[9].y);
      this.lastRawPalm[side] = { x: px, y: py, s: palmSize };

      const gain = this.workspaceGain;
      const normX = (this.mirrored ? this.centerOffset.x - px : px - this.centerOffset.x) * 2.0;
      const normY = (this.centerOffset.y - py) * 2.0;
      const normZ = (palmSize - this.centerOffset.palmSize) * 2.8;

      const rawTarget: Vec3 = {
        x: clamp(normX * 0.46 * gain, -0.58, 0.58),
        y: clamp(0.28 + normY * 0.36 * gain, 0.035, 0.68),
        z: clamp(0.16 + normZ * 0.34 * gain, -0.14, 0.46),
      };

      const filteredPos = this.posFilters[side].filter(rawTarget, nowSec);
      const rawEuler = computePalmEuler(wlm, this.mirrored);
      const filteredEuler = this.eulerFilters[side].filter(rawEuler, nowSec);

      const rawPinch = computePinchAmount(wlm);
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

    if (!seen.left) this.hands.left.detected = false;
    if (!seen.right) this.hands.right.detected = false;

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

      // Connections
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(toX(lm[a].x), toY(lm[a].y));
        ctx.lineTo(toX(lm[b].x), toY(lm[b].y));
      }
      ctx.stroke();

      // Keypoints
      for (let i = 0; i < lm.length; i++) {
        const x = toX(lm[i].x);
        const y = toY(lm[i].y);
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        ctx.fillStyle = isTip ? '#f8fafc' : color;
        ctx.beginPath();
        ctx.arc(x, y, isTip ? 4.2 : 2.6, 0, Math.PI * 2);
        ctx.fill();
      }

      // Label badge near wrist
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
