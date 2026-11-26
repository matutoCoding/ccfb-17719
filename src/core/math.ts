import type { Vec2 } from '../types';

export const TAU = Math.PI * 2;

export function normAngle(a: number): number {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}

export const v = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (a: Vec2, s: number): Vec2 => ({ x: a.x * s, y: a.y * s });
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;
export const len = (a: Vec2): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const norm = (a: Vec2): Vec2 => {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
};
export const rot = (a: Vec2, ang: number): Vec2 => ({
  x: a.x * Math.cos(ang) - a.y * Math.sin(ang),
  y: a.x * Math.sin(ang) + a.y * Math.cos(ang),
});
/** 绕 p 旋转 */
export const rotAround = (a: Vec2, p: Vec2, ang: number): Vec2 => add(rot(sub(a, p), ang), p);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerpV = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
});
export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const deg = (r: number): number => (r * 180) / Math.PI;
export const rad = (d: number): number => (d * Math.PI) / 180;
export const uid = (): string =>
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
    ? crypto.randomUUID()
    : 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36);

/** 多边形有向面积（正=逆时针，屏幕 y 向下时符号相反，仅用相对比较） */
export function polygonArea(poly: Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export function ensureCCW(poly: Vec2[]): Vec2[] {
  return polygonArea(poly) > 0 ? poly : [...poly].reverse();
}
export function ensureCW(poly: Vec2[]): Vec2[] {
  return polygonArea(poly) < 0 ? poly : [...poly].reverse();
}

/** 射线法判断点在多边形内 */
export function pointInPoly(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const hit = yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

/** 点到线段距离 */
export function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const t = clamp(dot(sub(p, a), ab) / (dot(ab, ab) || 1), 0, 1);
  return dist(p, lerpV(a, b, t));
}

/** 点到折线最短距离 */
export function distToPath(p: Vec2, path: Vec2[], closed: boolean): number {
  let minD = Infinity;
  const segs = closed ? path.length : path.length - 1;
  for (let i = 0; i < segs; i++) {
    minD = Math.min(minD, distToSegment(p, path[i], path[(i + 1) % path.length]));
  }
  if (!closed && path.length === 1) minD = dist(p, path[0]);
  return minD;
}

/** 两条线段交点，无交点返回 null */
export function segIntersection(p1: Vec2, p2: Vec2, p3: Vec2, p4: Vec2): Vec2 | null {
  const d = cross(sub(p2, p1), sub(p4, p3));
  if (Math.abs(d) < 1e-9) return null;
  const t = cross(sub(p3, p1), sub(p4, p3)) / d;
  const u = cross(sub(p3, p1), sub(p2, p1)) / d;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return lerpV(p1, p2, t);
}

/** 线段在多边形内的长度（近似：按交点切分求和） */
export function segmentLengthInsidePoly(a: Vec2, b: Vec2, poly: Vec2[]): number {
  const ts = [0, 1];
  for (let i = 0; i < poly.length; i++) {
    const hit = segIntersection(a, b, poly[i], poly[(i + 1) % poly.length]);
    if (hit) {
      const t = dist(a, hit) / dist(a, b);
      if (t > 0 && t < 1) ts.push(t);
    }
  }
  ts.sort((x, y) => x - y);
  let total = 0;
  for (let i = 0; i < ts.length - 1; i++) {
    const mid = lerpV(a, b, (ts[i] + ts[i + 1]) / 2);
    if (pointInPoly(mid, poly)) total += (ts[i + 1] - ts[i]) * dist(a, b);
  }
  return total;
}

/** 平滑闭合曲线（Catmull-Rom 转三次折线采样） */
export function smoothClosed(points: Vec2[], samplesPerSeg = 8): Vec2[] {
  if (points.length < 3) return points;
  const out: Vec2[] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n];
    const p1 = points[i];
    const p2 = points[(i + 1) % n];
    const p3 = points[(i + 2) % n];
    for (let s = 0; s < samplesPerSeg; s++) {
      const t = s / samplesPerSeg;
      const t2 = t * t, t3 = t2 * t;
      out.push({
        x: 0.5 * (2 * p1.x + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * (2 * p1.y + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  return out;
}

/** 简单多边形重心 */
export function centroid(poly: Vec2[]): Vec2 {
  let cx = 0, cy = 0;
  for (const p of poly) { cx += p.x; cy += p.y; }
  return { x: cx / poly.length, y: cy / poly.length };
}

/** B 样条式简化平滑（用于手绘点列抽稀前的降噪，三点滑动平均） */
export function denoise(points: Vec2[], passes = 1): Vec2[] {
  let cur = points;
  for (let k = 0; k < passes && cur.length > 4; k++) {
    const nxt: Vec2[] = [cur[0]];
    for (let i = 1; i < cur.length - 1; i++) {
      nxt.push({
        x: (cur[i - 1].x + 2 * cur[i].x + cur[i + 1].x) / 4,
        y: (cur[i - 1].y + 2 * cur[i].y + cur[i + 1].y) / 4,
      });
    }
    nxt.push(cur[cur.length - 1]);
    cur = nxt;
  }
  return cur;
}

/** Ramer-Douglas-Peucker 抽稀 */
export function simplify(points: Vec2[], eps: number): Vec2[] {
  if (points.length < 3) return points;
  let maxD = 0, idx = 0;
  const a = points[0], b = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i++) {
    const d = distToSegment(points[i], a, b);
    if (d > maxD) { maxD = d; idx = i; }
  }
  if (maxD > eps) {
    const left = simplify(points.slice(0, idx + 1), eps);
    const right = simplify(points.slice(idx), eps);
    return [...left.slice(0, -1), ...right];
  }
  return [a, b];
}
