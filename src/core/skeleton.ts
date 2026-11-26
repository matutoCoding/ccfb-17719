import type { AssembledFigure, FigureTemplate, Keyframe, Part, SkeletonNode, Vec2 } from '../types';
import { add, clamp, dist, lerp, normAngle, rot, sub, TAU } from './math';

export interface ResolvedFigure {
  assembled: AssembledFigure;
  templates: FigureTemplate[];
  parts: Part[];
  skeleton: SkeletonNode[];
  rods: { id: string; name: string; partId: string; pos: Vec2 }[];
}

/** 合并头茬 + 身段，重映射骨骼与签子 id 防冲突 */
export function resolveFigure(assembled: AssembledFigure, head: FigureTemplate | null, body: FigureTemplate | null): ResolvedFigure {
  const parts: Part[] = [];
  const skeleton: SkeletonNode[] = [];
  const rods: ResolvedFigure['rods'] = [];
  const idMap = new Map<string, string>();

  for (const f of [head, body]) {
    if (!f) continue;
    const tag = f.kind === 'head' ? 'h' : 'b';
    for (const p of f.parts) idMap.set(f.id + ':' + p.id, tag + ':' + p.id);
  }

  for (const f of [head, body]) {
    if (!f) continue;
    const tag = f.kind === 'head' ? 'h' : 'b';
    for (const p of f.parts) {
      const nid = idMap.get(f.id + ':' + p.id)!;
      const ov = assembled.partOverrides[nid];
      parts.push(ov ? { ...p, ...ov, id: nid } : { ...p, id: nid });
    }
    for (const s of f.skeleton) {
      skeleton.push({
        partId: idMap.get(f.id + ':' + s.partId)!,
        parentPartId: s.parentPartId ? idMap.get(f.id + ':' + s.parentPartId)! : null,
        anchor: s.anchor,
        children: [],
      });
    }
    for (const r of f.rods) {
      rods.push({
        id: f.id + ':' + r.id,
        name: (f.kind === 'head' ? '头·' : '身·') + r.name,
        partId: idMap.get(f.id + ':' + r.partId)!,
        pos: r.pos,
      });
    }
  }

  // 头茬 × 身段 颈钉对接：头茬根颈挂到身段领口，合并为单棵骨骼树
  if (head && body) {
    const headRootPart = head.skeleton.find((s) => !s.parentPartId)?.partId;
    const headNeckId = headRootPart ? idMap.get(head.id + ':' + headRootPart) : undefined;
    const bodyCollarId = idMap.get(body.id + ':collar');
    const neckNode = skeleton.find((s) => s.partId === headNeckId);
    if (neckNode && bodyCollarId) {
      neckNode.parentPartId = bodyCollarId;
      // 颈底关节落在领口部件顶部中心（collar 局部 y=-10）
      neckNode.anchor = body.bodyNeckAnchor ?? { x: 0, y: -10 };
    }
  }
  return { assembled, templates: [head, body].filter(Boolean) as FigureTemplate[], parts, skeleton, rods };
}

export interface PartPose {
  partId: string;
  /** 世界变换：pWorld = rot(pLocal - pivot, worldAngle) + worldPos */
  pos: Vec2;
  angle: number;
  depth: number;
}

export interface FigurePose {
  parts: Record<string, PartPose>;
  rodTips: Record<string, Vec2>;
  rootX: number;
  rootY: number;
  rootAngle: number;
  depth: number;
  zOrder: string[];
}

export interface SolveOpts {
  rootX: number;
  rootY: number;
  rootAngle: number;
  depth: number;
  /** 部件局部角度（baseAngle + 偏移，弧度） */
  angles: Record<string, number>;
  /** 签子目标世界坐标；存在时对应肢体走 IK */
  rodTargets: Record<string, Vec2>;
}

const clampLocal = (p: Part, localAngle: number) =>
  clamp(localAngle, p.baseAngle + p.minAngle, p.baseAngle + p.maxAngle);

/** 计算整具影人的姿态（含签子两骨 IK 与关节限位） */
export function solvePose(fig: ResolvedFigure, opts: SolveOpts): FigurePose {
  const partMap = new Map(fig.parts.map((p) => [p.id, p]));
  const nodes = new Map(fig.skeleton.map((s) => [s.partId, s]));
  const localAngles: Record<string, number> = {};
  for (const p of fig.parts) {
    localAngles[p.id] = clampLocal(p, p.baseAngle + (opts.angles[p.id] ?? 0));
  }

  // ---- 签子 IK：两级骨骼链解析逆解 ----
  for (const rod of fig.rods) {
    const target = opts.rodTargets[rod.id];
    if (!target) continue;
    const leaf = partMap.get(rod.partId);
    const leafNode = leaf ? nodes.get(leaf.id) : undefined;
    const parent = leafNode?.parentPartId ? partMap.get(leafNode.parentPartId) : undefined;
    if (!leaf || !parent) continue;
    const grandId = nodes.get(parent.id)?.parentPartId ?? null;
    const grand = grandId ? partMap.get(grandId) : null;

    const provisional = forwardKinematics(fig, localAngles, opts);
    const wrist = worldOf(rod.pos, leaf, provisional[leaf.id]);

    if (!grand) {
      // 单骨：绕父关节旋转指向目标
      const joint = provisional[parent.id].pos;
      const da = normAngle(Math.atan2(target.y - joint.y, target.x - joint.x)
        - Math.atan2(wrist.y - joint.y, wrist.x - joint.x));
      localAngles[leaf.id] = clampLocal(leaf, localAngles[leaf.id] + da);
      continue;
    }

    const shoulder = provisional[grand.id].pos;   // 肩 pivot 世界点
    const elbow = provisional[parent.id].pos;      // 肘 pivot 世界点
    const l1 = Math.max(dist(shoulder, elbow), 0.01);
    const l2 = Math.max(dist(elbow, wrist), 0.01);
    const d = clamp(dist(shoulder, target), Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.01);

    const cosShoulder = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
    const targetDir = Math.atan2(target.y - shoulder.y, target.x - shoulder.x);
    // 弯向屏幕上方（y 负方向）为皮影常态
    const bendSign = Math.cos(targetDir) >= 0 ? -1 : 1;
    const shoulderWorld = targetDir + bendSign * Math.acos(cosShoulder);
    const elbowWorld = Math.atan2(target.y - (shoulder.y + l1 * Math.sin(shoulderWorld)),
      target.x - (shoulder.x + l1 * Math.cos(shoulderWorld)));

    // 世界角 = 父世界角 + 部件局部角；局部角 = 世界骨方向 - 父世界角
    const grandWorld = provisional[grand.id].angle;
    localAngles[parent.id] = clampLocal(parent, shoulderWorld - grandWorld);
    const parentWorld = grandWorld + localAngles[parent.id];
    localAngles[leaf.id] = clampLocal(leaf, elbowWorld - parentWorld);
  }

  const poses = forwardKinematics(fig, localAngles, opts);
  const rodTips: Record<string, Vec2> = {};
  for (const rod of fig.rods) {
    const p = partMap.get(rod.partId)!;
    rodTips[rod.id] = opts.rodTargets[rod.id] ?? worldOf(rod.pos, p, poses[p.id]);
  }
  const zOrder = [...fig.parts].sort((a, b) => a.z - b.z).map((p) => p.id);
  return { parts: poses, rodTips, rootX: opts.rootX, rootY: opts.rootY, rootAngle: opts.rootAngle, depth: opts.depth, zOrder };
}

function forwardKinematics(fig: ResolvedFigure, localAngles: Record<string, number>, opts: SolveOpts): Record<string, PartPose> {
  const partMap = new Map(fig.parts.map((p) => [p.id, p]));
  const nodes = new Map(fig.skeleton.map((s) => [s.partId, s]));
  const out: Record<string, PartPose> = {};

  const visit = (partId: string) => {
    if (out[partId]) return;
    const part = partMap.get(partId)!;
    const node = nodes.get(partId);
    let worldAngle: number;
    let pivotWorld: Vec2;
    if (!node || !node.parentPartId) {
      worldAngle = opts.rootAngle + localAngles[partId];
      // 根部件 pivot 落在根坐标
      pivotWorld = { x: opts.rootX, y: opts.rootY };
    } else {
      visit(node.parentPartId);
      const parentPose = out[node.parentPartId];
      // 父锚点的世界位置 = 子 pivot 的世界位置（钉眼对接）
      pivotWorld = worldOf(node.anchor, partMap.get(node.parentPartId)!, parentPose);
      worldAngle = parentPose.angle + localAngles[partId];
    }
    // PartPose.pos 存 pivot 的世界坐标；worldOf 围绕它旋转
    out[partId] = { partId, pos: pivotWorld, angle: worldAngle, depth: opts.depth };
    for (const child of node?.children ?? []) visit(child.partId);
  };

  for (const s of fig.skeleton) visit(s.partId);
  return out;
}

/** 部件局部点 → 世界坐标：围绕 pivot 旋转后平移到 pivot 世界点 */
export function worldOf(local: Vec2, part: Part, pose: PartPose): Vec2 {
  return add(rot(sub(local, part.pivot), pose.angle), pose.pos);
}

/** 关键帧采样：角度/位移/深度线性插值，签子位置线性插值 */
export function sampleKeyframes(frames: Keyframe[], t: number): SolveOpts {
  if (frames.length === 0) {
    return { rootX: 0, rootY: 0, rootAngle: 0, depth: 0, angles: {}, rodTargets: {} };
  }
  const sorted = [...frames].sort((a, b) => a.t - b.t);
  if (t <= sorted[0].t) return toOpts(sorted[0]);
  if (t >= sorted[sorted.length - 1].t) return toOpts(sorted[sorted.length - 1]);
  let a = sorted[0], b = sorted[sorted.length - 1];
  for (let i = 0; i < sorted.length - 1; i++) {
    if (t >= sorted[i].t && t <= sorted[i + 1].t) { a = sorted[i]; b = sorted[i + 1]; break; }
  }
  const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
  const angles: Record<string, number> = {};
  for (const key of new Set([...Object.keys(a.partAngles), ...Object.keys(b.partAngles)])) {
    angles[key] = lerp(a.partAngles[key] ?? 0, b.partAngles[key] ?? 0, k);
  }
  const rodTargets: Record<string, Vec2> = {};
  for (const key of new Set([...Object.keys(a.rodPositions), ...Object.keys(b.rodPositions)])) {
    const pa = a.rodPositions[key], pb = b.rodPositions[key];
    if (pa && pb) rodTargets[key] = { x: lerp(pa.x, pb.x, k), y: lerp(pa.y, pb.y, k) };
    else rodTargets[key] = { ...(pb ?? pa!) };
  }
  return {
    rootX: lerp(a.rootX, b.rootX, k),
    rootY: lerp(a.rootY, b.rootY, k),
    rootAngle: lerp(a.rootAngle, b.rootAngle, k),
    depth: lerp(a.depth, b.depth, k),
    angles,
    rodTargets,
  };
}

function toOpts(kf: Keyframe): SolveOpts {
  return {
    rootX: kf.rootX, rootY: kf.rootY, rootAngle: kf.rootAngle, depth: kf.depth,
    angles: { ...kf.partAngles }, rodTargets: { ...kf.rodPositions },
  };
}

export { TAU };
