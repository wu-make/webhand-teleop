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
  '<circle cx="40" cy="30" r="23" fill="#473d83"/><circle cx="40" cy="30" r="16" fill="#fff4de"/><circle cx="40" cy="30" r="9" fill="#ff6996"/><path stroke="#231836" stroke-width="4" d="M40 30 63 7m-9 3h7v7"/>',
  '<path d="M28 45V32a11 11 0 1 1 2-20q10-12 20 0a11 11 0 1 1 2 20v13Z" fill="#fff" stroke="#312844" stroke-width="3"/><path fill="#ff6559" d="M26 38h28v10H26z"/><path stroke="#312844" stroke-width="3" d="M36 35V23m8 12V23"/>',
  '<circle cx="40" cy="30" r="20" fill="#6647ce"/><path fill="#fe87be" d="M20 30Q45 39 57 19A20 20 0 0 1 20 30"/><ellipse cx="40" cy="30" rx="34" ry="9" stroke="#fff3aa" stroke-width="4" transform="rotate(-29,40,30)" fill="none"/>',
  '<path fill="#26223c" d="M12 48V19l17 10V18l15 10V14h13l4 34Z"/><path stroke="#8df9dc" stroke-width="6" stroke-dasharray="6 4" d="M20 39h36"/><path fill="#ff7099" d="M43 7h15v10H43z"/>',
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
  set(
    'mission',
    '0' +
      (games.indexOf(id) + 1) +
      ' / 08    •    ' +
      (manager.objects.relay ? 'DUO' : 'SOLO') +
      '  /  ' +
      manager.getArmDof() +
      ' AXIS',
  );
  const total = manager.objects.objects.length;
  const ticket =
    id === 'chef' && !finished
      ? (zh ? ['番茄', '胡萝卜', '青椒'] : ['Tomato', 'Carrot', 'Pepper'])[a.count]
      : '';
  set(
    'run-step',
    ticket
      ? say('下一份  ', 'NEXT  ') + ticket
      : (a.cleared ? say('全部达成', 'CLEARED') : say('进度 ', 'PROGRESS ')) + '  ' + a.count + ' / ' + total,
  );
  const dots = $('dots');
  if (dots.childElementCount !== total)
    dots.replaceChildren(...Array.from({ length: total }, () => document.createElement('i')));
  [...dots.children].forEach((n, i) => n.classList.toggle('lit', i < a.count));
  const board = $('board-score');
  if (board.dataset.last !== String(a.score)) {
    if (a.score > Number(board.dataset.last) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      board.animate([{ transform: 'scale(1.18)', color: '#fff' }, { transform: 'scale(1)' }], 340);
      for (let j = 0; j < 14; j++) {
        const bit = document.createElement('i');
        bit.className = 'spark';
        bit.style.background = ['#caff62', '#ff93bf', '#76f0e6'][j % 3];
        board.parentElement!.append(bit);
        bit.animate(
          [
            { transform: 'translate(0,0)' },
            {
              transform:
                'translate(' +
                Math.cos(j * 2.4) * 96 +
                'px,' +
                (Math.sin(j * 2.4) * 79 + 48) +
                'px) rotate(240deg)',
              opacity: 0,
            },
          ],
          610,
        ).onfinish = () => bit.remove();
      }
    }
    board.dataset.last = String(a.score);
  }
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
      : id === 'factory'
        ? say(
            '点击货物，移到右边同色托盘。交接后再点一次。',
            'Pick up cargo and move to its matching dock. Tap after the handoff.',
          )
        : manager.objects.relay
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
    set('stars', '★'.repeat(a.medals) + '☆'.repeat(3 - a.medals));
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
        '/' +
        a.total +
        '   ·   ' +
        (60 - a.left).toFixed(1) +
        ' s' +
        '   ·   ' +
        say('最佳 ', 'Best ') +
        a.high +
        (a.mistakes ? '   ·   ' + say('错放 ', 'Misses ') + a.mistakes : '') +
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
  arms.replaceChildren(
    ...m.arms.map((a) => new Option(a.id.toUpperCase() + ' · ' + a.config.dof + ' DOF', a.id)),
  );
  arms.hidden = m.arms.length < 2;
  const range = (id: string) => $(id) as HTMLInputElement;
  const sync = () => {
    const a = m.arms[arms.selectedIndex];
    if (!a) return;
    const manual = range('manual');
    manual.checked = !!a.manual;
    $('tilt-row').hidden = a.config.dof === 5;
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
      const limits =
        a.config.dof === 7
          ? [
              [-180, 180],
              [-105, 123],
              [-180, 180],
              [5, 163],
              [-180, 180],
              [-180, 180],
              [-180, 180],
            ]
          : [
              [-171, 171],
              [-88, 94],
              [6, 154],
              [-146, 146],
              [-180, 180],
              [-63, 63],
            ];
      bar.min = String(limits[i][0]);
      bar.max = String(limits[i][1]);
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
