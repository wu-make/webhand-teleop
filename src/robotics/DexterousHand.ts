import * as THREE from 'three';
import type { FingerAngles, HandSide } from '../types';
import { clamp, lerp } from '../core/filters';

interface ArticulatedFinger {
  splayGroup: THREE.Group;
  mcpGroup: THREE.Group;
  pipGroup: THREE.Group;
  dipGroup: THREE.Group;
  baseSplay: number;
}

/**
 * 16-DOF 5-finger articulated bionic robotic hand.
 * Mounts on the J6 tool flange (+Y points along palm-to-fingertips axis, +Z is palmar side).
 */
export class DexterousHand {
  public readonly group = new THREE.Group();
  public readonly side: HandSide;

  private thumbOppGroup: THREE.Group;
  private thumbMcpGroup: THREE.Group;
  private thumbIpGroup: THREE.Group;
  private fingers: {
    index: ArticulatedFinger;
    middle: ArticulatedFinger;
    ring: ArticulatedFinger;
    pinky: ArticulatedFinger;
  };
  private palmLedMat: THREE.MeshStandardMaterial;

  // Current smoothed 16-DOF state (radians)
  private jointRadians = new Array<number>(16).fill(0);
  private currentAngles: FingerAngles = {
    thumbOpposition: 0.25,
    thumbMcp: 0.15,
    thumbIp: 0.1,
    index: [0.1, 0.1, 0.05],
    middle: [0.1, 0.1, 0.05],
    ring: [0.1, 0.1, 0.05],
    pinky: [0.1, 0.1, 0.05],
    splay: 0.2,
  };

  constructor(side: HandSide = 'right', accentColor = 0x38bdf8) {
    this.side = side;
    const mirror = side === 'right' ? 1 : -1;

    const shellMat = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.35,
      roughness: 0.32,
    });
    const jointMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.78,
      roughness: 0.25,
    });
    const tipMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.2,
      roughness: 0.75,
    });
    this.palmLedMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 1.2,
      roughness: 0.25,
    });

    // Wrist collar adapter
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.022, 20), jointMat);
    collar.position.set(0, 0.011, 0);
    collar.castShadow = true;
    this.group.add(collar);

    // Sculpted palm chassis
    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.092, 0.028), shellMat);
    palm.position.set(0, 0.066, 0);
    palm.castShadow = true;
    this.group.add(palm);

    // Dorsal accent plate + LED
    const dorsalPlate = new THREE.Mesh(new THREE.BoxGeometry(0.066, 0.058, 0.008), jointMat);
    dorsalPlate.position.set(0, 0.066, -0.014);
    this.group.add(dorsalPlate);

    const led = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.008, 0.006), this.palmLedMat);
    led.position.set(0, 0.066, -0.017);
    this.group.add(led);

    // Palmar grip pad
    const palmPad = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.062, 0.006), tipMat);
    palmPad.position.set(0, 0.064, 0.015);
    this.group.add(palmPad);

    // Thumb assembly (lateral side: -X for right hand when palm faces +Z, +X for left hand)
    const thumbSide = -mirror;
    this.thumbOppGroup = new THREE.Group();
    this.thumbOppGroup.position.set(thumbSide * 0.044, 0.044, 0.008);
    this.thumbOppGroup.rotation.z = -thumbSide * 0.65;
    this.group.add(this.thumbOppGroup);

    const thumbJoint0 = new THREE.Mesh(new THREE.SphereGeometry(0.012, 14, 14), jointMat);
    this.thumbOppGroup.add(thumbJoint0);

    const thumbMeta = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.011, 0.034, 12), shellMat);
    thumbMeta.position.set(0, 0.017, 0);
    thumbMeta.castShadow = true;
    this.thumbOppGroup.add(thumbMeta);

    this.thumbMcpGroup = new THREE.Group();
    this.thumbMcpGroup.position.set(0, 0.034, 0);
    this.thumbOppGroup.add(this.thumbMcpGroup);

    const thumbJoint1 = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.018, 12), jointMat);
    thumbJoint1.rotation.z = Math.PI / 2;
    this.thumbMcpGroup.add(thumbJoint1);

    const thumbProx = new THREE.Mesh(new THREE.BoxGeometry(0.017, 0.032, 0.016), shellMat);
    thumbProx.position.set(0, 0.016, 0);
    thumbProx.castShadow = true;
    this.thumbMcpGroup.add(thumbProx);

    this.thumbIpGroup = new THREE.Group();
    this.thumbIpGroup.position.set(0, 0.032, 0);
    this.thumbMcpGroup.add(this.thumbIpGroup);

    const thumbDist = new THREE.Mesh(new THREE.CapsuleGeometry(0.0085, 0.016, 6, 12), tipMat);
    thumbDist.position.set(0, 0.015, 0);
    thumbDist.castShadow = true;
    this.thumbIpGroup.add(thumbDist);

    // 4 fingers across top edge of palm (Y = 0.112)
    // Right hand (+Z palm): Index at -X, Pinky at +X
    this.fingers = {
      index: this.createFinger(-mirror * 0.031, 0.112, 0.036, 0.025, 0.02, -mirror * 0.09, shellMat, jointMat, tipMat),
      middle: this.createFinger(-mirror * 0.01, 0.115, 0.04, 0.028, 0.021, -mirror * 0.02, shellMat, jointMat, tipMat),
      ring: this.createFinger(mirror * 0.011, 0.113, 0.037, 0.026, 0.02, mirror * 0.05, shellMat, jointMat, tipMat),
      pinky: this.createFinger(mirror * 0.031, 0.107, 0.03, 0.021, 0.018, mirror * 0.12, shellMat, jointMat, tipMat),
    };

    this.applyAngles(this.currentAngles, 1.0, false);
  }

  private createFinger(
    x: number,
    y: number,
    l1: number,
    l2: number,
    l3: number,
    baseSplay: number,
    shellMat: THREE.Material,
    jointMat: THREE.Material,
    tipMat: THREE.Material
  ): ArticulatedFinger {
    const splayGroup = new THREE.Group();
    splayGroup.position.set(x, y, 0);
    this.group.add(splayGroup);

    const mcpGroup = new THREE.Group();
    splayGroup.add(mcpGroup);

    const j1 = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.017, 12), jointMat);
    j1.rotation.z = Math.PI / 2;
    mcpGroup.add(j1);

    const p1 = new THREE.Mesh(new THREE.BoxGeometry(0.015, l1, 0.015), shellMat);
    p1.position.set(0, l1 * 0.5, 0);
    p1.castShadow = true;
    mcpGroup.add(p1);

    const pipGroup = new THREE.Group();
    pipGroup.position.set(0, l1, 0);
    mcpGroup.add(pipGroup);

    const j2 = new THREE.Mesh(new THREE.CylinderGeometry(0.0072, 0.0072, 0.015, 10), jointMat);
    j2.rotation.z = Math.PI / 2;
    pipGroup.add(j2);

    const p2 = new THREE.Mesh(new THREE.BoxGeometry(0.0135, l2, 0.0135), shellMat);
    p2.position.set(0, l2 * 0.5, 0);
    p2.castShadow = true;
    pipGroup.add(p2);

    const dipGroup = new THREE.Group();
    dipGroup.position.set(0, l2, 0);
    pipGroup.add(dipGroup);

    const tip = new THREE.Mesh(new THREE.CapsuleGeometry(0.0068, l3 * 0.72, 6, 10), tipMat);
    tip.position.set(0, l3 * 0.52, 0);
    tip.castShadow = true;
    dipGroup.add(tip);

    return { splayGroup, mcpGroup, pipGroup, dipGroup, baseSplay };
  }

  public applyAngles(target: FingerAngles, blend = 0.35, grasping = false): void {
    const b = clamp(blend, 0.05, 1.0);
    const c = this.currentAngles;

    c.thumbOpposition = lerp(c.thumbOpposition, clamp(target.thumbOpposition, 0, 1), b);
    c.thumbMcp = lerp(c.thumbMcp, clamp(target.thumbMcp, 0, 1), b);
    c.thumbIp = lerp(c.thumbIp, clamp(target.thumbIp, 0, 1), b);
    c.splay = lerp(c.splay, clamp(target.splay, 0, 1), b);

    const keys = ['index', 'middle', 'ring', 'pinky'] as const;
    for (const k of keys) {
      for (let i = 0; i < 3; i++) {
        c[k][i] = lerp(c[k][i], clamp(target[k][i], 0, 1), b);
      }
    }

    // Apply thumb rotations (folds inward across palm +Z)
    const mirror = this.side === 'right' ? 1 : -1;
    const thumbOppRad = c.thumbOpposition * 1.15;
    const thumbMcpRad = c.thumbMcp * 0.95;
    const thumbIpRad = c.thumbIp * 1.1;

    this.thumbOppGroup.rotation.y = mirror * thumbOppRad;
    this.thumbOppGroup.rotation.x = 0.25 + c.thumbOpposition * 0.55;
    this.thumbMcpGroup.rotation.x = thumbMcpRad;
    this.thumbIpGroup.rotation.x = thumbIpRad;

    // Apply 4 fingers (positive rotation.x curls toward +Z palm)
    const applyOne = (
      finger: ArticulatedFinger,
      ang: [number, number, number]
    ): [number, number, number] => {
      const r0 = ang[0] * 1.48;
      const r1 = ang[1] * 1.62;
      const r2 = ang[2] * 1.18;
      finger.splayGroup.rotation.z = finger.baseSplay * (0.35 + c.splay * 1.45);
      finger.mcpGroup.rotation.x = r0;
      finger.pipGroup.rotation.x = r1;
      finger.dipGroup.rotation.x = r2;
      return [r0, r1, r2];
    };

    const idx = applyOne(this.fingers.index, c.index);
    const mid = applyOne(this.fingers.middle, c.middle);
    const rng = applyOne(this.fingers.ring, c.ring);
    const pnk = applyOne(this.fingers.pinky, c.pinky);

    this.jointRadians = [
      thumbOppRad,
      thumbMcpRad,
      thumbIpRad,
      idx[0], idx[1], idx[2],
      mid[0], mid[1], mid[2],
      rng[0], rng[1], rng[2],
      pnk[0], pnk[1], pnk[2],
      c.splay,
    ];

    if (grasping) {
      this.palmLedMat.color.setHex(0x10b981);
      this.palmLedMat.emissive.setHex(0x10b981);
      this.palmLedMat.emissiveIntensity = 2.0;
    } else {
      this.palmLedMat.color.setHex(0x38bdf8);
      this.palmLedMat.emissive.setHex(0x38bdf8);
      this.palmLedMat.emissiveIntensity = 1.1;
    }
  }

  public getJointVector16(): number[] {
    return [...this.jointRadians];
  }

  /** Average flexion [0..1] across all 5 digits (used for wrap-grasp detection) */
  public getAverageCurl(): number {
    const c = this.currentAngles;
    const fingerAvg =
      (c.index[0] + c.index[1] +
        c.middle[0] + c.middle[1] +
        c.ring[0] + c.ring[1] +
        c.pinky[0] + c.pinky[1]) / 8;
    const thumbAvg = (c.thumbMcp + c.thumbIp) / 2;
    return fingerAvg * 0.78 + thumbAvg * 0.22;
  }
}
