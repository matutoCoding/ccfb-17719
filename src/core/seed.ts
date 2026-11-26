import type { FigureTemplate, LeatherSpec, Part, RodAnchor, SkeletonNode, Vec2, CarvePath } from '../types';
import { uid } from './math';

// ---------- 皮料预设（牛皮半透明） ----------
export const LEATHER = {
  warm: (pigment: [number, number, number], thickness = 0.9, density = 0.9): LeatherSpec => ({
    pigment: { r: pigment[0], g: pigment[1], b: pigment[2] },
    thickness, baseAbsorb: 0.28, pigmentDensity: density, scatter: 0.22,
  }),
};

const C = {
  black: [0.05, 0.04, 0.05] as [number, number, number],
  crimson: [0.55, 0.06, 0.07] as [number, number, number],
  indigo: [0.08, 0.12, 0.38] as [number, number, number],
  jade: [0.05, 0.32, 0.25] as [number, number, number],
  gold: [0.72, 0.52, 0.16] as [number, number, number],
  skin: [0.78, 0.55, 0.38] as [number, number, number],
  horse: [0.32, 0.16, 0.07] as [number, number, number],
};

// ---------- 形状工具：返回局部坐标点列（y 向下） ----------
export function ellipse(cx: number, cy: number, rx: number, ry: number, n = 28): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry });
  }
  return pts;
}

export function roundedRect(x: number, y: number, w: number, h: number, r: number): Vec2[] {
  const pts: Vec2[] = [];
  const corners: [number, number, number][] = [
    [x + w - r, y + r, -Math.PI / 2],
    [x + w - r, y + h - r, 0],
    [x + r, y + h - r, Math.PI / 2],
    [x + r, y + r, Math.PI],
  ];
  for (const [cx, cy, a0] of corners) {
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (i / 6) * Math.PI / 2;
      pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
    }
  }
  return pts;
}

/** 长袍下摆：上窄下宽的梯形袍摆 */
export function robeShape(topW: number, botW: number, h: number): Vec2[] {
  return [
    { x: -topW, y: 0 }, { x: topW, y: 0 },
    { x: botW, y: h }, { x: botW * 0.5, y: h + 6 },
    { x: -botW * 0.5, y: h + 6 }, { x: -botW, y: h },
  ];
}

function carve(style: 'yang' | 'yin', points: Vec2[], width = 1.0): CarvePath {
  return { id: uid(), style, points, width, hole: style === 'yin' };
}

/** 花瓣形阴刻孔 */
function petalHole(cx: number, cy: number, r: number, ang: number): Vec2[] {
  const pts = ellipse(0, 0, r, r * 0.55, 14);
  const c = Math.cos(ang), s = Math.sin(ang);
  return pts.map((p) => ({ x: cx + p.x * c - p.y * s, y: cy + p.x * s + p.y * c }));
}

/** 一串阳刻卷草纹（闭合波浪带） */
function scrollYin(cx: number, cy: number, w: number, h: number): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    pts.push({ x: cx - w / 2 + w * t, y: cy + Math.sin(t * Math.PI * 2) * h });
  }
  for (let i = 24; i >= 0; i--) {
    const t = i / 24;
    pts.push({ x: cx - w / 2 + w * t, y: cy + Math.sin(t * Math.PI * 2) * h + 4 });
  }
  return pts;
}

function part(id: string, name: string, outline: Vec2[], leather: LeatherSpec, pivot: Vec2, z: number,
  min = -1.2, max = 1.2, base = 0): Part {
  return {
    id, name, outline, carvePaths: [], pivot,
    baseAngle: base, minAngle: min, maxAngle: max, leather, paintRegions: [], z,
  };
}

function node(partId: string, parentPartId: string | null, anchor: Vec2): SkeletonNode {
  return { partId, parentPartId, anchor, children: [] };
}
function rod(id: string, name: string, partId: string, pos: Vec2): RodAnchor {
  return { id, name, partId, pos };
}

// ===========================================================================
// 生角（文生：小生）—— 头茬
// ===========================================================================
function buildShengHead(): FigureTemplate {
  const leatherSkin = LEATHER.warm(C.skin, 0.7, 0.7);
  const leatherBlack = LEATHER.warm(C.black, 1.0, 1.2);
  const leatherRed = LEATHER.warm(C.crimson, 0.9, 1.0);

  // 脸型：鹅蛋脸侧影。pivot 在头顶（接帽），下颌通过 anchor 接颈
  const face = part('face', '脸', ellipse(0, 14, 16, 21, 32), leatherSkin, { x: 0, y: -6 }, 2, -0.5, 0.5);
  face.carvePaths = [
    carve('yin', ellipse(4, 10, 2.2, 1.4, 12)),           // 眼
    carve('yin', ellipse(5, 20, 1.6, 1.1, 10)),           // 鼻镂
    carve('yang', ellipse(2, 28, 5, 2.6, 16), 1.1),       // 嘴部阳刻留线
  ];

  // 帽翅（乌纱帽）。pivot 在帽底中心
  const hat = part('hat', '文生巾帽', roundedRect(-18, -16, 36, 18, 6), leatherBlack, { x: 0, y: 2 }, 3, -0.35, 0.35);
  hat.carvePaths = [
    carve('yang', ellipse(0, -7, 9, 3.2, 18), 1.2),
    carve('yin', petalHole(-9, -7, 2.4, 0)),
    carve('yin', petalHole(9, -7, 2.4, 0)),
  ];

  // 帽翅两侧展角。pivot 在翅根
  const wingL = part('wingL', '左帽翅', roundedRect(-30, -10, 14, 7, 3), leatherBlack, { x: -16, y: -7 }, 1, -0.6, 0.3);
  const wingR = part('wingR', '右帽翅', roundedRect(16, -10, 14, 7, 3), leatherBlack, { x: 16, y: -7 }, 1, -0.3, 0.6);

  // 颈（头茬根部件）。pivot 在颈底中心，几何向上延伸
  const neck = part('neck', '脖颈', roundedRect(-5, 30, 10, 12, 3), leatherSkin, { x: 0, y: 42 }, 0, -0.4, 0.4);

  const parts = [face, hat, wingL, wingR, neck];
  const skeleton = [
    node('neck', null, { x: 0, y: 0 }),
    // 脸的下颌（脸局部 y≈34）落在颈顶端（颈局部 y=30）
    node('face', 'neck', { x: 0, y: 30 }),
    // 帽底（帽局部 y=2）落在脸头顶（脸局部 y=-6）
    node('hat', 'face', { x: 0, y: -6 }),
    node('wingL', 'hat', { x: -16, y: -7 }),
    node('wingR', 'hat', { x: 16, y: -7 }),
  ];
  const rods = [rod('r-head', '头签', 'neck', { x: 0, y: 38 })];

  return {
    id: 'tpl-sheng-head', name: '生角头茬·文生巾', kind: 'head', role: '生',
    parts, skeleton, rods, neckJoint: { x: 0, y: 42 },
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

// ===========================================================================
// 旦角头茬（花旦）
// ===========================================================================
function buildDanHead(): FigureTemplate {
  const skin = LEATHER.warm(C.skin, 0.65, 0.65);
  const black = LEATHER.warm(C.black, 0.9, 1.1);
  const red = LEATHER.warm(C.crimson, 0.85, 1.0);
  const gold = LEATHER.warm(C.gold, 0.8, 0.9);

  // 脸：pivot 在头顶（接髻），下颌接颈
  const face = part('face', '旦角脸', ellipse(0, 14, 14, 19, 32), skin, { x: 0, y: -5 }, 2, -0.45, 0.45);
  face.carvePaths = [
    carve('yin', ellipse(3, 11, 2.6, 1.2, 12)),
    carve('yang', ellipse(2, 27, 4.4, 1.8, 16), 1.0),
    carve('yin', petalHole(-4, 18, 1.4, 0.6)),  // 花钿
  ];

  // 发髻（高髻）：pivot 在髻底
  const bun = part('bun', '高髻', ellipse(0, -12, 11, 14, 28), black, { x: 0, y: 2 }, 3, -0.3, 0.3);
  bun.carvePaths = [
    carve('yang', ellipse(0, -12, 6, 9, 20), 1.0),
    carve('yin', petalHole(0, -18, 2.2, 0)),
  ];
  // 鬓发两片：pivot 在鬓根
  const hairL = part('hairL', '左鬓', ellipse(-13, 16, 5, 14, 22), black, { x: -9, y: 4 }, 1, -0.5, 0.4);
  const hairR = part('hairR', '右鬓', ellipse(13, 16, 5, 14, 22), black, { x: 9, y: 4 }, 1, -0.4, 0.5);

  // 珠花头面：pivot 在花根
  const flower = part('flower', '珠花', ellipse(-8, -8, 5, 5, 16), gold, { x: -4, y: -4 }, 4, -0.6, 0.6);
  flower.carvePaths = [carve('yin', ellipse(-8, -8, 2, 2, 10)), carve('yin', petalHole(-11, -8, 1.6, 0))];

  // 耳坠：pivot 在耳坠上端
  const ear = part('ear', '耳坠', ellipse(12, 22, 2.2, 4.5, 12), red, { x: 12, y: 18 }, 4, -0.7, 0.7);

  const neck = part('neck', '脖颈', roundedRect(-4.5, 29, 9, 12, 3), skin, { x: 0, y: 41 }, 0, -0.4, 0.4);

  const parts = [face, bun, hairL, hairR, flower, ear, neck];
  const skeleton = [
    node('neck', null, { x: 0, y: 0 }),
    node('face', 'neck', { x: 0, y: 29 }),   // 下颌落在颈顶端
    node('bun', 'face', { x: 0, y: -5 }),    // 髻底落在脸头顶
    node('hairL', 'face', { x: -9, y: 4 }),
    node('hairR', 'face', { x: 9, y: 4 }),
    node('flower', 'bun', { x: -4, y: -4 }),
    node('ear', 'face', { x: 12, y: 18 }),
  ];
  const rods = [rod('r-head', '头签', 'neck', { x: 0, y: 37 })];

  return {
    id: 'tpl-dan-head', name: '旦角头茬·花旦髻', kind: 'head', role: '旦',
    parts, skeleton, rods, neckJoint: { x: 0, y: 41 },
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

// ===========================================================================
// 人体身段（生/旦共用结构，皮色不同）—— 含双臂双腿
// ===========================================================================
function buildHumanBody(id: string, name: string, robeColor: [number, number, number], role: string): FigureTemplate {
  const robeLeather = LEATHER.warm(robeColor, 1.0, 1.0);
  const dark = LEATHER.warm(C.black, 1.0, 1.1);
  const jade = LEATHER.warm(C.jade, 0.9, 1.0);
  const gold = LEATHER.warm(C.gold, 0.8, 0.9);

  // 躯干袍
  const torso = part('torso', '袍身', robeShape(26, 42, 150), robeLeather, { x: 0, y: 0 }, 2);
  torso.carvePaths = [
    carve('yin', scrollYin(0, 50, 36, 7)),                         // 卷草镂空
    carve('yin', petalHole(0, 85, 5, 0)),                          // 团花
    carve('yin', petalHole(-14, 95, 3.6, 0.5)),
    carve('yin', petalHole(14, 95, 3.6, -0.5)),
    carve('yang', roundedRect(-20, 20, 40, 10, 4), 1.2),           // 腰带阳刻
    carve('yin', ellipse(0, 120, 6, 8, 16)),                       // 下摆如意孔
    carve('yin', ellipse(-22, 128, 3.4, 5, 12)),
    carve('yin', ellipse(22, 128, 3.4, 5, 12)),
  ];

  // 腰带扣：pivot 在带扣中心（与袍身 y=24 同点）
  const belt = part('belt', '玉带扣', roundedRect(-8, 18, 16, 14, 4), jade, { x: 0, y: 24 }, 3, -0.3, 0.3);
  belt.carvePaths = [carve('yin', ellipse(0, 25, 3, 3, 10))];

  // 大臂/小臂（左右）。pivot=部件几何顶端中心；z 高于袍身使袖子可见
  const armL1 = part('armL1', '左袖上臂', roundedRect(-9, -6, 18, 52, 8), robeLeather, { x: 0, y: -6 }, 3, -1.4, 0.6);
  const armL2 = part('armL2', '左水袖', roundedRect(-11, -4, 22, 46, 9), robeLeather, { x: 0, y: -4 }, 4, -1.5, 1.5);
  armL2.carvePaths = [carve('yang', roundedRect(-8, 6, 16, 30, 6), 1.0)];
  const armR1 = part('armR1', '右袖上臂', roundedRect(-9, -6, 18, 52, 8), robeLeather, { x: 0, y: -6 }, 3, -0.6, 1.4);
  const armR2 = part('armR2', '右水袖', roundedRect(-11, -4, 22, 46, 9), robeLeather, { x: 0, y: -4 }, 4, -1.5, 1.5);
  armR2.carvePaths = [carve('yang', roundedRect(-8, 6, 16, 30, 6), 1.0)];

  // 手（pivot 在腕=部件顶端 y=39 一带）
  const handL = part('handL', '左手', ellipse(0, 46, 5, 7, 14), LEATHER.warm(C.skin, 0.7, 0.7), { x: 0, y: 39 }, 5, -1.2, 1.2);
  const handR = part('handR', '右手', ellipse(0, 46, 5, 7, 14), LEATHER.warm(C.skin, 0.7, 0.7), { x: 0, y: 39 }, 5, -1.2, 1.2);

  // 腿/靴（pivot 在靴筒顶 y=-4）
  const legL = part('legL', '左靴', roundedRect(-8, -4, 16, 40, 6), dark, { x: 0, y: -4 }, 0, -0.7, 0.7);
  legL.carvePaths = [carve('yang', roundedRect(-5, 6, 10, 26, 4), 1.1)];
  const legR = part('legR', '右靴', roundedRect(-8, -4, 16, 40, 6), dark, { x: 0, y: -4 }, 0, -0.7, 0.7);
  legR.carvePaths = [carve('yang', roundedRect(-5, 6, 10, 26, 4), 1.1)];

  // 领口：pivot 在领口顶部中心 y=-10
  const collar = part('collar', '交领', roundedRect(-12, -10, 24, 16, 5), gold, { x: 0, y: -10 }, 3, -0.4, 0.4);
  collar.carvePaths = [carve('yin', petalHole(0, -2, 2.6, 0))];

  const parts = [torso, belt, collar, armL1, armL2, armR1, armR2, handL, handR, legL, legR];
  const skeleton = [
    node('torso', null, { x: 0, y: 0 }),
    // anchor（父局部物理关节）与子 pivot（子局部连接点）通过 FK 在世界重合
    node('collar', 'torso', { x: 0, y: -4 }),
    node('belt', 'torso', { x: 0, y: 24 }),
    node('armL1', 'torso', { x: -24, y: 4 }),
    node('armL2', 'armL1', { x: 0, y: 46 }),
    node('handL', 'armL2', { x: 0, y: 42 }),
    node('armR1', 'torso', { x: 24, y: 4 }),
    node('armR2', 'armR1', { x: 0, y: 46 }),
    node('handR', 'armR2', { x: 0, y: 42 }),
    node('legL', 'torso', { x: -14, y: 146 }),
    node('legR', 'torso', { x: 14, y: 146 }),
  ];
  const rods = [
    rod('r-armL', '左手签', 'handL', { x: 0, y: 48 }),
    rod('r-armR', '右手签', 'handR', { x: 0, y: 48 }),
  ];

  return {
    id, name, kind: 'body', role,
    parts, skeleton, rods, bodyNeckAnchor: { x: 0, y: -2 },
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

// ===========================================================================
// 马（整匹，含头颈、躯干、四腿、尾）
// ===========================================================================
function buildHorse(): FigureTemplate {
  const horseLeather = LEATHER.warm(C.horse, 1.1, 1.0);
  const dark = LEATHER.warm(C.black, 1.0, 1.1);
  const red = LEATHER.warm(C.crimson, 0.9, 1.0);

  const body = part('body', '马身', roundedRect(-46, -24, 92, 52, 18), horseLeather, { x: 0, y: 0 }, 2, -0.15, 0.15);
  body.carvePaths = [
    carve('yin', ellipse(-18, 0, 7, 5, 16)),
    carve('yin', ellipse(4, 2, 6, 4.5, 16)),
    carve('yin', ellipse(24, -2, 5, 4, 14)),
    carve('yang', ellipse(0, -10, 30, 4, 22), 1.2),
  ];

  // 马鞍
  const saddle = part('saddle', '马鞍', roundedRect(-20, -32, 40, 16, 6), red, { x: 0, y: -18 }, 4, -0.2, 0.2);
  saddle.carvePaths = [carve('yin', petalHole(0, -24, 3.4, 0)), carve('yang', roundedRect(-14, -28, 28, 8, 3), 1.0)];

  // 颈：pivot 在颈根（部件底端中心），与马身肩点对接
  const neck = part('neck', '马颈', roundedRect(-10, -8, 20, 56, 9), horseLeather, { x: 0, y: 48 }, 3, -0.9, 0.5);
  neck.carvePaths = [carve('yang', roundedRect(-6, 4, 12, 40, 5), 1.1)];
  // 头：pivot 在头部后端（与颈顶端对接）
  const head = part('head', '马头', roundedRect(-9, -8, 26, 18, 8), horseLeather, { x: -9, y: 1 }, 4, -0.7, 0.7);
  head.carvePaths = [
    carve('yin', ellipse(9, -2, 2, 1.6, 10)),
    carve('yin', ellipse(14, 5, 1.6, 1.2, 8)),
  ];
  // 耳：pivot 在耳根
  const ear1 = part('ear1', '马耳', roundedRect(-3, -14, 6, 10, 2), dark, { x: 0, y: -4 }, 5, -0.5, 0.5);
  // 鬃：pivot 在鬃根
  const mane = part('mane', '鬃毛', roundedRect(-16, -4, 8, 44, 4), dark, { x: -12, y: 0 }, 2, -0.4, 0.4);
  mane.carvePaths = [carve('yang', roundedRect(-13, 4, 4, 32, 2), 1.0)];

  // 四腿：大腿+蹄两节。pivot 均在部件顶端中心
  const legDefs: [string, string, number, number][] = [
    ['FL', '前左', 30, -1], ['FR', '前右', 30, 1],
    ['HL', '后左', -32, -1], ['HR', '后右', -32, 1],
  ];
  const extra: Part[] = [];
  const extraNodes: SkeletonNode[] = [];
  const extraRods: RodAnchor[] = [];
  for (const [tag, label, sx, side] of legDefs) {
    const upper = part(`leg${tag}1`, `${label}腿上`, roundedRect(-7, -4, 14, 42, 6), horseLeather, { x: 0, y: -4 }, 1, -1.0, 1.0);
    upper.carvePaths = [carve('yang', roundedRect(-4, 6, 8, 28, 3), 1.0)];
    const hoof = part(`leg${tag}2`, `${label}蹄`, roundedRect(-8, -3, 16, 16, 5), dark, { x: 0, y: -3 }, 0, -0.9, 0.9);
    extra.push(upper, hoof);
    // 父锚点（父局部）与子 pivot（子局部，默认 0 附近）对应
    extraNodes.push(
      node(upper.id, 'body', { x: sx + side * 6, y: 26 }),
      node(hoof.id, upper.id, { x: 0, y: -3 }),
    );
  }
  // 尾：pivot 在尾根（部件顶端）
  const tail = part('tail', '马尾', roundedRect(-4, 0, 8, 44, 4), dark, { x: 0, y: 0 }, 0, -0.8, 0.8);
  tail.carvePaths = [carve('yang', roundedRect(-2.5, 6, 5, 32, 2.5), 1.0)];

  // 缰绳签（嘴部）
  extraRods.push(rod('r-rein', '缰绳签', 'head', { x: 16, y: 2 }));

  const parts = [body, saddle, neck, head, ear1, mane, tail, ...extra];
  const skeleton = [
    node('body', null, { x: 0, y: 0 }),
    node('saddle', 'body', { x: 0, y: -18 }),   // saddle.pivot
    node('neck', 'body', { x: 40, y: -10 }),    // 颈根在马身肩端；neck.pivot(0,48) 经几何偏移对接
    node('head', 'neck', { x: -9, y: 1 }),      // head.pivot 后端点
    node('ear1', 'head', { x: 0, y: -4 }),      // ear1.pivot
    node('mane', 'neck', { x: -12, y: 0 }),     // mane.pivot
    node('tail', 'body', { x: -46, y: -6 }),    // tail.pivot 尾根
    ...extraNodes,
  ];
  const rods = extraRods;

  return {
    id: 'tpl-horse', name: '战马·整匹', kind: 'full', role: '马',
    parts, skeleton, rods,
    createdAt: Date.now(), updatedAt: Date.now(),
  };
}

export function buildSeedFigures(): { figures: FigureTemplate[]; assembled: import('../types').AssembledFigure[] } {
  const shengHead = buildShengHead();
  const danHead = buildDanHead();
  const shengBody = buildHumanBody('tpl-sheng-body', '生角身段·青衫', C.indigo, '生');
  const danBody = buildHumanBody('tpl-dan-body', '旦角身段·红裙', C.crimson, '旦');
  const horse = buildHorse();

  const now = Date.now();
  const assembled: import('../types').AssembledFigure[] = [
    { id: 'asm-sheng', name: '文生·完整影人', headId: shengHead.id, bodyId: shengBody.id, partOverrides: {}, createdAt: now, updatedAt: now },
    { id: 'asm-dan', name: '花旦·完整影人', headId: danHead.id, bodyId: danBody.id, partOverrides: {}, createdAt: now, updatedAt: now },
    { id: 'asm-horse', name: '战马·完整影人', headId: null, bodyId: horse.id, partOverrides: {}, createdAt: now, updatedAt: now },
  ];
  return { figures: [shengHead, danHead, shengBody, danBody, horse], assembled };
}
