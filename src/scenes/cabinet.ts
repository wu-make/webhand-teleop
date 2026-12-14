import * as T from 'three';
import { seeded } from './arena';
import type { SceneId } from '../types';

export function buildCabinet(group: T.Group, level: SceneId) {
  const rand = seeded('webhand-6' + level);
  const themes: Partial<Record<SceneId, [string, string, string, string]>> = {
    chef: ['ORBIT', 'DINER', '#812655', '#ff9d70'],
    factory: ['FACTORY', 'RUSH', '#0c586d', '#0bd497'],
    precision: ['PIN', 'POINT', '#263e93', '#62bdeb'],
    gravity: ['GRAVITY', 'LAB', '#682990', '#fa78ca'],
    relay: ['AIR', 'RELAY', '#123659', '#6bbdda'],
    sort: ['COLOR', 'RUSH', '#432484', '#fb499d'],
    tower: ['STACK', 'ATTACK', '#2f3666', '#7c6bfb'],
  };
  const theme = themes[level] ?? ['COSMIC', 'CLAW', '#392276', '#c071fc'];
  const surface = (paint: (c: CanvasRenderingContext2D) => void) => {
    const el = document.createElement('canvas');
    el.width = 1536;
    el.height = 1024;
    paint(el.getContext('2d')!);
    const tex = new T.CanvasTexture(el);
    tex.colorSpace = T.SRGBColorSpace;
    tex.anisotropy = 4;
    return new T.MeshBasicMaterial({ map: tex, toneMapped: false });
  };
  const backdrop = surface((c) => {
    const g = c.createLinearGradient(0, 0, 0, 1024);
    g.addColorStop(0, '#0e1134');
    g.addColorStop(0.48, theme[2]);
    g.addColorStop(1, theme[3]);
    c.fillStyle = g;
    c.fillRect(0, 0, 1536, 1024);
    for (let i = 0; i < 265; i++) {
      const x = 1536 * rand(),
        y = rand() * 1000,
        sz = rand() * 2.5 + 0.5;
      c.fillStyle = i % 4 ? '#ecebffb0' : '#9af8f5';
      c.beginPath();
      c.arc(x, y, sz, 0, Math.PI * 2);
      c.fill();
      if (i % 12 === 0) {
        c.fillRect(x - 1, y - 9, 2, 18);
        c.fillRect(x - 8, y - 1, 16, 2);
      }
    }
    c.save();
    c.translate(1180, 564);
    c.rotate(-0.4);
    c.strokeStyle = '#fed0fc';
    c.lineWidth = 8;
    c.beginPath();
    c.ellipse(0, 0, 154, 33, 0, 0, 2 * Math.PI);
    c.stroke();
    const p = c.createLinearGradient(0, -114, 0, 108);
    p.addColorStop(0, '#ffcf8b');
    p.addColorStop(0.46, '#fd81bc');
    p.addColorStop(1, '#774ecb');
    c.fillStyle = p;
    c.beginPath();
    c.arc(0, 0, 96, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#fff5b3';
    c.beginPath();
    c.ellipse(0, 0, 154, 33, 0, 0, Math.PI);
    c.stroke();
    c.restore();
    c.save();
    c.translate(374, 534);
    c.rotate(-0.12);
    c.textAlign = 'center';
    c.font = 'italic 900 94px Arial';
    const pair = theme;
    c.font = 'italic 900 ' + (theme[0].length > 6 ? 74 : 93) + 'px Arial';
    for (let i = 0; i < 2; i++) {
      c.fillStyle = '#331b60';
      c.fillText(pair[i], 0, 90 * i + 9);
      c.fillStyle = i ? '#d0ff60' : '#ffffff';
      c.fillText(pair[i], 0, i * 90);
    }
    c.restore();
    for (let i = 0; i < 3; i++) {
      c.fillStyle = ['#6542aa', '#402879', '#231d55'][i];
      c.beginPath();
      c.moveTo(0, 1024);
      for (let j = 0; j < 28; j++) c.lineTo(j * 60, 750 + 72 * i - rand() * 100);
      c.lineTo(1536, 1024);
      c.fill();
    }
    c.strokeStyle = theme[3];
    c.lineWidth = 3;
    for (let i = 0; i < 6; i++) {
      c.beginPath();
      c.moveTo(120 + i * 23, 724);
      c.lineTo(134 + i * 23, 703);
      c.stroke();
    }
    c.textAlign = 'right';
    c.fillStyle = '#fbf5ff';
    c.font = 'bold 22px monospace';
    c.fillText('WH  /  06     ✦', 1430, 725);
    c.strokeStyle = '#b7a1ff';
    c.lineWidth = 8;
    c.strokeRect(6, 6, 1524, 1012);
  });
  const wall = new T.Mesh(new T.PlaneGeometry(1.72, 1.15), backdrop);
  wall.position.set(0, 0.568, -0.45);
  group.add(wall);
  const grid = surface((c) => {
    const g = c.createLinearGradient(0, 0, 0, 1024);
    g.addColorStop(0, '#483385');
    g.addColorStop(1, '#171539');
    c.fillStyle = g;
    c.fillRect(0, 0, 1536, 1024);
    c.fillStyle = '#b5acff38';
    for (let i = 0; i <= 1536; i += 96) {
      c.fillRect(i, 0, 2, 1024);
      c.fillRect(0, i, 1536, 2);
    }
    c.strokeStyle = '#937cff';
    c.lineWidth = 5;
    c.strokeRect(20, 20, 1496, 984);
    c.strokeStyle = '#54ded9';
    c.lineWidth = 9;
    c.beginPath();
    c.moveTo(64, 966);
    c.lineTo(1452, 966);
    c.stroke();
    for (let i = 0; i < 2; i++)
      for (let j = 0; j < 6; j++) {
        c.save();
        c.translate(i ? 1480 : 58, 450 + j * 43);
        c.rotate(0.7);
        c.fillStyle = '#f9d07a';
        c.fillRect(-9, -9, 18, 18);
        c.restore();
      }
  });
  const floor = new T.Mesh(new T.PlaneGeometry(1.56, 1.11), grid);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, 0.11);
  group.add(floor);
  const shadows = new T.Mesh(new T.PlaneGeometry(1.56, 1.11), new T.ShadowMaterial({ opacity: 0.32 }));
  shadows.position.set(0, 0.0003, 0.11);
  shadows.rotation.x = -Math.PI / 2;
  shadows.receiveShadow = true;
  group.add(shadows);
  const metal = new T.MeshStandardMaterial({ color: 0x382967, roughness: 0.45, metalness: 0.17 });
  const base = new T.Mesh(new T.BoxGeometry(1.57, 0.09, 1.12), metal);
  base.position.set(0, -0.046, 0.11);
  group.add(base);
  const edge = new T.Mesh(
    new T.BoxGeometry(1.54, 0.016, 0.016),
    new T.MeshBasicMaterial({ color: 0x45ecd7 }),
  );
  edge.position.set(0, -0.042, 0.674);
  group.add(edge);
  for (const x of [-0.774, 0.774]) {
    const post = new T.Mesh(new T.BoxGeometry(0.022, 1, 0.024), new T.MeshBasicMaterial({ color: 0xfa87c2 }));
    post.position.set(x, 0.5, -0.42);
    group.add(post);
  }
}
