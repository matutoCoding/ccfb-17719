import type { Part } from '../types';
import { buildPartMesh, type BuiltMesh } from './mesh';

interface CacheEntry { mesh: BuiltMesh; hash: string }

/** 部件网格构建缓存：几何未变就复用，雕镂每次编辑后按 hash 重建 */
class MeshService {
  private cache = new Map<string, CacheEntry>();

  private hash(part: Part): string {
    // 仅几何影响网格；颜色不影响（颜色走 uniform / 分区顶点属性）
    let h = part.outline.length + ':';
    for (const p of part.outline) h += `${p.x.toFixed(2)},${p.y.toFixed(2)};`;
    for (const c of part.carvePaths) {
      h += `${c.style}:${c.width.toFixed(2)}:`;
      for (const p of c.points) h += `${p.x.toFixed(1)},${p.y.toFixed(1)};`;
    }
    for (const r of part.paintRegions ?? []) {
      h += 'r' + r.id + ':';
      for (const p of r.polygon) h += `${p.x.toFixed(1)},${p.y.toFixed(1)};`;
    }
    return h;
  }

  getMesh(part: Part): BuiltMesh {
    const key = part.id;
    const hash = this.hash(part);
    const cached = this.cache.get(key);
    if (cached && cached.hash === hash) return cached.mesh;

    const yin = part.carvePaths.filter((c) => c.style === 'yin').map((c) => c.points);
    const yang = part.carvePaths
      .filter((c) => c.style === 'yang')
      .map((c) => ({ points: c.points, width: c.width }));
    const mesh = buildPartMesh({
      outline: part.outline,
      yinHoles: yin,
      yangStrokes: yang,
      paintRegions: (part.paintRegions ?? []).map((r) => r.polygon),
    });
    this.cache.set(key, { mesh, hash });
    return mesh;
  }

  invalidate(partId: string): void { this.cache.delete(partId); }
  clear(): void { this.cache.clear(); }
}

export const meshService = new MeshService();
