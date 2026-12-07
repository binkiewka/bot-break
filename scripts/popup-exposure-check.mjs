// Diagnostic only: Vite serves assets/modules; no game rooms or live service requests.
import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const output = path.resolve(process.env.BOT_BREAK_POPUP_OUTPUT ?? 'artifacts/popup-exposure-20261207/before');
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto('http://127.0.0.1:8791/assets/depot_logo.png');
  await page.evaluate(async root => {
    const { ArenaRenderer } = await import('/src/display/ArenaRenderer.ts');
    const shared = await import(`/@fs${root}/shared/dist/index.js`);
    document.body.innerHTML = '<canvas width="1920" height="1080"></canvas>';
    document.body.style.cssText = 'margin:0;background:#101826';
    const canvas = document.querySelector('canvas'); const ctx = canvas.getContext('2d', { willReadFrequently: true });
    window.qa = { renderer: new ArenaRenderer(), shared, canvas, ctx };
  }, process.cwd());
  const results = [];
  for (const arena of ['carnival', 'saloon', 'tactical', 'haunted', 'pirate', 'holodeck']) {
    const r = await page.evaluate(async arena => {
      const { renderer, shared, canvas, ctx } = window.qa; const cfg = shared.ARENA_CONFIGS[arena];
      renderer.setArena(arena); await renderer.loadAssets(arena);
      const bots = cfg.slots.map(s => ({ id: `slot${s.id}`, type: cfg.signatureBot, laneId: s.depthLayer, x: s.x, y: s.y,
        vx: 0, facing: 1, state: 'active', spawnSeq: s.id + 1, slotId: s.id, popProgress: 1, popPhase: 'exposed',
        popDirection: s.popDirection, popScale: s.scale, depthLayer: s.depthLayer }));
      const cover = document.createElement('canvas'); cover.width = 1920; cover.height = 1080; const cc = cover.getContext('2d');
      const rows = [];
      for (const bot of bots) {
        ctx.clearRect(0, 0, 1920, 1080); renderer.drawBot(ctx, bot, 1000, true);
        const sprite = ctx.getImageData(0, 0, 1920, 1080).data;
        cc.clearRect(0, 0, 1920, 1080);
        const images = renderer.arenas.get(arena);
        if (bot.depthLayer === 0 && images.mid) cc.drawImage(images.mid, 0, 0);
        cc.drawImage(images.fg, 0, 0);
        const mask = cc.getImageData(0, 0, 1920, 1080).data;
        let total = 0, visible = 0, top = 1080, bottom = 0;
        for (let i = 3; i < sprite.length; i += 4) {
          const a = sprite[i] / 255;
          if (a > .1) { total += a; visible += a * (1 - mask[i] / 255); top = Math.min(top, Math.floor(i / 4 / 1920)); bottom = Math.max(bottom, Math.floor(i / 4 / 1920)); }
        }
        const cy = Math.round(bot.y * 1080), cx = Math.round(bot.x * 1920);
        const hitCenterCovered = mask[(cy * 1920 + cx) * 4 + 3] / 255;
        rows.push({ slot: bot.slotId, layer: bot.depthLayer, x: bot.x, y: bot.y, type: bot.type,
          exposedSpritePercent: +(100 * visible / total).toFixed(1), hitCenterCoverAlpha: hitCenterCovered,
          spriteTop: top, spriteBottom: bottom });
      }
      renderer.render(ctx, 1000, bots, [], [], true);
      for (const row of rows) {
        ctx.fillStyle = '#05121de0'; ctx.fillRect(row.x * 1920 - 75, row.y * 1080 + 12, 150, 30);
        ctx.fillStyle = '#ffffff'; ctx.font = 'bold 16px monospace'; ctx.textAlign = 'center';
        ctx.fillText(`slot ${row.slot}: ${row.exposedSpritePercent}%`, row.x * 1920, row.y * 1080 + 33);
        ctx.beginPath();ctx.arc(row.x * 1920,row.y * 1080,5,0,Math.PI*2);ctx.fillStyle='#ff2a66';ctx.fill();
      }
      const matrix = [];
      { // Inspect every front-row cutout type, not just each arena's signature target.
        const types = Object.keys(shared.BOT_CONFIGS).filter(type => type.startsWith('range_') && !shared.BOT_CONFIGS[type].aerial);
        for (const template of bots.filter(b => b.depthLayer === 1)) {
          for (const type of types) {
            for (let frame = 0; frame < 6; frame++) {
              const bot = { ...template, type };
              const fps = renderer.botSheets.get(type).meta.animations.travel.fps;
              let total = 0, visible = 0;
              const left = Math.round(bot.x * 1920) - 180, top = Math.round(bot.y * 1080) - 220;
              ctx.clearRect(0, 0, 1920, 1080); renderer.drawBot(ctx, bot, frame * 1000 / fps + 1, true);
              const data = ctx.getImageData(left, top, 360, 300).data;
              const foreground = cc.getImageData(left, top, 360, 300).data;
              for (let i = 3; i < data.length; i += 4) {
                const a = data[i] / 255;
                if (a > .1) { total += a; visible += a * (1 - foreground[i] / 255); }
              }
              // Fully retracted targets must still disappear behind the real foreground.
              ctx.clearRect(0, 0, 1920, 1080); renderer.drawBot(ctx, { ...bot, popProgress: 0 }, frame * 1000 / fps + 1, true);
              const tucked = ctx.getImageData(left, top, 360, 520).data;
              const tuckedMask = cc.getImageData(left, top, 360, 520).data;
              let retractedVisible = 0, retractedTotal = 0;
              for (let i = 3; i < tucked.length; i += 4) {
                const a = tucked[i] / 255;
                if (a > .1) { retractedTotal += a; retractedVisible += a * (1 - tuckedMask[i] / 255); }
              }
              matrix.push({ slot: bot.slotId, type, frame, exposed: visible / total, retracted: retractedVisible / retractedTotal });
            }
          }
        }
      }
      // Matrix calculations reuse the main canvas; restore the gallery for the screenshot.
      renderer.render(ctx, 1000, bots, [], [], true);
      return { arena, rows, matrix };
    }, arena);
    results.push(r); await page.locator('canvas').screenshot({ path: path.join(output, `${arena}.png`) });
  }
  await fs.writeFile(path.join(output, 'exposure.json'), JSON.stringify({ results, errors }, null, 2));
  if (process.env.BOT_BREAK_POPUP_ASSERT === '1') {
    const tactical = results.find(a => a.arena === 'tactical');
    assert.ok(tactical.rows.filter(s => s.layer === 1).every(s => s.exposedSpritePercent >= 90 && s.hitCenterCoverAlpha === 0));
    assert.ok(tactical.matrix.every(s => s.exposed >= .90), JSON.stringify(tactical.matrix.filter(s => s.exposed < .90)));
    assert.ok(tactical.matrix.every(s => s.retracted <= .01), 'Retracted cutouts must remain behind cover');
    assert.deepEqual(errors, []);
    const all = results.flatMap(a => a.matrix);
    assert.ok(all.every(s => s.exposed >= .85), JSON.stringify(all.filter(s => s.exposed < .85)));
    assert.ok(all.every(s => s.retracted <= .01), 'Retracted cutouts must remain behind cover in every arena');
    console.log(`PASS ${all.length} full/retracted lower-slot/type/animation-frame combinations across six arenas`);
  }
  for (const arena of results) console.log(arena.arena, arena.rows.filter(s => s.layer === 1).map(s => `${s.slot}: ${s.exposedSpritePercent}% exposed, hit cover ${s.hitCenterCoverAlpha}`).join('; '));
} finally { await browser.close(); }
