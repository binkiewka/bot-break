// Own-room release smoke; warm/check reuse an isolated persistent HTTP cache, never a personal profile.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { APP_VERSION, ASSET_CACHE_VERSION, ARENA_CONFIGS } from '../shared/dist/index.js';
const mode = process.argv[2] ?? 'check';
const base = process.env.BOT_BREAK_RELEASE_URL ?? 'https://botbreak.binkiewka.org';
const output = path.resolve(process.env.BOT_BREAK_RELEASE_OUTPUT ?? 'artifacts/live-hardening-20261207');
const profile = path.resolve(process.env.BOT_BREAK_RELEASE_PROFILE ?? 'tmp/bot-break-release-browser-20261207');
await fs.mkdir(output, { recursive: true });
let context; const errors = [], badAssets = [], assetRequests = new Set(), checks = [];
try {
  context = await chromium.launchPersistentContext(profile, { headless: true, viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce',
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  const wire = page => {
    page.on('pageerror', error => errors.push(String(error)));
    page.on('request', req => { if (new URL(req.url()).pathname.startsWith('/assets/')) assetRequests.add(req.url()); });
    page.on('response', res => { if (new URL(res.url()).pathname.startsWith('/assets/') && res.status() >= 400) badAssets.push({ url: res.url(), status: res.status() }); });
  };
  const page = context.pages()[0] ?? await context.newPage(); wire(page);
  await page.goto(`${base}/display?lang=en${mode === 'warm' ? '' : '&mouse=1'}`);
  await page.waitForFunction(() => /^[A-Z0-9]{4}$/.test(document.querySelector('#bb-room-code')?.textContent ?? ''));
  const room = new URL(page.url()).searchParams.get('room'); assert.ok(room);
  const health = await page.evaluate(async () => (await fetch('/health', { cache: 'no-store' })).json());
  const entry = await page.evaluate(() => ({ cacheVersion: document.querySelector('meta[name="bot-break-cache-version"]')?.getAttribute('content'),
    scripts: [...document.scripts].map(s => s.src).filter(Boolean), css: [...document.querySelectorAll('link[rel=stylesheet]')].map(l => l.href) }));
  if (mode === 'warm') {
    await fs.writeFile(path.join(output, 'cache-before.json'), JSON.stringify({ base, health, entry, assetRequests: [...assetRequests] }, null, 2));
    console.log('PASS old public release loaded into persistent browser cache');
  } else {
    assert.equal(health.version, APP_VERSION); assert.equal(health.cacheVersion, ASSET_CACHE_VERSION); assert.equal(entry.cacheVersion, ASSET_CACHE_VERSION);
    await page.waitForFunction(() => document.querySelector('canvas')?.dataset.arenaReady === 'true'); checks.push('current version/assets render');
    if (process.env.BOT_BREAK_RELEASE_ARENA) {
      const arena = process.env.BOT_BREAK_RELEASE_ARENA;
      assert.ok(ARENA_CONFIGS[arena], 'Unknown release-check arena');
      await page.locator(`#bb-theme-${ARENA_CONFIGS[arena].theme}`).click();
      await page.locator(`button[data-arena-id="${arena}"]`).click();
      await page.waitForFunction(name => document.querySelector('#bb-brand-title')?.textContent === name.toUpperCase(), ARENA_CONFIGS[arena].name);
      await page.waitForFunction(() => document.querySelector('canvas')?.dataset.arenaReady === 'true');
      checks.push(`${arena} arena selected and rendered`);
    }
    const phone = await context.newPage(); wire(phone); await phone.setViewportSize({ width: 390, height: 844 });
    await phone.goto(`${base}/controller?room=${room}&lang=en`); await phone.locator('#bb-join-btn').click();
    await phone.locator('#bb-setup-panel').waitFor({ state: 'visible' }); await phone.locator('#bb-mode-trackpad').click();
    await phone.locator('#bb-trackpad-ready-btn').click(); checks.push('controller joined and readied');
    await page.locator('#bb-start-match').click(); await page.locator('.display-shell[data-phase=playing]').waitFor({ state: 'visible', timeout: 15000 });
    checks.push('two-player party starts through countdown');
    await phone.locator('#bb-trackpad-tag-btn').click();
    await phone.waitForFunction(() => (document.querySelector('#bb-trackpad-feedback')?.textContent?.trim().length ?? 0) > 0); checks.push('controller shot receipt');
    await phone.reload(); await phone.locator('#bb-setup-panel').waitFor({ state: 'visible' }); checks.push('controller reload resumes during play');
    await page.screenshot({ path: path.join(output, 'live-gameplay.png') });
    if (!process.env.BOT_BREAK_SHORT_SMOKE) {
      await page.locator('.display-shell[data-phase=results]').waitFor({ state: 'visible', timeout: 110000 });
      await phone.reload(); await phone.locator('#bb-ctrl-results').waitFor({ state: 'visible' });
      assert.match(await phone.locator('#bb-ctrl-results-rank').textContent(), /#/); checks.push('complete round/results and controller ranking replay');
      await phone.screenshot({ path: path.join(output, 'live-controller-results.png') });
    }
    const unversioned = [...assetRequests].filter(url => { const u = new URL(url); return !/\/index-[^/]+\.(js|css)$/.test(u.pathname) && u.searchParams.get('v') !== ASSET_CACHE_VERSION; });
    assert.deepEqual(unversioned, []); assert.deepEqual(badAssets, []); assert.deepEqual(errors, []); checks.push('all requested artwork/metadata use current cache version; no asset/page errors');
    if (base.startsWith('https:')) {
      const before = JSON.parse(await fs.readFile(path.join(output, 'cache-before.json'), 'utf8'));
      assert.notDeepEqual(entry.scripts, before.entry.scripts); checks.push('previous-release persistent browser cache upgrades to new JS/CSS/assets');
    }
    await fs.writeFile(path.join(output, 'browser-release.json'), JSON.stringify({ base, health, entry, checks, errors, badAssets, assetRequests: [...assetRequests] }, null, 2));
    for (const check of checks) console.log('PASS', check);
  }
} finally { await context?.close(); }
