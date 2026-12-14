import * as THREE from 'three';
import type { ArticulatedStateTelemetry } from '../types';
import type { RobotArm } from './RobotArm';
import { clamp, lerp } from '../core/filters';

/**
 * Interactive Kitchen articulated cabinet featuring:
 *  - A sliding pull-out drawer (grasp the silver handle and pull along +Z to open)
 *  - A tactile appliance power button on top (tap with TCP to toggle ON/OFF)
 */
export class KitchenArticulatedUnit {
  public readonly group = new THREE.Group();
  private drawerGroup = new THREE.Group();
  private handleMarker = new THREE.Object3D();
  private buttonMesh: THREE.Mesh;
  private buttonLedMat: THREE.MeshStandardMaterial;

  private drawerOpen = 0; // 0 = closed, 1 = open
  private readonly maxSlide = 0.14;
  private buttonPressed = false;
  private buttonCooldown = 0;
  private touchingButton = false;
  private drawerGrabbedBy: RobotArm | null = null;
  private grabStartZ = 0;
  private grabStartOpen = 0;

  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();

  constructor(position: [number, number, number] = [0.36, 0, -0.02]) {
    this.group.position.set(position[0], position[1], position[2]);

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.15 });
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x92623a, roughness: 0.6 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.85, roughness: 0.22 });

    // Outer cabinet housing (top + sides + back)
    const cabinet = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.125, 0.22), bodyMat);
    cabinet.position.set(0, 0.0625, 0);
    cabinet.castShadow = true;
    cabinet.receiveShadow = true;
    this.group.add(cabinet);

    // Sliding drawer tray + front panel + handle
    this.drawerGroup.position.set(0, 0.052, 0.015);
    this.group.add(this.drawerGroup);

    const drawerBox = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.075, 0.19), woodMat);
    drawerBox.castShadow = true;
    this.drawerGroup.add(drawerBox);

    const frontFace = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.09, 0.016), woodMat);
    frontFace.position.set(0, 0, 0.102);
    frontFace.castShadow = true;
    this.drawerGroup.add(frontFace);

    const handleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.11, 14), steelMat);
    handleBar.rotation.z = Math.PI / 2;
    handleBar.position.set(0, 0.004, 0.13);
    handleBar.castShadow = true;
    this.drawerGroup.add(handleBar);

    const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.024, 10), steelMat);
    postL.rotation.x = Math.PI / 2;
    postL.position.set(-0.042, 0.004, 0.118);
    const postR = postL.clone();
    postR.position.x = 0.042;
    this.drawerGroup.add(postL, postR);

    this.handleMarker.position.set(0, 0.004, 0.132);
    this.drawerGroup.add(this.handleMarker);

    // Tactile top power button
    const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.012, 22), steelMat);
    bezel.position.set(0, 0.131, 0.01);
    this.group.add(bezel);

    this.buttonLedMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.7,
      roughness: 0.25,
    });
    this.buttonMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.016, 22), this.buttonLedMat);
    this.buttonMesh.position.set(0, 0.141, 0.01);
    this.buttonMesh.castShadow = true;
    this.group.add(this.buttonMesh);
  }

  public reset(): void {
    this.drawerOpen = 0;
    this.buttonPressed = false;
    this.buttonCooldown = 0;
    this.touchingButton = false;
    this.drawerGrabbedBy = null;
    this.syncVisuals();
  }

  public setDrawerOpen(v: number): void {
    this.drawerOpen = clamp(v, 0, 1);
    this.syncVisuals();
  }

  public toggleButton(): void {
    this.buttonPressed = !this.buttonPressed;
    this.syncVisuals();
  }

  private syncVisuals(): void {
    this.drawerGroup.position.z = 0.015 + this.drawerOpen * this.maxSlide;
    this.buttonMesh.position.y = this.buttonPressed ? 0.135 : 0.141;
    if (this.buttonPressed) {
      this.buttonLedMat.color.setHex(0x10b981);
      this.buttonLedMat.emissive.setHex(0x10b981);
      this.buttonLedMat.emissiveIntensity = 1.6;
    } else {
      this.buttonLedMat.color.setHex(0xf59e0b);
      this.buttonLedMat.emissive.setHex(0xf59e0b);
      this.buttonLedMat.emissiveIntensity = 0.65;
    }
  }

  public update(arms: RobotArm[], dt: number): { buttonToggled: boolean } {
    let buttonToggled = false;
    if (this.buttonCooldown > 0) this.buttonCooldown = Math.max(0, this.buttonCooldown - dt);
    this.group.updateMatrixWorld(true);
    this.handleMarker.getWorldPosition(this.tmpB);
    const btnWorld = this.buttonMesh.getWorldPosition(new THREE.Vector3());
    let contact = false;

    for (const arm of arms) {
      const tcp = arm.getTcpWorldPosition(this.tmpA);
      const closure = arm.getGripperClosure();

      // 1. Check button press contact
      const distance = tcp.distanceTo(btnWorld);
      if (distance < (this.touchingButton ? 0.077 : 0.062)) contact = true;
      if (!this.touchingButton && this.buttonCooldown <= 0 && distance < 0.062) {
        this.buttonPressed = !this.buttonPressed;
        this.buttonCooldown = 0.75;
        buttonToggled = true;
      }

      // 2. Check drawer handle grasp & slide along +Z
      if (this.drawerGrabbedBy === arm) {
        if (closure < 0.35 || tcp.distanceTo(this.tmpB) > 0.18) {
          this.drawerGrabbedBy = null;
        } else {
          const dz = tcp.z - this.grabStartZ;
          this.drawerOpen = clamp(this.grabStartOpen + dz / this.maxSlide, 0, 1);
        }
      } else if (!this.drawerGrabbedBy && closure >= 0.55 && tcp.distanceTo(this.tmpB) < 0.095) {
        this.drawerGrabbedBy = arm;
        this.grabStartZ = tcp.z;
        this.grabStartOpen = this.drawerOpen;
      }
    }

    this.syncVisuals();
    this.touchingButton = contact;
    return { buttonToggled };
  }

  public getState(): ArticulatedStateTelemetry {
    return {
      drawerOpen: Number(this.drawerOpen.toFixed(3)),
      buttonPressed: this.buttonPressed,
    };
  }
}

interface PianoKeyItem {
  note: string;
  freq: number;
  x: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshStandardMaterial;
  baseColor: number;
  depress: number;
  wasPressed: boolean;
  cooldown: number;
}

/**
 * Interactive 8-key 3D octave keyboard with WebAudio polyphonic marimba/piano synthesis.
 * Dual robot arms strike glowing keys in real time!
 */
export class InteractivePiano {
  public readonly group = new THREE.Group();
  private keys: PianoKeyItem[] = [];
  private audioCtx: AudioContext | null = null;
  public audioEnabled = true;
  private readonly tmpPos = new THREE.Vector3();

  private static readonly NOTES: Array<{ note: string; freq: number; color: number }> = [
    { note: 'C4', freq: 261.63, color: 0xf43f5e },
    { note: 'D4', freq: 293.66, color: 0xf97316 },
    { note: 'E4', freq: 329.63, color: 0xeab308 },
    { note: 'F4', freq: 349.23, color: 0x22c55e },
    { note: 'G4', freq: 392.0, color: 0x06b6d4 },
    { note: 'A4', freq: 440.0, color: 0x3b82f6 },
    { note: 'B4', freq: 493.88, color: 0x8b5cf6 },
    { note: 'C5', freq: 523.25, color: 0xec4899 },
  ];

  constructor() {
    this.group.position.set(0, 0, 0.24);

    // Sleek piano console deck
    const deck = new THREE.Mesh(
      new THREE.BoxGeometry(0.98, 0.06, 0.28),
      new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.65, roughness: 0.3 }),
    );
    deck.position.set(0, 0.03, 0);
    deck.castShadow = true;
    deck.receiveShadow = true;
    this.group.add(deck);

    const spacing = 0.112;
    const startX = -((InteractivePiano.NOTES.length - 1) * spacing) / 2;

    InteractivePiano.NOTES.forEach((n, i) => {
      const x = startX + i * spacing;
      const mat = new THREE.MeshStandardMaterial({
        color: 0xf8fafc,
        emissive: n.color,
        emissiveIntensity: 0.22,
        roughness: 0.22,
        metalness: 0.12,
      });
      const keyMesh = new THREE.Mesh(new THREE.BoxGeometry(0.096, 0.032, 0.22), mat);
      keyMesh.position.set(x, 0.076, 0.01);
      keyMesh.castShadow = true;
      keyMesh.receiveShadow = true;
      this.group.add(keyMesh);

      // Colored front strip
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(0.088, 0.008, 0.025),
        new THREE.MeshStandardMaterial({
          color: n.color,
          emissive: n.color,
          emissiveIntensity: 0.9,
        }),
      );
      strip.position.set(0, 0.017, 0.09);
      keyMesh.add(strip);

      this.keys.push({
        note: n.note,
        freq: n.freq,
        x,
        mesh: keyMesh,
        mat,
        baseColor: n.color,
        depress: 0,
        wasPressed: false,
        cooldown: 0,
      });
    });
  }

  public getKeyWorldPosition(index: number): { x: number; y: number; z: number } {
    const k = this.keys[clamp(index, 0, this.keys.length - 1)];
    return { x: k.x, y: 0.1, z: 0.25 };
  }

  public unlockAudio(): void {
    if (!this.audioCtx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
  }

  public triggerKey(index: number): void {
    const k = this.keys[index];
    if (!k) return;
    k.depress = 1;
    k.cooldown = 0.24;
    this.playNote(k.freq);
  }

  private playNote(freq: number): void {
    if (!this.audioEnabled) return;
    if (!this.audioCtx) return;
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    const now = this.audioCtx.currentTime;
    const osc1 = this.audioCtx.createOscillator();
    const osc2 = this.audioCtx.createOscillator();
    const gain = this.audioCtx.createGain();

    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, now);

    const g2 = this.audioCtx.createGain();
    g2.gain.setValueAtTime(0.18, now);

    osc1.connect(gain);
    osc2.connect(g2);
    g2.connect(gain);
    gain.connect(this.audioCtx.destination);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.65);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.68);
    osc2.stop(now + 0.68);
  }

  public update(arms: RobotArm[], dt: number): string | null {
    let triggeredNote: string | null = null;
    for (const k of this.keys) {
      if (k.cooldown > 0) k.cooldown = Math.max(0, k.cooldown - dt);

      let pressedNow = false;
      for (const arm of arms) {
        arm.getTcpWorldPosition(this.tmpPos);
        if (
          Math.abs(this.tmpPos.x - k.x) < 0.052 &&
          Math.abs(this.tmpPos.z - 0.25) < 0.135 &&
          this.tmpPos.y < 0.125
        ) {
          pressedNow = true;
          break;
        }
      }

      if (pressedNow && !k.wasPressed && k.cooldown <= 0) {
        k.depress = 1;
        k.cooldown = 0.2;
        triggeredNote = k.note;
        this.playNote(k.freq);
      }
      k.wasPressed = pressedNow;

      k.depress = lerp(k.depress, pressedNow ? 0.85 : 0, 1 - Math.exp(-16 * dt));
      k.mesh.position.y = 0.076 - k.depress * 0.018;
      k.mat.emissiveIntensity = 0.18 + k.depress * 2.2;
    }
    return triggeredNote;
  }
}
