import type { CarvePath, Part, Vec2 } from '../types';
import { clamp, denoise, dist, distToPath, pointInPoly, simplify, uid } from '../core/math';
import { validateCarving, type CarveWarning } from '../core/carve';
import { drawPart2D } from './thumb';

export type CarveTool = 'outline' | 'yang' | 'yin' | 'pivot' | 'erase' | 'pan';

export interface EditorState {
  part: Part;
  tool: CarveTool;
  yangWidth: number;
  showWarnings: boolean;
  onChange: (part: Part, warnings: CarveWarning[]) => void;
}

/** 雕镂 2D 编辑器：部件局部坐标（mm），支持平移/缩放与手绘 */
export class CarveCanvas {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private state: EditorState;
  private scale = 3.2;
  private pan: Vec2 = { x: 0, y: 0 };
  private drawing: Vec2[] = [];
  private isDown = false;
  private eraseTarget: string | null = null;
  warnings: CarveWarning[] = [];

  constructor(canvas: HTMLCanvasElement, state: EditorState) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.state = state;
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.frame();
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onDown);
    this.canvas.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    this.canvas.removeEventListener('wheel', this.onWheel);
  }

  setState(patch: Partial<EditorState>): void {
    Object.assign(this.state, patch);
  }

  private toLocal(e: PointerEvent | WheelEvent): Vec2 {
    const r = this.canvas.getBoundingClientRect();
    const sx = e.clientX - r.left - this.canvas.width / 2 - this.pan.x;
    const sy = e.clientY - r.top - this.canvas.height / 2 - this.pan.y;
    return { x: sx / this.scale, y: sy / this.scale };
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    this.scale = clamp(this.scale * factor, 0.6, 14);
  };

  private onDown = (e: PointerEvent) => {
    this.canvas.setPointerCapture(e.pointerId);
    const p = this.toLocal(e);
    if (this.state.tool === 'pan') { this.isDown = true; this.drawing = [p]; return; }
    if (this.state.tool === 'pivot') {
      this.state.part.pivot = this.snapInside(p);
      this.commit();
      return;
    }
    if (this.state.tool === 'erase') {
      this.eraseTarget = this.pickPath(p);
      if (this.eraseTarget) this.commitErase();
      return;
    }
    this.isDown = true;
    this.drawing = [p];
  };

  private onMove = (e: PointerEvent) => {
    if (!this.isDown) return;
    const p = this.toLocal(e);
    if (this.state.tool === 'pan') {
      const last = this.drawing[0];
      this.pan = { x: this.pan.x + (p.x - last.x) * this.scale, y: this.pan.y + (p.y - last.y) * this.scale };
      this.drawing = [p];
      return;
    }
    if (this.drawing.length === 0 || dist(this.drawing[this.drawing.length - 1], p) * this.scale > 2.5) {
      this.drawing.push(p);
    }
  };

  private onUp = () => {
    if (!this.isDown) { return; }
    this.isDown = false;
    if (this.state.tool === 'pan' || this.drawing.length < 3) { this.drawing = []; return; }
    let pts = simplify(denoise(this.drawing, 2), 0.6);
    if (pts.length < 3) { this.drawing = []; return; }

    if (this.state.tool === 'outline') {
      this.state.part.outline = pts;
      // 裁掉落在外轮廓之外的旧纹样
      this.state.part.carvePaths = this.state.part.carvePaths.filter((c) =>
        c.points.every((pt) => pointInPoly(pt, pts)));
    } else if (this.state.tool === 'yang' || this.state.tool === 'yin') {
      const path: CarvePath = {
        id: uid(),
        style: this.state.tool,
        points: pts,
        width: this.state.yangWidth,
        hole: this.state.tool === 'yin',
      };
      this.state.part.carvePaths.push(path);
    }
    this.drawing = [];
    this.commit();
  };

  private snapInside(p: Vec2): Vec2 {
    return pointInPoly(p, this.state.part.outline) ? p
      : this.state.part.outline.reduce((best, q) => (dist(q, p) < dist(best, p) ? q : best));
  }

  private pickPath(p: Vec2): string | null {
    let best: { id: string; d: number } | null = null;
    for (const c of this.state.part.carvePaths) {
      const d = distToPath(p, c.points, true);
      if (!best || d < best.d) best = { id: c.id, d };
    }
    return best && best.d < 6 / this.scale ? best.id : null;
  }

  private commitErase(): void {
    this.state.part.carvePaths = this.state.part.carvePaths.filter((c) => c.id !== this.eraseTarget);
    this.eraseTarget = null;
    this.commit();
  }

  private commit(): void {
    this.warnings = validateCarving(this.state.part.outline, this.state.part.carvePaths);
    this.state.onChange(this.state.part, this.warnings);
  }

  revalidate(): void { this.commit(); }

  private frame = () => {
    this.draw();
    requestAnimationFrame(this.frame);
  };

  private draw(): void {
    const ctx = this.ctx;
    const W = this.canvas.width, H = this.canvas.height;
    ctx.fillStyle = '#100c08';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2 + this.pan.x, H / 2 + this.pan.y);
    ctx.scale(this.scale, this.scale);

    // mm 网格
    ctx.strokeStyle = 'rgba(230,200,150,.07)';
    ctx.lineWidth = 1 / this.scale;
    const grid = 10;
    for (let x = -W; x <= W; x += grid) { ctx.beginPath(); ctx.moveTo(x, -H); ctx.lineTo(x, H); ctx.stroke(); }
    for (let y = -H; y <= H; y += grid) { ctx.beginPath(); ctx.moveTo(-W, y); ctx.lineTo(W, y); ctx.stroke(); }

    const part = this.state.part;
    // 皮料 + 镂空（evenodd）
    drawPart2D(ctx, part, (p) => [p.x, p.y]);

    // 阳刻留线高亮、阴刻孔描边
    for (const c of part.carvePaths) {
      ctx.beginPath();
      c.points.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
      ctx.closePath();
      if (c.style === 'yang') {
        ctx.strokeStyle = 'rgba(232,194,122,.9)';
        ctx.lineWidth = c.width;
      } else {
        ctx.strokeStyle = 'rgba(120,200,255,.85)';
        ctx.lineWidth = 0.8 / this.scale * 3.2;
      }
      ctx.stroke();
    }

    // 钉眼与活动范围
    ctx.fillStyle = '#ffd98a';
    ctx.beginPath(); ctx.arc(part.pivot.x, part.pivot.y, 2.2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,217,138,.5)';
    ctx.lineWidth = 0.8 / this.scale * 3.2;
    ctx.beginPath();
    ctx.moveTo(part.pivot.x, part.pivot.y);
    const r1 = 14;
    ctx.arc(part.pivot.x, part.pivot.y, r1, part.baseAngle + part.minAngle, part.baseAngle + part.maxAngle);
    ctx.stroke();

    // 正在手绘的轨迹
    if (this.drawing.length > 1) {
      ctx.beginPath();
      this.drawing.forEach((p, i) => i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y));
      ctx.strokeStyle = this.state.tool === 'yin' ? '#78c8ff' : '#e8c27a';
      ctx.lineWidth = this.state.tool === 'yang' ? this.state.yangWidth : 1.2;
      ctx.setLineDash([3, 2]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 报警标记
    if (this.state.showWarnings) {
      for (const w of this.warnings) {
        if (!w.pos) continue;
        ctx.fillStyle = w.level === 'error' ? '#ff6a5e' : '#e8a84d';
        ctx.beginPath(); ctx.arc(w.pos.x, w.pos.y, 2.6, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  }
}
