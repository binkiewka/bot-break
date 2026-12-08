import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_VERSION, ASSET_CACHE_VERSION, ARENA_CONFIGS, assetUrl } from '@bot-break/shared';

describe('Published asset cache version', () => {
  it('uses the current version on every arena layer and ships lightweight picker thumbnails', () => {
    for (const cfg of Object.values(ARENA_CONFIGS)) {
      for (const src of [cfg.thumbAsset, cfg.baseAsset, cfg.midAsset, cfg.fgAsset]) {
        if (src) expect(new URL(src, 'https://game.test').searchParams.get('v')).toBe(ASSET_CACHE_VERSION);
      }
      const thumbPath = new URL(cfg.thumbAsset, 'https://game.test').pathname;
      expect(thumbPath).toMatch(/^\/assets\/thumbs\/[a-z]+\.webp$/);
      const diskPath = new URL(`../../web/public${thumbPath}`, import.meta.url);
      const stat = fs.statSync(diskPath);
      expect(stat.size).toBeGreaterThan(500);
      expect(stat.size).toBeLessThan(64 * 1024);
    }
  });
  it('replaces an old version instead of stacking cache keys', () => {
    const url = new URL(assetUrl('/assets/test.png?v=old&quality=high#frame'), 'https://game.test');
    expect(url.searchParams.getAll('v')).toEqual([ASSET_CACHE_VERSION]);
    expect(url.searchParams.get('quality')).toBe('high'); expect(url.hash).toBe('#frame');
  });
  it('keeps static favicon/CSS URLs and package release versions in sync', () => {
    const html = fs.readFileSync(new URL('../../web/index.html', import.meta.url), 'utf8');
    const css = fs.readFileSync(new URL('../../web/src/styles.css', import.meta.url), 'utf8');
    expect(html).toContain(`name="bot-break-cache-version" content="${ASSET_CACHE_VERSION}"`);
    for (const text of [html, css]) for (const match of text.matchAll(/\/assets\/[^'"\s)]+/g)) {
      expect(new URL(match[0], 'https://game.test').searchParams.get('v')).toBe(ASSET_CACHE_VERSION);
    }
    for (const manifest of ['../../package.json', '../package.json', '../../web/package.json', '../../shared/package.json']) {
      expect(JSON.parse(fs.readFileSync(new URL(manifest, import.meta.url), 'utf8')).version).toBe(APP_VERSION);
    }
  });
});
