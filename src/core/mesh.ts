import polygonClipping from 'polygon-clipping';
import earcut from 'earcut';
import type { Vec2 } from '../types';
import { ensureCCW, sub, norm, add, scale, dist } from './math';

export type Ring = [number, number][];
export type PolyRings = Ring[]; // [外环, 孔1, 孔2...]

/** 把折线按线宽扩成闭合带状多边形（miter 接头，方头端帽） */
export function strokeToPolygon(path: Vec2[], width: number, closed = true): Vec2[] {
  if (path.length < 2) return [];
  const half = width / 2;
  const n = path.length;
  const left: Vec2[] = [];
  const right: Vec2[] = [];

  const normalAt = (i: number): Vec2 => {
    const prev = closed ? path[(i - 1 + n) % n] : path[Math.max(0, i - 1)];
    const next = closed ? path[(i + 1) % n] : path[Math.min(n - 1, i + 1)];
    const d = norm(sub(next, prev));
    return { x: -d.y, y: d.x };
  };

  for (let i = 0; i < n; i++) {
    const nrm = normalAt(i);
    left.push(add(path[i], scale(nrm, half)));
    right.push(add(path[i], scale(nrm, -half)));
  }

  if (!closed) {
    // 方头端帽
    const capA = norm(sub(path[0], path[1]));
    const capB = norm(sub(path[n - 1], path[n - 2]));
    const l0 = add(path[0], scale(capA, half));
    const r0 = add(path[0], scale(capA, -half));
    const l1 = add(path[n - 1], scale(capB, half));
    const r1 = add(path[n - 1], scale(capB, -half));
    return [l0, ...left.slice(1, -1), l1, r1, ...right.slice(1, -1).reverse(), r0];
  }
  return [...left, ...right.reverse()];
}

function toRing(poly: Vec2[]): Ring {
  const cw = ensureCCW(poly);
  return cw.map((p) => [p.x, p.y] as [number, number]);
}

export interface BuiltMesh {
  positions: Float32Array; // x,y 交错，单位 mm（部件局部坐标）
  indices: Uint32Array;
  regionOfVertex: Uint8Array;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  area: number;
}

export interface CarveInput {
  outline: Vec2[];
  /** 阴刻：直接成孔的闭合多边形 */
  yinHoles: Vec2[][];
  /** 阳刻：中心线 + 线宽，扩成带状孔 */
  yangStrokes: { points: Vec2[]; width: number }[];
  /** 上色区域（闭合多边形，按顺序匹配，第一个命中的区域生效） */
  paintRegions: Vec2[][];
}

/**
 * 布尔差集镂刻 + earcut 三角剖分。
 * 阳刻阴刻最终都成为网格上的真实孔洞，片元处无几何即全透光。
 */
export function buildPartMesh(input: CarveInput): BuiltMesh {
  const outer = toRing(input.outline);
  const cutPolys: Ring[][] = [];

  for (const h of input.yinHoles) {
    if (h.length >= 3) cutPolys.push([toRing(h)]);
  }
  for (const s of input.yangStrokes) {
    const band = strokeToPolygon(s.points, s.width, true);
    if (band.length >= 3) cutPolys.push([toRing(band)]);
  }

  let diff: polygonClipping.Polygon[] | polygonClipping.MultiPolygon;
  try {
    const result = polygonClipping.difference([[outer]] as polygonClipping.Polygon[], ...cutPolys.map((p) => p as polygonClipping.Polygon));
    if (!result || result.length === 0) {
      return emptyMesh();
    }
    diff = result as polygonClipping.Polygon[];
  } catch {
    // 布尔运算遇到退化几何时退化为无孔实体
    diff = [[outer]] as polygonClipping.Polygon[];
  }

  const positions: number[] = [];
  const regionOfVertex: number[] = [];
  const indices: number[] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let area = 0;

  // 动态 import earcut 避免类型麻烦
  for (const polygon of diff) {
    const rings = polygon.map((ring) => ring.filter((_, i) => i < ring.length - 1 || (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])));
    const flat: number[] = [];
    const holeIndices: number[] = [];
    let ringStart = 0;
    rings.forEach((ring, ri) => {
      if (ri > 0) holeIndices.push(ringStart / 2);
      for (const [x, y] of ring) flat.push(x, y);
      ringStart += ring.length * 2;
    });

    // earcut 平面三角剖分（外环 + 孔洞索引）
    const tris = earcut(flat, holeIndices, 2);
    const base = positions.length / 2;
    for (let i = 0; i < flat.length; i += 2) {
      const x = flat[i], y = flat[i + 1];
      positions.push(x, y);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      let region = 0;
      for (let r = 0; r < input.paintRegions.length; r++) {
        if (pointInRing({ x, y }, input.paintRegions[r])) { region = r + 1; break; }
      }
      regionOfVertex.push(region);
    }
    for (const t of tris) indices.push(base + t);
    for (let ri = 0; ri < rings.length; ri++) {
      const ring = rings[ri];
      let a = 0;
      for (let i = 0; i < ring.length; i++) {
        const [x1, y1] = ring[i];
        const [x2, y2] = ring[(i + 1) % ring.length];
        a += x1 * y2 - x2 * y1;
      }
      area += (ri === 0 ? 1 : -1) * Math.abs(a) / 2;
    }
  }

  return {
    positions: new Float32Array(positions),
    indices: new Uint32Array(indices),
    regionOfVertex: new Uint8Array(regionOfVertex),
    bounds: { minX, minY, maxX, maxY },
    area,
  };
}

function emptyMesh(): BuiltMesh {
  return {
    positions: new Float32Array(0),
    indices: new Uint32Array(0),
    regionOfVertex: new Uint8Array(0),
    bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    area: 0,
  };
}

function pointInRing(p: Vec2, ring: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].x, yi = ring[i].y;
    const xj = ring[j].x, yj = ring[j].y;
    if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 多边形等距内缩半径（以最大内切圆近似：采样点到边界最小距离的最大值） */
export function insetRadius(poly: Vec2[], samples = 24): number {
  if (poly.length < 3) return 0;
  const c = poly.reduce((acc, p) => ({ x: acc.x + p.x / poly.length, y: acc.y + p.y / poly.length }), { x: 0, y: 0 });
  let best = Infinity;
  // 用重心 + 各边中点采样，取到边界距离的最小值作为可刻宽度估计
  const probes = [c, ...poly.map((p, i) => ({ x: (p.x + poly[(i + 1) % poly.length].x) / 2, y: (p.y + poly[(i + 1) % poly.length].y) / 2 }))];
  for (const p of probes.slice(0, samples + 1)) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const ab = sub(b, a);
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / (ab.x * ab.x + ab.y * ab.y || 1)));
      const d = dist(p, { x: a.x + ab.x * t, y: a.y + ab.y * t });
      best = Math.min(best, d);
    }
  }
  return best;
}
