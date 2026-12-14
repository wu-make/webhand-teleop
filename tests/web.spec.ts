import { test, expect } from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';
import { readFile } from 'node:fs/promises';

const errors: string[] = [];
test.beforeEach(async ({ page }) => {
  errors.length = 0;
  page.on('pageerror', (e) => errors.push(e.message));
});
test.afterEach(async () => {
  expect(errors).toEqual([]);
});
test('all workspaces, scenes, arm variants and narrow layouts', async ({ page: p }) => {
  await p.goto('./?mode=control&lang=en');
  await p.locator('#btn-perf-mode').click();
  const all = p.locator('[data-scene]');
  await expect(all).toHaveCount(16);
  await p.click('#btn-mode-mouse');
  for (const scene of await all.all()) {
    await scene.click();
    await expect(scene).toHaveClass(/active/);
    await p.waitForTimeout(140);
  }
  await p.click('[data-scene=kitchen-vla]');
  for (const dof of [5, 6, 7]) {
    await p.click('[data-dof="' + dof + '"]');
    await expect(p.locator('#hud-embodiment')).toContainText(dof + 'dof');
  }
  await p.click('summary');
  await expect(p.locator('#tilt')).toBeVisible();
  await p.check('#manual');
  await expect(p.locator('#joint-sliders input')).toHaveCount(7);
  await p.click('#clear-motion');
  await p.click('#btn-lang');
  await expect(p.locator('[data-work=play]')).toHaveText('挑战厅');
  for (const [width, height] of [
    [390, 844],
    [320, 640],
    [844, 390],
    [1366, 800],
  ]) {
    await p.setViewportSize({ width, height });
    for (const space of ['play', 'control', 'research']) {
      await p.click('[data-work="' + space + '"]');
      await expect(p.locator('#viewport canvas')).toBeVisible();
      expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect((await p.locator('#viewport').boundingBox())!.height).toBeGreaterThan(100);
    }
  }
});
test('pointer round, release, score, seeded replay link', async ({ page: p }) => {
  await p.goto('./?seed=V5&lang=en');
  await p.click('#btn-perf-mode');
  await expect(p.locator('#title-game')).toHaveText('Cosmic Claw');
  await p.click('#play');
  await expect(p.locator('#board-time')).toContainText(' s');
  await p.waitForTimeout(3350);
  await p.mouse.click(464, 525);
  await p.waitForTimeout(1200);
  await p.mouse.move(666, 596);
  await p.waitForTimeout(1150);
  await p.mouse.click(666, 596);
  await expect(p.locator('#board-score')).toContainText('0300', { timeout: 6000 });
  await p.click('#play');
  await expect(p.locator('#result-line')).toContainText('300');
  await p.click('#again');
  await expect(p.locator('#board-score')).toContainText('0000');
});
test('stack three layers, hand over and sort', async ({ page: p }) => {
  await p.goto('./?seed=V5&lang=en');
  await p.click('#btn-perf-mode');
  const start = async (id: string) => {
    await p.click('[data-level=' + id + ']');
    await p.waitForTimeout(800);
    await p.click('#play');
    await expect(p.locator('#board-time')).toContainText(' s');
    await p.waitForTimeout(3250);
  };
  const grab = async (x: number, y: number, dx: number, dy: number, hold = 1080) => {
    await p.mouse.click(x, y);
    await p.waitForTimeout(1200);
    await p.mouse.move(dx, dy);
    await p.waitForTimeout(hold);
    await p.mouse.click(dx, dy);
    await p.waitForTimeout(1200);
  };
  await start('tower');
  await grab(288, 532, 600, 575);
  await grab(358, 535, 600, 575);
  await grab(428, 533, 600, 575);
  await expect(p.locator('#board-score')).toContainText('0600');
  await start('relay');
  await grab(273, 559, 680, 598, 2250);
  await expect(p.locator('#board-score')).toContainText('0300');
  await start('sort');
  await grab(331, 494, 640, 540);
  await expect(p.locator('#board-score')).toContainText('0100');
});
test('RGB + depth export, replay, pause, incompatible batches', async ({ page: p }) => {
  await p.setViewportSize({ width: 1024, height: 720 });
  await p.goto('./?mode=research&lang=en');
  await p.click('#btn-perf-mode');
  await p.click('#btn-toggle-pip');
  await p.selectOption('#sel-rgb-hz', '10');
  await p.check('#depth');
  await p.click('#btn-rec-toggle');
  await expect(p.locator('#btn-rec-toggle')).toHaveClass(/recording/, { timeout: 20000 });
  await p.waitForTimeout(1450);
  await p.click('#pause-rec');
  const zip = async (id: string) => {
    const download = p.waitForEvent('download');
    await p.click(id);
    return unzipSync(await readFile(await (await download).path()));
  };
  const files = await zip('#btn-export');
  expect(Object.keys(files).some((n) => n.endsWith('.jpg'))).toBe(true);
  expect(Object.keys(files).some((n) => n.endsWith('.u16'))).toBe(true);
  const rows = strFromU8(files['data/chunk-000/episode_000001.jsonl'])
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l));
  expect(rows.length).toBeGreaterThan(10);
  for (const [i, r] of rows.entries()) {
    if (i) expect(r.timestamp_ms).toBeGreaterThan(rows[i - 1].timestamp_ms);
    for (const name of Object.values(r.observation.image_refs) as string[]) expect(name in files).toBe(true);
  }
  expect(rows[0].sample_id).toBe(0);
  expect(rows[1].session_time_ms).toBeGreaterThan(rows[0].session_time_ms);
  await p.click('[data-act=inspect]');
  await expect(p.locator('#report canvas')).toBeVisible();
  await p.locator('#report input').press('End');
  await expect(p.locator('#report')).toContainText('#' + rows.at(-1).sample_id + ' ');
  await p.keyboard.press('Escape');
  await p.click('[data-act=replay]');
  await expect(p.locator('#replay-bar')).toBeVisible();
  await p.click('#btn-replay-stop');
  await p.click('[data-dof="7"]');
  await p.uncheck('#chk-rgb');
  await p.click('#pause-rec');
  await p.waitForTimeout(750);
  await p.click('#btn-rec-toggle');
  const batch = await zip('#btn-export-batch');
  expect(Object.keys(batch).filter((n) => n.endsWith('.zip'))).toHaveLength(2);
});
test('local MediaPipe boots on a synthetic video stream', async ({ page: p }) => {
  await p.goto('./?mode=control&lang=en');
  await p.click('#btn-perf-mode');
  await p.click('#btn-quick-cam');
  await expect(p.locator('#ui-quick-cam-label')).toHaveText('Stop Camera', { timeout: 45000 });
  await expect(p.locator('#diagnostics')).toContainText('input age');
  await expect(p.locator('#tracker-fps-label')).toHaveText(/CV: [1-9][0-9]* Hz/, { timeout: 20000 });
  await p.click('#btn-quick-cam');
});

test('ordered recipes, precision clear, QR card, moving orbs and two-arm factory', async ({ page: p }) => {
  await p.goto('./?lang=en&seed=V5');
  await p.click('#btn-perf-mode');
  const start = async (id: string) => {
    await p.click('[data-level=' + id + ']');
    await p.waitForTimeout(450);
    await p.click('#play');
    await p.waitForTimeout(3300);
  };
  const move = async (x: number, y: number, dx: number, dy: number, delay = 1050) => {
    await p.mouse.click(x, y);
    await p.waitForTimeout(1030);
    await p.mouse.move(dx, dy);
    await p.waitForTimeout(delay);
    await p.mouse.click(dx, dy);
    await p.waitForTimeout(1090);
  };
  await start('precision');
  await move(356, 573, 608, 528);
  await move(345, 645, 619, 587);
  await move(369, 514, 632, 653);
  await expect(p.locator('#run-step')).toContainText('CLEARED');
  const save = p.waitForEvent('download');
  await p.click('#poster');
  expect((await readFile(await (await save).path())).subarray(1, 4).toString()).toBe('PNG');
  await start('chef');
  await move(334, 575, 633, 580);
  await expect(p.locator('#run-step')).toContainText('Carrot');
  await move(431, 529, 633, 580);
  await move(316, 640, 633, 580);
  await expect(p.locator('#run-step')).toContainText('CLEARED');
  await start('factory');
  await move(313, 503, 692, 640, 2400);
  await expect(p.locator('#board-score')).toContainText('0100');
  await start('gravity');
  await move(470, 588, 655, 590);
  await expect(p.locator('#board-score')).toContainText('0100');
});
