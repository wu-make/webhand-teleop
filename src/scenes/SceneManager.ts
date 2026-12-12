import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  ArmDOF,
  ArmTelemetry,
  ArticulatedStateTelemetry,
  ControlMode,
  FingerAngles,
  GraspPitchMode,
  HandPoseState,
  HandSide,
  ObjectTelemetry,
  SceneId,
  TelemetryFrame,
  Vec3,
} from '../types';
import { computeAdaptiveToolPitch } from '../core/kinematics';
import { RobotArm } from '../robotics/RobotArm';
import { WorkspaceObjectManager, disposeObject3D } from '../robotics/WorkspaceObjects';
import { InteractivePiano, KitchenArticulatedUnit } from '../robotics/ArticulatedFixtures';
import { TactileSfx } from '../core/sfx';
import {
  DIGIT_FINGER_PRESETS,
  DIGIT_MULTI_STROKES,
  createNeutralFingers,
} from '../core/gestureRecognition';
import { clamp, lerp } from '../core/filters';

export type CameraPreset = 'iso' | 'front' | 'top' | 'side';

export interface ArcadeHudState {
  active: boolean;
  timeLeftSec: number;
  score: number;
  prizesCollected: number;
  grade: 'S' | 'A' | 'B';
}

class TrailRibbon {
  public readonly line: THREE.Line;
  private positions: Float32Array;
  private count = 0;
  private readonly maxPoints: number;
  private geom: THREE.BufferGeometry;

  constructor(maxPoints: number, color: number) {
    this.maxPoints = maxPoints;
    this.positions = new Float32Array(maxPoints * 3);
    this.geom = new THREE.BufferGeometry();
    this.geom.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geom.setDrawRange(0, 0);
    const mat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.95,
    });
    this.line = new THREE.Line(this.geom, mat);
    this.line.frustumCulled = false;
  }

  public push(p: THREE.Vector3): void {
    if (this.count > 0) {
      const lx = this.positions[(this.count - 1) * 3];
      const ly = this.positions[(this.count - 1) * 3 + 1];
      const lz = this.positions[(this.count - 1) * 3 + 2];
      if (Math.hypot(p.x - lx, p.y - ly, p.z - lz) < 0.003) return;
    }

    if (this.count < this.maxPoints) {
      const idx = this.count * 3;
      this.positions[idx] = p.x;
      this.positions[idx + 1] = p.y;
      this.positions[idx + 2] = p.z;
      this.count++;
    } else {
      this.positions.copyWithin(0, 3);
      const idx = (this.maxPoints - 1) * 3;
      this.positions[idx] = p.x;
      this.positions[idx + 1] = p.y;
      this.positions[idx + 2] = p.z;
    }
    this.geom.attributes.position.needsUpdate = true;
    this.geom.setDrawRange(0, this.count);
  }

  public clear(): void {
    this.count = 0;
    this.geom.setDrawRange(0, 0);
  }
}

class ProceduralBeatSynth {
  private ctx: AudioContext | null = null;
  private enabled = false;
  private lastBeatIdx = -1;

  public setEnabled(on: boolean): void {
    this.enabled = on;
    if (on && !this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && on && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public tick(timeSec: number, energy01: number): number {
    const bpm = 118;
    const beatFloat = (timeSec * bpm) / 60;
    const beatIdx = Math.floor(beatFloat);
    const beatPhase = beatFloat - beatIdx;

    if (this.enabled && this.ctx && beatIdx !== this.lastBeatIdx) {
      this.lastBeatIdx = beatIdx;
      this.triggerStep(beatIdx % 4, energy01);
    }
    return Math.exp(-beatPhase * 5.0);
  }

  private triggerStep(step: number, energy: number): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.connect(gain);
    gain.connect(this.ctx.destination);

    if (step === 0 || step === 2) {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(115, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
      gain.gain.setValueAtTime(0.14 + energy * 0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.2);
    } else {
      const notes = [261.63, 329.63, 392.0, 493.88];
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[step % notes.length] * (energy > 0.6 ? 1.5 : 1), now);
      gain.gain.setValueAtTime(0.06 + energy * 0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.start(now);
      osc.stop(now + 0.16);
    }
  }
}

interface DigitBoardHandle {
  group: THREE.Group;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
}

// Ode to Joy melody indices on C4..C5 keyboard (0..7)
const PIANO_MELODY = [2, 2, 3, 4, 4, 3, 2, 1, 0, 0, 1, 2, 2, 1, 1];

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private readonly fixedExteriorCamera: THREE.PerspectiveCamera;

  private container: HTMLElement;
  private envGroup = new THREE.Group();
  private sceneGroup = new THREE.Group();
  private digitStrokeGroup = new THREE.Group();
  private arms: RobotArm[] = [];
  private objects = new WorkspaceObjectManager();
  private kitchenUnit: KitchenArticulatedUnit | null = null;
  private pianoUnit: InteractivePiano | null = null;
  private trails: TrailRibbon[] = [];
  private stageRing: THREE.Mesh | null = null;
  private stageSpotL: THREE.PointLight | null = null;
  private stageSpotR: THREE.PointLight | null = null;
  private digitBoard: DigitBoardHandle | null = null;
  private beatSynth = new ProceduralBeatSynth();

  private hemiLight!: THREE.HemisphereLight;
  private keyLight!: THREE.DirectionalLight;
  private rimLight!: THREE.DirectionalLight;
  private reticles: Record<string, THREE.Mesh> = {};
  private dropLines: Record<string, THREE.Line> = {};
  private lockHaloMesh: THREE.Mesh | null = null;
  private sfx = new TactileSfx();

  private currentSceneId: SceneId = 'kitchen-vla';
  private armDof: ArmDOF = 6;
  private graspPitchMode: GraspPitchMode = 'auto';
  private manualPitchRad = (135 * Math.PI) / 180;
  private clutchActive = false;
  private wristPipEnabled = true;
  private performanceMode = false;
  private simTime = 0;

  // Claw Arcade mini-game state
  private arcadeTimeLeft = 60;
  private arcadeScoredIds = new Set<string>();
  private arcadeScore = 0;
  private jerkAccumulator = 0;
  private jerkSamples = 0;

  // Multi-stroke Pen-Up / Pen-Down state machine
  private activeDigit = 5;
  private digitAutoCycle = true;
  private digitStrokeIndex = 0;
  private digitPointProgress = 0;
  private digitPenState: 'travel' | 'draw' | 'done' = 'travel';
  private digitCurrentRibbon: TrailRibbon | null = null;
  private digitAirWriteMode = false;
  private airWriteWasDrawing = false;

  // Mouse teleop virtual state
  public mouseArmMode: 'right' | 'left' | 'sync' = 'right';
  private mousePos: Vec3 = { x: 0.0, y: 0.28, z: 0.24 };
  private mouseGrasp = false;

  // Dedicated 320x180 offscreen WebGLRenderTarget for 48x faster dual-cam VLA RGB capture
  private readonly captureWidth = 320;
  private readonly captureHeight = 180;
  private captureRT: THREE.WebGLRenderTarget;
  private captureReadBuf: Uint8Array;
  private captureCanvas: HTMLCanvasElement;
  private captureCtx: CanvasRenderingContext2D | null;
  private captureImgData: ImageData | null = null;
  private readonly srgbLut: Uint8Array;

  private readonly tmpVec = new THREE.Vector3();

  constructor(container: HTMLElement) {
    this.container = container;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.renderer.setSize(container.clientWidth || 800, container.clientHeight || 600);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xdbe4ef);

    this.camera = new THREE.PerspectiveCamera(
      44,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 600),
      0.05,
      25
    );
    this.camera.position.set(0.0, 0.94, 1.44);

    this.fixedExteriorCamera = new THREE.PerspectiveCamera(46, 320 / 180, 0.05, 20);
    this.fixedExteriorCamera.position.set(0.0, 0.86, 1.32);
    this.fixedExteriorCamera.lookAt(0, 0.16, 0.16);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.target.set(0, 0.24, 0.12);
    this.controls.minDistance = 0.55;
    this.controls.maxDistance = 3.4;
    this.controls.maxPolarAngle = Math.PI * 0.49;

    this.captureCanvas = document.createElement('canvas');
    this.captureCanvas.width = this.captureWidth;
    this.captureCanvas.height = this.captureHeight;
    this.captureCtx = this.captureCanvas.getContext('2d');
    if (this.captureCtx) {
      this.captureImgData = this.captureCtx.createImageData(this.captureWidth, this.captureHeight);
    }
    this.captureRT = new THREE.WebGLRenderTarget(this.captureWidth, this.captureHeight, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
    });
    this.captureReadBuf = new Uint8Array(this.captureWidth * this.captureHeight * 4);
    this.srgbLut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) {
      this.srgbLut[i] = Math.min(255, Math.round(Math.pow(i / 255, 1 / 2.2) * 255));
    }

    // WebGL context loss/restore recovery for long-running stability
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.handleContextRestored, false);

    this.setupLights();
    this.scene.add(this.envGroup);
    this.scene.add(this.sceneGroup);
    this.scene.add(this.digitStrokeGroup);
    this.scene.add(this.objects.group);

    this.loadScene('kitchen-vla');
    window.addEventListener('resize', this.handleResize);
  }

  private setupLights(): void {
    this.hemiLight = new THREE.HemisphereLight(0xffffff, 0x475569, 1.05);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfffaf0, 1.95);
    this.keyLight.position.set(1.5, 2.6, 1.7);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 7.5;
    const d = 1.45;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x93c5fd, 0.65);
    this.rimLight.position.set(-1.6, 1.4, -1.4);
    this.scene.add(this.rimLight);
  }

  private buildEnvironmentForScene(id: SceneId): void {
    disposeObject3D(this.envGroup);
    this.envGroup.clear();

    if (id === 'kitchen-vla') {
      this.scene.background = new THREE.Color(0xe7e0d5);
      this.scene.fog = new THREE.FogExp2(0xe7e0d5, 0.08);
      this.hemiLight.intensity = 1.15;
      this.keyLight.color.setHex(0xfff7ed);
      this.keyLight.intensity = 1.9;
      this.rimLight.color.setHex(0xbae6fd);
      this.rimLight.intensity = 0.55;

      const counter = new THREE.Mesh(
        new THREE.BoxGeometry(2.3, 0.06, 1.45),
        new THREE.MeshStandardMaterial({ color: 0xc2915e, roughness: 0.58, metalness: 0.05 })
      );
      counter.position.set(0, -0.03, 0.12);
      counter.receiveShadow = true;
      this.envGroup.add(counter);

      const wall = new THREE.Mesh(
        new THREE.BoxGeometry(2.8, 1.35, 0.06),
        new THREE.MeshStandardMaterial({ color: 0xf5f2ec, roughness: 0.72 })
      );
      wall.position.set(0, 0.62, -0.62);
      wall.receiveShadow = true;
      this.envGroup.add(wall);

      const board = new THREE.Mesh(
        new THREE.BoxGeometry(0.46, 0.016, 0.34),
        new THREE.MeshStandardMaterial({ color: 0xa46d3d, roughness: 0.65 })
      );
      board.position.set(-0.22, 0.008, 0.24);
      board.receiveShadow = true;
      board.castShadow = true;
      this.envGroup.add(board);

      const plate = new THREE.Mesh(
        new THREE.CylinderGeometry(0.105, 0.082, 0.012, 26),
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.2 })
      );
      plate.position.set(0.05, 0.006, 0.44);
      plate.receiveShadow = true;
      this.envGroup.add(plate);
    } else if (id === 'office-vla') {
      this.scene.background = new THREE.Color(0xdbe4ee);
      this.scene.fog = new THREE.FogExp2(0xdbe4ee, 0.08);
      this.hemiLight.intensity = 1.15;
      this.keyLight.color.setHex(0xffffff);
      this.keyLight.intensity = 1.85;
      this.rimLight.color.setHex(0x93c5fd);
      this.rimLight.intensity = 0.55;

      const desk = new THREE.Mesh(
        new THREE.BoxGeometry(2.3, 0.055, 1.45),
        new THREE.MeshStandardMaterial({ color: 0xdcc7a4, roughness: 0.52, metalness: 0.04 })
      );
      desk.position.set(0, -0.0275, 0.12);
      desk.receiveShadow = true;
      this.envGroup.add(desk);

      const deskMat = new THREE.Mesh(
        new THREE.BoxGeometry(1.18, 0.005, 0.56),
        new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.92 })
      );
      deskMat.position.set(0.0, 0.0025, 0.28);
      deskMat.receiveShadow = true;
      this.envGroup.add(deskMat);

      const laptopGroup = new THREE.Group();
      laptopGroup.position.set(-0.56, 0.01, -0.1);
      laptopGroup.rotation.y = 0.42;
      const alu = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.78, roughness: 0.26 });
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.014, 0.22), alu);
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.21, 0.01), alu);
      lid.position.set(0, 0.105, -0.11);
      lid.rotation.x = -0.18;
      const screen = new THREE.Mesh(
        new THREE.PlaneGeometry(0.295, 0.185),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, emissive: 0x0ea5e9, emissiveIntensity: 0.25 })
      );
      screen.position.set(0, 0.105, -0.103);
      screen.rotation.x = -0.18;
      laptopGroup.add(base, lid, screen);
      this.envGroup.add(laptopGroup);
    } else if (id === 'factory-vla') {
      this.scene.background = new THREE.Color(0xcbd5e1);
      this.scene.fog = new THREE.FogExp2(0xcbd5e1, 0.07);
      this.hemiLight.intensity = 1.05;
      this.keyLight.color.setHex(0xf8fafc);
      this.keyLight.intensity = 1.95;
      this.rimLight.color.setHex(0x38bdf8);
      this.rimLight.intensity = 0.65;

      const bench = new THREE.Mesh(
        new THREE.BoxGeometry(2.35, 0.06, 1.48),
        new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.42, metalness: 0.55 })
      );
      bench.position.set(0, -0.03, 0.12);
      bench.receiveShadow = true;
      this.envGroup.add(bench);

      const beltBase = new THREE.Mesh(
        new THREE.BoxGeometry(0.54, 0.022, 0.92),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 })
      );
      beltBase.position.set(-0.26, 0.011, 0.24);
      beltBase.receiveShadow = true;
      this.envGroup.add(beltBase);

      const railMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.8, roughness: 0.28 });
      const railL = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.034, 0.94), railMat);
      railL.position.set(-0.54, 0.017, 0.24);
      const railR = railL.clone();
      railR.position.x = 0.02;
      const safetyStripe = new THREE.Mesh(
        new THREE.BoxGeometry(0.58, 0.006, 0.024),
        new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 })
      );
      safetyStripe.position.set(-0.26, 0.026, 0.7);
      this.envGroup.add(railL, railR, safetyStripe);

      const grid = new THREE.GridHelper(2.1, 21, 0x475569, 0x334155);
      grid.position.set(0, 0.002, 0.12);
      this.envGroup.add(grid);
    } else if (id === 'claw-arcade') {
      // Vibrant bright arcade claw machine cabinet
      this.scene.background = new THREE.Color(0x161229);
      this.scene.fog = new THREE.FogExp2(0x161229, 0.14);
      this.hemiLight.intensity = 1.15;
      this.keyLight.color.setHex(0xfff1f2);
      this.keyLight.intensity = 1.9;
      this.rimLight.color.setHex(0xf472b6);
      this.rimLight.intensity = 0.9;

      const deck = new THREE.Mesh(
        new THREE.BoxGeometry(1.5, 0.06, 1.1),
        new THREE.MeshStandardMaterial({ color: 0x261d45, roughness: 0.45, metalness: 0.2 })
      );
      deck.position.set(0, -0.03, 0.14);
      deck.receiveShadow = true;
      this.envGroup.add(deck);

      // Neon arcade cabinet corner pillars & top marquee rails
      const neonPink = new THREE.MeshStandardMaterial({
        color: 0xf472b6,
        emissive: 0xec4899,
        emissiveIntensity: 1.4,
      });
      const neonCyan = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 1.3,
      });
      for (const [px, pz] of [
        [-0.68, -0.34],
        [0.68, -0.34],
        [-0.68, 0.62],
        [0.68, 0.62],
      ]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.88, 0.03), neonPink);
        post.position.set(px, 0.44, pz);
        this.envGroup.add(post);
      }
      const topFront = new THREE.Mesh(new THREE.BoxGeometry(1.39, 0.03, 0.03), neonCyan);
      topFront.position.set(0, 0.88, 0.62);
      const topBack = topFront.clone();
      topBack.position.z = -0.34;
      this.envGroup.add(topFront, topBack);
    } else if (id === 'piano-stage') {
      // Sleek concert stage for 3D dual-arm piano
      this.scene.background = new THREE.Color(0x0d1324);
      this.scene.fog = new THREE.FogExp2(0x0d1324, 0.16);
      this.hemiLight.intensity = 1.0;
      this.keyLight.color.setHex(0xf8fafc);
      this.keyLight.intensity = 1.85;
      this.rimLight.color.setHex(0xa855f7);
      this.rimLight.intensity = 0.85;

      const stage = new THREE.Mesh(
        new THREE.BoxGeometry(2.3, 0.06, 1.4),
        new THREE.MeshStandardMaterial({ color: 0x151d33, roughness: 0.45, metalness: 0.3 })
      );
      stage.position.set(0, -0.03, 0.1);
      stage.receiveShadow = true;
      this.envGroup.add(stage);

      const grid = new THREE.GridHelper(2.0, 20, 0x334155, 0x1e293b);
      grid.position.set(0, 0.002, 0.1);
      this.envGroup.add(grid);
    } else if (id === 'dexterous-hand' || id === 'bimanual-coop') {
      this.scene.background = new THREE.Color(0x131c2e);
      this.scene.fog = new THREE.FogExp2(0x131c2e, 0.16);
      this.hemiLight.intensity = 1.0;
      this.keyLight.color.setHex(0xffffff);
      this.keyLight.intensity = 1.85;
      this.rimLight.color.setHex(0x38bdf8);
      this.rimLight.intensity = 0.75;

      const bench = new THREE.Mesh(
        new THREE.BoxGeometry(2.3, 0.06, 1.45),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55, metalness: 0.25 })
      );
      bench.position.set(0, -0.03, 0.1);
      bench.receiveShadow = true;
      this.envGroup.add(bench);

      const grid = new THREE.GridHelper(2.1, 21, 0x475569, 0x26354d);
      grid.position.set(0, 0.002, 0.1);
      this.envGroup.add(grid);
    } else {
      this.scene.background = new THREE.Color(0x0b101b);
      this.scene.fog = new THREE.FogExp2(0x0b101b, 0.2);
      this.hemiLight.intensity = 0.9;
      this.keyLight.color.setHex(0xffffff);
      this.keyLight.intensity = 1.8;
      this.rimLight.color.setHex(0x38bdf8);
      this.rimLight.intensity = 0.8;

      const bench = new THREE.Mesh(
        new THREE.BoxGeometry(2.3, 0.06, 1.4),
        new THREE.MeshStandardMaterial({ color: 0x131b2c, metalness: 0.28, roughness: 0.6 })
      );
      bench.position.set(0, -0.03, 0.08);
      bench.receiveShadow = true;
      this.envGroup.add(bench);

      const grid = new THREE.GridHelper(2.0, 20, 0x334155, 0x1e293b);
      grid.position.set(0, 0.002, 0.08);
      this.envGroup.add(grid);
    }
  }

  private createReticle(color: number, armId: string): THREE.Mesh {
    const geom = new THREE.RingGeometry(0.016, 0.026, 24);
    const mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.rotation.x = -Math.PI / 2;
    this.sceneGroup.add(mesh);

    // Vertical laser drop-line from TCP down to tabletop for instant 3D depth perception
    const lineGeom = new THREE.BufferGeometry();
    lineGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const lineMat = new THREE.LineBasicMaterial({
      color,
      transparent: true,
      opacity: 0.52,
    });
    const dropLine = new THREE.Line(lineGeom, lineMat);
    dropLine.frustumCulled = false;
    this.sceneGroup.add(dropLine);
    this.dropLines[armId] = dropLine;

    return mesh;
  }

  private createTargetLockHalo(): THREE.Mesh {
    const geom = new THREE.RingGeometry(0.056, 0.072, 32);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const halo = new THREE.Mesh(geom, mat);
    halo.rotation.x = -Math.PI / 2;
    halo.visible = false;
    this.sceneGroup.add(halo);
    return halo;
  }

  private createDigitBoard(): DigitBoardHandle {
    const group = new THREE.Group();
    group.position.set(0.32, 0.39, 0.24);

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;

    const boardMat = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    });
    const board = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.44), boardMat);
    group.add(board);

    const border = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(0.446, 0.446, 0.012)),
      new THREE.LineBasicMaterial({ color: 0x38bdf8 })
    );
    group.add(border);

    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.012, 0.016, 0.17, 14),
      new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.3 })
    );
    pillar.position.set(0, -0.305, 0);
    group.add(pillar);

    this.sceneGroup.add(group);
    return { group, canvas, ctx, texture };
  }

  private renderDigitBoardBackdrop(digit: number, airWrite: boolean): void {
    if (!this.digitBoard) return;
    const { ctx, canvas, texture } = this.digitBoard;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    ctx.fillStyle = 'rgba(11, 18, 34, 0.76)';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(56, 189, 248, 0.13)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 8; i++) {
      const p = (w / 8) * i;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, h);
      ctx.moveTo(0, p);
      ctx.lineTo(w, p);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(56, 189, 248, 0.9)';
    ctx.font = '600 22px "JetBrains Mono", monospace';
    ctx.fillText(airWrite ? 'AIR-WRITE MODE' : `TARGET NUMERAL: ${digit}`, 22, 36);

    if (!airWrite) {
      const strokes = DIGIT_MULTI_STROKES[digit] ?? [];
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.setLineDash([10, 12]);
      for (const stroke of strokes) {
        if (stroke.length < 2) continue;
        ctx.beginPath();
        stroke.forEach(([nx, ny], idx) => {
          const sx = w * 0.5 + nx * (w * 0.31);
          const sy = h * 0.5 - ny * (h * 0.34);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    texture.needsUpdate = true;
  }

  public getSceneId(): SceneId {
    return this.currentSceneId;
  }

  public getArmDof(): ArmDOF {
    return this.armDof;
  }

  public setArmDof(dof: ArmDOF): void {
    if (this.armDof === dof) return;
    this.armDof = dof;
    this.loadScene(this.currentSceneId);
  }

  public setGraspPitchMode(mode: GraspPitchMode): void {
    this.graspPitchMode = mode;
  }

  public setManualPitchDeg(deg: number): void {
    this.manualPitchRad = (clamp(deg, 90, 180) * Math.PI) / 180;
  }

  public setClutchActive(active: boolean): void {
    this.clutchActive = active;
  }

  public isClutchActive(): boolean {
    return this.clutchActive;
  }

  public setWristPipEnabled(on: boolean): void {
    this.wristPipEnabled = on;
  }

  public setPerformanceMode(fast: boolean): void {
    this.performanceMode = fast;
    this.renderer.shadowMap.enabled = !fast;
    this.keyLight.castShadow = !fast;
    this.renderer.setPixelRatio(fast ? 1.0 : Math.min(window.devicePixelRatio, 1.5));
    this.handleResize();
  }

  public isPerformanceMode(): boolean {
    return this.performanceMode;
  }

  public setSfxEnabled(on: boolean): void {
    this.sfx.enabled = on;
  }

  public isSfxEnabled(): boolean {
    return this.sfx.enabled;
  }

  public unlockAllAudio(): void {
    this.sfx.unlock();
    this.pianoUnit?.unlockAudio();
  }

  /** Domain Randomization: randomizes tabletop prop poses & lighting warmth/intensity */
  public randomizeDomain(): void {
    this.objects.randomizeLayout(0.075);
    this.kitchenUnit?.setDrawerOpen(Math.random() < 0.35 ? 0.5 : 0);
    // Subtle lighting randomization for visual policy generalization
    this.keyLight.intensity = 1.65 + Math.random() * 0.55;
    const warmShift = Math.random();
    this.keyLight.color.setHSL(0.08 + warmShift * 0.06, 0.14 + Math.random() * 0.12, 0.96);
  }

  private resolveGraspPitch(arm: RobotArm, target: Vec3, handPitchOffset = 0): number {
    if (this.graspPitchMode === 'manual') {
      return clamp(this.manualPitchRad + handPitchOffset * 0.4, 1.15, Math.PI);
    }
    return computeAdaptiveToolPitch(target, arm.config, handPitchOffset * 0.45);
  }

  public loadScene(id: SceneId): void {
    this.currentSceneId = id;
    this.simTime = 0;
    this.arcadeTimeLeft = 60;
    this.arcadeScoredIds.clear();
    this.arcadeScore = 0;
    this.jerkAccumulator = 0;
    this.jerkSamples = 0;

    this.buildEnvironmentForScene(id);
    disposeObject3D(this.sceneGroup);
    disposeObject3D(this.digitStrokeGroup);
    this.sceneGroup.clear();
    this.digitStrokeGroup.clear();
    this.objects.clear();
    this.arms = [];
    this.trails = [];
    this.reticles = {};
    this.dropLines = {};
    this.lockHaloMesh = this.createTargetLockHalo();
    this.kitchenUnit = null;
    this.pianoUnit = null;
    this.stageRing = null;
    this.stageSpotL = null;
    this.stageSpotR = null;
    this.digitBoard = null;
    this.digitCurrentRibbon = null;

    if (id === 'kitchen-vla') {
      const arm = new RobotArm({
        id: 'main',
        dof: this.armDof,
        endEffector: 'gripper',
        accentColor: 0x0ea5e9,
        config: { basePosition: { x: 0, y: 0, z: -0.28 } },
      });
      this.arms.push(arm);
      this.sceneGroup.add(arm.root);
      this.reticles.main = this.createReticle(0x0ea5e9, 'main');

      // Articulated kitchen drawer & tactile appliance power switch on back-right counter
      this.kitchenUnit = new KitchenArticulatedUnit([0.42, 0, -0.02]);
      this.sceneGroup.add(this.kitchenUnit.group);

      this.objects.addObject({
        id: 'carrot_01',
        label: 'carrot',
        shape: 'carrot',
        color: 0xf97316,
        position: [-0.22, 0.04, 0.2],
        rotationY: 0.25,
      });
      this.objects.addObject({
        id: 'tomato_01',
        label: 'tomato',
        shape: 'tomato',
        color: 0xdc2626,
        position: [-0.14, 0.04, 0.34],
      });
      this.objects.addObject({
        id: 'pepper_01',
        label: 'green_pepper',
        shape: 'pepper',
        color: 0x16a34a,
        position: [-0.32, 0.04, 0.32],
        rotationY: -0.35,
      });
      this.objects.addObject({
        id: 'mug_ceramic',
        label: 'ceramic_mug',
        shape: 'mug',
        color: 0xf8fafc,
        position: [0.05, 0.05, 0.22],
      });
      this.objects.addObject({
        id: 'spoon_steel',
        label: 'metal_spoon',
        shape: 'spoon',
        color: 0xe2e8f0,
        position: [-0.04, 0.02, 0.42],
        rotationY: 0.12,
      });

      this.objects.addTargetZone({
        id: 'ceramic_bowl',
        position: [0.28, 0, 0.3],
        width: 0.23,
        depth: 0.23,
        color: 0x10b981,
        style: 'bowl',
      });
      this.setCameraPreset('iso');
    } else if (id === 'office-vla') {
      const arm = new RobotArm({
        id: 'main',
        dof: this.armDof,
        endEffector: 'gripper',
        accentColor: 0x0284c7,
        config: { basePosition: { x: 0, y: 0, z: -0.28 } },
      });
      this.arms.push(arm);
      this.sceneGroup.add(arm.root);
      this.reticles.main = this.createReticle(0x0284c7, 'main');

      this.objects.addObject({ id: 'office_mug', label: 'coffee_mug', shape: 'mug', color: 0x1e293b, position: [-0.24, 0.05, 0.24] });
      this.objects.addObject({ id: 'wireless_mouse', label: 'wireless_mouse', shape: 'mouse', color: 0xf8fafc, position: [-0.04, 0.03, 0.38] });
      this.objects.addObject({ id: 'ballpoint_pen', label: 'blue_pen', shape: 'pen', color: 0x2563eb, position: [-0.18, 0.02, 0.44], rotationY: 0.3 });
      this.objects.addObject({ id: 'desk_notebook', label: 'notebook', shape: 'notebook', color: 0x0f766e, position: [0.06, 0.02, 0.18], rotationY: -0.15 });

      this.objects.addTargetZone({ id: 'cork_coaster', position: [0.28, 0, 0.24], width: 0.18, depth: 0.18, color: 0x10b981, style: 'coaster' });
      this.objects.addTargetZone({ id: 'organizer_tray', position: [0.28, 0, 0.44], width: 0.24, depth: 0.16, color: 0x38bdf8, style: 'tray' });
      this.setCameraPreset('iso');
    } else if (id === 'factory-vla') {
      const arm = new RobotArm({
        id: 'main',
        dof: this.armDof,
        endEffector: 'gripper',
        accentColor: 0xf59e0b,
        config: { basePosition: { x: 0, y: 0, z: -0.28 } },
      });
      this.arms.push(arm);
      this.sceneGroup.add(arm.root);
      this.reticles.main = this.createReticle(0xf59e0b, 'main');

      this.objects.addObject({ id: 'steel_gear', label: 'machined_gear', shape: 'gear', color: 0xcbd5e1, position: [-0.24, 0.04, 0.2] });
      this.objects.addObject({ id: 'brass_shaft', label: 'brass_shaft', shape: 'shaft', color: 0xd97706, position: [-0.36, 0.06, 0.34] });
      this.objects.addObject({ id: 'battery_cell', label: 'battery_module', shape: 'battery', color: 0x0284c7, position: [-0.18, 0.04, 0.4] });
      this.objects.addObject({ id: 'pcb_board', label: 'pcb_module', shape: 'pcb', color: 0x15803d, position: [-0.34, 0.03, 0.12] });

      this.objects.addTargetZone({ id: 'cnc_fixture', position: [0.29, 0, 0.26], width: 0.28, depth: 0.28, color: 0x10b981, style: 'fixture' });
      this.setCameraPreset('iso');
    } else if (id === 'dexterous-hand') {
      const arm = new RobotArm({
        id: 'main',
        dof: this.armDof,
        endEffector: 'dexterous',
        handSide: 'right',
        accentColor: 0x10b981,
        config: { basePosition: { x: 0, y: 0, z: -0.28 } },
      });
      this.arms.push(arm);
      this.sceneGroup.add(arm.root);
      this.reticles.main = this.createReticle(0x10b981, 'main');

      const stand = new THREE.Mesh(
        new THREE.CylinderGeometry(0.085, 0.095, 0.06, 26),
        new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.55, roughness: 0.35 })
      );
      stand.position.set(-0.2, 0.03, 0.24);
      stand.receiveShadow = true;
      stand.castShadow = true;
      this.sceneGroup.add(stand);

      this.objects.addObject({ id: 'dex_tomato', label: 'tomato', shape: 'tomato', color: 0xdc2626, position: [-0.2, 0.095, 0.24] });
      this.objects.addObject({ id: 'dex_mug', label: 'ceramic_mug', shape: 'mug', color: 0x38bdf8, position: [-0.02, 0.05, 0.3] });
      this.objects.addObject({ id: 'dex_gear', label: 'steel_gear', shape: 'gear', color: 0xe2e8f0, position: [-0.1, 0.03, 0.12] });
      this.objects.addTargetZone({ id: 'dex_bowl', position: [0.27, 0, 0.26], width: 0.24, depth: 0.24, color: 0x38bdf8, style: 'bowl' });
      this.setCameraPreset('front');
    } else if (id === 'bimanual-coop') {
      const leftArm = new RobotArm({ id: 'left', dof: this.armDof, endEffector: 'gripper', accentColor: 0x38bdf8, config: { basePosition: { x: -0.38, y: 0, z: -0.26 } } });
      const rightArm = new RobotArm({ id: 'right', dof: this.armDof, endEffector: 'gripper', accentColor: 0x10b981, config: { basePosition: { x: 0.38, y: 0, z: -0.26 } } });
      this.arms.push(leftArm, rightArm);
      this.sceneGroup.add(leftArm.root, rightArm.root);
      this.reticles.left = this.createReticle(0x38bdf8, 'left');
      this.reticles.right = this.createReticle(0x10b981, 'right');

      this.objects.addObject({ id: 'coop_bar', label: 'collaborative_bar', shape: 'bar', color: 0x6366f1, position: [0, 0.03, 0.24], requiresBimanual: true });
      this.objects.addObject({ id: 'left_gear', label: 'steel_gear', shape: 'gear', color: 0x38bdf8, position: [-0.44, 0.03, 0.18] });
      this.objects.addObject({ id: 'right_battery', label: 'battery_module', shape: 'battery', color: 0x10b981, position: [0.44, 0.04, 0.18] });
      this.objects.addTargetZone({ id: 'left_bin', position: [-0.46, 0, 0.38], width: 0.22, depth: 0.18, color: 0x38bdf8 });
      this.objects.addTargetZone({ id: 'right_bin', position: [0.46, 0, 0.38], width: 0.22, depth: 0.18, color: 0x10b981 });
      this.setCameraPreset('iso');
    } else if (id === 'claw-arcade') {
      const arm = new RobotArm({
        id: 'main',
        dof: this.armDof,
        endEffector: 'gripper',
        accentColor: 0xf472b6,
        config: { basePosition: { x: 0, y: 0, z: -0.26 } },
      });
      this.arms.push(arm);
      this.sceneGroup.add(arm.root);
      this.reticles.main = this.createReticle(0xf472b6, 'main');

      // 5 colorful Gachapon capsules + 1 Golden Star Trophy (+300 pts)
      const caps: Array<[string, number, [number, number, number]]> = [
        ['cap_pink', 0xec4899, [-0.28, 0.04, 0.16]],
        ['cap_cyan', 0x06b6d4, [-0.14, 0.04, 0.28]],
        ['cap_lime', 0x84cc16, [-0.34, 0.04, 0.34]],
        ['cap_violet', 0x8b5cf6, [-0.04, 0.04, 0.4]],
        ['cap_orange', 0xf97316, [-0.22, 0.04, 0.44]],
      ];
      for (const [cid, col, pos] of caps) {
        this.objects.addObject({ id: cid, label: cid, shape: 'capsule', color: col, position: pos });
      }
      this.objects.addObject({
        id: 'golden_trophy',
        label: 'golden_trophy',
        shape: 'trophy',
        color: 0xfacc15,
        position: [-0.04, 0.04, 0.18],
      });

      this.objects.addTargetZone({
        id: 'prize_chute',
        position: [0.34, 0, 0.32],
        width: 0.26,
        depth: 0.26,
        color: 0xf472b6,
        style: 'tray',
      });
      this.setCameraPreset('iso');
    } else if (id === 'piano-stage') {
      const leftArm = new RobotArm({
        id: 'left',
        dof: this.armDof,
        endEffector: 'pen',
        accentColor: 0x38bdf8,
        config: { basePosition: { x: -0.34, y: 0, z: -0.24 } },
      });
      const rightArm = new RobotArm({
        id: 'right',
        dof: this.armDof,
        endEffector: 'pen',
        accentColor: 0xf472b6,
        config: { basePosition: { x: 0.34, y: 0, z: -0.24 } },
      });
      this.arms.push(leftArm, rightArm);
      this.sceneGroup.add(leftArm.root, rightArm.root);

      this.pianoUnit = new InteractivePiano();
      this.sceneGroup.add(this.pianoUnit.group);
      this.setCameraPreset('iso');
    } else if (id === 'gesture-dance') {
      const leftArm = new RobotArm({ id: 'left', dof: this.armDof, endEffector: 'pen', accentColor: 0x38bdf8, config: { basePosition: { x: -0.36, y: 0, z: -0.22 } } });
      const rightArm = new RobotArm({ id: 'right', dof: this.armDof, endEffector: 'pen', accentColor: 0xf43f5e, config: { basePosition: { x: 0.36, y: 0, z: -0.22 } } });
      this.arms.push(leftArm, rightArm);
      this.sceneGroup.add(leftArm.root, rightArm.root);

      const trailL = new TrailRibbon(160, 0x38bdf8);
      const trailR = new TrailRibbon(160, 0xf43f5e);
      this.trails.push(trailL, trailR);
      this.sceneGroup.add(trailL.line, trailR.line);

      const ringMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x6366f1, emissiveIntensity: 1.5, roughness: 0.25 });
      this.stageRing = new THREE.Mesh(new THREE.TorusGeometry(0.48, 0.008, 12, 64), ringMat);
      this.stageRing.rotation.x = Math.PI / 2;
      this.stageRing.position.set(0, 0.008, 0.12);
      this.sceneGroup.add(this.stageRing);

      this.stageSpotL = new THREE.PointLight(0x38bdf8, 2.2, 2.8);
      this.stageSpotL.position.set(-0.58, 0.78, 0.38);
      this.stageSpotR = new THREE.PointLight(0xf43f5e, 2.2, 2.8);
      this.stageSpotR.position.set(0.58, 0.78, 0.38);
      this.sceneGroup.add(this.stageSpotL, this.stageSpotR);
      this.setCameraPreset('front');
    } else if (id === 'digit-studio') {
      const poseArm = new RobotArm({ id: 'left', dof: this.armDof, endEffector: 'dexterous', handSide: 'right', accentColor: 0x10b981, config: { basePosition: { x: -0.36, y: 0, z: -0.22 } } });
      const penArm = new RobotArm({ id: 'right', dof: this.armDof, endEffector: 'pen', accentColor: 0x38bdf8, config: { basePosition: { x: 0.34, y: 0, z: -0.24 } } });
      this.arms.push(poseArm, penArm);
      this.sceneGroup.add(poseArm.root, penArm.root);

      this.digitBoard = this.createDigitBoard();
      this.digitAutoCycle = true;
      this.triggerDigit(5, true, false);
      this.setCameraPreset('front');
    }
  }

  public resetCurrentScene(): void {
    this.objects.resetObjects();
    this.kitchenUnit?.reset();
    this.clearTrails();
    this.arcadeTimeLeft = 60;
    this.arcadeScoredIds.clear();
    this.arcadeScore = 0;
    this.jerkAccumulator = 0;
    this.jerkSamples = 0;
    if (this.currentSceneId === 'digit-studio') {
      this.triggerDigit(this.activeDigit, true);
    }
  }

  public clearTrails(): void {
    for (const tr of this.trails) tr.clear();
    this.digitStrokeGroup.clear();
    this.digitCurrentRibbon = null;
  }

  public triggerDigit(digit: number, force = false, lockManual = false): void {
    const d = clamp(Math.round(digit), 0, 9);
    if (lockManual) this.digitAutoCycle = false;
    if (!force && d === this.activeDigit && this.digitPenState !== 'done') return;

    this.activeDigit = d;
    this.digitStrokeIndex = 0;
    this.digitPointProgress = 0;
    this.digitPenState = 'travel';
    this.digitStrokeGroup.clear();
    this.digitCurrentRibbon = null;
    this.renderDigitBoardBackdrop(d, this.digitAirWriteMode);
  }

  public setDigitAirWrite(enabled: boolean): void {
    this.digitAirWriteMode = enabled;
    this.airWriteWasDrawing = false;
    this.digitStrokeGroup.clear();
    this.digitCurrentRibbon = null;
    this.renderDigitBoardBackdrop(this.activeDigit, enabled);
    if (!enabled) this.triggerDigit(this.activeDigit, true);
  }

  public unlockPianoAudio(): void {
    this.pianoUnit?.unlockAudio();
  }

  public triggerPianoKey(index: number): void {
    this.pianoUnit?.unlockAudio();
    this.pianoUnit?.triggerKey(index);
  }

  public setBeatEnabled(enabled: boolean): void {
    this.beatSynth.setEnabled(enabled);
  }

  public isBeatEnabled(): boolean {
    return this.beatSynth.isEnabled();
  }

  public setMousePointer(nx: number, ny: number, wheelDelta?: number): void {
    this.mousePos.x = clamp(nx * 0.62, -0.66, 0.66);
    this.mousePos.y = clamp(0.32 + ny * 0.36, 0.04, 0.72);
    if (wheelDelta !== undefined) {
      this.mousePos.z = clamp(this.mousePos.z + wheelDelta * 0.00055, -0.08, 0.58);
    }
  }

  public setMouseDepthZ(z: number): void {
    this.mousePos.z = clamp(z, -0.08, 0.58);
  }

  public getMouseDepthZ(): number {
    return this.mousePos.z;
  }

  public setMouseGrasp(active: boolean): void {
    this.mouseGrasp = active;
  }

  public setCameraPreset(preset: CameraPreset): void {
    if (preset === 'iso') {
      this.camera.position.set(0.0, 0.94, 1.46);
      this.controls.target.set(0, 0.22, 0.14);
    } else if (preset === 'front') {
      this.camera.position.set(0.0, 0.56, 1.52);
      this.controls.target.set(0, 0.3, 0.1);
    } else if (preset === 'top') {
      this.camera.position.set(0.0, 1.58, 0.32);
      this.controls.target.set(0, 0.08, 0.16);
    } else {
      this.camera.position.set(1.44, 0.72, 0.42);
      this.controls.target.set(0, 0.22, 0.16);
    }
    this.controls.update();
  }

  private getPrimaryHand(hands: Record<HandSide, HandPoseState>): HandPoseState | null {
    if (hands.right.detected) return hands.right;
    if (hands.left.detected) return hands.left;
    return null;
  }

  /**
   * Applies a recorded TelemetryFrame directly to the 3D arms & props during Episode Replay.
   */
  public applyReplayFrame(frame: TelemetryFrame): void {
    for (let i = 0; i < frame.arms.length && i < this.arms.length; i++) {
      const a = frame.arms[i];
      this.arms[i].applyReplayState(a.jointPositions, a.gripperState, a.handJoints);
    }
    for (const oData of frame.objects) {
      const obj = this.objects.objects.find((o) => o.id === oData.id);
      if (obj) {
        obj.mesh.position.set(oData.position.x, oData.position.y, oData.position.z);
        obj.mesh.quaternion.set(
          oData.quaternion.x,
          oData.quaternion.y,
          oData.quaternion.z,
          oData.quaternion.w
        );
      }
    }
    if (frame.articulated && this.kitchenUnit) {
      this.kitchenUnit.setDrawerOpen(frame.articulated.drawerOpen);
    }
    this.controls.update();
    this.renderMainAndPip();
  }

  public update(
    dt: number,
    mode: ControlMode,
    hands: Record<HandSide, HandPoseState>
  ): { activeDigit: number | null; beatPulse: number; playedNote: string | null } {
    const safeDt = Math.max(1e-4, Math.min(0.05, dt));
    this.simTime += safeDt;

    let beatPulse = 0;
    let playedNote: string | null = null;
    let reportedDigit: number | null =
      this.currentSceneId === 'digit-studio' ? this.activeDigit : null;

    // When Clutch is active in webcam/mouse mode, hold arm poses steady so user can reposition hand
    if (!this.clutchActive || mode === 'demo') {
      if (
        this.currentSceneId === 'kitchen-vla' ||
        this.currentSceneId === 'office-vla' ||
        this.currentSceneId === 'factory-vla' ||
        this.currentSceneId === 'claw-arcade'
      ) {
        this.updateTabletopVlaScene(mode, hands);
      } else if (this.currentSceneId === 'dexterous-hand') {
        this.updateDexterousScene(mode, hands);
      } else if (this.currentSceneId === 'bimanual-coop') {
        this.updateBimanualScene(mode, hands);
      } else if (this.currentSceneId === 'piano-stage') {
        this.updatePianoScene(mode, hands);
      } else if (this.currentSceneId === 'gesture-dance') {
        beatPulse = this.updateDanceScene(mode, hands);
      } else if (this.currentSceneId === 'digit-studio') {
        reportedDigit = this.updateDigitScene(safeDt, mode, hands);
      }
    }

    for (const arm of this.arms) {
      arm.update(safeDt);
    }

    const objEvents = this.objects.update(this.arms, safeDt);
    const kitchenEvents = this.kitchenUnit?.update(this.arms, safeDt);
    if (this.pianoUnit) {
      playedNote = this.pianoUnit.update(this.arms, safeDt);
    }

    // Play crisp tactile SFX when user is actively teleoperating (skip noisy demo loop spam)
    if (mode !== 'demo') {
      if (objEvents.grasped) this.sfx.playGrasp();
      if (objEvents.released) this.sfx.playRelease();
      if (objEvents.newlyPlacedInZone) this.sfx.playSuccess();
      if (kitchenEvents?.buttonToggled) this.sfx.playSwitch();
    }

    // Update target-lock halo ring on tabletop
    if (this.lockHaloMesh) {
      if (objEvents.lockTargetPos) {
        this.lockHaloMesh.visible = true;
        this.lockHaloMesh.position.set(objEvents.lockTargetPos.x, 0.008, objEvents.lockTargetPos.z);
        const pulse = 1 + Math.sin(this.simTime * 10) * 0.1;
        this.lockHaloMesh.scale.set(pulse, pulse, 1);
      } else {
        this.lockHaloMesh.visible = false;
      }
    }

    // Claw Arcade timer, scoring & smoothness tracker
    if (this.currentSceneId === 'claw-arcade') {
      if (this.arcadeTimeLeft > 0) {
        this.arcadeTimeLeft = Math.max(0, this.arcadeTimeLeft - safeDt);
      }
      for (const obj of this.objects.objects) {
        if (obj.inTargetZone && !this.arcadeScoredIds.has(obj.id)) {
          this.arcadeScoredIds.add(obj.id);
          this.arcadeScore += obj.shape === 'trophy' ? 300 : 100;
        }
      }
      const mainArm = this.arms[0];
      if (mainArm) {
        const velMag = mainArm.getTelemetry().jointVelocities.reduce((s, v) => s + Math.abs(v), 0);
        this.jerkAccumulator += velMag;
        this.jerkSamples++;
      }
    }

    // Update ground reticle & vertical laser drop-line (turns emerald on target lock!)
    for (const arm of this.arms) {
      const reticle = this.reticles[arm.id];
      const dropLine = this.dropLines[arm.id];
      if (reticle || dropLine) {
        arm.getTcpWorldPosition(this.tmpVec);
        const locked = objEvents.lockedArmIds.has(arm.id);
        if (reticle) {
          reticle.position.set(this.tmpVec.x, 0.006, this.tmpVec.z);
          (reticle.material as THREE.MeshBasicMaterial).color.setHex(locked ? 0x10b981 : 0x38bdf8);
        }
        if (dropLine) {
          const posAttr = dropLine.geometry.getAttribute('position') as THREE.BufferAttribute;
          posAttr.setXYZ(0, this.tmpVec.x, this.tmpVec.y, this.tmpVec.z);
          posAttr.setXYZ(1, this.tmpVec.x, 0.006, this.tmpVec.z);
          posAttr.needsUpdate = true;
          (dropLine.material as THREE.LineBasicMaterial).color.setHex(locked ? 0x10b981 : 0x38bdf8);
        }
      }
    }

    this.controls.update();
    this.renderMainAndPip();

    return { activeDigit: reportedDigit, beatPulse, playedNote };
  }

  private updateTabletopVlaScene(mode: ControlMode, hands: Record<HandSide, HandPoseState>): void {
    const arm = this.arms[0];
    if (!arm) return;

    if (mode === 'webcam') {
      const h = this.getPrimaryHand(hands);
      if (h) {
        const target: Vec3 = {
          x: clamp(h.targetPos.x * 1.12, -0.62, 0.62),
          y: clamp(h.targetPos.y, 0.038, 0.72),
          z: clamp(h.targetPos.z + 0.08, -0.06, 0.56),
        };
        const pitch = this.resolveGraspPitch(arm, target, h.targetEuler.x);
        arm.setTargetPose(target, pitch, h.targetEuler.z, h.targetEuler.y * 0.3);
        arm.setGripperCommand(h.pinchAmount);
      }
    } else if (mode === 'mouse') {
      const target: Vec3 = {
        x: this.mousePos.x,
        y: Math.max(0.038, this.mousePos.y),
        z: this.mousePos.z,
      };
      arm.setTargetPose(target, this.resolveGraspPitch(arm, target, 0), 0, 0);
      arm.setGripperCommand(this.mouseGrasp ? 0.96 : 0.06);
    } else {
      const cycle = this.simTime % 8.4;
      const obj =
        this.currentSceneId === 'claw-arcade'
          ? this.objects.objects.find((o) => o.shape === 'trophy') ?? this.objects.objects[0]
          : this.objects.objects[0];
      const zone = this.objects.zones[0];
      const pickX = obj ? obj.initialPos.x : -0.22;
      const pickY = obj ? Math.max(0.042, obj.halfHeight + 0.014) : 0.05;
      const pickZ = obj ? obj.initialPos.z : 0.22;
      const dropX = zone ? zone.center.x : 0.29;
      const dropZ = zone ? zone.center.z : 0.26;

      let tx = pickX;
      let ty = 0.28;
      let tz = pickZ;
      let grip = 0.06;

      if (cycle < 1.3) {
        const u = cycle / 1.3;
        tx = lerp(0.0, pickX, u);
        ty = lerp(0.36, 0.24, u);
        tz = lerp(0.22, pickZ, u);
      } else if (cycle < 2.2) {
        ty = lerp(0.24, pickY, (cycle - 1.3) / 0.9);
        grip = 0.08;
      } else if (cycle < 2.9) {
        ty = pickY;
        grip = 0.96;
      } else if (cycle < 4.7) {
        const u = (cycle - 2.9) / 1.8;
        tx = lerp(pickX, dropX, u);
        tz = lerp(pickZ, dropZ, u);
        ty = pickY + Math.sin(u * Math.PI) * 0.25 + u * 0.07;
        grip = 0.96;
      } else if (cycle < 5.6) {
        tx = dropX;
        tz = dropZ;
        ty = lerp(0.15, 0.08, (cycle - 4.7) / 0.9);
        grip = 0.96;
      } else if (cycle < 6.3) {
        tx = dropX;
        tz = dropZ;
        ty = 0.16;
      } else {
        const u = (cycle - 6.3) / 2.1;
        tx = lerp(dropX, 0.0, u);
        ty = lerp(0.26, 0.36, u);
        tz = lerp(dropZ, 0.22, u);
        if (cycle > 8.25) {
          this.objects.resetObjects();
          this.arcadeScoredIds.clear();
        }
      }

      const target = { x: tx, y: ty, z: tz };
      arm.setTargetPose(target, this.resolveGraspPitch(arm, target, 0), 0, 0);
      arm.setGripperCommand(grip);
    }
  }

  private updatePianoScene(mode: ControlMode, hands: Record<HandSide, HandPoseState>): void {
    const leftArm = this.arms[0];
    const rightArm = this.arms[1];
    if (!leftArm || !rightArm || !this.pianoUnit) return;

    if (mode === 'webcam') {
      if (hands.left.detected) {
        const hl = hands.left;
        leftArm.setTargetPose(
          {
            x: clamp(hl.targetPos.x - 0.16, -0.45, 0.06),
            y: clamp(hl.targetPos.y * 0.65, 0.085, 0.42),
            z: clamp(0.24 + (hl.targetPos.z - 0.16) * 0.3, 0.16, 0.34),
          },
          Math.PI - 0.18,
          0,
          0
        );
        leftArm.setPenGlow(hl.targetPos.y < 0.22, 0x38bdf8);
      }
      if (hands.right.detected) {
        const hr = hands.right;
        rightArm.setTargetPose(
          {
            x: clamp(hr.targetPos.x + 0.16, -0.06, 0.45),
            y: clamp(hr.targetPos.y * 0.65, 0.085, 0.42),
            z: clamp(0.24 + (hr.targetPos.z - 0.16) * 0.3, 0.16, 0.34),
          },
          Math.PI - 0.18,
          0,
          0
        );
        rightArm.setPenGlow(hr.targetPos.y < 0.22, 0xf472b6);
      }
    } else if (mode === 'mouse') {
      const strikeY = this.mouseGrasp ? 0.095 : clamp(this.mousePos.y * 0.7, 0.15, 0.38);
      if (this.mousePos.x < 0) {
        leftArm.setTargetPose({ x: clamp(this.mousePos.x, -0.44, 0.05), y: strikeY, z: 0.25 }, Math.PI - 0.16, 0, 0);
        rightArm.setTargetPose({ x: 0.28, y: 0.28, z: 0.22 }, Math.PI - 0.2, 0, 0);
      } else {
        rightArm.setTargetPose({ x: clamp(this.mousePos.x, -0.05, 0.44), y: strikeY, z: 0.25 }, Math.PI - 0.16, 0, 0);
        leftArm.setTargetPose({ x: -0.28, y: 0.28, z: 0.22 }, Math.PI - 0.2, 0, 0);
      }
    } else {
      // Auto Demo: dual-arm Ode to Joy duet across the 8 keys!
      const stepTime = 0.55;
      const stepIdx = Math.floor(this.simTime / stepTime) % PIANO_MELODY.length;
      const phase = (this.simTime % stepTime) / stepTime;
      const keyIdx = PIANO_MELODY[stepIdx];
      const kp = this.pianoUnit.getKeyWorldPosition(keyIdx);
      const strikeY = phase < 0.45 ? lerp(0.26, 0.092, phase / 0.45) : lerp(0.092, 0.26, (phase - 0.45) / 0.55);

      if (keyIdx <= 3) {
        leftArm.setTargetPose({ x: kp.x, y: strikeY, z: kp.z }, Math.PI - 0.16, 0, 0);
        leftArm.setPenGlow(phase > 0.3 && phase < 0.6, 0x38bdf8);
        rightArm.setTargetPose({ x: 0.24, y: 0.28 + Math.sin(this.simTime * 3) * 0.02, z: 0.23 }, Math.PI - 0.2, 0, 0);
        rightArm.setPenGlow(false);
      } else {
        rightArm.setTargetPose({ x: kp.x, y: strikeY, z: kp.z }, Math.PI - 0.16, 0, 0);
        rightArm.setPenGlow(phase > 0.3 && phase < 0.6, 0xf472b6);
        leftArm.setTargetPose({ x: -0.24, y: 0.28 + Math.sin(this.simTime * 3) * 0.02, z: 0.23 }, Math.PI - 0.2, 0, 0);
        leftArm.setPenGlow(false);
      }
    }
  }

  private updateDexterousScene(mode: ControlMode, hands: Record<HandSide, HandPoseState>): void {
    const arm = this.arms[0];
    if (!arm) return;

    if (mode === 'webcam') {
      const h = this.getPrimaryHand(hands);
      if (h) {
        const target = {
          x: clamp(h.targetPos.x * 1.1, -0.6, 0.6),
          y: clamp(h.targetPos.y, 0.08, 0.7),
          z: clamp(h.targetPos.z + 0.08, -0.05, 0.54),
        };
        arm.setTargetPose(target, this.resolveGraspPitch(arm, target, h.targetEuler.x - 0.35), h.targetEuler.z, h.targetEuler.y * 0.3);
        arm.setFingerAngles(h.fingers);
        arm.setGripperCommand(1 - h.openness);
      }
    } else if (mode === 'mouse') {
      const target = { x: this.mousePos.x, y: Math.max(0.08, this.mousePos.y), z: this.mousePos.z };
      arm.setTargetPose(target, this.resolveGraspPitch(arm, target, -0.35), 0, 0);
      const curl = this.mouseGrasp ? 0.88 : 0.12;
      arm.setFingerAngles(createNeutralFingers(curl));
      arm.setGripperCommand(curl);
    } else {
      const cycle = this.simTime % 9.0;
      let tx = -0.2;
      let ty = 0.34;
      let tz = 0.24;
      let fingers: FingerAngles = createNeutralFingers(0.12);

      if (cycle < 2.2) {
        tx = -0.2 + Math.sin(cycle * 1.4) * 0.05;
        const w = (phase: number) => 0.45 + 0.42 * Math.sin(cycle * 4.5 + phase);
        fingers = {
          thumbOpposition: 0.35,
          thumbMcp: w(0),
          thumbIp: w(0.4),
          index: [w(0.5), w(0.7), w(0.8)],
          middle: [w(1.1), w(1.3), w(1.4)],
          ring: [w(1.7), w(1.9), w(2.0)],
          pinky: [w(2.3), w(2.5), w(2.6)],
          splay: 0.65,
        };
      } else if (cycle < 3.4) {
        ty = lerp(0.34, 0.13, (cycle - 2.2) / 1.2);
      } else if (cycle < 4.2) {
        ty = 0.13;
        fingers = createNeutralFingers(0.88);
      } else if (cycle < 6.4) {
        const u = (cycle - 4.2) / 2.2;
        tx = lerp(-0.2, 0.27, u);
        tz = lerp(0.24, 0.26, u);
        ty = 0.13 + Math.sin(u * Math.PI) * 0.24;
        fingers = createNeutralFingers(0.88);
      } else if (cycle < 7.4) {
        tx = 0.27;
        tz = 0.26;
        ty = 0.16;
        fingers = createNeutralFingers(0.1);
      } else {
        const u = (cycle - 7.4) / 1.6;
        tx = lerp(0.27, -0.2, u);
        ty = lerp(0.24, 0.34, u);
        if (cycle > 8.85) this.objects.resetObjects();
      }
      const target = { x: tx, y: ty, z: tz };
      arm.setTargetPose(target, this.resolveGraspPitch(arm, target, -0.35), 0, 0);
      arm.setFingerAngles(fingers);
      arm.setGripperCommand(arm.getGripperClosure());
    }
  }

  private updateBimanualScene(mode: ControlMode, hands: Record<HandSide, HandPoseState>): void {
    const leftArm = this.arms[0];
    const rightArm = this.arms[1];
    if (!leftArm || !rightArm) return;

    if (mode === 'webcam') {
      if (hands.left.detected) {
        const hl = hands.left;
        const target = { x: clamp(hl.targetPos.x - 0.16, -0.72, 0.14), y: clamp(hl.targetPos.y, 0.04, 0.7), z: clamp(hl.targetPos.z + 0.08, -0.04, 0.56) };
        leftArm.setTargetPose(target, this.resolveGraspPitch(leftArm, target, hl.targetEuler.x), hl.targetEuler.z, 0);
        leftArm.setGripperCommand(hl.pinchAmount);
      }
      if (hands.right.detected) {
        const hr = hands.right;
        const target = { x: clamp(hr.targetPos.x + 0.16, -0.14, 0.72), y: clamp(hr.targetPos.y, 0.04, 0.7), z: clamp(hr.targetPos.z + 0.08, -0.04, 0.56) };
        rightArm.setTargetPose(target, this.resolveGraspPitch(rightArm, target, hr.targetEuler.x), hr.targetEuler.z, 0);
        rightArm.setGripperCommand(hr.pinchAmount);
      }
    } else if (mode === 'mouse') {
      if (this.mouseArmMode === 'sync') {
        const lt = { x: clamp(this.mousePos.x - 0.16, -0.7, 0.06), y: Math.max(0.04, this.mousePos.y), z: this.mousePos.z };
        const rt = { x: clamp(this.mousePos.x + 0.16, -0.06, 0.7), y: Math.max(0.04, this.mousePos.y), z: this.mousePos.z };
        leftArm.setTargetPose(lt, this.resolveGraspPitch(leftArm, lt), 0, 0);
        rightArm.setTargetPose(rt, this.resolveGraspPitch(rightArm, rt), 0, 0);
        leftArm.setGripperCommand(this.mouseGrasp ? 0.96 : 0.06);
        rightArm.setGripperCommand(this.mouseGrasp ? 0.96 : 0.06);
      } else if (this.mouseArmMode === 'left') {
        const lt = { x: clamp(this.mousePos.x - 0.16, -0.72, 0.12), y: Math.max(0.04, this.mousePos.y), z: this.mousePos.z };
        leftArm.setTargetPose(lt, this.resolveGraspPitch(leftArm, lt), 0, 0);
        leftArm.setGripperCommand(this.mouseGrasp ? 0.96 : 0.06);
      } else {
        const rt = { x: clamp(this.mousePos.x + 0.16, -0.12, 0.72), y: Math.max(0.04, this.mousePos.y), z: this.mousePos.z };
        rightArm.setTargetPose(rt, this.resolveGraspPitch(rightArm, rt), 0, 0);
        rightArm.setGripperCommand(this.mouseGrasp ? 0.96 : 0.06);
      }
    } else {
      const cycle = this.simTime % 8.0;
      let lx = -0.16;
      let rx = 0.16;
      let ly = 0.26;
      let ry = 0.26;
      const z = 0.24;
      let grip = 0.06;

      if (cycle < 1.5) {
        const u = cycle / 1.5;
        ly = lerp(0.3, 0.042, u);
        ry = lerp(0.3, 0.042, u);
      } else if (cycle < 2.2) {
        ly = 0.042;
        ry = 0.042;
        grip = 0.96;
      } else if (cycle < 5.6) {
        const u = (cycle - 2.2) / 3.4;
        const lift = 0.042 + Math.sin(Math.min(1, u * 1.4) * Math.PI * 0.5) * 0.28;
        const sway = Math.sin(u * Math.PI * 2) * 0.1;
        const tilt = Math.sin(u * Math.PI * 2) * 0.055;
        lx = -0.16 + sway;
        rx = 0.16 + sway;
        ly = lift + tilt;
        ry = lift - tilt;
        grip = 0.96;
      } else if (cycle < 6.8) {
        const u = (cycle - 5.6) / 1.2;
        ly = lerp(0.24, 0.044, u);
        ry = lerp(0.24, 0.044, u);
        grip = 0.96;
      } else {
        ly = 0.26;
        ry = 0.26;
        if (cycle > 7.85) this.objects.resetObjects();
      }
      const lt = { x: lx, y: ly, z };
      const rt = { x: rx, y: ry, z };
      leftArm.setTargetPose(lt, this.resolveGraspPitch(leftArm, lt), 0, 0);
      rightArm.setTargetPose(rt, this.resolveGraspPitch(rightArm, rt), 0, 0);
      leftArm.setGripperCommand(grip);
      rightArm.setGripperCommand(grip);
    }
  }

  private updateDanceScene(mode: ControlMode, hands: Record<HandSide, HandPoseState>): number {
    const leftArm = this.arms[0];
    const rightArm = this.arms[1];
    if (!leftArm || !rightArm) return 0;

    let energy = 0.65;
    if (mode === 'webcam') {
      const hl = hands.left;
      const hr = hands.right;
      const wave = Math.sin(this.simTime * 5.2) * 0.045;
      if (hl.detected) {
        energy = Math.max(energy, hl.openness);
        leftArm.setTargetPose(
          { x: clamp(hl.targetPos.x - 0.16, -0.7, 0.14), y: clamp(hl.targetPos.y + 0.08 + wave * hl.openness, 0.12, 0.76), z: clamp(hl.targetPos.z + 0.08, -0.02, 0.5) },
          Math.PI * 0.52 + hl.targetEuler.x * 0.5,
          hl.targetEuler.z * 1.4,
          0
        );
        leftArm.setPenGlow(true, hl.openness > 0.5 ? 0x38bdf8 : 0xa855f7);
      }
      if (hr.detected) {
        energy = Math.max(energy, hr.openness);
        rightArm.setTargetPose(
          { x: clamp(hr.targetPos.x + 0.16, -0.14, 0.7), y: clamp(hr.targetPos.y + 0.08 - wave * hr.openness, 0.12, 0.76), z: clamp(hr.targetPos.z + 0.08, -0.02, 0.5) },
          Math.PI * 0.52 + hr.targetEuler.x * 0.5,
          hr.targetEuler.z * 1.4,
          0
        );
        rightArm.setPenGlow(true, hr.openness > 0.5 ? 0xf43f5e : 0xf59e0b);
      }
      if (!hl.detected && !hr.detected) this.applyDanceChoreography(leftArm, rightArm, this.simTime * 0.65);
    } else if (mode === 'mouse') {
      const mx = this.mousePos.x;
      const my = Math.max(0.16, this.mousePos.y + 0.08);
      const mz = this.mousePos.z;
      leftArm.setTargetPose({ x: clamp(-mx - 0.2, -0.68, 0.06), y: my, z: mz }, Math.PI * 0.55, mx * 1.5, 0);
      rightArm.setTargetPose({ x: clamp(mx + 0.2, -0.06, 0.68), y: my, z: mz }, Math.PI * 0.55, -mx * 1.5, 0);
      leftArm.setPenGlow(true);
      rightArm.setPenGlow(true);
    } else {
      this.applyDanceChoreography(leftArm, rightArm, this.simTime);
    }

    const pulse = this.beatSynth.tick(this.simTime, energy);
    if (this.stageRing) {
      const s = 1 + pulse * 0.08;
      this.stageRing.scale.set(s, s, 1);
      (this.stageRing.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.0 + pulse * 1.8;
    }
    if (this.stageSpotL && this.stageSpotR) {
      this.stageSpotL.intensity = 1.6 + pulse * 1.8;
      this.stageSpotR.intensity = 1.6 + pulse * 1.8;
    }
    if (this.trails[0] && this.trails[1]) {
      this.trails[0].push(leftArm.getTcpWorldPosition(this.tmpVec));
      this.trails[1].push(rightArm.getTcpWorldPosition(this.tmpVec));
    }
    return pulse;
  }

  private applyDanceChoreography(leftArm: RobotArm, rightArm: RobotArm, t: number): void {
    const lx = -0.34 + Math.sin(t * 2.1) * 0.24;
    const ly = 0.44 + Math.sin(t * 4.2) * 0.17;
    const lz = 0.22 + Math.cos(t * 2.1) * 0.14;
    const rx = 0.34 - Math.sin(t * 2.1 + 0.4) * 0.24;
    const ry = 0.44 + Math.sin(t * 4.2 + Math.PI * 0.5) * 0.17;
    const rz = 0.22 + Math.cos(t * 2.1 + 0.4) * 0.14;

    leftArm.setTargetPose({ x: lx, y: ly, z: lz }, Math.PI * 0.5 + Math.sin(t * 2.1) * 0.35, Math.sin(t * 3), 0);
    rightArm.setTargetPose({ x: rx, y: ry, z: rz }, Math.PI * 0.5 - Math.sin(t * 2.1) * 0.35, -Math.sin(t * 3), 0);
    leftArm.setPenGlow(true);
    rightArm.setPenGlow(true);
  }

  private updateDigitScene(
    dt: number,
    mode: ControlMode,
    hands: Record<HandSide, HandPoseState>
  ): number {
    const poseArm = this.arms[0];
    const penArm = this.arms[1];
    if (!poseArm || !penArm) return this.activeDigit;

    const primary = this.getPrimaryHand(hands);
    let displayFingers: FingerAngles = DIGIT_FINGER_PRESETS[this.activeDigit] ?? DIGIT_FINGER_PRESETS[5];
    let poseTarget: Vec3 = {
      x: -0.36 + Math.sin(this.simTime * 1.2) * 0.02,
      y: 0.36 + Math.cos(this.simTime * 1.6) * 0.015,
      z: 0.18,
    };

    if (mode === 'webcam' && primary) {
      displayFingers = primary.fingers;
      poseTarget = {
        x: clamp(-0.36 + primary.targetPos.x * 0.24, -0.54, -0.16),
        y: clamp(primary.targetPos.y + 0.08, 0.22, 0.58),
        z: 0.18,
      };
      if (primary.digit !== null && primary.digit !== this.activeDigit && !this.digitAirWriteMode) {
        this.triggerDigit(primary.digit, true);
      }
    } else if (mode === 'demo') {
      if (this.digitAutoCycle) {
        const autoDigit = Math.floor(this.simTime / 4.2) % 10;
        if (autoDigit !== this.activeDigit) this.triggerDigit(autoDigit, true, false);
      }
      displayFingers = DIGIT_FINGER_PRESETS[this.activeDigit];
    }

    poseArm.setTargetPose(poseTarget, 0.22, 0, 0);
    poseArm.setFingerAngles(displayFingers);

    const boardCx = 0.32;
    const boardCy = 0.39;
    const boardZDraw = 0.232;
    const boardZLift = 0.155;
    const scaleX = 0.136;
    const scaleY = 0.149;

    if (this.digitAirWriteMode && (mode === 'webcam' || mode === 'mouse')) {
      const srcPos = mode === 'webcam' && primary ? primary.targetPos : this.mousePos;
      const px = clamp(boardCx + srcPos.x * 0.42, 0.13, 0.51);
      const py = clamp(boardCy + (srcPos.y - 0.3) * 0.65, 0.2, 0.58);
      const drawing = mode === 'webcam' ? (primary ? primary.pinchAmount < 0.62 : false) : this.mouseGrasp;

      penArm.setTargetPose({ x: px, y: py, z: drawing ? boardZDraw : boardZLift }, Math.PI * 0.5, 0, 0);
      penArm.setPenGlow(drawing, 0x38bdf8);

      if (drawing) {
        if (!this.airWriteWasDrawing || !this.digitCurrentRibbon) {
          this.digitCurrentRibbon = new TrailRibbon(220, 0x38bdf8);
          this.digitStrokeGroup.add(this.digitCurrentRibbon.line);
        }
        this.digitCurrentRibbon.push(penArm.getTcpWorldPosition(this.tmpVec));
      }
      this.airWriteWasDrawing = drawing;
      return this.activeDigit;
    }

    const strokes = DIGIT_MULTI_STROKES[this.activeDigit] ?? DIGIT_MULTI_STROKES[5];
    if (this.digitStrokeIndex >= strokes.length) {
      this.digitPenState = 'done';
      penArm.setTargetPose({ x: boardCx + 0.14, y: boardCy - 0.12, z: boardZLift }, Math.PI * 0.5, 0, 0);
      penArm.setPenGlow(false);
      return this.activeDigit;
    }

    const stroke = strokes[this.digitStrokeIndex];
    const startPt = stroke[0];
    const startWorld = { x: boardCx + startPt[0] * scaleX, y: boardCy + startPt[1] * scaleY, z: boardZDraw };

    if (this.digitPenState === 'travel') {
      const tcp = penArm.getTcpWorldPosition(this.tmpVec);
      const xyErr = Math.hypot(tcp.x - startWorld.x, tcp.y - startWorld.y);
      const zGoal = xyErr > 0.03 ? boardZLift : boardZDraw;
      penArm.setTargetPose({ x: startWorld.x, y: startWorld.y, z: zGoal }, Math.PI * 0.5, 0, 0);
      penArm.setPenGlow(false);

      if (xyErr < 0.018 && Math.abs(tcp.z - boardZDraw) < 0.02) {
        this.digitPenState = 'draw';
        this.digitPointProgress = 0;
        this.digitCurrentRibbon = new TrailRibbon(140, 0x38bdf8);
        this.digitStrokeGroup.add(this.digitCurrentRibbon.line);
        this.digitCurrentRibbon.push(new THREE.Vector3(startWorld.x, startWorld.y, boardZDraw + 0.012));
      }
    } else if (this.digitPenState === 'draw') {
      const segCount = Math.max(1, stroke.length - 1);
      this.digitPointProgress = Math.min(segCount, this.digitPointProgress + dt * 26);

      const segIdx = Math.min(segCount - 1, Math.floor(this.digitPointProgress));
      const localT = this.digitPointProgress - segIdx;
      const p0 = stroke[segIdx];
      const p1 = stroke[segIdx + 1];

      const gx = boardCx + lerp(p0[0], p1[0], localT) * scaleX;
      const gy = boardCy + lerp(p0[1], p1[1], localT) * scaleY;

      penArm.setTargetPose({ x: gx, y: gy, z: boardZDraw }, Math.PI * 0.5, 0, 0);
      penArm.setPenGlow(true, 0x38bdf8);
      this.digitCurrentRibbon?.push(new THREE.Vector3(gx, gy, boardZDraw + 0.012));

      if (this.digitPointProgress >= segCount) {
        this.digitStrokeIndex++;
        this.digitPenState = this.digitStrokeIndex < strokes.length ? 'travel' : 'done';
        this.digitCurrentRibbon = null;
      }
    }

    return this.activeDigit;
  }

  public getArmTelemetries(): ArmTelemetry[] {
    return this.arms.map((a) => a.getTelemetry());
  }

  public getObjectTelemetries(): ObjectTelemetry[] {
    return this.objects.getTelemetry();
  }

  public getArticulatedState(): ArticulatedStateTelemetry | undefined {
    return this.kitchenUnit?.getState();
  }

  public getTaskRewardAndSuccess(): { reward: number; taskSuccess: boolean } {
    const base = this.objects.getTaskRewardAndSuccess();
    if (this.kitchenUnit) {
      const st = this.kitchenUnit.getState();
      const bonus = (st.drawerOpen > 0.5 ? 0.25 : 0) + (st.buttonPressed ? 0.25 : 0);
      const r = Number(Math.min(1, base.reward + bonus).toFixed(3));
      return { reward: r, taskSuccess: base.taskSuccess || (st.drawerOpen > 0.6 && st.buttonPressed) };
    }
    return base;
  }

  public getArcadeState(): ArcadeHudState {
    const avgVel = this.jerkSamples > 0 ? this.jerkAccumulator / this.jerkSamples : 0;
    const grade: 'S' | 'A' | 'B' =
      this.arcadeScore >= 300 && avgVel < 5.5 ? 'S' : this.arcadeScore >= 100 ? 'A' : 'B';
    return {
      active: this.currentSceneId === 'claw-arcade',
      timeLeftSec: Math.ceil(this.arcadeTimeLeft),
      score: this.arcadeScore,
      prizesCollected: this.arcadeScoredIds.size,
      grade,
    };
  }

  /**
   * Renders the main 3D viewport + zero-copy GPU-native Wrist Eye-in-Hand Camera PiP
   * using WebGL setScissor/setViewport (zero GPU->CPU readback stall!).
   */
  private renderMainAndPip(): void {
    const fullW = this.container.clientWidth || 800;
    const fullH = Math.max(1, this.container.clientHeight || 600);

    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, fullW, fullH);
    this.renderer.render(this.scene, this.camera);

    const primaryArm = this.arms[0];
    if (this.wristPipEnabled && primaryArm && fullW > 360 && fullH > 220) {
      const pipW = 224;
      const pipH = 126;
      const pipX = 14;
      const pipY = 14; // WebGL bottom-left origin matches CSS bottom: 14px!

      this.renderer.setScissorTest(true);
      this.renderer.setViewport(pipX, pipY, pipW, pipH);
      this.renderer.setScissor(pipX, pipY, pipW, pipH);
      this.renderer.clearDepth();
      this.renderer.render(this.scene, primaryArm.wristCamera);
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, fullW, fullH);
    }
  }

  /**
   * 48x faster RGB observation capture: renders camera directly into a compact 320x180
   * WebGLRenderTarget (57.6K pixels instead of 2.8M full-screen pixels) without touching
   * the main display framebuffer.
   */
  private renderCameraToJpeg(cam: THREE.Camera): Uint8Array | null {
    if (!this.captureCtx || !this.captureImgData) return null;
    const w = this.captureWidth;
    const h = this.captureHeight;

    const prevRT = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(this.captureRT);
    this.renderer.render(this.scene, cam);
    this.renderer.readRenderTargetPixels(this.captureRT, 0, 0, w, h, this.captureReadBuf);
    this.renderer.setRenderTarget(prevRT);

    // Flip vertically (WebGL bottom-up -> Canvas top-down) and apply fast sRGB LUT
    const dst = this.captureImgData.data;
    const src = this.captureReadBuf;
    const lut = this.srgbLut;
    const rowStride = w * 4;
    for (let y = 0; y < h; y++) {
      const srcRow = (h - 1 - y) * rowStride;
      const dstRow = y * rowStride;
      for (let x = 0; x < rowStride; x += 4) {
        dst[dstRow + x] = lut[src[srcRow + x]];
        dst[dstRow + x + 1] = lut[src[srcRow + x + 1]];
        dst[dstRow + x + 2] = lut[src[srcRow + x + 2]];
        dst[dstRow + x + 3] = 255;
      }
    }

    this.captureCtx.putImageData(this.captureImgData, 0, 0);
    const dataUrl = this.captureCanvas.toDataURL('image/jpeg', 0.78);
    const base64 = dataUrl.split(',')[1];
    if (!base64) return null;
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  public captureDualRgbObservations(): {
    exterior: Uint8Array | null;
    wrist: Uint8Array | null;
  } {
    const exterior = this.renderCameraToJpeg(this.fixedExteriorCamera);
    const primaryArm = this.arms[0];
    const wrist = primaryArm ? this.renderCameraToJpeg(primaryArm.wristCamera) : null;
    return { exterior, wrist };
  }

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
  };

  private handleContextRestored = (): void => {
    this.loadScene(this.currentSceneId);
  };

  private handleResize = (): void => {
    const w = this.container.clientWidth || 800;
    const h = Math.max(1, this.container.clientHeight || 600);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  public dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.handleContextRestored);
    disposeObject3D(this.envGroup);
    disposeObject3D(this.sceneGroup);
    disposeObject3D(this.digitStrokeGroup);
    this.objects.clear();
    this.captureRT.dispose();
    this.controls.dispose();
    this.renderer.dispose();
  }
}
