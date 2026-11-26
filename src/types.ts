// 皮影工坊核心数据模型
// 设计单位：毫米（mm），影人整体高度约 250~330mm

export type Vec2 = { x: number; y: number };

export type RGB = { r: number; g: number; b: number }; // 0~1

/** 雕镂方式：阳刻（留线，刻空线条两侧）/ 阴刻（挖空成孔） */
export type CarveStyle = 'yang' | 'yin';

/** 一条雕镂路径。闭合点列（首尾可不重合，内部自动闭合） */
export interface CarvePath {
  id: string;
  style: CarveStyle;
  points: Vec2[];
  /** 阳刻：留线的线宽 mm；阴刻忽略 */
  width: number;
  hole: boolean;
}

/** 上色区域：在部件皮料上再叠一层局部染色（仍是透光叠色，非平涂） */
export interface PaintRegion {
  id: string;
  name: string;
  polygon: Vec2[];
  pigment: RGB;
  pigmentDensity: number;
}

export interface Part {
  id: string;
  name: string;
  /** 部件外轮廓（闭合点列，mm） */
  outline: Vec2[];
  carvePaths: CarvePath[];
  /** 钉眼：与父部件连接的旋转中心，部件局部坐标 */
  pivot: Vec2;
  /** 与父部件钉眼对接的父侧锚点（由父部件/骨骼定义引用） */
  parentJointId?: string;
  /** 相对父部件的静止角度（弧度）与活动范围 */
  baseAngle: number;
  minAngle: number; // 相对 baseAngle 的最小偏移
  maxAngle: number; // 相对 baseAngle 的最大偏移
  /** 部件皮料 */
  leather: LeatherSpec;
  /** 局部染色区域（镂空之外的二次叠色） */
  paintRegions: PaintRegion[];
  z: number; // 同一影人内的叠压层级，越大越靠前（贴幕方向）
}

/** 皮料光学参数：牛皮半透明透射模型 */
export interface LeatherSpec {
  /** 染色（颜料颜色，线性 sRGB 0~1），通过 Beer-Lambert 叠加在皮上 */
  pigment: RGB;
  /** 皮厚 mm，影响总吸收 */
  thickness: number;
  /** 单位厚度基础吸收（未染色皮料的暖色衰减） */
  baseAbsorb: number;
  /** 颜料浓度 0~2，越大颜色越浓 */
  pigmentDensity: number;
  /** 表面磨砂漫透射比例 0~1（次表面散光感） */
  scatter: number;
}

export interface RodAnchor {
  id: string;
  name: string;
  partId: string;
  pos: Vec2; // 部件局部坐标
}

/** 骨骼树节点（部件即骨骼，钉眼即关节） */
export interface SkeletonNode {
  partId: string;
  parentPartId: string | null;
  /** 父部件上的对接锚点（父局部坐标），通常就是父部件的某个钉眼 */
  anchor: Vec2;
  children: SkeletonNode[];
}

export type FigureKind = 'head' | 'body' | 'full';

export interface FigureTemplate {
  id: string;
  name: string;
  kind: FigureKind;
  role: string; // 生 / 旦 / 马 …
  parts: Part[];
  skeleton: SkeletonNode[];
  rods: RodAnchor[];
  /** 头茬专用：颈钉位置（局部坐标），身段在装配时引用 */
  neckJoint?: Vec2;
  /** 身段专用：接收头茬的颈锚点 */
  bodyNeckAnchor?: Vec2;
  createdAt: number;
  updatedAt: number;
}

/** 装配好的完整影人（头茬 + 身段组合） */
export interface AssembledFigure {
  id: string;
  name: string;
  headId: string | null;
  bodyId: string | null;
  /** 装配后覆盖/新增的部件（如组合时插入的颈部连接件），通常为空 */
  partOverrides: Record<string, Partial<Part>>;
  createdAt: number;
  updatedAt: number;
}

export interface Keyframe {
  t: number; // 秒
  /** 每个部件相对 baseAngle 的角度偏移（弧度），缺省为 0 */
  partAngles: Record<string, number>;
  /** 每根签子的世界坐标（mm），驱动 IK */
  rodPositions: Record<string, Vec2>;
  /** 影人根部位移与朝向 */
  rootX: number;
  rootY: number;
  rootAngle: number;
  /** 离幕距离 mm（0 = 贴幕），驱动虚化 */
  depth: number;
}

export interface FigureTrack {
  id: string;
  figureId: string; // AssembledFigure.id
  name: string;
  color: string; // 时间线轨道色
  keyframes: Keyframe[];
  /** 轨道整体的静态离幕距离（关键帧 depth 可覆盖） */
  baseDepth: number;
}

export interface LightSpec {
  color: RGB; // 灯色（线性）
  intensity: number; // 亮度倍率
  /** 闪烁参数：幅度 0~1，频率 Hz */
  flickerAmp: number;
  flickerFreq: number;
  /** 灯位（幕布归一化坐标 -1~1），影响径向光斑 */
  pos: Vec2;
  /** 光斑半径（幕布归一化） */
  radius: number;
}

export interface ScreenSpec {
  /** 幕布本色（透光照亮时的底色） */
  tint: RGB;
  /** 布纹密度（每 mm 经纬线数）与起伏幅度 */
  weaveScale: number;
  weaveAmp: number;
  /** 幕布整体透射率 0~1 */
  transmittance: number;
  /** 次表面散光（镂空边缘光弥散） */
  bloom: number;
}

export interface Performance {
  id: string;
  name: string;
  duration: number; // 秒
  width: number; // 渲染分辨率
  height: number;
  tracks: FigureTrack[];
  light: LightSpec;
  screen: ScreenSpec;
  createdAt: number;
  updatedAt: number;
}

export interface DBStore {
  figures: FigureTemplate[];
  assembled: AssembledFigure[];
  performances: Performance[];
  version: number;
}
