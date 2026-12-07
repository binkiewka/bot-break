// Fresh captures from an isolated loopback instance. Never contacts production.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from 'playwright';
import { createBotBreakApp } from '../server/dist/index.js';
import { APP_VERSION, ASSET_CACHE_VERSION, ARENA_CONFIGS, BOT_CONFIGS } from '../shared/dist/index.js';

const output = path.resolve('docs/screenshots');
const originals = path.resolve('artifacts/readme-captures/originals');
await fs.mkdir(output, { recursive: true });
await fs.mkdir(originals, { recursive: true });
const app = createBotBreakApp();
app.server.listen(0, '127.0.0.1');
await once(app.server, 'listening');
const base = `http://127.0.0.1:${app.server.address().port}`;
const errors = [], failedAssets = [], captures = [];
const selectedArena = process.env.BOT_BREAK_CAPTURE_ARENA;
const arenaIds = ['depot', 'neon', 'carnival', 'tactical'];
if (selectedArena) assert.ok(arenaIds.includes(selectedArena), 'Select one of the documented screenshot arenas');
let browser;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const capture = async (page, name, description) => {
  const bytes = await page.screenshot({ path: path.join(output, `${name}.jpg`), type: 'jpeg', quality: 85, fullPage: name === 'controller' });
  await page.screenshot({ path: path.join(originals, `${name}.png`), fullPage: name === 'controller' });
  captures.push({ capturedAt: new Date().toISOString(), file: `${name}.jpg`, description, viewport: page.viewportSize(), fullPage: name === 'controller', bytes: bytes.length,
    sha256: crypto.createHash('sha256').update(bytes).digest('hex') });
  console.log('CAPTURE', name, bytes.length);
};
const wire = page => {
  page.on('pageerror', error => errors.push(String(error)));
  page.on('response', response => {
    if (new URL(response.url()).pathname.startsWith('/assets/') && response.status() >= 400) failedAssets.push(response.url());
  });
};
try {
  browser = await chromium.launch({ headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const matches = [];
  for (const arena of selectedArena ? [selectedArena] : arenaIds) {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
    const page = await context.newPage(); wire(page);
    await page.goto(`${base}/display?mouse=1&lang=en`);
    await page.waitForFunction(() => /^[A-Z0-9]{4}$/.test(document.querySelector('#bb-room-code')?.textContent ?? ''));
    const room = new URL(page.url()).searchParams.get('room');
    if (ARENA_CONFIGS[arena].theme !== 'depot') await page.locator('#bb-theme-range').click();
    await page.locator(`button[data-arena-id="${arena}"]`).click();
    await page.waitForFunction(name => document.querySelector('#bb-brand-title')?.textContent === name.toUpperCase(), ARENA_CONFIGS[arena].name);
    await page.waitForFunction(() => document.querySelector('canvas')?.dataset.arenaReady === 'true');
    const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const phone = await phoneContext.newPage(); wire(phone);
    await phone.goto(`${base}/controller?room=${room}&lang=en`);
    await phone.locator('#bb-nick-input').fill('Alex');
    await phone.locator('#bb-join-btn').click();
    await phone.locator('#bb-setup-panel').waitFor({ state: 'visible' });
    await phone.locator('#bb-mode-trackpad').click();
    await phone.locator('#bb-trackpad-ready-btn').click();
    if (arena === 'depot') await capture(page, 'lobby', 'Night Shift Depot lobby and arena selection');
    await page.locator('#bb-start-match').click();
    await page.locator('.display-shell[data-phase=playing]').waitFor({ state: 'visible', timeout: 15000 });
    const record = app.roomManager.getRoom(room);
    // Observe ordinary simulation state only; scoring still goes through browser pointer input.
    for (let attempt = 0; attempt < 12 && record.seats[0].score < 3; attempt++) {
      await sleep(600);
      const target = record.simulation.getBots().find(bot => bot.state === 'active' && BOT_CONFIGS[bot.type].points > 0 &&
        bot.x > .1 && bot.x < .9 && (bot.popProgress === undefined || bot.popProgress > .95));
      if (!target) continue;
      const bounds = await page.locator('#bb-stage-canvas').boundingBox();
      await page.mouse.move(bounds.x + target.x * bounds.width, bounds.y + target.y * bounds.height);
      await sleep(70);
      await page.mouse.down(); await page.mouse.up();
    }
    await sleep(4500);
    // Choose a populated frame without injecting actors, altering clocks or bypassing cover.
    for (let attempt = 0; attempt < 100; attempt++) {
      const active = record.simulation.getBots().filter(bot => bot.state === 'active' &&
        (bot.popProgress === undefined || bot.popProgress > .95));
      if (active.length >= (ARENA_CONFIGS[arena].theme === 'range' ? 2 : 4) &&
          (arena !== 'tactical' || active.some(bot => bot.depthLayer === 1))) break;
      await sleep(100);
    }
    await capture(page, arena, `${ARENA_CONFIGS[arena].name} — actual two-player gameplay`);
    if (arena === 'depot') await capture(phone, 'controller', 'Mobile browser trackpad controller during the round');
    matches.push({ page, phone });
  }
  if (!selectedArena) {
  await matches[0].page.locator('.display-shell[data-phase=results]').waitFor({ state: 'visible', timeout: 100000 });
  await capture(matches[0].page, 'results', 'End-of-shift report after an unmodified 90-second round');
  }
  assert.deepEqual(errors, []); assert.deepEqual(failedAssets, []);
  if (selectedArena) {
    const previous = JSON.parse(await fs.readFile(path.join(output, 'manifest.json'), 'utf8'));
    assert.equal(previous.appVersion, APP_VERSION);
    assert.equal(previous.assetCacheVersion, ASSET_CACHE_VERSION);
    captures.push(...previous.captures.filter(old => !captures.some(current => current.file === old.file)));
  }
  await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify({ appVersion: APP_VERSION,
    assetCacheVersion: ASSET_CACHE_VERSION, capturedAt: new Date().toISOString(), source: 'isolated local production build',
    method: 'Unretouched Playwright JPEG captures, quality 85; original PNG captures retained locally. Fictional player Alex. Real UI controls, automated browser pointer inputs, and ordinary live match clocks; simulation state observed only for shot/frame selection; no gameplay fixtures or injected scores.',
    captures }, null, 2) + '\n');
} finally {
  await browser?.close();
  await app.closeAll();
  await fs.writeFile(path.join(originals, 'diagnostics.json'), JSON.stringify({ errors, failedAssets }, null, 2));
}
