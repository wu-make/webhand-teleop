import type { Language, SceneId } from './types';
import { SCENES } from './i18n';
import { games } from './scenes/arena';
import type { SceneManager } from './scenes/SceneManager';

const $ = (id: string) => document.getElementById(id)!;
const symbols = [
  '<path d="M40 3v10m-12 24-7-12 11-12h16l11 12-7 12M36 20h8" stroke="#1d1a38" fill="none" stroke-linejoin="round" stroke-width="5"/><circle cx="40" cy="39" r="12" fill="#ffdb4d"/><path d="M28 39h24a12 12 0 0 1-24 0" fill="#ff5579"/>',
  '<path d="M15 34l15-8 15 8v14l-15 8-15-8" fill="#6958e8"/><path d="M45 34l15-8 15 8v14l-15 8-15-8" fill="#ffe063"/><path d="M30 12l15-8 15 8v15l-15 8-15-8" fill="#ff5d7d"/><path d="M15 34l15 8 15-8 15 8 15-8M30 12l15 8 15-8M45 20v15M30 42v14M60 42v14" stroke="#201937" stroke-width="2" fill="none"/>',
  '<rect x="7" y="38" width="66" height="14" rx="7" fill="#24213d"/><path stroke="#40d9ac" stroke-dasharray="5 5" stroke-width="6" d="M13 45h55"/><path fill="#ff528c" d="M24 13h24v24H24z"/><circle fill="#594bcf" cx="62" cy="26" r="11"/><path stroke="#212039" stroke-width="2.5" d="M5 22h13M9 30h10"/>',
  '<path d="M8 51V29l16-15M72 51V29L56 14" stroke="#22213c" stroke-width="8" fill="none" stroke-linejoin="round"/><circle cx="40" cy="25" r="12" fill="#ff5a80"/><path d="M21 9l7 4-5 9M59 9l-7 4 5 9" stroke="#f7f5ff" stroke-width="4" fill="none"/><circle cx="40" cy="25" r="5" fill="#ffed89"/>',
];
export function cabinet(lang: Language, select: (id: SceneId) => void) {
  const root = $('cabinet');
  root.replaceChildren();
  games.forEach((id, i) => {
    const b = document.createElement('button');
    b.dataset.level = id;
    b.innerHTML =
      '<svg viewBox="0 0 82 60" aria-hidden="true">' +
      symbols[i] +
      '</svg><span>' +
      SCENES.find((s) => s.id === id)!.shortName[lang] +
      '</span>';
    b.onclick = () => select(id);
    root.append(b);
  });
}
export function labels(l: Language) {
  document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en';
  document
    .querySelectorAll<HTMLElement>('[data-t]')
    .forEach((b) => (b.textContent = b.dataset.t!.split('|')[l === 'zh' ? 0 : 1]));
}
export function updateGame(manager: SceneManager, lang: Language, webcam: boolean) {
  const a = manager.arena,
    id = manager.getSceneId(),
    meta = SCENES.find((s) => s.id === id)!;
  const zh = lang === 'zh',
    running = a.phase === 'playing',
    finished = a.phase === 'finished',
    wait = a.phase === 'countdown';
  const say = (cn: string, en: string) => (zh ? cn : en);
  const set = (id: string, v: string) => {
    const node = $(id);
    if (node.textContent !== v) node.textContent = v;
  };
  const badge = manager.getArcadeState();
  set('mission', '0' + (games.indexOf(id) + 1) + ' / 04    •    ' + (id === 'relay' ? 'DUO' : 'SOLO'));
  set('title-game', id === 'claw-arcade' ? say('星际抓娃娃', 'Cosmic Claw') : meta.shortName[lang]);
  set(
    'goal-game',
    id === 'claw-arcade'
      ? say(
          '把扭蛋放进粉色奖池。扭蛋 100 分，金星 300 分。',
          'Drop capsules in the pink tray for 100 points. The golden star is worth 300.',
        )
      : meta.tip[lang],
  );
  set(
    'how',
    webcam
      ? say(
          '移动手掌，前后控制深度。捏合抓住，张开释放。',
          'Move your hand in 3D. Pinch to pick up, open to let go.',
        )
      : id === 'relay'
        ? say(
            '点选圆柱，移至黄环交接，然后点击右侧托盘。',
            'Click a baton. Move to the hoop to pass it, then click the right pad.',
          )
        : say(
            '点一下抓取，移动，再点一下放下。也可以按空格。',
            'Tap to pick up. Move, then tap to release. Space works too.',
          ),
  );
  set('play', running || wait ? say('结束本局', 'End run') : say('开始挑战   →', 'Start run   →'));
  set('board-time', a.phase === 'ready' ? say('练习', 'Practice') : badge.timeLeftSec + ' s');
  set('board-score', String(a.score).padStart(4, '0') + ' PTS' + (a.combo > 1 ? '   ×' + a.combo : ''));
  set('high', a.challenge ? say('目标 ', 'BEAT ') + a.challenge : say('最佳 ', 'BEST ') + a.high);
  set('daily', say('今日挑战', 'Daily') + '  ' + new Date().toISOString().slice(0, 10));
  $('timer-track').style.transform = 'scaleX(' + a.left / 60 + ')';
  const label = wait
    ? String(Math.max(1, Math.ceil((a.start - performance.now()) / 1000)))
    : running && a.count && performance.now() - a.last < 800
      ? a.combo > 1
        ? 'COMBO ×' + a.combo
        : 'NICE!'
      : '';
  set('callout', label);
  $('callout').hidden = !label;
  $('tally').hidden = !finished;
  if (finished) {
    set('result-grade', badge.grade);
    set(
      'result-line',
      (a.challenge && a.score > a.challenge ? say('挑战成功 ', 'You beat it! ') : say('本局 ', 'Score ')) +
        a.score +
        ' PTS',
    );
    set(
      'result-detail',
      say('完成 ', 'Cleared ') +
        a.count +
        '   ·   ' +
        say('最佳 ', 'Best ') +
        a.high +
        (a.chain >= 2 ? '   ·   ×' + a.chain : ''),
    );
  }
  $('use-pointer').classList.toggle('chosen', !webcam);
  $('use-cam').classList.toggle('chosen', webcam);
  document
    .querySelectorAll<HTMLElement>('[data-level]')
    .forEach((b) => b.setAttribute('aria-pressed', String(id === b.dataset.level)));
}
export function joints(m: SceneManager, lang: Language) {
  const arms = $('arm-select') as HTMLSelectElement;
  arms.replaceChildren(...m.arms.map((a) => new Option(a.id.toUpperCase() + ' · ' + a.config.dof + ' DOF', a.id)));
  arms.hidden = m.arms.length < 2;
  const range = (id: string) => $(id) as HTMLInputElement;
  const sync = () => {
    const a = m.arms[arms.selectedIndex];
    if (!a) return;
    const manual = range('manual');
    manual.checked = !!a.manual;
    $('tilt-row').hidden = a.config.dof !== 6;
    $('elbow-row').hidden = a.config.dof !== 7;
    range('tilt').value = String((a.tilt * 180) / Math.PI);
    range('roll').value = String((a.roll * 180) / Math.PI);
    range('elbow').value = String(((a.swivel ?? 0) * 180) / Math.PI);
    range('tilt').oninput = () => (a.tilt = (Number(range('tilt').value) * Math.PI) / 180);
    range('roll').oninput = () => (a.roll = (Number(range('roll').value) * Math.PI) / 180);
    range('elbow').oninput = () => (a.swivel = (Number(range('elbow').value) * Math.PI) / 180);
    $('clear-motion').onclick = () => {
      a.manual = null;
      a.roll = a.tilt = 0;
      a.swivel = undefined;
      sync();
    };
    manual.onchange = () => {
      a.manual = manual.checked ? a.getTelemetry().jointPositions : null;
      sync();
    };
    const list = $('joint-sliders');
    list.replaceChildren();
    a.manual?.forEach((v, i) => {
      const label = document.createElement('label');
      label.className = 'slider-row';
      const bar = document.createElement('input');
      bar.type = 'range';
      bar.min = '-180';
      bar.max = '180';
      bar.step = '1';
      const caption = document.createElement('span');
      bar.value = String((Math.atan2(Math.sin(v), Math.cos(v)) * 180) / Math.PI);
      const render = () => (caption.textContent = 'J' + (i + 1) + ' · ' + bar.value + '°');
      bar.oninput = () => {
        a.manual![i] = (Number(bar.value) * Math.PI) / 180;
        render();
      };
      render();
      label.append(caption, bar);
      list.append(label);
    });
    if (a.manual) list.title = lang === 'zh' ? '仿真关节角' : 'Simulation joint angles';
  };
  arms.onchange = sync;
  sync();
}
