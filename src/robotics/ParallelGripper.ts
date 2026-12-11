import * as THREE from 'three';
import { clamp } from '../core/filters';

/**
 * Precision 2-finger parallel jaw gripper mounted on the J6 tool flange.
 * Local +Y points along the tool approach axis (outward from flange).
 */
export class ParallelGripper {
  public readonly group = new THREE.Group();
  private leftFinger: THREE.Group;
  private rightFinger: THREE.Group;
  private statusLedMat: THREE.MeshStandardMaterial;
  private closure = 0; // 0 = open, 1 = closed
  private maxHalfGap = 0.044;
  private minHalfGap = 0.008;

  constructor(accentColor = 0x38bdf8) {
    const darkMetal = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      metalness: 0.75,
      roughness: 0.28,
    });
    const machinedSilver = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      metalness: 0.85,
      roughness: 0.22,
    });
    const rubberPad = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      metalness: 0.1,
      roughness: 0.9,
    });
    this.statusLedMat = new THREE.MeshStandardMaterial({
      color: accentColor,
      emissive: accentColor,
      emissiveIntensity: 1.1,
      roughness: 0.3,
    });

    // Palm actuator housing
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.046, 0.046), darkMetal);
    body.position.set(0, 0.023, 0);
    body.castShadow = true;
    this.group.add(body);

    // Linear guide rail
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.014, 0.022), machinedSilver);
    rail.position.set(0, 0.046, 0);
    this.group.add(rail);

    // Status LED strip
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.007, 0.049), this.statusLedMat);
    led.position.set(0, 0.024, 0);
    this.group.add(led);

    // Left & right jaws
    this.leftFinger = this.createJaw(-1, machinedSilver, rubberPad);
    this.rightFinger = this.createJaw(1, machinedSilver, rubberPad);
    this.group.add(this.leftFinger, this.rightFinger);

    this.setClosure(0);
  }

  private createJaw(
    sign: -1 | 1,
    metalMat: THREE.Material,
    padMat: THREE.Material
  ): THREE.Group {
    const jaw = new THREE.Group();

    const carriage = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.022, 0.028), metalMat);
    carriage.position.set(0, 0.056, 0);
    carriage.castShadow = true;
    jaw.add(carriage);

    const finger = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.068, 0.024), metalMat);
    finger.position.set(-sign * 0.003, 0.095, 0);
    finger.castShadow = true;
    jaw.add(finger);

    // Inner friction pad
    const pad = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.044, 0.022), padMat);
    pad.position.set(-sign * 0.009, 0.104, 0);
    jaw.add(pad);

    return jaw;
  }

  public setClosure(closure01: number, grasping = false): void {
    this.closure = clamp(closure01, 0, 1);
    const gap = this.maxHalfGap - (this.maxHalfGap - this.minHalfGap) * this.closure;
    this.leftFinger.position.x = -gap;
    this.rightFinger.position.x = gap;

    if (grasping) {
      this.statusLedMat.color.setHex(0x10b981);
      this.statusLedMat.emissive.setHex(0x10b981);
      this.statusLedMat.emissiveIntensity = 2.0;
    } else if (this.closure > 0.55) {
      this.statusLedMat.color.setHex(0xf59e0b);
      this.statusLedMat.emissive.setHex(0xf59e0b);
      this.statusLedMat.emissiveIntensity = 1.4;
    } else {
      this.statusLedMat.color.setHex(0x38bdf8);
      this.statusLedMat.emissive.setHex(0x38bdf8);
      this.statusLedMat.emissiveIntensity = 1.0;
    }
  }

  public getClosure(): number {
    return this.closure;
  }
}
