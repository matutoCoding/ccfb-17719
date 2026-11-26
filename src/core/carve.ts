import type { CarvePath, Vec2 } from '../types';
import { distToPath, pointInPoly, distToSegment, clamp } from './math';
import { insetRadius } from './mesh';

// 工艺极限（mm），参考传统驴皮刻制经验值
export const CRAFT_LIMITS = {
  minYangLine: 0.8,      // 阳刻留线最小宽度
  minYinHole: 1.5,       // 阴刻孔洞最小内切宽度
  minEdgeMargin: 1.0,    // 刻线距外轮廓最小余量（防崩边）
  minWeb: 0.7,           // 相邻刻线间最小皮丝宽度
  maxSamples: 400,
};

export type WarnLevel = 'error' | 'warn';

export interface CarveWarning {
  level: WarnLevel;
  pathId?: string;
  message: string;
  pos?: Vec2;
}

function samplePath(p: Vec2[], closed: boolean, step = 2): Vec2[] {
  const out: Vec2[] = [];
  const segs = closed ? p.length : p.length - 1;
  for (let i = 0; i < segs; i++) {
    const a = p[i];
    const b = p[(i + 1) % p.length];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + (b.x - a.x) * (k / n), y: a.y + (b.y - a.y) * (k / n) });
  }
  out.push(p[p.length - 1]);
  return out.slice(0, CRAFT_LIMITS.maxSamples);
}

function distToPoly(p: Vec2, poly: Vec2[]): number {
  let minD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    minD = Math.min(minD, distToSegment(p, poly[i], poly[(i + 1) % poly.length]));
  }
  return minD;
}

/** 全量雕镂工艺校验，返回报警（error 级表示基本刻不出来） */
export function validateCarving(outline: Vec2[], paths: CarvePath[]): CarveWarning[] {
  const warnings: CarveWarning[] = [];
  if (outline.length < 3) {
    warnings.push({ level: 'error', message: '外轮廓点数不足，无法成皮' });
    return warnings;
  }

  const sampled = paths.map((cp) => ({
    cp,
    samples: samplePath(cp.points, true),
  }));

  for (const { cp, samples } of sampled) {
    if (cp.points.length < 2) {
      warnings.push({ level: 'error', pathId: cp.id, message: `纹样「${cp.id.slice(0, 4)}」点数不足` });
      continue;
    }

    if (cp.style === 'yang' && cp.width < CRAFT_LIMITS.minYangLine) {
      warnings.push({
        level: 'error',
        pathId: cp.id,
        pos: cp.points[0],
        message: `阳刻线宽 ${cp.width.toFixed(2)}mm 小于工艺极限 ${CRAFT_LIMITS.minYangLine}mm，刻刀走不出这么细的留线`,
      });
    }

    if (cp.style === 'yin') {
      const r = insetRadius(cp.points);
      if (r * 2 < CRAFT_LIMITS.minYinHole) {
        warnings.push({
          level: 'error',
          pathId: cp.id,
          pos: cp.points[0],
          message: `阴刻孔洞内宽约 ${(r * 2).toFixed(2)}mm，小于 ${CRAFT_LIMITS.minYinHole}mm，镂刀无法掏挖`,
        });
      }
    }

    // 出界与崩边
    let outside: Vec2 | null = null;
    let nearEdge: Vec2 | null = null;
    let edgeD = Infinity;
    for (const s of samples) {
      if (!pointInPoly(s, outline)) { outside = s; break; }
      const d = distToPoly(s, outline);
      if (d < edgeD) { edgeD = d; nearEdge = s; }
    }
    if (outside) {
      warnings.push({ level: 'error', pathId: cp.id, pos: outside, message: '纹样刻出了皮料外轮廓，会刻崩皮边' });
    } else if (edgeD < CRAFT_LIMITS.minEdgeMargin) {
      warnings.push({
        level: 'warn',
        pathId: cp.id,
        pos: nearEdge ?? undefined,
        message: `距外轮廓仅 ${edgeD.toFixed(2)}mm（建议 ≥${CRAFT_LIMITS.minEdgeMargin}mm），揭皮时容易扯裂`,
      });
    }
  }

  // 相邻刻线间皮丝宽度（孔边到孔边）
  for (let i = 0; i < sampled.length; i++) {
    for (let j = i + 1; j < sampled.length; j++) {
      const a = sampled[i], b = sampled[j];
      const gap = effectiveGap(a.cp, b.cp);
      if (gap === null) continue;
      if (gap < CRAFT_LIMITS.minWeb) {
        warnings.push({
          level: 'warn',
          pathId: a.cp.id,
          pos: a.cp.points[0],
          message: `两处刻线间皮丝仅 ${gap.toFixed(2)}mm（建议 ≥${CRAFT_LIMITS.minWeb}mm），刻后易断`,
        });
      }
    }
  }
  return warnings;
}

/** 两条刻线之间的有效皮丝宽度：中心线距离扣除各自刻去的半宽 */
function effectiveGap(a: CarvePath, b: CarvePath): number | null {
  let centerD = Infinity;
  const step = Math.max(1, Math.floor(a.points.length / 60));
  for (let i = 0; i < a.points.length; i += step) {
    const d = distToPath(a.points[i], b.points, true);
    if (d < centerD) centerD = d;
  }
  if (!isFinite(centerD)) return null;
  const halfA = a.style === 'yang' ? a.width / 2 : 0;
  const halfB = b.style === 'yang' ? b.width / 2 : 0;
  // 阴刻孔按其局部内宽近似扣除
  const yinA = a.style === 'yin' ? insetRadius(a.points) : 0;
  const yinB = b.style === 'yin' ? insetRadius(b.points) : 0;
  return clamp(centerD - halfA - halfB - yinA - yinB, 0, Infinity);
}
