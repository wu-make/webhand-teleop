import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type {
  ArmTelemetry,
  ControlMode,
  FingerAngles,
  HandPoseState,
  HandSide,
  ObjectTelemetry,
  SceneId,
  Vec3,
} from '../types';
import { RobotArm } from '../robotics/RobotArm';
import { WorkspaceObjectManager } from '../robotics/WorkspaceObjects';
import {
  DIGIT_FINGER_PRESETS,
  DIGIT_STROKES,
  createNeutralFingers,
} from '../core/gestureRecognition';
import { clamp, lerp } from '../core/filters';

export type CameraPreset = 'iso' | 'front' | 'top' | 'side';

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
      opacity: 0.92,
    });
    this.line = new THREE.Line(this.geom, mat);
    this.line.frustumCulled = false;
  }

  public push(p: THREE.Vector3): void {
    if (this.count > 0) {
      const lx = this.positions[(this.count - 1) * 3];
      const ly = this.positions[(this.count - 1) * 3 + 1];
      const lz = this.positions[(this.count - 1) * 3 + 2];
      if (Math.hypot(p.x - lx, p.y - ly, p.z - lz) < 0.004) return;
    }

    if (this.count < this.maxPoints) {
      const idx = this.count * 3;
      this.positions[idx] = p.x;
      this.positions[idx + 1] = p.y;
      this.positions[idx + 2] = p.z;
      this.count++;
    } else {
      // Shift left by 3 floats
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
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
      // Warm soft kick
      osc.type = 'sine';
      osc.frequency.setValueAtTime(115, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
      gain.gain.setValueAtTime(0.14 + energy * 0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.2);
    } else {
      // Crisp synth pluck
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

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private container: HTMLElement;
  private sceneGroup = new THREE.Group();
  private arms: RobotArm[] = [];
  private objects = new WorkspaceObjectManager();
  private trails: TrailRibbon[] = [];
  private stageRing: THREE.Mesh | null = null;
  private stageSpotL: THREE.PointLight | null = null;
  private stageSpotR: THREE.PointLight | null = null;
  private holoBoardGroup: THREE.Group | null = null;
  private beatSynth = new ProceduralBeatSynth();

  // Target reticle indicators
  private reticles: Record<string, THREE.Mesh> = {};

  private currentSceneId: SceneId = 'gripper-pick';
  private simTime = 0;

  // Digit studio state
  private activeDigit = 5;
  private digitTraceProgress = 0;
  private digitAirWriteMode = false;
  private digitStrokeTrail: TrailRibbon | null = null;

  // Mouse teleop virtual state
  public mouseArmMode: 'right' | 'left' | 'sync' = 'right';
  private mousePos: Vec3 = { x: 0.0, y: 0.28, z: 0.18 };
  private mouseGrasp = false;

  // Offscreen canvas for lightweight RGB observation capture
  private captureCanvas: HTMLCanvasElement;
  private captureCtx: CanvasRenderingContext2D | null;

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
    this.renderer.toneMappingExposure = 1.12;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b101b);
    this.scene.fog = new THREE.FogExp2(0x0b101b, 0.24);

    this.camera = new THREE.PerspectiveCamera(
      44,
      (container.clientWidth || 800) / Math.max(1, container.clientHeight || 600),
      0.05,
      25
    );
    this.camera.position.set(0.0, 0.92, 1.38);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.target.set(0, 0.26, 0.05);
    this.controls.minDistance = 0.55;
    this.controls.maxDistance = 3.2;
    this.controls.maxPolarAngle = Math.PI * 0.49;

    this.captureCanvas = document.createElement('canvas');
    this.captureCanvas.width = 320;
    this.captureCanvas.height = 180;
    this.captureCtx = this.captureCanvas.getContext('2d');

    this.setupStudioEnvironment();
    this.scene.add(this.sceneGroup);
    this.scene.add(this.objects.group);

    this.loadScene('gripper-pick');
    window.addEventListener('resize', this.handleResize);
  }

  private setupStudioEnvironment(): void {
    // Balanced studio 3-point lighting
    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 0.9);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.85);
    keyLight.position.set(1.4, 2.4, 1.6);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 7.0;
    const d = 1.35;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.75);
    rimLight.position.set(-1.6, 1.3, -1.4);
    this.scene.add(rimLight);

    // Sleek laboratory optical workbench surface
    const benchMat = new THREE.MeshStandardMaterial({
      color: 0x131b2c,
      metalness: 0.28,
      roughness: 0.62,
    });
    const bench = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.06, 1.35), benchMat);
    bench.position.set(0, -0.03, 0.02);
    bench.receiveShadow = true;
    this.scene.add(bench);

    // Subtle rim bevel around workbench
    const edgeMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.6,
      roughness: 0.35,
    });
    const edgeFrame = new THREE.Mesh(new THREE.BoxGeometry(2.24, 0.04, 1.39), edgeMat);
    edgeFrame.position.set(0, -0.045, 0.02);
    this.scene.add(edgeFrame);

    // Fine metric calibration grid (10 cm major, 5 cm minor)
    const grid = new THREE.GridHelper(2.0, 20, 0x334155, 0x1e293b);
    grid.position.set(0, 0.001, 0.02);
    this.scene.add(grid);

    // Floor below workbench for depth
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 14),
      new THREE.MeshStandardMaterial({ color: 0x070b14, roughness: 0.9 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.45;
    this.scene.add(floor);
  }

  private createReticle(color: number): THREE.Mesh {
    const geom = new THREE.RingGeometry(0.016, 0.024, 24);
    const mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.65,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.rotation.x = -Math.PI / 2;
    this.sceneGroup.add(mesh);
    return mesh;
  }

  public getSceneId(): SceneId {
    return this.currentSceneId;
  }

  public loadScene(id: SceneId): void {
    this.currentSceneId = id;
    this.simTime = 0;

    // Clear previous scene entities
    this.sceneGroup.clear();
    this.objects.clear();
    this.arms = [];
    this.trails = [];
    this.reticles = {};
    this.stageRing = null;
    this.stageSpotL = null;
    this.stageSpotR = null;
    this.holoBoardGroup = null;
    this.digitStrokeTrail = null;

    if (id === 'gripper-pick') {
      const arm = new RobotArm({
        id: 'main',
        endEffector: 'gripper',
        accentColor: 0x38bdf8,
        config: { basePosition: { x: 0, y: 0, z: -0.24 } },
      });
      this.arms.push(arm);
      this.sceneGroup.add(arm.root);
      this.reticles.main = this.createReticle(0x38bdf8);

      // Graspable cubes & cylinder + green target tray
      this.objects.addObject({
        id: 'cube_red',
        label: 'red_cube',
        shape: 'cube',
        color: 0xef4444,
        position: [-0.24, 0.04, 0.16],
        size: 0.064,
      });
      this.objects.addObject({
        id: 'cube_blue',
        label: 'blue_cube',
        shape: 'cube',
        color: 0x3b82f6,
        position: [-0.1, 0.04, 0.24],
        size: 0.064,
      });
      this.objects.addObject({
        id: 'cube_amber',
        label: 'amber_cube',
        shape: 'cube',
        color: 0xf59e0b,
        position: [-0.22, 0.04, 0.3],
        size: 0.064,
      });
      this.objects.addObject({
        id: 'cyl_violet',
        label: 'violet_cylinder',
        shape: 'cylinder',
        color: 0xa855f7,
        position: [0.02, 0.05, 0.16],
        size: 0.06,
      });
      this.objects.addTargetZone({
        id: 'target_tray',
        position: [0.28, 0, 0.2],
        width: 0.28,
        depth: 0.26,
        color: 0x10b981,
      });
      this.setCameraPreset('iso');
    } else if (id === 'dexterous-hand') {
      const arm = new RobotArm({
        id: 'main',
        endEffector: 'dexterous',
        handSide: 'right',
        accentColor: 0x10b981,
        config: { basePosition: { x: 0, y: 0, z: -0.26 } },
      });
      this.arms.push(arm);
      this.sceneGroup.add(arm.root);
      this.reticles.main = this.createReticle(0x10b981);

      // Elevated inspection pedestal + tactile objects
      const stand = new THREE.Mesh(
        new THREE.CylinderGeometry(0.085, 0.095, 0.06, 28),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.6, roughness: 0.35 })
      );
      stand.position.set(-0.18, 0.03, 0.22);
      stand.receiveShadow = true;
      stand.castShadow = true;
      this.sceneGroup.add(stand);

      this.objects.addObject({
        id: 'sphere_coral',
        label: 'tactile_sphere',
        shape: 'sphere',
        color: 0xf43f5e,
        position: [-0.18, 0.1, 0.22],
        size: 0.072,
      });
      this.objects.addObject({
        id: 'bottle_teal',
        label: 'lab_cylinder',
        shape: 'cylinder',
        color: 0x14b8a6,
        position: [0.0, 0.06, 0.24],
        size: 0.066,
      });
      this.objects.addObject({
        id: 'cube_gold',
        label: 'gold_block',
        shape: 'cube',
        color: 0xeab308,
        position: [-0.08, 0.04, 0.1],
        size: 0.062,
      });
      this.objects.addTargetZone({
        id: 'dex_zone',
        position: [0.26, 0, 0.22],
        width: 0.26,
        depth: 0.24,
        color: 0x38bdf8,
      });
      this.setCameraPreset('front');
    } else if (id === 'bimanual-coop') {
      const leftArm = new RobotArm({
        id: 'left',
        endEffector: 'gripper',
        accentColor: 0x38bdf8,
        config: { basePosition: { x: -0.36, y: 0, z: -0.24 } },
      });
      const rightArm = new RobotArm({
        id: 'right',
        endEffector: 'gripper',
        accentColor: 0x10b981,
        config: { basePosition: { x: 0.36, y: 0, z: -0.24 } },
      });
      this.arms.push(leftArm, rightArm);
      this.sceneGroup.add(leftArm.root, rightArm.root);
      this.reticles.left = this.createReticle(0x38bdf8);
      this.reticles.right = this.createReticle(0x10b981);

      // Collaborative bimanual payload bar in center + side cubes
      this.objects.addObject({
        id: 'coop_bar',
        label: 'collaborative_bar',
        shape: 'bar',
        color: 0x6366f1,
        position: [0, 0.03, 0.2],
        requiresBimanual: true,
      });
      this.objects.addObject({
        id: 'left_cube',
        label: 'cyan_cube',
        shape: 'cube',
        color: 0x06b6d4,
        position: [-0.42, 0.04, 0.14],
        size: 0.06,
      });
      this.objects.addObject({
        id: 'right_cube',
        label: 'emerald_cube',
        shape: 'cube',
        color: 0x10b981,
        position: [0.42, 0.04, 0.14],
        size: 0.06,
      });

      this.objects.addTargetZone({
        id: 'left_bin',
        position: [-0.46, 0, 0.34],
        width: 0.22,
        depth: 0.18,
        color: 0x38bdf8,
      });
      this.objects.addTargetZone({
        id: 'right_bin',
        position: [0.46, 0, 0.34],
        width: 0.22,
        depth: 0.18,
        color: 0x10b981,
      });
      this.setCameraPreset('iso');
    } else if (id === 'gesture-dance') {
      const leftArm = new RobotArm({
        id: 'left',
        endEffector: 'pen',
        accentColor: 0x38bdf8,
        config: { basePosition: { x: -0.34, y: 0, z: -0.18 } },
      });
      const rightArm = new RobotArm({
        id: 'right',
        endEffector: 'pen',
        accentColor: 0xf43f5e,
        config: { basePosition: { x: 0.34, y: 0, z: -0.18 } },
      });
      this.arms.push(leftArm, rightArm);
      this.sceneGroup.add(leftArm.root, rightArm.root);

      const trailL = new TrailRibbon(160, 0x38bdf8);
      const trailR = new TrailRibbon(160, 0xf43f5e);
      this.trails.push(trailL, trailR);
      this.sceneGroup.add(trailL.line, trailR.line);

      // Glowing stage equalizer floor ring + colored stage spotlights
      const ringMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x6366f1,
        emissiveIntensity: 1.5,
        roughness: 0.25,
      });
      this.stageRing = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.008, 12, 64), ringMat);
      this.stageRing.rotation.x = Math.PI / 2;
      this.stageRing.position.set(0, 0.008, 0.08);
      this.sceneGroup.add(this.stageRing);

      this.stageSpotL = new THREE.PointLight(0x38bdf8, 2.2, 2.6);
      this.stageSpotL.position.set(-0.55, 0.75, 0.35);
      this.stageSpotR = new THREE.PointLight(0xf43f5e, 2.2, 2.6);
      this.stageSpotR.position.set(0.55, 0.75, 0.35);
      this.sceneGroup.add(this.stageSpotL, this.stageSpotR);
      this.setCameraPreset('front');
    } else if (id === 'digit-studio') {
      // Left arm: 5-finger Dexterous Hand posing digits 0-9 facing viewer
      const poseArm = new RobotArm({
        id: 'left',
        endEffector: 'dexterous',
        handSide: 'right',
        accentColor: 0x10b981,
        config: { basePosition: { x: -0.34, y: 0, z: -0.18 } },
      });
      // Right arm: Glowing Pen Arm tracing the digit on a glass holo-board
      const penArm = new RobotArm({
        id: 'right',
        endEffector: 'pen',
        accentColor: 0x38bdf8,
        config: { basePosition: { x: 0.34, y: 0, z: -0.18 } },
      });
      this.arms.push(poseArm, penArm);
      this.sceneGroup.add(poseArm.root, penArm.root);

      // Sleek translucent holo-drawing glass board on right side
      this.holoBoardGroup = new THREE.Group();
      this.holoBoardGroup.position.set(0.32, 0.38, 0.22);

      const glassMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        transparent: true,
        opacity: 0.42,
        metalness: 0.1,
        roughness: 0.2,
      });
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.008), glassMat);
      this.holoBoardGroup.add(board);

      const frameMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.7,
      });
      const border = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(0.425, 0.425, 0.012)),
        new THREE.LineBasicMaterial({ color: 0x38bdf8 })
      );
      this.holoBoardGroup.add(border);

      const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.016, 0.17, 14), frameMat);
      pillar.position.set(0, -0.295, 0);
      this.holoBoardGroup.add(pillar);
      this.sceneGroup.add(this.holoBoardGroup);

      this.digitStrokeTrail = new TrailRibbon(240, 0x38bdf8);
      this.trails.push(this.digitStrokeTrail);
      this.sceneGroup.add(this.digitStrokeTrail.line);
      this.triggerDigit(5);
      this.setCameraPreset('front');
    }
  }

  public resetCurrentScene(): void {
    this.objects.resetObjects();
    this.clearTrails();
    if (this.currentSceneId === 'digit-studio') {
      this.digitTraceProgress = 0;
    }
  }

  public clearTrails(): void {
    for (const tr of this.trails) tr.clear();
  }

  public triggerDigit(digit: number): void {
    const d = clamp(Math.round(digit), 0, 9);
    if (d !== this.activeDigit || this.digitTraceProgress >= 1) {
      this.activeDigit = d;
      this.digitTraceProgress = 0;
      this.digitStrokeTrail?.clear();
    }
  }

  public setDigitAirWrite(enabled: boolean): void {
    this.digitAirWriteMode = enabled;
    this.digitStrokeTrail?.clear();
  }

  public setBeatEnabled(enabled: boolean): void {
    this.beatSynth.setEnabled(enabled);
  }

  public isBeatEnabled(): boolean {
    return this.beatSynth.isEnabled();
  }

  public setMousePointer(nx: number, ny: number, wheelDelta?: number): void {
    this.mousePos.x = clamp(nx * 0.55, -0.58, 0.58);
    this.mousePos.y = clamp(0.32 + ny * 0.35, 0.05, 0.66);
    if (wheelDelta !== undefined) {
      this.mousePos.z = clamp(this.mousePos.z + wheelDelta * 0.0005, -0.1, 0.44);
    }
  }

  public setMouseGrasp(active: boolean): void {
    this.mouseGrasp = active;
  }

  public setCameraPreset(preset: CameraPreset): void {
    if (preset === 'iso') {
      this.camera.position.set(0.0, 0.9, 1.38);
      this.controls.target.set(0, 0.25, 0.06);
    } else if (preset === 'front') {
      this.camera.position.set(0.0, 0.56, 1.46);
      this.controls.target.set(0, 0.3, 0.05);
    } else if (preset === 'top') {
      this.camera.position.set(0.0, 1.52, 0.28);
      this.controls.target.set(0, 0.08, 0.1);
    } else {
      this.camera.position.set(1.38, 0.68, 0.35);
      this.controls.target.set(0, 0.24, 0.08);
    }
    this.controls.update();
  }

  private getPrimaryHand(hands: Record<HandSide, HandPoseState>): HandPoseState | null {
    if (hands.right.detected) return hands.right;
    if (hands.left.detected) return hands.left;
    return null;
  }

  public update(
    dt: number,
    mode: ControlMode,
    hands: Record<HandSide, HandPoseState>
  ): { activeDigit: number | null; beatPulse: number } {
    const safeDt = Math.max(1e-4, Math.min(0.05, dt));
    this.simTime += safeDt;

    let beatPulse = 0;
    let reportedDigit: number | null = this.currentSceneId === 'digit-studio' ? this.activeDigit : null;

    if (this.currentSceneId === 'gripper-pick') {
      this.updateGripperPick(mode, hands);
    } else if (this.currentSceneId === 'dexterous-hand') {
      this.updateDexterousScene(mode, hands);
    } else if (this.currentSceneId === 'bimanual-coop') {
      this.updateBimanualScene(mode, hands);
    } else if (this.currentSceneId === 'gesture-dance') {
      beatPulse = this.updateDanceScene(mode, hands);
    } else if (this.currentSceneId === 'digit-studio') {
      reportedDigit = this.updateDigitScene(safeDt, mode, hands);
    }

    for (const arm of this.arms) {
      arm.update(safeDt);
    }

    this.objects.update(this.arms, safeDt);

    // Update target ground projection reticles
    for (const arm of this.arms) {
      const reticle = this.reticles[arm.id];
      if (reticle) {
        arm.getTcpWorldPosition(this.tmpVec);
        reticle.position.set(this.tmpVec.x, 0.004, this.tmpVec.z);
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    return { activeDigit: reportedDigit, beatPulse };
  }

  private updateGripperPick(mode: ControlMode, hands: Record<HandSide, HandPoseState>): void {
    const arm = this.arms[0];
    if (!arm) return;

    if (mode === 'webcam') {
      const h = this.getPrimaryHand(hands);
      if (h) {
        arm.setTargetPose(
          { x: h.targetPos.x, y: Math.max(0.045, h.targetPos.y), z: h.targetPos.z },
          Math.PI - 0.12 + h.targetEuler.x * 0.25,
          h.targetEuler.z,
          0
        );
        arm.setGripperCommand(h.pinchAmount);
      }
    } else if (mode === 'mouse') {
      arm.setTargetPose(
        { x: this.mousePos.x, y: Math.max(0.045, this.mousePos.y), z: this.mousePos.z },
        Math.PI - 0.1,
        0,
        0
      );
      arm.setGripperCommand(this.mouseGrasp ? 0.95 : 0.08);
    } else {
      // Smooth autonomous pick-and-place demonstration cycle
      const cycle = this.simTime % 8.0;
      const obj = this.objects.objects[0];
      const pickX = obj ? obj.initialPos.x : -0.24;
      const pickZ = obj ? obj.initialPos.z : 0.16;
      const dropX = 0.28;
      const dropZ = 0.2;

      let tx = pickX;
      let ty = 0.26;
      let tz = pickZ;
      let grip = 0.05;

      if (cycle < 1.3) {
        const u = cycle / 1.3;
        tx = lerp(0.0, pickX, u);
        ty = lerp(0.32, 0.22, u);
        tz = lerp(0.18, pickZ, u);
        grip = 0.05;
      } else if (cycle < 2.2) {
        const u = (cycle - 1.3) / 0.9;
        ty = lerp(0.22, 0.052, u);
        grip = 0.08;
      } else if (cycle < 2.8) {
        ty = 0.052;
        grip = 0.95;
      } else if (cycle < 4.4) {
        const u = (cycle - 2.8) / 1.6;
        tx = lerp(pickX, dropX, u);
        tz = lerp(pickZ, dropZ, u);
        ty = 0.052 + Math.sin(u * Math.PI) * 0.24 + u * 0.06;
        grip = 0.95;
      } else if (cycle < 5.3) {
        const u = (cycle - 4.4) / 0.9;
        tx = dropX;
        tz = dropZ;
        ty = lerp(0.12, 0.075, u);
        grip = 0.95;
      } else if (cycle < 6.0) {
        tx = dropX;
        tz = dropZ;
        ty = 0.14;
        grip = 0.05;
      } else {
        const u = (cycle - 6.0) / 2.0;
        tx = lerp(dropX, 0.0, u);
        ty = lerp(0.24, 0.32, u);
        tz = lerp(dropZ, 0.18, u);
        grip = 0.05;
        if (cycle > 7.85) this.objects.resetObjects();
      }
      arm.setTargetPose({ x: tx, y: ty, z: tz }, Math.PI - 0.08, 0, 0);
      arm.setGripperCommand(grip);
    }
  }

  private updateDexterousScene(mode: ControlMode, hands: Record<HandSide, HandPoseState>): void {
    const arm = this.arms[0];
    if (!arm) return;

    if (mode === 'webcam') {
      const h = this.getPrimaryHand(hands);
      if (h) {
        arm.setTargetPose(
          { x: h.targetPos.x, y: Math.max(0.08, h.targetPos.y), z: h.targetPos.z },
          Math.PI * 0.72 + h.targetEuler.x * 0.35,
          h.targetEuler.z,
          h.targetEuler.y * 0.3
        );
        arm.setFingerAngles(h.fingers);
        arm.setGripperCommand(1 - h.openness);
      }
    } else if (mode === 'mouse') {
      arm.setTargetPose(
        { x: this.mousePos.x, y: Math.max(0.08, this.mousePos.y), z: this.mousePos.z },
        Math.PI * 0.74,
        0,
        0
      );
      const curl = this.mouseGrasp ? 0.88 : 0.12;
      arm.setFingerAngles(createNeutralFingers(curl));
      arm.setGripperCommand(curl);
    } else {
      // Auto Demo: articulate individual fingers -> wrap-grasp red sphere -> transport to zone
      const cycle = this.simTime % 9.0;
      let tx = -0.18;
      let ty = 0.32;
      let tz = 0.22;
      let fingers: FingerAngles = createNeutralFingers(0.12);

      if (cycle < 2.2) {
        // Expressive finger wave showcase
        tx = -0.18 + Math.sin(cycle * 1.4) * 0.05;
        ty = 0.34;
        tz = 0.22;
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
        const u = (cycle - 2.2) / 1.2;
        ty = lerp(0.34, 0.13, u);
        fingers = createNeutralFingers(0.14);
      } else if (cycle < 4.2) {
        ty = 0.13;
        fingers = createNeutralFingers(0.86);
      } else if (cycle < 6.4) {
        const u = (cycle - 4.2) / 2.2;
        tx = lerp(-0.18, 0.26, u);
        ty = 0.13 + Math.sin(u * Math.PI) * 0.22;
        fingers = createNeutralFingers(0.86);
      } else if (cycle < 7.4) {
        tx = 0.26;
        ty = 0.15;
        fingers = createNeutralFingers(0.1);
      } else {
        const u = (cycle - 7.4) / 1.6;
        tx = lerp(0.26, -0.18, u);
        ty = lerp(0.24, 0.34, u);
        fingers = createNeutralFingers(0.12);
        if (cycle > 8.85) this.objects.resetObjects();
      }
      arm.setTargetPose({ x: tx, y: ty, z: tz }, Math.PI * 0.76, 0, 0);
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
        leftArm.setTargetPose(
          {
            x: clamp(hl.targetPos.x - 0.14, -0.68, 0.12),
            y: Math.max(0.045, hl.targetPos.y),
            z: hl.targetPos.z,
          },
          Math.PI - 0.1,
          hl.targetEuler.z,
          0
        );
        leftArm.setGripperCommand(hl.pinchAmount);
      }
      if (hands.right.detected) {
        const hr = hands.right;
        rightArm.setTargetPose(
          {
            x: clamp(hr.targetPos.x + 0.14, -0.12, 0.68),
            y: Math.max(0.045, hr.targetPos.y),
            z: hr.targetPos.z,
          },
          Math.PI - 0.1,
          hr.targetEuler.z,
          0
        );
        rightArm.setGripperCommand(hr.pinchAmount);
      }
    } else if (mode === 'mouse') {
      if (this.mouseArmMode === 'sync') {
        leftArm.setTargetPose(
          {
            x: clamp(this.mousePos.x - 0.16, -0.66, 0.05),
            y: Math.max(0.045, this.mousePos.y),
            z: this.mousePos.z,
          },
          Math.PI - 0.1,
          0,
          0
        );
        rightArm.setTargetPose(
          {
            x: clamp(this.mousePos.x + 0.16, -0.05, 0.66),
            y: Math.max(0.045, this.mousePos.y),
            z: this.mousePos.z,
          },
          Math.PI - 0.1,
          0,
          0
        );
        leftArm.setGripperCommand(this.mouseGrasp ? 0.95 : 0.08);
        rightArm.setGripperCommand(this.mouseGrasp ? 0.95 : 0.08);
      } else if (this.mouseArmMode === 'left') {
        leftArm.setTargetPose(
          {
            x: clamp(this.mousePos.x - 0.15, -0.68, 0.1),
            y: Math.max(0.045, this.mousePos.y),
            z: this.mousePos.z,
          },
          Math.PI - 0.1,
          0,
          0
        );
        leftArm.setGripperCommand(this.mouseGrasp ? 0.95 : 0.08);
      } else {
        rightArm.setTargetPose(
          {
            x: clamp(this.mousePos.x + 0.15, -0.1, 0.68),
            y: Math.max(0.045, this.mousePos.y),
            z: this.mousePos.z,
          },
          Math.PI - 0.1,
          0,
          0
        );
        rightArm.setGripperCommand(this.mouseGrasp ? 0.95 : 0.08);
      }
    } else {
      // Auto Demo: Both arms approach ends of the collaborative bar, grasp simultaneously, lift & tilt
      const cycle = this.simTime % 8.0;
      let lx = -0.16;
      let rx = 0.16;
      let ly = 0.24;
      let ry = 0.24;
      const z = 0.2;
      let grip = 0.06;

      if (cycle < 1.5) {
        const u = cycle / 1.5;
        ly = lerp(0.28, 0.04, u);
        ry = lerp(0.28, 0.04, u);
        grip = 0.06;
      } else if (cycle < 2.2) {
        ly = 0.04;
        ry = 0.04;
        grip = 0.96;
      } else if (cycle < 5.6) {
        const u = (cycle - 2.2) / 3.4;
        const lift = 0.04 + Math.sin(Math.min(1, u * 1.4) * Math.PI * 0.5) * 0.26;
        const sway = Math.sin(u * Math.PI * 2) * 0.09;
        const tilt = Math.sin(u * Math.PI * 2) * 0.05;
        lx = -0.16 + sway;
        rx = 0.16 + sway;
        ly = lift + tilt;
        ry = lift - tilt;
        grip = 0.96;
      } else if (cycle < 6.8) {
        const u = (cycle - 5.6) / 1.2;
        ly = lerp(0.24, 0.042, u);
        ry = lerp(0.24, 0.042, u);
        grip = 0.96;
      } else {
        ly = 0.24;
        ry = 0.24;
        grip = 0.06;
        if (cycle > 7.85) this.objects.resetObjects();
      }

      leftArm.setTargetPose({ x: lx, y: ly, z }, Math.PI - 0.08, 0, 0);
      rightArm.setTargetPose({ x: rx, y: ry, z }, Math.PI - 0.08, 0, 0);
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
      const wave = Math.sin(this.simTime * 5.2) * 0.04;

      if (hl.detected) {
        energy = Math.max(energy, hl.openness);
        leftArm.setTargetPose(
          {
            x: clamp(hl.targetPos.x - 0.14, -0.68, 0.12),
            y: clamp(hl.targetPos.y + 0.08 + wave * hl.openness, 0.12, 0.72),
            z: clamp(hl.targetPos.z + 0.04, -0.05, 0.42),
          },
          Math.PI * 0.52 + hl.targetEuler.x * 0.5,
          hl.targetEuler.z * 1.4,
          0
        );
        leftArm.setPenGlow(true, hl.openness > 0.5 ? 0x38bdf8 : 0xa855f7);
      }
      if (hr.detected) {
        energy = Math.max(energy, hr.openness);
        rightArm.setTargetPose(
          {
            x: clamp(hr.targetPos.x + 0.14, -0.12, 0.68),
            y: clamp(hr.targetPos.y + 0.08 - wave * hr.openness, 0.12, 0.72),
            z: clamp(hr.targetPos.z + 0.04, -0.05, 0.42),
          },
          Math.PI * 0.52 + hr.targetEuler.x * 0.5,
          hr.targetEuler.z * 1.4,
          0
        );
        rightArm.setPenGlow(true, hr.openness > 0.5 ? 0xf43f5e : 0xf59e0b);
      }
      if (!hl.detected && !hr.detected) {
        this.applyDanceChoreography(leftArm, rightArm, this.simTime * 0.65);
      }
    } else if (mode === 'mouse') {
      const mx = this.mousePos.x;
      const my = Math.max(0.16, this.mousePos.y + 0.08);
      const mz = this.mousePos.z;
      leftArm.setTargetPose({ x: clamp(-mx - 0.2, -0.65, 0.05), y: my, z: mz }, Math.PI * 0.55, mx * 1.5, 0);
      rightArm.setTargetPose({ x: clamp(mx + 0.2, -0.05, 0.65), y: my, z: mz }, Math.PI * 0.55, -mx * 1.5, 0);
      leftArm.setPenGlow(true);
      rightArm.setPenGlow(true);
    } else {
      this.applyDanceChoreography(leftArm, rightArm, this.simTime);
    }

    const pulse = this.beatSynth.tick(this.simTime, energy);

    // Animate floor ring & spotlights to the rhythm
    if (this.stageRing) {
      const s = 1 + pulse * 0.08;
      this.stageRing.scale.set(s, s, 1);
      (this.stageRing.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.0 + pulse * 1.8;
    }
    if (this.stageSpotL && this.stageSpotR) {
      this.stageSpotL.intensity = 1.6 + pulse * 1.8;
      this.stageSpotR.intensity = 1.6 + pulse * 1.8;
    }

    // Push glowing trails
    if (this.trails[0] && this.trails[1]) {
      this.trails[0].push(leftArm.getTcpWorldPosition(this.tmpVec));
      this.trails[1].push(rightArm.getTcpWorldPosition(this.tmpVec));
    }
    return pulse;
  }

  private applyDanceChoreography(leftArm: RobotArm, rightArm: RobotArm, t: number): void {
    // Graceful Lissajous figure-8 dual-arm choreography
    const lx = -0.32 + Math.sin(t * 2.1) * 0.22;
    const ly = 0.42 + Math.sin(t * 4.2) * 0.16;
    const lz = 0.18 + Math.cos(t * 2.1) * 0.12;

    const rx = 0.32 - Math.sin(t * 2.1 + 0.4) * 0.22;
    const ry = 0.42 + Math.sin(t * 4.2 + Math.PI * 0.5) * 0.16;
    const rz = 0.18 + Math.cos(t * 2.1 + 0.4) * 0.12;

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

    // 1. Update left dexterous hand posing arm
    let displayFingers: FingerAngles = DIGIT_FINGER_PRESETS[this.activeDigit] ?? DIGIT_FINGER_PRESETS[5];
    let poseTarget: Vec3 = {
      x: -0.34 + Math.sin(this.simTime * 1.2) * 0.025,
      y: 0.34 + Math.cos(this.simTime * 1.6) * 0.018,
      z: 0.16,
    };

    if (mode === 'webcam' && primary) {
      displayFingers = primary.fingers;
      poseTarget = {
        x: clamp(-0.34 + primary.targetPos.x * 0.25, -0.52, -0.14),
        y: clamp(primary.targetPos.y + 0.06, 0.22, 0.56),
        z: 0.16,
      };
      if (primary.digit !== null && primary.digit !== this.activeDigit && !this.digitAirWriteMode) {
        this.triggerDigit(primary.digit);
      }
    } else if (mode === 'demo') {
      // Cycle through digits 0..9 cleanly every 3.4s
      const autoDigit = Math.floor(this.simTime / 3.4) % 10;
      if (autoDigit !== this.activeDigit) {
        this.triggerDigit(autoDigit);
      }
      displayFingers = DIGIT_FINGER_PRESETS[this.activeDigit];
    }

    // Orient dexterous hand upright facing the camera (+Z) so fingers are super legible
    poseArm.setTargetPose(poseTarget, 0.22, 0, 0);
    poseArm.setFingerAngles(displayFingers);

    // 2. Update right pen arm (either Air-Write direct follow OR auto-trace recognized digit glyph)
    const boardCenter = { x: 0.32, y: 0.38, z: 0.2 };

    if (this.digitAirWriteMode && (mode === 'webcam' || mode === 'mouse')) {
      const srcPos =
        mode === 'webcam' && primary
          ? primary.targetPos
          : { x: this.mousePos.x, y: this.mousePos.y, z: this.mousePos.z };
      const px = clamp(boardCenter.x + srcPos.x * 0.42, 0.13, 0.51);
      const py = clamp(boardCenter.y + (srcPos.y - 0.3) * 0.65, 0.19, 0.57);
      const drawing = mode === 'webcam' ? (primary ? primary.pinchAmount < 0.65 : false) : this.mouseGrasp;
      penArm.setTargetPose({ x: px, y: py, z: drawing ? 0.21 : 0.14 }, Math.PI * 0.5, 0, 0);
      penArm.setPenGlow(drawing, 0x38bdf8);
      if (drawing && this.digitStrokeTrail) {
        this.digitStrokeTrail.push(penArm.getTcpWorldPosition(this.tmpVec));
      }
    } else {
      // Trace canonical glowing 3D digit path on the holo-board
      const pts = DIGIT_STROKES[this.activeDigit] ?? DIGIT_STROKES[5];
      this.digitTraceProgress = Math.min(1, this.digitTraceProgress + dt * 0.48);

      const segCount = Math.max(1, pts.length - 1);
      const scaled = this.digitTraceProgress * segCount;
      const segIdx = Math.min(segCount - 1, Math.floor(scaled));
      const localT = scaled - segIdx;
      const p0 = pts[segIdx];
      const p1 = pts[segIdx + 1];

      const gx = lerp(p0[0], p1[0], localT) * 0.14;
      const gy = lerp(p0[1], p1[1], localT) * 0.155;

      penArm.setTargetPose(
        { x: boardCenter.x + gx, y: boardCenter.y + gy, z: boardCenter.z },
        Math.PI * 0.52,
        0,
        0
      );
      penArm.setPenGlow(this.digitTraceProgress < 0.99, 0x38bdf8);
      if (this.digitTraceProgress < 0.995 && this.digitStrokeTrail) {
        this.digitStrokeTrail.push(penArm.getTcpWorldPosition(this.tmpVec));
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

  /**
   * Captures a compact 320x180 JPEG observation frame directly from the WebGL viewport
   * for multi-modal Vision-Language-Action (VLA) dataset recording.
   */
  public captureRgbObservationBytes(): Uint8Array | null {
    if (!this.captureCtx) return null;
    // Render synchronously right before copying so preserveDrawingBuffer can stay false
    this.renderer.render(this.scene, this.camera);
    this.captureCtx.drawImage(
      this.renderer.domElement,
      0,
      0,
      this.captureCanvas.width,
      this.captureCanvas.height
    );
    const dataUrl = this.captureCanvas.toDataURL('image/jpeg', 0.78);
    const base64 = dataUrl.split(',')[1];
    if (!base64) return null;
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  private handleResize = (): void => {
    const w = this.container.clientWidth || 800;
    const h = Math.max(1, this.container.clientHeight || 600);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  public dispose(): void {
    window.removeEventListener('resize', this.handleResize);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
