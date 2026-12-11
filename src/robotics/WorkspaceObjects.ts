import * as THREE from 'three';
import type { ObjectTelemetry } from '../types';
import type { RobotArm } from './RobotArm';

export type PropShape = 'cube' | 'sphere' | 'cylinder' | 'bar';

export interface GraspableObject {
  id: string;
  label: string;
  shape: PropShape;
  mesh: THREE.Mesh;
  halfHeight: number;
  graspRadius: number;
  initialPos: THREE.Vector3;
  velocity: THREE.Vector3;
  graspedBy: RobotArm | null;
  graspedBySecond: RobotArm | null; // For bimanual collaborative payload bar
  localOffset: THREE.Vector3;
  inTargetZone: boolean;
  requiresBimanual?: boolean;
}

export interface TargetZone {
  id: string;
  center: THREE.Vector3;
  halfSize: THREE.Vector2;
  mesh: THREE.Group;
  ringMat: THREE.MeshStandardMaterial;
}

/**
 * Lightweight, deterministic tabletop object physics + single-arm and bimanual grasping.
 * Runs cleanly at 60+ FPS with zero external WASM physics bloat and predictable VLA state.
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

  public clear(): void {
    this.group.clear();
    this.objects = [];
    this.zones = [];
  }

  public addObject(opts: {
    id: string;
    label: string;
    shape: PropShape;
    color: number;
    position: [number, number, number];
    size?: number;
    requiresBimanual?: boolean;
  }): GraspableObject {
    const s = opts.size ?? 0.064;
    let geom: THREE.BufferGeometry;
    let halfHeight = s * 0.5;
    let graspRadius = s * 1.15;

    if (opts.shape === 'cube') {
      geom = new THREE.BoxGeometry(s, s, s);
    } else if (opts.shape === 'sphere') {
      geom = new THREE.SphereGeometry(s * 0.56, 24, 24);
      halfHeight = s * 0.56;
      graspRadius = s * 1.25;
    } else if (opts.shape === 'cylinder') {
      geom = new THREE.CylinderGeometry(s * 0.42, s * 0.44, s * 1.35, 22);
      halfHeight = s * 0.675;
      graspRadius = s * 1.2;
    } else {
      // Collaborative bimanual payload bar
      geom = new THREE.BoxGeometry(0.42, 0.044, 0.044);
      halfHeight = 0.022;
      graspRadius = 0.11;
    }

    const mat = new THREE.MeshStandardMaterial({
      color: opts.color,
      metalness: 0.18,
      roughness: 0.34,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const initPos = new THREE.Vector3(
      opts.position[0],
      Math.max(this.tableY + halfHeight, opts.position[1]),
      opts.position[2]
    );
    mesh.position.copy(initPos);

    // Add grip markers on bimanual bar ends
    if (opts.shape === 'bar') {
      const markerMat = new THREE.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.35,
        roughness: 0.4,
      });
      const leftMark = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.048, 0.048), markerMat);
      leftMark.position.x = -0.155;
      const rightMark = leftMark.clone();
      rightMark.position.x = 0.155;
      mesh.add(leftMark, rightMark);
    }

    this.group.add(mesh);

    const obj: GraspableObject = {
      id: opts.id,
      label: opts.label,
      shape: opts.shape,
      mesh,
      halfHeight,
      graspRadius,
      initialPos: initPos.clone(),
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
  }): TargetZone {
    const color = opts.color ?? 0x10b981;
    const zoneGroup = new THREE.Group();
    zoneGroup.position.set(opts.position[0], this.tableY + 0.002, opts.position[2]);

    const baseMat = new THREE.MeshStandardMaterial({
      color,
      transparent: true,
      opacity: 0.14,
      roughness: 0.6,
    });
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(opts.width, opts.depth), baseMat);
    pad.rotation.x = -Math.PI / 2;
    pad.receiveShadow = true;
    zoneGroup.add(pad);

    const ringMat = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 0.55,
      roughness: 0.3,
    });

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

    this.group.add(zoneGroup);
    const zone: TargetZone = {
      id: opts.id,
      center: new THREE.Vector3(opts.position[0], this.tableY, opts.position[2]),
      halfSize: new THREE.Vector2(opts.width * 0.5, opts.depth * 0.5),
      mesh: zoneGroup,
      ringMat,
    };
    this.zones.push(zone);
    return zone;
  }

  public resetObjects(): void {
    for (const obj of this.objects) {
      obj.mesh.position.copy(obj.initialPos);
      obj.mesh.rotation.set(0, 0, 0);
      obj.velocity.set(0, 0, 0);
      obj.graspedBy = null;
      obj.graspedBySecond = null;
      obj.inTargetZone = false;
    }
  }

  public update(arms: RobotArm[], dt: number): void {
    const safeDt = Math.max(1e-4, Math.min(0.05, dt));
    const graspCloseThresh = 0.52;
    const graspReleaseThresh = 0.36;

    // 1. Evaluate grasp acquire / release per arm
    for (const arm of arms) {
      const tcp = arm.getTcpWorldPosition(this.tmpA);
      const closure = arm.getGripperClosure();

      // Check existing grasp held by this arm
      let heldObj: GraspableObject | null = null;
      for (const obj of this.objects) {
        if (obj.graspedBy === arm || obj.graspedBySecond === arm) {
          heldObj = obj;
          break;
        }
      }

      if (heldObj) {
        if (closure < graspReleaseThresh) {
          if (heldObj.graspedBy === arm) {
            heldObj.graspedBy = heldObj.graspedBySecond;
            heldObj.graspedBySecond = null;
          } else if (heldObj.graspedBySecond === arm) {
            heldObj.graspedBySecond = null;
          }
          arm.setGraspState(false, null);
        } else {
          arm.setGraspState(true, heldObj.id);
        }
      } else if (closure >= graspCloseThresh) {
        // Attempt to acquire nearest available object
        let bestObj: GraspableObject | null = null;
        let bestDist = Infinity;

        for (const obj of this.objects) {
          if (obj.shape === 'bar') {
            // Allow up to 2 arms to grab the two ends of the bar
            if (obj.graspedBy && obj.graspedBySecond) continue;
            const leftEnd = obj.mesh.localToWorld(new THREE.Vector3(-0.155, 0, 0));
            const rightEnd = obj.mesh.localToWorld(new THREE.Vector3(0.155, 0, 0));
            const d = Math.min(tcp.distanceTo(leftEnd), tcp.distanceTo(rightEnd));
            if (d < obj.graspRadius && d < bestDist) {
              bestDist = d;
              bestObj = obj;
            }
          } else {
            if (obj.graspedBy !== null) continue;
            const d = tcp.distanceTo(obj.mesh.position);
            if (d < obj.graspRadius && d < bestDist) {
              bestDist = d;
              bestObj = obj;
            }
          }
        }

        if (bestObj) {
          if (!bestObj.graspedBy) {
            bestObj.graspedBy = arm;
            bestObj.localOffset.copy(bestObj.mesh.position).sub(tcp);
            if (bestObj.localOffset.length() > 0.045) {
              bestObj.localOffset.setLength(0.025);
            }
          } else if (bestObj.shape === 'bar' && !bestObj.graspedBySecond && bestObj.graspedBy !== arm) {
            bestObj.graspedBySecond = arm;
          }
          arm.setGraspState(true, bestObj.id);
        } else {
          arm.setGraspState(false, null);
        }
      } else {
        arm.setGraspState(false, null);
      }
    }

    // 2. Integrate object transforms & gravity
    for (const obj of this.objects) {
      if (obj.shape === 'bar' && obj.graspedBy && obj.graspedBySecond) {
        // Bimanual synchronized bar lift between both grippers
        obj.graspedBy.getTcpWorldPosition(this.tmpA);
        obj.graspedBySecond.getTcpWorldPosition(this.tmpB);
        this.tmpMid.addVectors(this.tmpA, this.tmpB).multiplyScalar(0.5);
        obj.mesh.position.lerp(this.tmpMid, 0.45);
        obj.mesh.position.y = Math.max(this.tableY + obj.halfHeight, obj.mesh.position.y);

        this.tmpDir.subVectors(this.tmpB, this.tmpA);
        if (this.tmpDir.lengthSq() > 1e-4) {
          this.tmpDir.normalize();
          const yaw = Math.atan2(-this.tmpDir.z, this.tmpDir.x);
          const pitch = Math.asin(clamp(this.tmpDir.y, -0.85, 0.85));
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
        // Heavy bar nudges slightly when only one arm grabs it, encouraging dual-arm lift
        obj.graspedBy.getTcpWorldPosition(this.tmpA);
        obj.mesh.position.x = THREE.MathUtils.lerp(obj.mesh.position.x, this.tmpA.x, 0.08);
        obj.mesh.position.y = this.tableY + obj.halfHeight;
      } else {
        // Free-fall & table rest
        if (obj.mesh.position.y > this.tableY + obj.halfHeight + 1e-4) {
          obj.velocity.y += this.gravity * safeDt;
          obj.mesh.position.addScaledVector(obj.velocity, safeDt);
        }
        if (obj.mesh.position.y <= this.tableY + obj.halfHeight) {
          obj.mesh.position.y = this.tableY + obj.halfHeight;
          obj.velocity.set(0, 0, 0);
          // Gently level orientation on table
          obj.mesh.rotation.x *= 0.85;
          obj.mesh.rotation.z *= 0.85;
        }
      }
    }

    // 3. Check target zones & highlight active bins
    for (const zone of this.zones) {
      let countInZone = 0;
      for (const obj of this.objects) {
        const inside =
          Math.abs(obj.mesh.position.x - zone.center.x) <= zone.halfSize.x &&
          Math.abs(obj.mesh.position.z - zone.center.z) <= zone.halfSize.y &&
          obj.mesh.position.y <= this.tableY + obj.halfHeight + 0.08;
        if (inside) {
          countInZone++;
          obj.inTargetZone = true;
        }
      }
      zone.ringMat.emissiveIntensity = countInZone > 0 ? 1.8 : 0.45;
    }

    // Recompute per-object inTargetZone cleanly
    for (const obj of this.objects) {
      obj.inTargetZone = this.zones.some(
        (z) =>
          Math.abs(obj.mesh.position.x - z.center.x) <= z.halfSize.x &&
          Math.abs(obj.mesh.position.z - z.center.z) <= z.halfSize.y &&
          obj.mesh.position.y <= this.tableY + obj.halfHeight + 0.08
      );
    }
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
      inTargetZone: o.inTargetZone,
    }));
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
