import * as THREE from 'three';
import type { ObjectTelemetry } from '../types';
import { TablePhysics, loadPhysics } from './dynamics';
import type { RobotArm } from './RobotArm';

export type PropShape =
  | 'cube'
  | 'sphere'
  | 'cylinder'
  | 'bar'
  | 'carrot'
  | 'tomato'
  | 'pepper'
  | 'mug'
  | 'spoon'
  | 'mouse'
  | 'pen'
  | 'notebook'
  | 'gear'
  | 'shaft'
  | 'battery'
  | 'pcb'
  | 'capsule'
  | 'trophy';

export interface GraspableObject {
  id: string;
  label: string;
  shape: PropShape;
  mesh: THREE.Object3D;
  halfHeight: number;
  graspRadius: number;
  initialPos: THREE.Vector3;
  initialRot: THREE.Euler;
  velocity: THREE.Vector3;
  graspedBy: RobotArm | null;
  graspedBySecond: RobotArm | null;
  localOffset: THREE.Vector3;
  inTargetZone: boolean;
  requiresBimanual?: boolean;
  onBelt?: boolean;
  delivered?: boolean;
  lifted?: boolean;
  settled?: number;
  firstEnd?: number;
  coopTime?: number;
}

export interface TargetZone {
  id: string;
  center: THREE.Vector3;
  halfSize: THREE.Vector2;
  mesh: THREE.Group;
  ringMat: THREE.MeshStandardMaterial;
  round?: boolean;
}

export interface WorkspaceUpdateEvents {
  grasped: boolean;
  released: boolean;
  newlyPlacedInZone: boolean;
  lockTargetPos: THREE.Vector3 | null;
  lockedArmIds: Set<string>;
}

/** Recursively disposes GPU geometries, materials, and textures under an Object3D. */
export function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
      mesh.geometry.dispose();
    }
    const mat = mesh.material;
    if (Array.isArray(mat)) {
      for (const m of mat) disposeMaterial(m);
    } else if (mat) {
      disposeMaterial(mat);
    }
  });
}

function disposeMaterial(mat: THREE.Material): void {
  const std = mat as THREE.MeshStandardMaterial;
  if (std.map && typeof std.map.dispose === 'function') std.map.dispose();
  if (typeof mat.dispose === 'function') mat.dispose();
}

/**
 * Tabletop object physics + realistic procedural 3D props for Kitchen, Office, Factory,
 * Dexterous Hand, and Bimanual VLA training environments.
 */
export class WorkspaceObjectManager {
  public readonly group = new THREE.Group();
  public objects: GraspableObject[] = [];
  public zones: TargetZone[] = [];

  private readonly tableY = 0.0;
  private readonly gravity = -4.2;
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  private engine?: Awaited<ReturnType<typeof loadPhysics>>;
  private physics?: TablePhysics;
  public realistic = false;
  public strict = false;
  private lastGrip = new WeakMap<RobotArm, number>();
  public relay = false;
  public stacking = false;
  private request = 0;
  public async usePhysics(on: boolean) {
    const req = ++this.request;
    const engine = on ? await loadPhysics() : undefined;
    if (req !== this.request) return;
    this.engine = engine;
    this.realistic = on;
    this.resetPhysics();
  }
  public resetPhysics() {
    this.physics?.dispose();
    this.physics = undefined;
  }
  public clear(): void {
    this.resetPhysics();
    disposeObject3D(this.group);
    this.group.clear();
    this.objects = [];
    this.zones = [];
  }

  private buildPropMesh(
    shape: PropShape,
    color: number,
    s: number,
  ): {
    node: THREE.Object3D;
    halfHeight: number;
    graspRadius: number;
  } {
    const stdMat = (hex: number, roughness = 0.42, metalness = 0.12) =>
      new THREE.MeshStandardMaterial({ color: hex, roughness, metalness });

    if (shape === 'carrot') {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.ConeGeometry(0.024, 0.145, 16), stdMat(0xf97316, 0.55, 0.05));
      body.rotation.z = -Math.PI / 2;
      body.castShadow = true;
      g.add(body);
      const leafMat = stdMat(0x22c55e, 0.65, 0.02);
      for (let i = -1; i <= 1; i++) {
        const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.042, 8), leafMat);
        leaf.position.set(-0.082, i * 0.007, (i % 2) * 0.006);
        leaf.rotation.z = Math.PI / 2 + i * 0.25;
        g.add(leaf);
      }
      return { node: g, halfHeight: 0.024, graspRadius: 0.095 };
    }

    if (shape === 'tomato') {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.036, 22, 18), stdMat(0xdc2626, 0.28, 0.05));
      body.scale.set(1.05, 0.86, 1.05);
      body.castShadow = true;
      g.add(body);
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.004, 0.006, 0.016, 8),
        stdMat(0x15803d, 0.7, 0.02),
      );
      stem.position.y = 0.032;
      g.add(stem);
      return { node: g, halfHeight: 0.031, graspRadius: 0.09 };
    }

    if (shape === 'pepper') {
      const g = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.024, 0.078, 8, 16),
        stdMat(0x16a34a, 0.32, 0.05),
      );
      body.rotation.z = Math.PI / 2;
      body.castShadow = true;
      g.add(body);
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.004, 0.005, 0.022, 8),
        stdMat(0x14532d, 0.7, 0.02),
      );
      stem.position.set(-0.066, 0.004, 0);
      stem.rotation.z = 1.25;
      g.add(stem);
      return { node: g, halfHeight: 0.024, graspRadius: 0.09 };
    }

    if (shape === 'mug') {
      const g = new THREE.Group();
      const cupMat = stdMat(color, 0.22, 0.08);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.034, 0.088, 22), cupMat);
      body.castShadow = true;
      g.add(body);
      const coffee = new THREE.Mesh(
        new THREE.CylinderGeometry(0.033, 0.033, 0.004, 18),
        stdMat(0x3b1f0e, 0.18, 0.1),
      );
      coffee.position.y = 0.041;
      g.add(coffee);
      const handle = new THREE.Mesh(new THREE.TorusGeometry(0.024, 0.0065, 10, 18, Math.PI), cupMat);
      handle.rotation.z = -Math.PI / 2;
      handle.position.set(0.036, 0, 0);
      handle.castShadow = true;
      g.add(handle);
      return { node: g, halfHeight: 0.044, graspRadius: 0.095 };
    }

    if (shape === 'spoon') {
      const g = new THREE.Group();
      const steel = stdMat(0xdbeafe, 0.22, 0.88);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.006, 0.012), steel);
      handle.position.x = -0.025;
      handle.castShadow = true;
      const bowl = new THREE.Mesh(new THREE.SphereGeometry(0.02, 16, 12), steel);
      bowl.scale.set(1.25, 0.35, 0.88);
      bowl.position.set(0.048, 0.002, 0);
      bowl.castShadow = true;
      g.add(handle, bowl);
      return { node: g, halfHeight: 0.01, graspRadius: 0.095 };
    }

    if (shape === 'mouse') {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(0.036, 20, 14), stdMat(color, 0.34, 0.15));
      body.scale.set(0.88, 0.56, 1.42);
      body.castShadow = true;
      const wheel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.006, 0.006, 0.012, 12),
        stdMat(0x0f172a, 0.6, 0.2),
      );
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(0, 0.016, -0.02);
      g.add(body, wheel);
      return { node: g, halfHeight: 0.02, graspRadius: 0.09 };
    }

    if (shape === 'pen') {
      const g = new THREE.Group();
      const barrel = new THREE.Mesh(
        new THREE.CylinderGeometry(0.007, 0.007, 0.135, 14),
        stdMat(color, 0.32, 0.35),
      );
      barrel.rotation.z = Math.PI / 2;
      barrel.castShadow = true;
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.007, 0.02, 12), stdMat(0xe2e8f0, 0.25, 0.85));
      tip.rotation.z = -Math.PI / 2;
      tip.position.x = 0.077;
      g.add(barrel, tip);
      return { node: g, halfHeight: 0.009, graspRadius: 0.09 };
    }

    if (shape === 'notebook') {
      const g = new THREE.Group();
      const cover = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.018, 0.175), stdMat(color, 0.58, 0.06));
      cover.castShadow = true;
      const pages = new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.014, 0.168), stdMat(0xfef3c7, 0.85, 0.0));
      pages.position.x = 0.004;
      g.add(cover, pages);
      return { node: g, halfHeight: 0.01, graspRadius: 0.105 };
    }

    if (shape === 'gear') {
      const g = new THREE.Group();
      const steel = stdMat(color, 0.28, 0.82);
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.024, 24), steel);
      disc.castShadow = true;
      g.add(disc);
      const hub = new THREE.Mesh(
        new THREE.CylinderGeometry(0.016, 0.016, 0.032, 16),
        stdMat(0x1e293b, 0.35, 0.7),
      );
      g.add(hub);
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.022, 0.016), steel);
        tooth.position.set(Math.cos(a) * 0.047, 0, Math.sin(a) * 0.047);
        tooth.rotation.y = -a;
        tooth.castShadow = true;
        g.add(tooth);
      }
      return { node: g, halfHeight: 0.016, graspRadius: 0.095 };
    }

    if (shape === 'shaft') {
      const g = new THREE.Group();
      const brass = stdMat(0xd97706, 0.25, 0.85);
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.092, 18), brass);
      body.castShadow = true;
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.026, 0.026, 0.016, 6),
        stdMat(0xf59e0b, 0.25, 0.82),
      );
      cap.position.y = 0.044;
      cap.castShadow = true;
      g.add(body, cap);
      return { node: g, halfHeight: 0.048, graspRadius: 0.09 };
    }

    if (shape === 'battery') {
      const g = new THREE.Group();
      const cell = new THREE.Mesh(new THREE.BoxGeometry(0.092, 0.056, 0.042), stdMat(0x0284c7, 0.32, 0.45));
      cell.castShadow = true;
      const termPos = new THREE.Mesh(
        new THREE.CylinderGeometry(0.007, 0.007, 0.012, 12),
        stdMat(0xef4444, 0.3, 0.6),
      );
      termPos.position.set(-0.024, 0.032, 0);
      const termNeg = new THREE.Mesh(
        new THREE.CylinderGeometry(0.007, 0.007, 0.012, 12),
        stdMat(0x94a3b8, 0.25, 0.85),
      );
      termNeg.position.set(0.024, 0.032, 0);
      g.add(cell, termPos, termNeg);
      return { node: g, halfHeight: 0.028, graspRadius: 0.095 };
    }

    if (shape === 'pcb') {
      const g = new THREE.Group();
      const board = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.008, 0.072), stdMat(0x15803d, 0.45, 0.22));
      board.castShadow = true;
      const ic = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.008, 0.028), stdMat(0x0f172a, 0.4, 0.35));
      ic.position.set(-0.01, 0.007, 0);
      const pins = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.01, 0.05), stdMat(0xfacc15, 0.22, 0.9));
      pins.position.set(0.034, 0.007, 0);
      g.add(board, ic, pins);
      return { node: g, halfHeight: 0.008, graspRadius: 0.095 };
    }

    if (shape === 'capsule') {
      // Colorful arcade Gachapon blind-box prize capsule
      const g = new THREE.Group();
      const topHalf = new THREE.Mesh(
        new THREE.SphereGeometry(0.038, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2),
        stdMat(color, 0.18, 0.12),
      );
      topHalf.castShadow = true;
      const botHalf = new THREE.Mesh(
        new THREE.SphereGeometry(0.038, 20, 14, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
        stdMat(0xf8fafc, 0.22, 0.08),
      );
      botHalf.castShadow = true;
      const seam = new THREE.Mesh(new THREE.TorusGeometry(0.0385, 0.003, 8, 24), stdMat(0xfef08a, 0.3, 0.5));
      seam.rotation.x = Math.PI / 2;
      g.add(topHalf, botHalf, seam);
      return { node: g, halfHeight: 0.038, graspRadius: 0.095 };
    }

    if (shape === 'trophy') {
      // High-value Golden Star Prize for Claw Arcade
      const g = new THREE.Group();
      const gold = new THREE.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0xd97706,
        emissiveIntensity: 0.25,
        metalness: 0.85,
        roughness: 0.2,
      });
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.026, 0.03, 0.018, 18),
        stdMat(0x1e293b, 0.4, 0.5),
      );
      base.position.y = -0.025;
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.014, 0.052, 18), gold);
      cup.position.y = 0.01;
      cup.castShadow = true;
      const star = new THREE.Shape();
      for (let i = 0; i < 10; i++) {
        const angle = Math.PI / 2 + (i * Math.PI) / 5,
          r = i % 2 ? 0.018 : 0.035;
        star[i ? 'lineTo' : 'moveTo'](r * Math.cos(angle), r * Math.sin(angle));
      }
      star.closePath();
      const orb = new THREE.Mesh(
        new THREE.ExtrudeGeometry(star, {
          depth: 0.012,
          bevelThickness: 0.003,
          bevelSize: 0.003,
          bevelSegments: 2,
        }),
        new THREE.MeshStandardMaterial({ color: 0xffed75, emissive: 0xffa400, emissiveIntensity: 0.88 }),
      );
      orb.rotation.x = -0.45;
      orb.position.y = 0.048;
      g.add(base, cup, orb);
      return { node: g, halfHeight: 0.035, graspRadius: 0.1 };
    }

    if (shape === 'bar') {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.044, 0.044), stdMat(color, 0.35, 0.25));
      bar.castShadow = true;
      bar.receiveShadow = true;
      const markerMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.3,
        roughness: 0.4,
      });
      const leftMark = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.048, 0.048), markerMat);
      leftMark.position.x = -0.16;
      const rightMark = leftMark.clone();
      rightMark.position.x = 0.16;
      bar.add(leftMark, rightMark);
      return { node: bar, halfHeight: 0.022, graspRadius: 0.115 };
    }

    // Standard primitives
    let geom: THREE.BufferGeometry;
    let halfHeight = s * 0.5;
    let graspRadius = s * 1.3;
    if (shape === 'sphere') {
      geom = new THREE.SphereGeometry(s * 0.56, 22, 22);
      halfHeight = s * 0.56;
    } else if (shape === 'cylinder') {
      geom = new THREE.CylinderGeometry(s * 0.42, s * 0.44, s * 1.35, 20);
      halfHeight = s * 0.675;
    } else {
      geom = new THREE.BoxGeometry(s, s, s);
    }
    const mesh = new THREE.Mesh(geom, stdMat(color, 0.34, 0.18));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return { node: mesh, halfHeight, graspRadius };
  }

  public addObject(opts: {
    id: string;
    label: string;
    shape: PropShape;
    color: number;
    position: [number, number, number];
    rotationY?: number;
    size?: number;
    requiresBimanual?: boolean;
  }): GraspableObject {
    const s = opts.size ?? 0.064;
    const { node, halfHeight, graspRadius } = this.buildPropMesh(opts.shape, opts.color, s);

    const initPos = new THREE.Vector3(
      opts.position[0],
      Math.max(this.tableY + halfHeight, opts.position[1]),
      opts.position[2],
    );
    const initRot = new THREE.Euler(0, opts.rotationY ?? 0, 0);
    node.position.copy(initPos);
    node.rotation.copy(initRot);
    this.group.add(node);

    const obj: GraspableObject = {
      id: opts.id,
      label: opts.label,
      shape: opts.shape,
      mesh: node,
      halfHeight,
      graspRadius,
      initialPos: initPos.clone(),
      initialRot: initRot.clone(),
      velocity: new THREE.Vector3(),
      graspedBy: null,
      graspedBySecond: null,
      localOffset: new THREE.Vector3(),
      inTargetZone: false,
      requiresBimanual: opts.requiresBimanual,
    };
    this.objects.push(obj);
    return obj;
  }

  public addTargetZone(opts: {
    id: string;
    position: [number, number, number];
    width: number;
    depth: number;
    color?: number;
    style?: 'tray' | 'bowl' | 'coaster' | 'fixture';
  }): TargetZone {
    const color = opts.color ?? 0x10b981;
    const zoneGroup = new THREE.Group();
    zoneGroup.position.set(opts.position[0], this.tableY + 0.002, opts.position[2]);

    const ringMat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.35,
      roughness: 0.32,
    });

    if (opts.style === 'bowl') {
      // Realistic ceramic bowl as kitchen drop target
      const ceramic = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        roughness: 0.18,
        metalness: 0.06,
      });
      const r = Math.min(opts.width, opts.depth) * 0.48;
      const base = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.72, r * 0.56, 0.016, 28), ceramic);
      base.position.y = 0.008;
      base.receiveShadow = true;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(r * 0.88, 0.012, 12, 32), ceramic);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = 0.044;
      rim.castShadow = true;
      const wall = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.88, r * 0.72, 0.042, 28, 1, true),
        new THREE.MeshStandardMaterial({
          color: 0xf1f5f9,
          roughness: 0.2,
          side: THREE.DoubleSide,
        }),
      );
      wall.position.y = 0.025;
      const glow = new THREE.Mesh(new THREE.TorusGeometry(r * 0.94, 0.004, 8, 32), ringMat);
      glow.rotation.x = Math.PI / 2;
      glow.position.y = 0.004;
      zoneGroup.add(base, wall, rim, glow);
    } else if (opts.style === 'coaster') {
      // Office cork coaster target
      const r = Math.min(opts.width, opts.depth) * 0.45;
      const cork = new THREE.Mesh(
        new THREE.CylinderGeometry(r, r, 0.008, 28),
        new THREE.MeshStandardMaterial({ color: 0xb47b47, roughness: 0.88 }),
      );
      cork.position.y = 0.004;
      cork.receiveShadow = true;
      const glow = new THREE.Mesh(new THREE.TorusGeometry(r + 0.006, 0.0035, 8, 28), ringMat);
      glow.rotation.x = Math.PI / 2;
      glow.position.y = 0.006;
      zoneGroup.add(cork, glow);
    } else if (opts.style === 'fixture') {
      // CNC aluminum assembly fixture plate
      const plate = new THREE.Mesh(
        new THREE.BoxGeometry(opts.width, 0.014, opts.depth),
        new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.78, roughness: 0.28 }),
      );
      plate.position.y = 0.007;
      plate.receiveShadow = true;
      const border = new THREE.Mesh(
        new THREE.BoxGeometry(opts.width + 0.012, 0.006, opts.depth + 0.012),
        ringMat,
      );
      border.position.y = 0.003;
      zoneGroup.add(border, plate);
    } else {
      const pad = new THREE.Mesh(
        new THREE.PlaneGeometry(opts.width, opts.depth),
        new THREE.MeshStandardMaterial({ color, transparent: true, opacity: 0.16, roughness: 0.6 }),
      );
      pad.rotation.x = -Math.PI / 2;
      pad.receiveShadow = true;
      zoneGroup.add(pad);

      const borderThickness = 0.008;
      const borderH = 0.012;
      const topB = new THREE.Mesh(new THREE.BoxGeometry(opts.width, borderH, borderThickness), ringMat);
      topB.position.set(0, borderH * 0.5, -opts.depth * 0.5);
      const botB = topB.clone();
      botB.position.z = opts.depth * 0.5;
      const leftB = new THREE.Mesh(new THREE.BoxGeometry(borderThickness, borderH, opts.depth), ringMat);
      leftB.position.set(-opts.width * 0.5, borderH * 0.5, 0);
      const rightB = leftB.clone();
      rightB.position.x = opts.width * 0.5;
      zoneGroup.add(topB, botB, leftB, rightB);
    }

    this.group.add(zoneGroup);
    const zone: TargetZone = {
      id: opts.id,
      center: new THREE.Vector3(opts.position[0], this.tableY, opts.position[2]),
      halfSize: new THREE.Vector2(opts.width * 0.5, opts.depth * 0.5),
      mesh: zoneGroup,
      ringMat,
      round: opts.style === 'bowl' || opts.style === 'coaster',
    };
    this.zones.push(zone);
    return zone;
  }

  public resetObjects(): void {
    this.resetPhysics();
    for (const obj of this.objects) {
      obj.mesh.position.copy(obj.initialPos);
      obj.mesh.rotation.copy(obj.initialRot);
      obj.velocity.set(0, 0, 0);
      obj.graspedBy = null;
      obj.graspedBySecond = null;
      obj.inTargetZone = false;
      obj.onBelt = false;
      obj.delivered = false;
      obj.settled = 0;
      obj.firstEnd = undefined;
      obj.coopTime = 0;
      obj.lifted = false;
    }
  }

  /**
   * Domain Randomization for VLA data collection: perturbs non-bimanual object positions
   * and yaw rotations inside a collision-safe tabletop radius so policies generalize.
   */
  public randomizeLayout(jitterXY = 0.065, random = Math.random): void {
    this.resetObjects();
    for (const obj of this.objects) {
      if (obj.requiresBimanual) continue;
      const dx = (random() * 2 - 1) * jitterXY;
      const dz = (random() * 2 - 1) * jitterXY;
      obj.mesh.position.x = Math.max(-0.48, Math.min(0.18, obj.initialPos.x + dx));
      obj.mesh.position.z = Math.max(0.1, Math.min(0.46, obj.initialPos.z + dz));
      obj.mesh.rotation.y = obj.initialRot.y + (random() * 2 - 1) * 0.85;
    }
  }

  public update(arms: RobotArm[], dt: number): WorkspaceUpdateEvents {
    const safeDt = Math.max(1e-4, Math.min(0.05, dt));
    if (this.engine && !this.physics && this.objects.length)
      this.physics = new TablePhysics(this.engine, this.objects);
    const graspCloseThresh = 0.52;
    const graspReleaseThresh = 0.36;

    let graspedEvent = false;
    let releasedEvent = false;
    let newlyPlacedInZone = false;
    let lockTargetPos: THREE.Vector3 | null = null;
    let bestLockDist = Infinity;
    const lockedArmIds = new Set<string>();

    for (const arm of arms) {
      const tcp = arm.getTcpWorldPosition(this.tmpA);
      const closure = arm.getGripperClosure();
      const closing = (this.lastGrip.get(arm) ?? 0) < graspCloseThresh && closure >= graspCloseThresh;
      this.lastGrip.set(arm, closure);

      let heldObj: GraspableObject | null = null;
      for (const obj of this.objects) {
        if (obj.graspedBy === arm || obj.graspedBySecond === arm) {
          heldObj = obj;
          break;
        }
      }

      if (heldObj) {
        lockedArmIds.add(arm.id);
        if (closure < graspReleaseThresh) {
          if (heldObj.graspedBy === arm) {
            if (heldObj.graspedBySecond) heldObj.firstEnd = -(heldObj.firstEnd ?? 0);
            heldObj.graspedBy = heldObj.graspedBySecond;
            heldObj.graspedBySecond = null;
          } else if (heldObj.graspedBySecond === arm) {
            heldObj.graspedBySecond = null;
          }
          arm.setGraspState(false, null);
          releasedEvent = true;
        } else {
          arm.setGraspState(true, heldObj.id);
        }
      } else {
        // Find nearest lockable object within capture radius (used both for visual lock-on and grasp)
        let bestObj: GraspableObject | null = null;
        let bestDist = Infinity;

        for (const obj of this.objects) {
          if (obj.shape === 'bar') {
            if (obj.graspedBy && obj.graspedBySecond) continue;
            const leftEnd = obj.mesh.localToWorld(new THREE.Vector3(-0.16, 0, 0));
            const rightEnd = obj.mesh.localToWorld(new THREE.Vector3(0.16, 0, 0));
            const dl = tcp.distanceTo(leftEnd),
              dr = tcp.distanceTo(rightEnd);
            const end = dl < dr ? -1 : 1;
            if (obj.graspedBy && end === obj.firstEnd) continue;
            const d = Math.min(dl, dr);
            if (
              d < (this.strict ? 0.052 : obj.graspRadius) &&
              d < bestDist &&
              (!this.strict || arm.straddles(end === -1 ? leftEnd : rightEnd, 0.022))
            ) {
              bestDist = d;
              bestObj = obj;
            }
          } else {
            if (obj.graspedBy !== null) {
              if (
                this.relay &&
                arm.id === 'right' &&
                obj.graspedBy.id === 'left' &&
                obj.mesh.position.y > 0.105 &&
                tcp.distanceTo(obj.mesh.position) < 0.095 &&
                (this.strict
                  ? closing && tcp.distanceTo(obj.mesh.position) < 0.071
                  : closure >= graspCloseThresh)
              ) {
                obj.graspedBy.setGraspState(false, null);
                obj.graspedBy = arm;
                obj.delivered = true;
                obj.localOffset.set(0, 0, 0);
                arm.setGraspState(true, obj.id);
                graspedEvent = true;
                heldObj = obj;
                break;
              }
              continue;
            }
            if (this.relay && !obj.delivered && arm.id !== 'left') continue;
            const d = tcp.distanceTo(obj.mesh.position);
            const radius = this.realistic ? Math.min(0.052, obj.graspRadius) : obj.graspRadius;
            if (
              d < radius &&
              d < bestDist &&
              (!this.realistic || arm.straddles(obj.mesh.position, obj.halfHeight))
            ) {
              bestDist = d;
              bestObj = obj;
            }
          }
        }

        if (heldObj) continue;
        if (bestObj) {
          lockedArmIds.add(arm.id);
          if (bestDist < bestLockDist) {
            bestLockDist = bestDist;
            lockTargetPos = bestObj.mesh.position.clone();
          }
          if (this.strict ? closing : closure >= graspCloseThresh) {
            if (!bestObj.graspedBy) {
              if (bestObj.shape === 'bar')
                bestObj.firstEnd = bestObj.mesh.worldToLocal(tcp.clone()).x < 0 ? -1 : 1;
              bestObj.graspedBy = arm;
              bestObj.onBelt = false;
              bestObj.localOffset.copy(bestObj.mesh.position).sub(tcp);
              if (this.stacking || this.relay) bestObj.localOffset.set(0, 0, 0);
              if (bestObj.localOffset.length() > 0.045) {
                bestObj.localOffset.setLength(0.025);
              }
            } else if (bestObj.shape === 'bar' && !bestObj.graspedBySecond && bestObj.graspedBy !== arm) {
              bestObj.graspedBySecond = arm;
            }
            arm.setGraspState(true, bestObj.id);
            graspedEvent = true;
          } else {
            arm.setGraspState(false, null);
          }
        } else {
          arm.setGraspState(false, null);
        }
      }
    }

    for (const obj of this.objects) {
      if (obj.shape === 'bar' && obj.graspedBy && obj.graspedBySecond) {
        obj.graspedBy.getTcpWorldPosition(this.tmpA);
        obj.graspedBySecond.getTcpWorldPosition(this.tmpB);
        const span = this.tmpA.distanceTo(this.tmpB);
        if (span < 0.17 || span > 0.47) {
          obj.graspedBySecond.setGraspState(false, null);
          obj.graspedBySecond = null;
          obj.coopTime = 0;
          continue;
        }
        obj.coopTime = Math.min(this.tmpA.y, this.tmpB.y) > 0.1 ? (obj.coopTime ?? 0) + safeDt : 0;
        this.tmpMid.addVectors(this.tmpA, this.tmpB).multiplyScalar(0.5);
        obj.mesh.position.lerp(this.tmpMid, 0.45);
        obj.mesh.position.y = Math.max(this.tableY + obj.halfHeight, obj.mesh.position.y);

        this.tmpDir.subVectors(this.tmpB, this.tmpA).multiplyScalar(obj.firstEnd === 1 ? -1 : 1);
        if (this.tmpDir.lengthSq() > 1e-4) {
          this.tmpDir.normalize();
          const yaw = Math.atan2(-this.tmpDir.z, this.tmpDir.x);
          const pitch = Math.asin(Math.max(-0.85, Math.min(0.85, this.tmpDir.y)));
          obj.mesh.rotation.set(0, yaw, pitch);
        }
        obj.velocity.set(0, 0, 0);
      } else if (obj.graspedBy && !obj.requiresBimanual) {
        obj.graspedBy.getTcpWorldPosition(this.tmpA);
        const targetPos = this.tmpA.add(obj.localOffset);
        targetPos.y = Math.max(this.tableY + obj.halfHeight, targetPos.y);
        obj.mesh.position.lerp(targetPos, 0.55);
        obj.velocity.set(0, 0, 0);
      } else if (obj.graspedBy && obj.requiresBimanual) {
        obj.graspedBy.getTcpWorldPosition(this.tmpA);
        obj.coopTime = 0;
        obj.mesh.position.y = this.tableY + obj.halfHeight;
      } else if (!this.physics && !obj.onBelt) {
        if (obj.mesh.position.y > this.tableY + obj.halfHeight + 1e-4) {
          obj.velocity.y += this.gravity * safeDt;
          obj.mesh.position.addScaledVector(obj.velocity, safeDt);
        }
        if (obj.mesh.position.y <= this.tableY + obj.halfHeight) {
          obj.mesh.position.y = this.tableY + obj.halfHeight;
          obj.velocity.set(0, 0, 0);
          obj.mesh.rotation.x *= 0.85;
          obj.mesh.rotation.z *= 0.85;
        }
      }
    }

    this.physics?.step(safeDt);
    for (const zone of this.zones) {
      let countInZone = 0;
      for (const obj of this.objects) {
        const inside =
          Math.abs(obj.mesh.position.x - zone.center.x) <= zone.halfSize.x &&
          Math.abs(obj.mesh.position.z - zone.center.z) <= zone.halfSize.y &&
          obj.mesh.position.y <= this.tableY + obj.halfHeight + (this.stacking ? 0.52 : 0.08);
        if (inside) countInZone++;
      }
      zone.ringMat.emissiveIntensity = countInZone > 0 ? 1.5 : 0.3;
    }

    for (const obj of this.objects) {
      if (!obj.graspedBySecond) obj.coopTime = 0;
      const wasIn = obj.inTargetZone;
      if (obj.graspedBy && obj.mesh.position.y > 0.08) obj.lifted = true;
      const stable = !obj.graspedBy && !obj.onBelt && obj.velocity.length() < 0.045;
      obj.settled = stable ? (obj.settled ?? 0) + safeDt : 0;
      obj.inTargetZone =
        obj.settled >= 0.2 &&
        this.zones.some(
          (z) =>
            Math.abs(obj.mesh.position.x - z.center.x) <= z.halfSize.x &&
            Math.abs(obj.mesh.position.z - z.center.z) <= z.halfSize.y &&
            (!z.round ||
              Math.hypot(
                (obj.mesh.position.x - z.center.x) / z.halfSize.x,
                (obj.mesh.position.z - z.center.z) / z.halfSize.y,
              ) <= 0.94) &&
            obj.mesh.position.y <= this.tableY + obj.halfHeight + (this.stacking ? 0.52 : 0.08),
        );
      if (!wasIn && obj.inTargetZone && !obj.graspedBy) {
        newlyPlacedInZone = true;
      }
    }

    return {
      grasped: graspedEvent,
      released: releasedEvent,
      newlyPlacedInZone,
      lockTargetPos,
      lockedArmIds,
    };
  }

  public stableLayers() {
    const tower = this.objects
      .filter((o) => o.inTargetZone && o.lifted)
      .sort((a, b) => a.mesh.position.y - b.mesh.position.y);
    let base = this.zones[0].center,
      n = 0;
    for (const o of tower) {
      const p = o.mesh.position;
      if (
        Math.abs((n + 0.5) * 0.082 - p.y) < 0.016 &&
        Math.hypot(p.x - base.x, p.z - base.z) < (n ? 0.06 : 0.095)
      ) {
        n++;
        base = p;
      }
    }
    return n;
  }
  public getTaskRewardAndSuccess(): { reward: number; taskSuccess: boolean } {
    if (this.objects.length === 0 || this.zones.length === 0) {
      return { reward: 0, taskSuccess: false };
    }
    const placed = this.objects.filter((o) => o.inTargetZone).length;
    const grasped = this.objects.some((o) => o.graspedBy !== null);
    const reward = Number(
      Math.min(1, placed / Math.max(1, Math.min(2, this.objects.length)) + (grasped ? 0.15 : 0)).toFixed(3),
    );
    return { reward, taskSuccess: placed >= 1 };
  }

  public getTelemetry(): ObjectTelemetry[] {
    return this.objects.map((o) => ({
      id: o.id,
      label: o.label,
      position: {
        x: Number(o.mesh.position.x.toFixed(5)),
        y: Number(o.mesh.position.y.toFixed(5)),
        z: Number(o.mesh.position.z.toFixed(5)),
      },
      quaternion: {
        x: Number(o.mesh.quaternion.x.toFixed(5)),
        y: Number(o.mesh.quaternion.y.toFixed(5)),
        z: Number(o.mesh.quaternion.z.toFixed(5)),
        w: Number(o.mesh.quaternion.w.toFixed(5)),
      },
      grasped: o.graspedBy !== null,
      graspedBy: [o.graspedBy, o.graspedBySecond].flatMap((a) => (a ? [a.id] : [])),
      lifted: !!o.lifted,
      delivered: !!o.delivered,
      settledSec: o.settled ?? 0,
      inTargetZone: o.inTargetZone,
    }));
  }
}
