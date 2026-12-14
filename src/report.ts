import type { RecordedEpisode, Language } from './types';
import type { SceneManager } from './scenes/SceneManager';
import { SCENES } from './i18n';
import qr from 'qrcode-generator';

export function poster(m: SceneManager, link: string, lang: Language) {
  const a = m.arena;
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 1280;
  const g = c.getContext('2d')!;
  const bg = g.createLinearGradient(0, 0, 1080, 1280);
  bg.addColorStop(0, '#4c3379');
  bg.addColorStop(1, '#111029');
  g.fillStyle = bg;
  g.fillRect(0, 0, 1080, 1280);
  const label = (text: string, x: number, y: number, size: number, color = '#fff') => {
    g.fillStyle = color;
    g.font = 'bold ' + size + 'px "Space Grotesk Variable",Arial';
    g.fillText(text, x, y);
  };
  label('WEBHAND  /  06                            ' + a.seed, 65, 94, 30, '#e1d3ff');
  label(SCENES.find((s) => s.id === m.getSceneId())!.shortName[lang], 64, 219, 82);
  label(a.score + ' PTS', 60, 374, 138, '#caff62');
  label(m.getArcadeState().grade, 865, 374, 151, '#ff97b1');
  g.fillStyle = '#17162d';
  g.fillRect(65, 436, 950, 460);
  g.strokeStyle = '#34304d';
  g.lineWidth = 2;
  for (let x = 75; x < 1014; x += 41) g.strokeRect(x, 442, 41, 448);
  g.beginPath();
  for (const p of a.trace) if (p) g.lineTo(540 + p[0] * 695, 498 + p[2] * 620);
  g.strokeStyle = '#87ffe3';
  g.lineWidth = 5;
  g.stroke();
  label('TCP    X / Z', 93, 866, 24, '#938abf');
  label(
    a.count + ' / ' + a.total + '    ·    ' + (60 - a.left).toFixed(1) + 's    ·    ×' + a.chain,
    68,
    1010,
    47,
  );
  label(
    a.category.toUpperCase() + '   ·   ' + a.mistakes + ' ' + (lang === 'zh' ? '失误' : 'MISSES'),
    68,
    1080,
    27,
    '#feb2ca',
  );
  label(lang === 'zh' ? '扫码挑战我的成绩 ↗' : 'Scan to beat my run ↗', 68, 1185, 36, '#caff62');
  const code = qr(0, 'M');
  code.addData(link);
  code.make();
  const n = code.getModuleCount(),
    u = Math.floor(290 / (n + 8));
  g.fillStyle = '#fff';
  g.fillRect(719, 928, 294, 294);
  g.fillStyle = '#131029';
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      if (code.isDark(i, j)) g.fillRect(866 + (j - n / 2) * u, 1075 + (i - n / 2) * u, u, u);
  const button = document.createElement('a');
  button.href = c.toDataURL('image/png');
  button.download = 'WebHand-' + m.getSceneId() + '-' + a.score + '.png';
  button.click();
}

export function inspect(ep: RecordedEpisode, lang: Language) {
  const zh = lang === 'zh',
    dialog = document.querySelector<HTMLDialogElement>('#inspection')!,
    root = document.getElementById('report')!;
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, t = '') => {
    const el = document.createElement(tag);
    el.textContent = t;
    root.append(el);
    return el;
  };
  root.replaceChildren();
  const { frames: f, meta: b } = ep;
  make('h2', (zh ? '采集质检  ' : 'Episode review  ') + b.episodeId);
  const stale = f.filter(
    (s) =>
      s.controlMode === 'webcam' &&
      Number(!!s.tracking?.left?.observed) + Number(!!s.tracking?.right?.observed) < s.arms.length,
  ).length;
  const invalid = f.filter((s) => s.inputTimeMs !== undefined && s.inputTimeMs > s.timestampMs).length;
  const limited = f.filter((s) => s.arms.some((a) => a.constrained || (a.ikError ?? 0) > 0.001)).length;
  const unique = new Set(f.map((s) => s.inputTimeMs).filter((t) => t !== undefined)).size;
  const maxGap = f.reduce((g, x) => Math.max(x.dtMs, g), 0);
  const maxAge = f.reduce(
    (m, s) => Math.max(m, ...Object.values(s.imageTimes ?? {}).map((t) => s.timestampMs - t)),
    0,
  );
  make(
    'p',
    b.sceneId +
      '   /   ' +
      b.effectiveHz +
      ' Hz   /   ' +
      b.totalSteps +
      (zh ? ' 帧' : ' steps') +
      '   /   ' +
      b.reason +
      '\n' +
      (zh ? '缺图 · 无有效手势 · 未来输入   ' : 'Missing images · incomplete tracking · future input   ') +
      [b.droppedImages ?? 0, stale, invalid].join(' / ') +
      '\n' +
      (zh ? '最大帧间隔 · 最大图像帧龄   ' : 'Max interval · max image age   ') +
      maxGap.toFixed(1) +
      ' / ' +
      maxAge.toFixed(1) +
      ' ms' +
      '\n' +
      (zh ? '受限帧 · 独立视觉输入   ' : 'Constrained steps · distinct vision inputs   ') +
      limited +
      ' / ' +
      unique,
  );
  const c = make('canvas');
  c.width = 1180;
  c.height = 344;
  const ctx = c.getContext('2d')!;
  const bar = make('input');
  bar.type = 'range';
  bar.min = '0';
  bar.max = String(f.length - 1);
  bar.value = '0';
  bar.setAttribute('aria-label', zh ? '采样帧' : 'Sample index');
  const read = make('p');
  const images = (b.cameraNames ?? []).filter((k) => k !== 'depth_mm').map((k) => ({ k, img: make('img') }));
  const release = () =>
    images.forEach(({ img }) => {
      if (img.src) URL.revokeObjectURL(img.src);
      img.removeAttribute('src');
    });
  dialog.onclose = release;
  const draw = () => {
    const i = Number(bar.value),
      s = f[i];
    ctx.fillStyle = '#101024';
    ctx.fillRect(0, 0, c.width, c.height);
    const lines: [string, string, (v: typeof s) => number][] = [
      ['J1  ±180°', '#beadff', (v) => v.arms[0].jointPositions[0] / Math.PI / 2 + 0.5],
      ['TCP Δ  100mm', '#ff98bf', (v) => (v.arms[0].trackingError ?? 0) * 10],
      [zh ? '奖励' : 'Reward', '#caff61', (v) => v.reward],
    ];
    lines.forEach(([name, color, value], r) => {
      const y = 104 + r * 111;
      ctx.fillStyle = color;
      ctx.font = '23px monospace';
      ctx.fillText(name, 15, y - 36);
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 3;
      for (let j = 0; j < f.length; j++)
        ctx.lineTo(
          218 + (940 * j) / Math.max(1, f.length - 1),
          y - 86 * Math.min(1, Math.max(0, value(f[j]))),
        );
      ctx.stroke();
    });
    ctx.fillStyle = '#ffffffaa';
    ctx.fillRect(218 + (940 * i) / Math.max(1, f.length - 1), 0, 2, 344);
    read.textContent =
      '#' +
      s.sampleId +
      '   ' +
      s.timestampMs +
      ' ms   ' +
      s.subtask +
      '   ' +
      (s.taskSuccess ? '✓' : '·') +
      '   ' +
      s.reward +
      '\n' +
      s.arms
        .map(
          (a) =>
            a.id +
            '   XYZ (mm)   ' +
            Object.values(a.eePosition)
              .map((x) => (1000 * x).toFixed(1))
              .join('  '),
        )
        .join('\n');
    release();
    for (const { img, k } of images) {
      const data = ep.images.get(s.images?.[k] ?? '');
      img.alt = k;
      img.hidden = !data;
      if (data) img.src = URL.createObjectURL(new Blob([new Uint8Array(data)], { type: 'image/jpeg' }));
    }
  };
  bar.oninput = draw;
  draw();
  dialog.showModal();
}
