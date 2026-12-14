import * as T from 'three';
import type { SceneId } from '../types';
import type { WorkspaceObjectManager } from '../robotics/WorkspaceObjects';
import type { RobotArm } from '../robotics/RobotArm';
export const games: SceneId[] = ['claw-arcade', 'tower', 'sort', 'relay'];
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
  recall(id: SceneId, rigid: boolean) {
    this.key = 'wh5:' + id + ':' + this.seed + ':' + rigid;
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
    const random = seeded(this.seed);
    for (const o of objects.objects) {
      o.mesh.position.x += (random() - 0.5) * 0.044;
      o.mesh.position.z += (random() - 0.5) * 0.032;
      if (id === 'sort') o.onBelt = true;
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
    if (this.phase === 'playing') this.tick(this.start + 60000);
    else if (this.phase === 'countdown') this.reset();
  }
  tick(now: number) {
    if (this.phase === 'countdown' && now >= this.start) this.phase = 'playing';
    if (this.phase !== 'playing') return;
    this.left = Math.max(0, (this.start + 60000 - now) / 1000);
    if (!this.left) {
      this.phase = 'finished';
      if (this.marker) this.marker.visible = false;
      if (this.score > this.high) {
        this.high = this.score;
        try {
          localStorage.setItem(this.key, JSON.stringify({ score: this.score, log: this.log }));
        } catch {}
      }
    }
  }
  award(now: number, id: SceneId, world: WorkspaceObjectManager, arms: RobotArm[]) {
    if (this.phase !== 'playing') return;
    const frame = Math.floor((now - this.start) / 100);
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
      const tower = list.sort((a, b) => a.mesh.position.y - b.mesh.position.y);
      let levels = 0,
        base = world.zones[0].center;
      for (const o of tower) {
        const p = o.mesh.position;
        if (
          Math.abs((levels + 0.5) * 0.082 - p.y) < 0.016 &&
          Math.hypot(p.x - base.x, p.z - base.z) < (levels ? 0.06 : 0.095)
        ) {
          levels++;
          base = p;
        }
      }
      if (levels > this.count) {
        this.count = levels;
        this.score = levels * (levels + 1) * 50;
        this.last = now;
      }
      return;
    }
    for (const o of list) {
      if (this.points.has(o.id)) continue;
      if (id === 'relay' && !o.delivered) continue;
      if (id === 'sort') {
        const z = world.zones.find((z) => z.id === o.label)!;
        if (Math.abs(o.mesh.position.z - z.center.z) > z.halfSize.y) continue;
      }
      this.points.add(o.id);
      this.combo = this.count && now - this.last < 6500 ? this.combo + 1 : 1;
      this.chain = Math.max(this.chain, this.combo);
      this.score += (o.shape === 'trophy' || id === 'relay' ? 300 : 100) + 25 * Math.min(4, this.combo - 1);
      this.count++;
      this.last = now;
    }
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
    const mesh = new T.Mesh(new T.BoxGeometry(a, b, c), new T.MeshStandardMaterial({ color, roughness: 0.46 }));
    mesh.position.set(x, y, z);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    group.add(mesh);
    return mesh;
  };
  if (id === 'tower') {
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
