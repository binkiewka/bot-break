import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { APP_VERSION, ASSET_CACHE_VERSION, BOT_CONFIGS, assetUrl } from '../shared/dist/index.js';
const base = process.env.BOT_BREAK_RELEASE_URL ?? 'https://botbreak.binkiewka.org';
const out = process.env.BOT_BREAK_RELEASE_OUTPUT ?? 'artifacts/live-hardening-20261207'; fs.mkdirSync(`${out}/public-assets`, { recursive: true });
const html = fs.readFileSync('web/dist/index.html');
const hashed = [...html.toString().matchAll(/(?:src|href)="([^\"]+\.(?:js|css)[^\"]*)"/g)].map(m => m[1]);
const sheets = Object.keys(BOT_CONFIGS).map(type => assetUrl(`/assets/${type === 'runner' ? 'runner_expressive' : type}_sheet.json`));
const artwork = ['depot_logo.png', 'runner_expressive_sheet.png', 'range_duck_sheet.png', 'arena_base.webp', 'arena_carnival_base.webp', 'vfx_arena_depot.png', 'vfx_arena_carnival.png', 'runner_portrait.png'].map(name => assetUrl(`/assets/${name}`));
const urls = ['/display', '/controller', '/r/TEST', ...hashed, ...sheets, ...artwork];
const receipts = [];
for (const [i, url] of urls.entries()) {
  const headersFile = `${out}/public-assets/${i}.headers`;
  const data = execFileSync('curl', ['-fsS', '--retry', '2', '--max-time', '30', '-H', 'Accept-Encoding: identity', '-D', headersFile, base + url], { maxBuffer: 16 * 1024 * 1024 });
  const local = url.startsWith('/assets/') ? fs.readFileSync(path.join('web/dist', new URL(url, base).pathname)) : html;
  assert.equal(crypto.createHash('sha256').update(data).digest('hex'), crypto.createHash('sha256').update(local).digest('hex'), `Mismatch ${url}`);
  const headers = fs.readFileSync(headersFile, 'utf8');
  if (!url.startsWith('/assets/')) assert.match(headers, /cache-control:.*no-store/i);
  else if (/\/index-.*\.(js|css)$/.test(new URL(url, base).pathname)) assert.match(headers, /cache-control:.*immutable/i);
  else {
    assert.equal(new URL(url, base).searchParams.get('v'), ASSET_CACHE_VERSION);
    assert.match(headers, /cache-control:/i);
    const originHeaders = execFileSync('curl', ['-fsSI', '--max-time', '10', 'http://127.0.0.1:8788' + url]).toString();
    assert.match(originHeaders, /cache-control:.*no-cache/i);
  }
  receipts.push({ url, bytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'), cacheControl: headers.match(/cache-control:([^\r\n]+)/i)?.[1].trim() });
}
const health = JSON.parse(execFileSync('curl', ['-fsS', '--max-time', '15', base + '/health']));
assert.equal(health.version, APP_VERSION); assert.equal(health.cacheVersion, ASSET_CACHE_VERSION);
fs.writeFileSync(`${out}/public-resources.json`, JSON.stringify({ base, health, checked: receipts.length, receipts }, null, 2));
console.log(`PASS ${receipts.length} public resources byte-match local production output; HTML/hashed bundle cache policies verified; versioned artwork edge TTL recorded`);
