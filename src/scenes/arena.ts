import * as T from 'three';
import type { SceneId } from '../types';
import type { WorkspaceObjectManager } from '../robotics/WorkspaceObjects';
import type { RobotArm } from '../robotics/RobotArm';
export const games: SceneId[] = [
  'claw-arcade',
  'tower',
  'sort',
  'relay',
  'precision',
  'chef',
  'gravity',
  'factory',
];
export function seeded(seed: string) {
  let s = 2166136261;
  for (const c of seed) s = Math.imul(s ^ c.charCodeAt(0), 16777619);
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
export class Arena {
  phase: 'ready' | 'countdown' | 'playing' | 'finished' = 'ready';
  seed = new Date().toISOString().slice(0, 10);
  start = 0;
  left = 60;
  score = 0;
  high = 0;
  combo = 0;
  last = 0;
  points = new Set<string>();
  count = 0;
  chain = 0;
  private log: number[][] = [];
  private previous: number[][] = [];
  private marker?: T.Mesh;
  ghost = true;
  private key = '';
  challenge = 0;
  expectedInput = 'mouse';
  category = '6-mouse';
  cleared = false;
  total = 0;
  medals = 0;
  attempts = 0;
  mistakes = 0;
  private rejected = new Set<string>();
  get trace() {
    return this.log;
  }

  private complete() {
    if (!this.total || this.count < this.total) return;
    this.cleared = true;
    this.finish();
  }
  recall(id: SceneId, rigid: boolean) {
    this.key = 'wh6:' + id + ':' + this.seed + ':' + rigid + ':' + this.category;
    try {
      const saved = JSON.parse(localStorage.getItem(this.key) ?? '{}');
      this.high = Number(saved.score) || 0;
      this.previous = Array.isArray(saved.log) ? saved.log : [];
    } catch {
      this.high = 0;
      this.previous = [];
    }
  }
  private lastFrame = -1;
  begin(id: SceneId, objects: WorkspaceObjectManager, group: T.Group, now: number) {
    this.reset();
    this.recall(id, objects.realistic);
    this.total = objects.objects.length;
    const random = seeded(this.seed);
    for (const o of objects.objects) {
      o.mesh.position.x += (random() - 0.5) * 0.044;
      o.mesh.position.z += (random() - 0.5) * 0.032;
      if (['sort', 'factory', 'gravity'].includes(id)) o.onBelt = true;
    }
    this.marker = new T.Mesh(
      new T.IcosahedronGeometry(0.027, 1),
      new T.MeshBasicMaterial({ color: 0xfff6cc, wireframe: true, transparent: true, opacity: 0.72 }),
    );
    this.marker.visible = false;
    group.add(this.marker);
    this.phase = 'countdown';
    this.start = now + 3000;
  }
  reset() {
    this.phase = 'ready';
    this.left = 60;
    this.score = this.combo = this.last = this.chain = this.count = 0;
    this.points.clear();
    this.rejected.clear();
    this.cleared = false;
    this.total = 0;
    this.attempts = 0;
    this.mistakes = 0;
    this.medals = 0;
    this.log = [];
    this.previous = [];
    this.lastFrame = -1;
    if (this.marker) {
      this.marker.removeFromParent();
      this.marker.geometry.dispose();
      (this.marker.material as T.Material).dispose();
      this.marker = undefined;
    }
  }
  finish() {
    if (this.phase === 'playing') this.end();
    else if (this.phase === 'countdown') this.reset();
  }
  tick(now: number) {
    if (this.phase === 'countdown' && now >= this.start) this.phase = 'playing';
    if (this.phase !== 'playing') return;
    this.left = Math.max(0, (this.start + 60000 - now) / 1000);
    if (now - this.last >= 6500) this.combo = 0;
    if (!this.left) this.end();
  }
  private end() {
    this.medals = Number(this.count > 0) + Number(this.chain >= 3 || this.count >= 3) + Number(this.cleared);
    this.phase = 'finished';
    if (this.marker) this.marker.visible = false;
    if (this.score > this.high) {
      this.high = this.score;
      try {
        localStorage.setItem(this.key, JSON.stringify({ score: this.score, log: this.log }));
      } catch {}
    }
  }
  award(now: number, id: SceneId, world: WorkspaceObjectManager, arms: RobotArm[]) {
    if (this.phase !== 'playing') return;
    const frame = Math.max(0, Math.floor((now - this.start) / 100));
    if (frame !== this.lastFrame) {
      this.lastFrame = frame;
      const p = arms[0].getTcpWorldPosition();
      this.log[frame] = [p.x, p.y, p.z].map((x) => Number(x.toFixed(3)));
      if (this.marker) {
        this.marker.visible = this.ghost && !!this.previous[frame];
        if (this.marker.visible) this.marker.position.fromArray(this.previous[frame]);
      }
    }
    const list = world.objects.filter((o) => o.inTargetZone && o.lifted);
    if (id === 'tower') {
      const levels = world.stableLayers();
      if (levels > this.count) {
        this.count = levels;
        this.score = levels * (levels + 1) * 50;
        this.last = now;
      }
      this.complete();
      return;
    }
    for (const o of world.objects) if (!o.inTargetZone) this.rejected.delete(o.id);
    for (const o of list) {
      if (this.points.has(o.id)) continue;
      if ((id === 'relay' || id === 'factory') && !o.delivered) continue;
      let bonus = 0;
      if (id === 'chef' && (o.id !== 'dish' + this.count || this.rejected.has(o.id))) {
        if (!this.rejected.has(o.id)) this.mistakes++;
        this.rejected.add(o.id);
        continue;
      }
      if (['sort', 'factory', 'precision'].includes(id)) {
        const z = world.zones.find((z) => z.id === o.label)!;
        const dx = Math.abs(o.mesh.position.x - z.center.x),
          dz = Math.abs(o.mesh.position.z - z.center.z);
        if (dx > z.halfSize.x || dz > z.halfSize.y || (id === 'precision' && Math.hypot(dx, dz) > 0.058)) {
          if (!this.rejected.has(o.id)) {
            this.combo = 0;
            this.mistakes++;
            this.score = Math.max(0, this.score - 25);
            this.rejected.add(o.id);
          }
          continue;
        }
        if (id === 'precision') bonus = Math.max(0, 100 - 5 * Math.round(Math.hypot(dx, dz) * 350));
      }
      this.points.add(o.id);
      this.combo = this.count && now - this.last < 6500 ? this.combo + 1 : 1;
      this.chain = Math.max(this.chain, this.combo);
      this.score +=
        bonus + (o.shape === 'trophy' || id === 'relay' ? 300 : 100) + 25 * Math.min(4, this.combo - 1);
      this.count++;
      this.last = now;
    }
    this.complete();
  }
}
export function makeCourse(id: SceneId, w: WorkspaceObjectManager, group: T.Group) {
  const mint = 0x39e3ae,
    pink = 0xff528c,
    sky = 0x548aff,
    orange = 0xff9a23;
  const zone = (name: string, x: number, z: number, color: number, size = 0.22) =>
    w.addTargetZone({ id: name, position: [x, 0, z], width: size, depth: size, color });
  const box = (x: number, y: number, z: number, a: number, b: number, c: number, color: number) => {
    const mesh = new T.Mesh(
      new T.BoxGeometry(a, b, c),
      new T.MeshStandardMaterial({ color, roughness: 0.46 }),
    );
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };
  if (id === 'precision') {
    const colors = [pink, sky, mint];
    for (let i = 0; i < 3; i++) {
      const z = 0.095 + i * 0.18,
        label = 'pin' + i;
      zone(label, 0.255, z, colors[i], 0.128);
      const ring = new T.Mesh(
        new T.RingGeometry(0.023, 0.027, 48),
        new T.MeshBasicMaterial({ color: colors[i], side: T.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(0.255, 0.005, z);
      group.add(ring);
      w.addObject({
        id: label,
        label,
        shape: 'cylinder',
        color: colors[i],
        size: 0.059,
        position: [-0.24, 0.04, 0.095 + ((i + 1) % 3) * 0.18],
      });
    }
  } else if (id === 'chef') {
    w.addTargetZone({
      id: 'soup',
      position: [0.29, 0, 0.26],
      width: 0.265,
      depth: 0.265,
      color: orange,
      style: 'bowl',
    });
    (['tomato', 'carrot', 'pepper'] as const).forEach((shape, i) =>
      w.addObject({
        id: 'dish' + i,
        label: shape,
        shape,
        color: [0xff443e, orange, mint][i],
        position: [-0.29 + (i % 2) * 0.18, 0.04, [0.28, 0.13, 0.44][i]],
      }),
    );
  } else if (id === 'gravity') {
    zone('dock', 0.32, 0.28, mint, 0.255);
    for (let i = 0; i < 5; i++) {
      const o = w.addObject({
        id: 'planet' + i,
        label: 'planet',
        shape: 'sphere',
        color: [pink, mint, sky, orange, 0xd6b1ff][i],
        size: 0.067,
        position: [-0.21, 0.04, 0.25],
      });
      o.onBelt = true;
      const ring = new T.Mesh(
        new T.TorusGeometry(0.048, 0.003, 6, 32),
        new T.MeshBasicMaterial({ color: 0xffe3ad }),
      );
      ring.rotation.x = 1.17;
      o.mesh.add(ring);
    }
  } else if (id === 'factory') {
    zone('pink', 0.36, 0.135, pink, 0.208);
    zone('mint', 0.36, 0.422, mint, 0.208);
    box(-0.34, -0.006, 0.24, 0.235, 0.018, 0.74, 0x18263b);
    for (let i = 0; i < 4; i++)
      w.addObject({
        id: 'cargo' + i,
        label: i % 2 ? 'pink' : 'mint',
        shape: 'cube',
        size: 0.069,
        color: i % 2 ? pink : mint,
        position: [-0.35, 0.04, 0.05 + i * 0.137],
      }).onBelt = true;
    const gate = new T.Mesh(
      new T.TorusGeometry(0.102, 0.006, 10, 40),
      new T.MeshBasicMaterial({ color: 0xffd465 }),
    );
    gate.position.set(0, 0.23, 0.25);
    group.add(gate);
  } else if (id === 'tower') {
    zone('stack', 0.235, 0.26, mint, 0.24);
    for (let i = 0; i < 6; i++) {
      const x = -0.39 + (i % 3) * 0.148,
        z = 0.17 + Math.floor(i / 3) * 0.19;
      const o = w.addObject({
        id: 'block' + i,
        shape: 'cube',
        size: 0.082,
        label: 'block',
        color: [mint, pink, sky, orange, 0xa783ff, 0xffdd48][i],
        position: [x, 0.041, z],
      });
      o.graspRadius = 0.083;
      const cap = box(0, 0.041, 0, 0.049, 0.002, 0.049, 0xfffbeb);
      o.mesh.add(cap);
    }
  } else if (id === 'sort') {
    zone('pink', 0.3, 0.14, pink);
    zone('mint', 0.3, 0.425, mint);
    box(-0.235, -0.006, 0.23, 0.38, 0.018, 0.76, 0x10152f);
    for (let k = 0; k < 2; k++)
      for (let i = 0; i < 18; i++)
        box(-0.44 + k * 0.41, 0.008, -0.11 + i * 0.04, 0.018, 0.012, 0.023, i % 2 ? 0xfbc05b : 0x423e65);
    for (let i = 0; i < 8; i++) {
      const isPink = [0, 3, 4, 7].includes(i);
      const o = w.addObject({
        id: 'parcel' + i,
        label: isPink ? 'pink' : 'mint',
        shape: isPink ? 'cube' : 'cylinder',
        color: isPink ? pink : mint,
        position: [-0.32 + (i % 2) * 0.165, 0.044, 0.04 + Math.floor(i / 2) * 0.144],
      });
      o.onBelt = true;
    }
  } else if (id === 'relay') {
    zone('landing', 0.38, 0.32, pink);
    for (let i = 0; i < 3; i++)
      w.addObject({
        id: 'baton' + i,
        label: 'baton',
        shape: 'cylinder',
        size: 0.075,
        color: [orange, mint, sky][i],
        position: [-0.4, 0.052, 0.12 + 0.15 * i],
      });
    const ring = new T.Mesh(
      new T.TorusGeometry(0.104, 0.004, 10, 40),
      new T.MeshBasicMaterial({ color: 0xffcd44 }),
    );
    ring.position.set(0, 0.23, 0.25);
    group.add(ring);
  }
}
