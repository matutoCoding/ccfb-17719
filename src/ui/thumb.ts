import type { FigureTemplate, Part, Vec2 } from '../types';

function linToSrgb(x: number): number {
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

/** 用 Canvas2D 绘制影人/部件缩略：皮色平涂 + evenodd 镂空 */
export function drawTemplateThumb(canvas: HTMLCanvasElement, fig: FigureTemplate): void {
  const ctx = canvas.getContext('2d')!;
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  // 灯幕底色
  const bg = ctx.createRadialGradient(W / 2, H * 0.4, 10, W / 2, H / 2, H * 0.7);
  bg.addColorStop(0, '#4a3823');
  bg.addColorStop(1, '#1a130b');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of fig.parts) for (const pt of p.outline) {
    minX = Math.min(minX, pt.x); maxX = Math.max(maxX, pt.x);
    minY = Math.min(minY, pt.y); maxY = Math.max(maxY, pt.y);
  }
  if (!isFinite(minX)) return;
  const scale = Math.min(W / (maxX - minX + 30), H / (maxY - minY + 30));
  const ox = W / 2 - ((minX + maxX) / 2) * scale;
  const oy = H / 2 - ((minY + maxY) / 2) * scale;
  const tr = (p: Vec2): [number, number] => [p.x * scale + ox, p.y * scale + oy];

  const sorted = [...fig.parts].sort((a, b) => a.z - b.z);
  for (const part of sorted) {
    drawPart2D(ctx, part, tr);
  }
}

export function drawPart2D(
  ctx: CanvasRenderingContext2D,
  part: Part,
  tr: (p: Vec2) => [number, number],
): void {
  const { pigment, thickness, pigmentDensity } = part.leather;
  // 近似透射色（与 GLSL Beer-Lambert 同构，供 2D 预览）
  const absorb = (c: number) => 0.28 + (1 - c) * pigmentDensity * 1.6;
  const t = (c: number) => Math.exp(-absorb(c) * thickness);
  const col = [t(pigment.r), t(pigment.g), t(pigment.b)].map((c) =>
    Math.round(Math.min(1, Math.max(0, linToSrgb(c))) * 255));
  ctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;

  ctx.beginPath();
  part.outline.forEach((p, i) => {
    const [x, y] = tr(p);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  });
  ctx.closePath();
  for (const c of part.carvePaths) {
    c.points.forEach((p, i) => {
      const [x, y] = tr(p);
      i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.closePath();
  }
  ctx.fill('evenodd');

  // 钉眼
  const [px, py] = tr(part.pivot);
  ctx.fillStyle = '#ffd98a';
  ctx.beginPath(); ctx.arc(px, py, 2.6, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(0,0,0,.55)';
  ctx.lineWidth = 0.8;
  ctx.stroke();
}
