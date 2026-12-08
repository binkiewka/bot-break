// Isolated loopback-only end-to-end checks. Run after `pnpm build`.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { chromium } from 'playwright';
import { createBotBreakApp } from '../server/dist/index.js';
import { ARENA_CONFIGS } from '../shared/dist/index.js';

const output = process.env.BOT_BREAK_QA_OUTPUT_DIR
  ? pathToFileURL(path.resolve(process.env.BOT_BREAK_QA_OUTPUT_DIR) + '/')
  : new URL('../artifacts/hardening-20261207/browser/', import.meta.url);
await fs.mkdir(output, { recursive: true });
const app = createBotBreakApp();
let blockUpgrades = false;
app.server.prependListener('upgrade', (_req, socket) => { if (blockUpgrades) socket.destroy(); });
app.wss.on('connection', ws => ws.on('message', raw => {
  try { const message = JSON.parse(raw.toString()); if (message.type === 'join_seat') ws.qaController = message.inputMode !== 'mouse'; } catch {}
}));
app.server.listen(0, '127.0.0.1'); await once(app.server, 'listening');
const base = `http://127.0.0.1:${app.server.address().port}`;
let browser; const checks = []; const pageErrors = [];
const wait = async predicate => { for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error('Timed out waiting for server state'); };
const pass = label => { checks.push(label); console.log('PASS', label); };
try {
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const display = await desktop.newPage(); display.on('pageerror', error => pageErrors.push(String(error)));
  await display.goto(`${base}/display?mouse=1&lang=en`);
  await display.waitForFunction(() => new URL(location.href).searchParams.get('room'));
  const code = new URL(display.url()).searchParams.get('room'); const room = app.roomManager.getRoom(code);
  await wait(() => room.seats.length === 1); pass('host display auto-mouse joins');
  await display.waitForFunction(() => { const c = document.querySelector('canvas'); return c?.getContext('2d').getImageData(100, 100, 1, 1).data[3] === 255; });

  // An essential asset failure leaves lobby/room connected and offers a working retry.
  const failedContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const failed = await failedContext.newPage(); failed.on('pageerror', error => pageErrors.push(String(error)));
  let block = true;
  await failed.route('**/assets/arena_base.webp*', route => block ? route.abort() : route.continue());
  await failed.goto(`${base}/display?room=${code}&lang=en`);
  await failed.locator('#bb-asset-status').waitFor({ state: 'visible' });
  assert.equal(await failed.locator('#bb-room-code').textContent(), code);
  await failed.screenshot({ path: fileURLToPath(new URL('essential-failure.png', output)) }); pass('asset failure preserves connected lobby and exposes retry');
  block = false; await failed.locator('#bb-asset-retry').click(); await failed.locator('#bb-asset-status').waitFor({ state: 'hidden' }); pass('essential asset retry recovers without page reload');
  await failedContext.close();

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  // Deliberately skew wall clock: clocks must not corrupt server-derived durations.
  await mobile.addInitScript(() => {
    const real = Date.now; Date.now = () => real() + 3600000;
    Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true });
  });
  const phone = await mobile.newPage(); phone.on('pageerror', error => pageErrors.push(String(error)));
  await phone.goto(`${base}/controller?room=${code}&lang=en`);
  await phone.locator('#bb-join-btn').click(); await phone.locator('#bb-setup-panel').waitFor({ state: 'visible' });
  await phone.locator('#bb-mode-trackpad').click();
  await wait(() => room.seats.some(s => s.inputMode === 'trackpad'));
  const seat = room.seats.find(s => s.inputMode === 'trackpad');
  const movePad = async () => {
    const box = await phone.locator('#bb-trackpad-surface').boundingBox();
    await phone.mouse.move(box.x + box.width * .3, box.y + box.height * .5); await phone.mouse.down();
    await phone.mouse.move(box.x + box.width * .7, box.y + box.height * .4, { steps: 8 }); await phone.mouse.up();
  };
  await movePad(); await wait(() => seat.cursor.seq > 1); pass('mobile trackpad controls authoritative aim');
  await phone.locator('#bb-trackpad-tag-btn').click();
  await wait(() => seat.lastTagAtMs > 0); pass('trackpad fires when insecure-context randomUUID is absent');
  seat.cursor.seq = 5000;
  await phone.reload(); await phone.locator('#bb-setup-panel').waitFor({ state: 'visible' }); await phone.locator('#bb-mode-trackpad').click();
  await movePad(); await wait(() => seat.cursor.seq > 1 && seat.cursor.seq < 5000);
  assert.equal(room.seats.length, 2); assert.equal(seat.connected, true); pass('phone reload resumes same seat with fresh aim sequence');

  // All 12 arenas render in the actual browser without required asset errors.
  for (const arena of Object.keys(ARENA_CONFIGS)) {
    if (room.options.themeId !== ARENA_CONFIGS[arena].theme) {
      await display.locator(`#bb-theme-${ARENA_CONFIGS[arena].theme}`).click();
      await wait(() => room.options.themeId === ARENA_CONFIGS[arena].theme);
    }
    await display.locator(`button[data-arena-id="${arena}"]`).click();
    await display.waitForFunction(name => document.querySelector('#bb-brand-title')?.textContent === name.toUpperCase(), ARENA_CONFIGS[arena].name);
    // Allow loaded images/metadata to settle and sample an actual composite.
    await display.waitForFunction(() => document.querySelector('canvas')?.dataset.arenaReady === 'true');
    await new Promise(r => setTimeout(r, 600));
    await display.screenshot({ path: fileURLToPath(new URL(`${arena}.png`, output)) });
  }
  pass('all twelve arenas update and produce browser screenshots');
  await display.locator('#bb-theme-depot').click();
  await display.locator('#bb-solo-btn').click();
  await wait(() => room.simulation.getPhase() === 'playing');
  await display.locator('.display-shell[data-phase=playing]').waitFor({ state: 'visible' });
  room.simulation.triggerStageEvent(Date.now()); room.simulation.activateTimeFreeze(Date.now());
  await new Promise(r => setTimeout(r, 200));
  await display.screenshot({ path: fileURLToPath(new URL('active-game-freeze.png', output)) });
  pass('actual countdown and active gameplay render with overlapping reversal/freeze');

  // Real offline/online cycle: heartbeat deadline must initiate reconnect, then resume.
  // Pausing the server's receive stream creates a genuine no-pong half-open connection;
  // Playwright offline alone does not reliably interrupt already-established WebSockets.
  const oldPhoneTransport = [...app.wss.clients].find(ws => ws.qaController)?._socket;
  assert.ok(oldPhoneTransport, 'controller transport must be identified');
  blockUpgrades = true;
  oldPhoneTransport.pause();
  await mobile.setOffline(true);
  await phone.waitForFunction(() => document.querySelector('#bb-ctrl-conn')?.textContent.includes('Reconnecting'), null, { timeout: 20000 });
  blockUpgrades = false;
  await mobile.setOffline(false);
  await phone.waitForFunction(() => document.querySelector('#bb-ctrl-conn')?.textContent.includes('Live'), null, { timeout: 20000 });
  await wait(() => seat.connected);
  oldPhoneTransport.resume();
  await new Promise(r => setTimeout(r, 100));
  assert.equal(seat.connected, true); assert.equal(room.seats.length, 2); pass('silent-connection deadline and offline recovery resume without duplicate seats');

  // Final result sync is tested with a real page reload at results (not just raw WS).
  room.simulation.startCountdown(Date.now() - 3000, true, 42); room.simulation.step(Date.now()); seat.score = 7;
  room.simulation.step(Date.now() + 90000); app.roomManager.freezeMatchResults(room);
  await phone.reload(); await phone.locator('#bb-ctrl-results').waitFor({ state: 'visible' });
  const rank = await phone.locator('#bb-ctrl-results-rank').textContent(); assert.match(rank, /#/); pass('result ranking is replayed after controller reload');
  await phone.screenshot({ path: fileURLToPath(new URL('mobile-results.png', output)) });
  assert.deepEqual(pageErrors, []); pass('zero uncaught browser errors');
} finally {
  await browser?.close(); await app.closeAll();
  await fs.writeFile(new URL('results.json', output), JSON.stringify({ checks, pageErrors }, null, 2));
}
