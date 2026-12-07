import { describe, it, expect, vi, afterEach } from 'vitest';
import { DepotAtmosphere } from '../../web/src/display/DepotAtmosphere.js';
import { TOURNAMENT_ARENA_ORDER, type StageEventKind } from '@bot-break/shared';
import { t } from '../../web/src/shared/i18n.js';
import { AudioEngine } from '../../web/src/display/AudioEngine.js';

afterEach(() => vi.unstubAllGlobals());

describe('Night Division presentation', () => {
  it('renders every arena/event combination without mutating gameplay state', () => {
    const gradient = { addColorStop: vi.fn() };
    const canvas = new Proxy({ createLinearGradient: () => gradient, createRadialGradient: () => gradient }, {
      get: (target, prop) => prop in target ? target[prop as keyof typeof target] : vi.fn(),
      set: () => true,
    }) as unknown as CanvasRenderingContext2D;
    const decor = new DepotAtmosphere();
    const kinds: StageEventKind[] = ['belt_reverse','cryo_gust','overclock_fever','neon_glitch','pollen_bloom','zero_g_drift','time_freeze'];
    for (const arena of TOURNAMENT_ARENA_ORDER) for (const kind of kinds) for (const reduced of [true,false]) {
      const event = Object.freeze({ kind, label: kind, endsAtMs: 99999 });
      expect(() => decor.draw(canvas,arena,15000,reduced,event)).not.toThrow();
      expect(event.kind).toBe(kind);
    }
  });

  it('treats failed optional decorative assets as nonfatal', async () => {
    vi.stubGlobal('Image', class { onerror: () => void = () => {}; set src(_value: string) { this.onerror(); } });
    await expect(new DepotAtmosphere().load()).resolves.toBeUndefined();
  });

  it('localizes the new report and control copy in English and Polish', () => {
    for (const locale of ['en','pl'] as const) {
      expect(t('disp.report', undefined, locale)).not.toContain('disp.');
      expect(t('disp.incidentsNote', { cleaner: 2, cat: 1 }, locale)).toContain('2');
      expect(t('disp.settings', undefined, locale).length).toBeGreaterThan(5);
    }
    expect(t('disp.report', undefined,'en')).not.toBe(t('disp.report', undefined,'pl'));
  });

  it('never starts ambient audio before unlock and removes its visibility listener on dispose', () => {
    const addEventListener = vi.fn(), removeEventListener = vi.fn();
    vi.stubGlobal('document', { addEventListener, removeEventListener, hidden: false });
    const audio = new AudioEngine();
    audio.setAmbience(true,'foundry'); audio.setMuted(true); audio.dispose();
    expect(addEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    expect(removeEventListener).toHaveBeenCalledWith('visibilitychange',addEventListener.mock.calls[0][1]);
  });
});
