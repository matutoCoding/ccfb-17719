import { ShadowRenderer, type FigureEntry } from './ShadowRenderer';
import { meshService } from '../core/meshService';
import { resolveFigure, solvePose, type FigurePose, type ResolvedFigure, type SolveOpts } from '../core/skeleton';
import type { AssembledFigure, FigureTemplate, LightSpec, ScreenSpec } from '../types';
import type { BuiltMesh } from '../core/mesh';

export const DEFAULT_LIGHT: LightSpec = {
  color: { r: 1.0, g: 0.86, b: 0.62 },
  intensity: 1.35,
  flickerAmp: 0.06,
  flickerFreq: 7.5,
  pos: { x: 0, y: -0.15 },
  radius: 1.25,
};

export const DEFAULT_SCREEN: ScreenSpec = {
  tint: { r: 0.93, g: 0.86, b: 0.72 },
  weaveScale: 140,
  weaveAmp: 0.06,
  transmittance: 0.92,
  bloom: 0.55,
};

export interface PreviewItem {
  assembled: AssembledFigure;
  head: FigureTemplate | null;
  body: FigureTemplate | null;
  opts?: Partial<SolveOpts>;
  depth?: number;
}

/** 把预览项构建为渲染 entry，并上传全部部件网格 */
export function buildEntry(renderer: ShadowRenderer, item: PreviewItem, overridePose?: FigurePose): FigureEntry {
  const fig: ResolvedFigure = resolveFigure(item.assembled, item.head, item.body);
  const meshOf = (partId: string): BuiltMesh | null => {
    const p = fig.parts.find((x) => x.id === partId);
    if (!p) return null;
    const mesh = meshService.getMesh(p);
    if (mesh.indices.length > 0) renderer.uploadMesh(partId, mesh);
    return mesh;
  };
  // 预上传
  for (const p of fig.parts) {
    const mesh = meshService.getMesh(p);
    if (mesh.indices.length > 0) renderer.uploadMesh(p.id, mesh);
  }
  const base: SolveOpts = {
    rootX: 0, rootY: 0, rootAngle: 0, depth: item.depth ?? 0,
    angles: {}, rodTargets: {}, ...item.opts,
  };
  const pose = overridePose ?? solvePose(fig, base);
  const leatherOf = (partId: string) => fig.parts.find((p) => p.id === partId)!.leather;
  const regions = fig.parts.flatMap((p) => p.paintRegions ?? []).slice(0, 8).map((r) => ({
    pigment: [r.pigment.r, r.pigment.g, r.pigment.b] as [number, number, number],
    density: r.pigmentDensity,
  }));
  return { fig, pose, leatherOf, regions, depthMm: item.depth ?? pose.depth, meshOf };
}

/** 灯光闪烁系数：多正弦叠加模拟油灯 */
export function flickerValue(light: LightSpec, t: number): number {
  if (light.flickerAmp <= 0.001) return 1;
  const n = Math.sin(t * light.flickerFreq * 6.283) * 0.6
    + Math.sin(t * light.flickerFreq * 13.7 + 1.7) * 0.3
    + Math.sin(t * light.flickerFreq * 27.1 + 4.2) * 0.1;
  return 1 + n * light.flickerAmp;
}

export function makeRenderer(canvas: HTMLCanvasElement): ShadowRenderer {
  const r = new ShadowRenderer(canvas);
  return r;
}
