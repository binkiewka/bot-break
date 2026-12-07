import { assetUrl } from '@bot-break/shared';
import { STAGE_WIDTH as W, STAGE_HEIGHT as H, type ArenaId, type StageEvent } from '@bot-break/shared';

const DEPOT_FX_ARENAS: readonly ArenaId[] = [
  'depot',
  'cryo',
  'foundry',
  'neon',
  'greenhouse',
  'orbital',
];

const RANGE_FX_ARENAS: readonly ArenaId[] = [
  'carnival',
  'saloon',
  'tactical',
  'haunted',
  'pirate',
  'holodeck',
];

/** Decorative only: never changes bot positions, cover or authoritative hit geometry. */
export class DepotAtmosphere {
  private fan: HTMLImageElement | null = null;
  private beacon: HTMLImageElement | null = null;
  private rangeFx: Partial<Record<ArenaId, HTMLImageElement | null>> = {};
  private depotFxPromise: Promise<void> | null = null;
  private rangeFxPromise: Promise<void> | null = null;

  async load(): Promise<void> {
    const image = (name: string) => new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null); // Decoration must never prevent joining a game.
      img.src = assetUrl(`/assets/${name}_sheet.png`);
    });
    const [fan, beacon] = await Promise.all([
      image('depot_fan'),
      image('depot_beacon'),
      this.loadDepotVfx(),
    ]);
    this.fan = fan;
    this.beacon = beacon;
  }

  async loadDepotVfx(): Promise<void> {
    if (this.depotFxPromise) return this.depotFxPromise;
    const loadFx = (arenaId: ArenaId) =>
      new Promise<void>((resolve) => {
        const img = new Image();
        img.onload = () => {
          this.rangeFx[arenaId] = img;
          resolve();
        };
        img.onerror = () => {
          this.rangeFx[arenaId] = null;
          resolve();
        };
        img.src = assetUrl(`/assets/vfx_arena_${arenaId}.png`);
      });
    this.depotFxPromise = Promise.all(DEPOT_FX_ARENAS.map((aid) => loadFx(aid))).then(() => undefined);
    return this.depotFxPromise;
  }

  async loadRangeVfx(): Promise<void> {
    if (this.rangeFxPromise) return this.rangeFxPromise;
    const loadFx = (arenaId: ArenaId) =>
      new Promise<void>((resolve) => {
        const img = new Image();
        img.onload = () => {
          this.rangeFx[arenaId] = img;
          resolve();
        };
        img.onerror = () => {
          this.rangeFx[arenaId] = null;
          resolve();
        };
        img.src = assetUrl(`/assets/vfx_arena_${arenaId}.png`);
      });
    this.rangeFxPromise = Promise.all(RANGE_FX_ARENAS.map((aid) => loadFx(aid))).then(() => undefined);
    return this.rangeFxPromise;
  }

  private drawStripFrame(
    ctx: CanvasRenderingContext2D,
    img: HTMLImageElement | null | undefined,
    frameIdx: number,
    xNorm: number,
    yNorm: number,
    sizeW: number,
    sizeH: number,
    alpha: number,
    additive = true
  ): void {
    if (!img) return;
    const idx = ((frameIdx % 12) + 12) % 12;
    ctx.save();
    ctx.globalAlpha = alpha;
    if (additive) ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(
      img,
      idx * 256,
      0,
      256,
      256,
      xNorm * W - sizeW * 0.5,
      yNorm * H - sizeH * 0.5,
      sizeW,
      sizeH
    );
    ctx.restore();
  }

  draw(ctx: CanvasRenderingContext2D, arena: ArenaId, now: number, reduced: boolean, event?: StageEvent): void {
    const time = reduced ? 0 : now / 1000;
    const frame = reduced ? 0 : Math.floor(time * 12) % 12;
    const sprite = (img: HTMLImageElement | null, x: number, y: number, size: number) => {
      if (img) ctx.drawImage(img, (frame % 4) * 256, Math.floor(frame / 4) * 256, 256, 256,
        x * W - size / 2, y * H - size / 2, size, size);
    };
    ctx.save();
    if (arena === 'depot') {
      sprite(this.fan, .325, .27, 185);
      sprite(this.beacon, .768, .115, 124);
      if (!reduced) {
        // Warm rotating beacon light washes only the back wall, never the targets.
        const glow = ctx.createRadialGradient(.768*W,.12*H,5,.768*W,.12*H,230);
        glow.addColorStop(0, `rgba(255,157,55,${.065+.045*Math.sin(time*2)})`);
        glow.addColorStop(1,'rgba(255,157,55,0)');
        ctx.fillStyle=glow; ctx.fillRect(.62*W,0,.3*W,.38*H);
        const scanX = ((time * 95) % (W + 280)) - 140;
        const scan=ctx.createLinearGradient(scanX-60,0,scanX+60,0);
        scan.addColorStop(0,'rgba(106,235,229,0)'); scan.addColorStop(.5,'rgba(106,235,229,.07)'); scan.addColorStop(1,'rgba(106,235,229,0)');
        ctx.fillStyle=scan; ctx.fillRect(scanX-60,.11*H,120,.31*H);
      }
    }
    if (!reduced) {
      this.drawRangeBackgroundShader(ctx, arena, time);
      const colors: Record<ArenaId, string> = {
        depot: '231,192,130',
        cryo: '184,230,255',
        foundry: '255,164,70',
        neon: '109,222,240',
        greenhouse: '192,227,130',
        orbital: '166,212,242',
        carnival: '255,216,120',
        saloon: '245,180,105',
        tactical: '195,210,232',
        haunted: '140,245,185',
        pirate: '255,196,110',
        holodeck: '115,235,255',
      };
      ctx.fillStyle = `rgba(${colors[arena]},.24)`;
      // Deterministic, bounded particles: gentle depth, not confetti soup.
      for(let i=0;i<20;i++) {
        const x=((i*137.13 + Math.sin(time*.21+i)*26)%W+W)%W;
        const y=((i*61.7-time*(arena==='foundry'?14:4))%H+H)%H;
        if(y>H*.42) continue;
        ctx.beginPath(); ctx.arc(x,y,i%3===0?2:1,0,Math.PI*2); ctx.fill();
      }
    }
    if(event) this.eventScenery(ctx,event,time,reduced);
    ctx.restore();
  }

  private eventScenery(ctx: CanvasRenderingContext2D, event: StageEvent, time: number, reduced: boolean): void {
    const frozen=event.kind==='cryo_gust'||event.kind==='time_freeze';
    if(frozen) {
      const frost=ctx.createLinearGradient(0,0,0,H*.35);
      frost.addColorStop(0,'rgba(157,226,255,.24)'); frost.addColorStop(1,'rgba(157,226,255,0)');
      ctx.fillStyle=frost; ctx.fillRect(0,0,W,H*.35);
      ctx.strokeStyle='rgba(198,241,255,.35)'; ctx.lineWidth=2;
      for(let i=0;i<24;i++) {
        const x=i*87;
        ctx.beginPath(); ctx.moveTo(x,0);ctx.lineTo(x+12,22+i%4*9);ctx.lineTo(x+3,14);ctx.stroke();
      }
    } else if(event.kind==='overclock_fever') {
      const glow=ctx.createLinearGradient(0,H,0,H*.55);
      glow.addColorStop(0,'rgba(255,110,22,.32)');glow.addColorStop(1,'rgba(255,110,22,0)');
      ctx.fillStyle=glow;ctx.fillRect(0,H*.55,W,H*.45);
    } else if(event.kind==='neon_glitch') {
      ctx.fillStyle='rgba(91,234,234,.10)';
      for(let i=0;i<5;i++) ctx.fillRect(((i*431+time*85)%W),45+i*47,180,2);
    } else if(event.kind==='pollen_bloom' && !reduced) {
      ctx.fillStyle='rgba(205,238,139,.45)';
      for(let i=0;i<28;i++) {
        const x=(i*83+time*22)%W,y=70+(i*53+Math.sin(time+i)*25)%(H*.36);
        ctx.beginPath();ctx.ellipse(x,y,4,2,time+i,0,Math.PI*2);ctx.fill();
      }
    } else if(event.kind==='zero_g_drift' && !reduced) {
      for(let i=0;i<9;i++) {
        ctx.save();ctx.translate((i*239+time*14)%W,110+(i%3)*86+Math.sin(time*.6+i)*26);
        ctx.rotate(Math.sin(time*.3+i)*.7);ctx.fillStyle='rgba(196,168,127,.65)';ctx.fillRect(-9,-7,18,14);
        ctx.fillStyle='rgba(235,220,181,.65)';ctx.fillRect(-1,-7,3,14);ctx.restore();
      }
    } else if ((event.kind === 'carnival_frenzy' || event.kind === 'high_noon') && !reduced) {
      const glow = ctx.createLinearGradient(0, 0, 0, H * 0.42);
      glow.addColorStop(0, event.kind === 'high_noon' ? 'rgba(255,175,64,.26)' : 'rgba(255,220,105,.22)');
      glow.addColorStop(1, 'rgba(255,175,64,0)');
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H * 0.42);
    } else if (event.kind === 'midnight_haunt' && !reduced) {
      const mist = ctx.createLinearGradient(0, H * 0.45, 0, 0);
      mist.addColorStop(0, 'rgba(120,245,165,.18)');
      mist.addColorStop(1, 'rgba(90,60,165,0)');
      ctx.fillStyle = mist;
      ctx.fillRect(0, 0, W, H * 0.45);
    } else if (event.kind === 'broadside_volley' && !reduced) {
      for (let i = 0; i < 6; i++) {
        ctx.beginPath();
        ctx.arc(((i * 310 + time * 32) % (W + 120)) - 60, 120 + (i % 3) * 55, 42 + (i % 2) * 18, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(215,225,240,.14)';
        ctx.fill();
      }
    } else if (event.kind === 'holo_overdrive') {
      ctx.fillStyle = 'rgba(0,229,255,.10)';
      for (let i = 0; i < 5; i++) ctx.fillRect((i * 410 + time * 95) % W, 40 + i * 50, 200, 2);
    }
  }

  private drawRangeBackgroundShader(
    ctx: CanvasRenderingContext2D,
    arena: ArenaId,
    time: number
  ): void {
    const fx = this.rangeFx[arena];
    if (!fx) return;
    const f = Math.floor(time * 10);

    if (arena === 'depot') {
      this.drawStripFrame(ctx, fx, f, 0.768, 0.115, 220, 220, 0.34);
    } else if (arena === 'cryo') {
      this.drawStripFrame(ctx, fx, f, 0.50, 0.25, 340, 260, 0.32, false);
      this.drawStripFrame(ctx, fx, f + 4, 0.24, 0.28, 220, 220, 0.24);
      this.drawStripFrame(ctx, fx, f + 8, 0.76, 0.28, 220, 220, 0.24);
    } else if (arena === 'foundry') {
      this.drawStripFrame(ctx, fx, f, 0.23, 0.30, 250, 220, 0.42);
      this.drawStripFrame(ctx, fx, f + 5, 0.77, 0.30, 250, 220, 0.42);
      this.drawStripFrame(ctx, fx, f + 3, 0.32, 0.70, 180, 160, 0.36);
      this.drawStripFrame(ctx, fx, f + 8, 0.68, 0.41, 170, 150, 0.34);
    } else if (arena === 'neon') {
      this.drawStripFrame(ctx, fx, f, 0.50, 0.33, 340, 320, 0.48);
    } else if (arena === 'greenhouse') {
      this.drawStripFrame(ctx, fx, f, 0.26, 0.32, 260, 220, 0.28);
      this.drawStripFrame(ctx, fx, f + 4, 0.50, 0.26, 300, 230, 0.26);
      this.drawStripFrame(ctx, fx, f + 8, 0.74, 0.32, 260, 220, 0.28);
    } else if (arena === 'orbital') {
      this.drawStripFrame(ctx, fx, f, 0.22, 0.45, 190, 190, 0.40);
      this.drawStripFrame(ctx, fx, f + 6, 0.78, 0.71, 200, 200, 0.40);
    } else if (arena === 'carnival') {
      this.drawStripFrame(ctx, fx, f, 0.69, 0.20, 270, 270, 0.42);
      this.drawStripFrame(ctx, fx, f + 4, 0.50, 0.145, 320, 170, 0.28);
    } else if (arena === 'saloon') {
      this.drawStripFrame(ctx, fx, f, 0.78, 0.18, 280, 280, 0.48);
      this.drawStripFrame(ctx, fx, f + 3, 0.282, 0.20, 160, 160, 0.26);
      this.drawStripFrame(ctx, fx, f + 7, 0.718, 0.20, 160, 160, 0.26);
    } else if (arena === 'tactical') {
      this.drawStripFrame(ctx, fx, f, 0.50, 0.26, 360, 220, 0.26);
    } else if (arena === 'haunted') {
      this.drawStripFrame(ctx, fx, f, 0.50, 0.16, 320, 320, 0.28);
      this.drawStripFrame(ctx, fx, f + 2, 0.34, 0.34, 280, 200, 0.36, false);
      this.drawStripFrame(ctx, fx, f + 6, 0.50, 0.34, 300, 210, 0.34, false);
      this.drawStripFrame(ctx, fx, f + 10, 0.66, 0.34, 280, 200, 0.36, false);
    } else if (arena === 'pirate') {
      this.drawStripFrame(ctx, fx, f, 0.32, 0.37, 240, 160, 0.28);
      this.drawStripFrame(ctx, fx, f + 4, 0.50, 0.36, 260, 170, 0.32);
      this.drawStripFrame(ctx, fx, f + 8, 0.68, 0.37, 240, 160, 0.28);
    } else if (arena === 'holodeck') {
      this.drawStripFrame(ctx, fx, f, 0.25, 0.25, 220, 220, 0.56);
      this.drawStripFrame(ctx, fx, f + 6, 0.75, 0.25, 240, 240, 0.42);
    }
  }

  /** Foreground fixture blooms kept strictly on outer corners / top valance so targets never obscure. */
  drawForeground(ctx: CanvasRenderingContext2D, arena: ArenaId, now: number, reduced: boolean): void {
    if (reduced) return;
    const fx = this.rangeFx[arena];
    if (!fx) return;
    const f = Math.floor((now / 1000) * 11);

    if (arena === 'carnival') {
      for (let k = 0; k < 11; k++) {
        this.drawStripFrame(ctx, fx, f + k * 2, (k + 0.5) / 11, 0.066, 86, 86, 0.34);
      }
    } else if (arena === 'saloon') {
      this.drawStripFrame(ctx, fx, f, 0.09, 0.086, 130, 130, 0.52);
      this.drawStripFrame(ctx, fx, f + 5, 0.91, 0.086, 130, 130, 0.52);
    } else if (arena === 'tactical') {
      this.drawStripFrame(ctx, fx, f, 0.12, 0.060, 115, 115, 0.56);
      this.drawStripFrame(ctx, fx, f + 6, 0.88, 0.060, 115, 115, 0.56);
    } else if (arena === 'haunted') {
      this.drawStripFrame(ctx, fx, f, 0.065, 0.675, 145, 145, 0.52);
      this.drawStripFrame(ctx, fx, f + 5, 0.935, 0.675, 145, 145, 0.52);
      this.drawStripFrame(ctx, fx, f + 3, 0.035, 0.680, 95, 115, 0.35);
      this.drawStripFrame(ctx, fx, f + 9, 0.965, 0.680, 95, 115, 0.35);
    } else if (arena === 'pirate') {
      this.drawStripFrame(ctx, fx, f, 0.085, 0.655, 140, 165, 0.64);
      this.drawStripFrame(ctx, fx, f + 5, 0.915, 0.655, 140, 165, 0.64);
    } else if (arena === 'holodeck') {
      this.drawStripFrame(ctx, fx, f, 0.045, 0.688, 125, 125, 0.52);
      this.drawStripFrame(ctx, fx, f + 6, 0.955, 0.688, 125, 125, 0.52);
    }
  }
}
