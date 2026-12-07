import type { PlayerIdentity, PlayerShape } from '@bot-break/shared';

export interface RenderCursor {
  seatId: string;
  nickname: string;
  identity: PlayerIdentity;
  x: number;
  y: number;
  pulseAlpha: number;
  doublePointsActive?: boolean;
  rapidFireActive?: boolean;
}

export function drawCursorShape(
  ctx: CanvasRenderingContext2D,
  shape: PlayerShape,
  cx: number,
  cy: number,
  r: number
): void {
  ctx.beginPath();
  switch (shape) {
    case 'circle':
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      break;
    case 'diamond':
      ctx.moveTo(cx, cy - r * 1.15);
      ctx.lineTo(cx + r * 1.15, cy);
      ctx.lineTo(cx, cy + r * 1.15);
      ctx.lineTo(cx - r * 1.15, cy);
      ctx.closePath();
      break;
    case 'triangle':
      for (let i = 0; i < 3; i++) {
        const a = -Math.PI / 2 + (i * Math.PI * 2) / 3;
        const px = cx + Math.cos(a) * r * 1.15;
        const py = cy + Math.sin(a) * r * 1.15;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    case 'square':
      ctx.rect(cx - r * 0.92, cy - r * 0.92, r * 1.84, r * 1.84);
      break;
    case 'hex':
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 6 + (i * Math.PI) / 3;
        const px = cx + Math.cos(a) * r * 1.08;
        const py = cy + Math.sin(a) * r * 1.08;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
    case 'star':
      for (let i = 0; i < 10; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const rad = i % 2 === 0 ? r * 1.2 : r * 0.56;
        const px = cx + Math.cos(a) * rad;
        const py = cy + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      break;
  }
}

export function renderCursors(
  ctx: CanvasRenderingContext2D,
  cursors: readonly RenderCursor[],
  stageW: number,
  stageH: number,
  reducedEffects: boolean
): void {
  const baseRadius = Math.max(16, stageH * 0.02);

  for (const c of cursors) {
    const px = c.x * stageW;
    const py = c.y * stageH;

    ctx.save();

    // Soft outer glow
    if (!reducedEffects) {
      ctx.beginPath();
      ctx.arc(px, py, baseRadius * 1.55, 0, Math.PI * 2);
      ctx.fillStyle = c.identity.glowColor;
      ctx.fill();
    }

    // Local feedback click pulse
    if (c.pulseAlpha > 0.02 && !reducedEffects) {
      const pulseR = baseRadius * (1.3 + (1 - c.pulseAlpha) * 1.8);
      ctx.beginPath();
      ctx.arc(px, py, pulseR, 0, Math.PI * 2);
      ctx.strokeStyle = c.identity.color;
      ctx.globalAlpha = c.pulseAlpha;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Crisp outer dark ring + white border + colored shape reticle
    if ((c.doublePointsActive || c.rapidFireActive) && !reducedEffects) {
      ctx.beginPath();
      ctx.arc(px, py, baseRadius * 1.48, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = c.doublePointsActive ? '#FFD84D' : '#00E5FF';
      ctx.stroke();
    }
    drawCursorShape(ctx, c.identity.shape, px, py, baseRadius);
    ctx.fillStyle = 'rgba(11, 19, 43, 0.45)';
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#0B132B';
    ctx.stroke();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = c.identity.color;
    ctx.stroke();

    // Center pinpoint dot
    ctx.beginPath();
    ctx.arc(px, py, 3.5, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    // Couch-readable nickname pill below cursor
    const label = c.nickname;
    ctx.font = '700 18px Inter, system-ui, sans-serif';
    const textW = ctx.measureText(label).width;
    const pillW = textW + 18;
    const pillH = 26;
    const pillX = Math.max(8, Math.min(stageW - pillW - 8, px - pillW / 2));
    const pillY = Math.min(stageH - pillH - 8, py + baseRadius + 10);

    ctx.fillStyle = 'rgba(11, 19, 43, 0.88)';
    roundRect(ctx, pillX, pillY, pillW, pillH, 8);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = c.identity.color;
    ctx.stroke();

    ctx.fillStyle = '#F4F7FF';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 1);

    ctx.restore();
  }
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}
