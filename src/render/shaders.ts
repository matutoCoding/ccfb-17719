// 全部 GLSL ES 3.00 着色器源码
// 颜色空间：缓冲区内一律线性光，最终输出做 sRGB 编码

const SRGB_CHUNK = /* glsl */ `
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 linearToSrgb(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
// Beer-Lambert：皮厚 + 颜料浓度决定光谱吸收
vec3 beerLambert(vec3 absorb, float thickness) {
  return exp(-absorb * max(thickness, 0.0));
}
`;

// ---------------------------------------------------------------------------
// 1. 影人离屏：输出线性透射率 rgb + 覆盖率 a
// ---------------------------------------------------------------------------
export const FIGURE_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;       // 部件局部 mm
layout(location=1) in float aRegion;  // 上色区域
uniform vec2 uPivot;                  // 部件钉眼（局部 mm）
uniform vec2 uPivotWorld;             // 钉眼世界坐标（PartPose.pos）
uniform float uAngle;                 // 世界旋转 rad
uniform vec2 uWorldMin;               // FBO 覆盖的世界包围盒 min（mm）
uniform vec2 uFboSize;                // FBO 像素尺寸
uniform float uPxPerMm;
out vec2 vWorld;
flat out int vRegion;
void main() {
  float c = cos(uAngle), s = sin(uAngle);
  // 围绕 pivot 旋转，再平移到 pivot 世界点
  vec2 wrld = mat2(c, s, -s, c) * (aPos - uPivot) + uPivotWorld;
  vWorld = wrld;
  vRegion = int(aRegion + 0.5);
  vec2 px = (wrld - uWorldMin) * uPxPerMm;
  // 世界 y 向下；NDC y 向上，故对 y 取负，使世界 minY 落在纹理 v=0（底）
  vec2 ndc = px / uFboSize * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}
`;

export const FIGURE_FS = /* glsl */ `#version 300 es
precision highp float;
${SRGB_CHUNK}
in vec2 vWorld;
flat in int vRegion;
uniform vec3 uPigment;        // 颜料色（线性）
uniform float uThickness;     // 皮厚 mm
uniform float uBaseAbsorb;    // 裸皮单位厚度吸收
uniform float uDensity;       // 颜料浓度
uniform float uScatter;       // 漫透射比例
uniform vec3 uRegionPigments[8];
uniform float uRegionDensity[8];
uniform int uRegionCount;
out vec4 outColor;
void main() {
  vec3 pigment = uPigment;
  float density = uDensity;
  for (int i = 0; i < 8; i++) {
    if (i < uRegionCount && vRegion == i + 1) {
      pigment = uRegionPigments[i];
      density = uRegionDensity[i];
    }
  }
  // 吸收系数 = 裸皮暖色底衰 + 颜料对光谱的选择性吸收
  vec3 absorb = vec3(uBaseAbsorb) + (vec3(1.0) - pigment) * density * 1.6;
  vec3 transmit = beerLambert(absorb, uThickness);
  // 漫透射让光略微发白发暖（皮内散射），降低饱和度
  vec3 diffuseTint = mix(transmit, vec3(dot(transmit, vec3(0.3333))), uScatter * 0.45);
  transmit = mix(transmit, diffuseTint, uScatter);
  outColor = vec4(clamp(transmit, 0.0, 1.0), 1.0);
}
`;

// ---------------------------------------------------------------------------
// 2. 虚化：mip 金字塔采样，离幕越远越虚（含镂空边缘散光）
// ---------------------------------------------------------------------------
export const BLUR_VS = /* glsl */ `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vUv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(vUv * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const BLUR_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform vec2 uTexel;        // 第 0 级纹素
uniform float uBlurRadius;  // 像素
uniform float uBloom;       // 镂空边缘散光强度
out vec4 outColor;
void main() {
  vec4 sharp = textureLod(uTex, vUv, 0.0);
  if (uBlurRadius < 0.35) {
    outColor = sharp;
    return;
  }
  float r = uBlurRadius;
  // 9 核高斯：离幕越远核间距越大，轮廓与镂空边缘明显弥散
  vec2 ts = uTexel * r;
  vec4 acc = sharp * 0.227027;
  vec4 s1 = textureLod(uTex, vUv + vec2(ts.x, 0.0), 0.0) + textureLod(uTex, vUv - vec2(ts.x, 0.0), 0.0);
  vec4 s2 = textureLod(uTex, vUv + vec2(0.0, ts.y), 0.0) + textureLod(uTex, vUv - vec2(0.0, ts.y), 0.0);
  vec4 s3 = textureLod(uTex, vUv + ts * 1.7, 0.0) + textureLod(uTex, vUv - ts * 1.7, 0.0);
  vec4 s4 = textureLod(uTex, vUv + vec2(ts.x, -ts.y) * 1.7, 0.0) + textureLod(uTex, vUv + vec2(-ts.x, ts.y) * 1.7, 0.0);
  acc += s1 * 0.1945946 + s2 * 0.1945946 + s3 * 0.0972973 + s4 * 0.0972973;
  // 叠加 mip 低频，模拟大距离空气弥散
  float mip = clamp(log2(r + 1.0) * 1.1, 0.0, 7.0);
  vec3 soft = textureLod(uTex, vUv, mip).rgb;
  float w = clamp(r / (r + 4.0), 0.0, 0.9);
  vec3 col = mix(sharp.rgb, acc.rgb, w);
  col = mix(col, soft, w * 0.35);
  // 散光：向邻近镂空（高透射处）漏光
  if (uBloom > 0.001) {
    vec3 bleed = (textureLod(uTex, vUv + vec2(ts.x, 0.0), mip * 0.7).rgb
      + textureLod(uTex, vUv - vec2(ts.x, 0.0), mip * 0.7).rgb
      + textureLod(uTex, vUv + vec2(0.0, ts.y), mip * 0.7).rgb
      + textureLod(uTex, vUv - vec2(0.0, ts.y), mip * 0.7).rgb) * 0.25;
    col = mix(col, max(col, bleed), uBloom * 0.5 * w);
  }
  outColor = vec4(col, sharp.a);
}
`;

// ---------------------------------------------------------------------------
// 3. 幕布合成：灯光径向衰减 + 闪烁 + 布纹 + 多影人吸收累乘
//     每个影人纹理是紧凑 FBO，用 uvRect 映射回屏幕区域
// ---------------------------------------------------------------------------
export const SCREEN_VS = BLUR_VS;

export const SCREEN_FS = /* glsl */ `#version 300 es
precision highp float;
${SRGB_CHUNK}
in vec2 vUv;
uniform sampler2D uFigures[4]; // 最多 4 个影人同场
uniform vec4 uUvRects[4];      // xy=左下 uv，zw=尺寸
uniform int uFigureCount;
uniform vec3 uLightColor;      // 线性
uniform float uIntensity;
uniform float uFlicker;        // 当前帧闪烁系数 0.85~1.15
uniform vec2 uLightPos;        // 归一化 -1~1
uniform float uLightRadius;
uniform vec3 uScreenTint;      // 幕布本色 线性
uniform float uScreenTrans;    // 幕布透射率
uniform float uWeaveScale;     // 布纹密度
uniform float uWeaveAmp;       // 布纹起伏
uniform float uTime;
uniform float uBloom;
out vec4 outColor;

float weave(vec2 uv) {
  vec2 p = uv * uWeaveScale;
  float warp = sin(p.x * 6.2831853);
  float weft = sin(p.y * 6.2831853);
  // 经纬交错的微小法线起伏 → 亮度变化
  float n = warp * weft * 0.5 + (warp + weft) * 0.25;
  return 1.0 + n * uWeaveAmp;
}

vec4 sampleFigure(int idx, vec2 uv) {
  vec4 rect = uUvRects[idx];
  vec2 local = (uv - rect.xy) / max(rect.zw, vec2(0.0001));
  if (any(lessThan(local, vec2(0.0))) || any(greaterThan(local, vec2(1.0)))) return vec4(0.0);
  // GLSL ES 3.00：sampler 数组只允许常量索引，展开 switch
  switch (idx) {
    case 0: return texture(uFigures[0], local);
    case 1: return texture(uFigures[1], local);
    case 2: return texture(uFigures[2], local);
    default: return texture(uFigures[3], local);
  }
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  float d = distance(ndc, uLightPos);
  float spot = smoothstep(uLightRadius, 0.0, d);
  float falloff = 0.35 + 0.65 * spot;
  vec3 backLight = uLightColor * uIntensity * uFlicker * falloff;

  // 幕布本身：带色透射 + 布纹明暗
  vec3 screen = backLight * uScreenTrans * srgbToLinear(uScreenTint) * weave(vUv);

  // 影人依次吸收（累乘透射率，镂空处 a=0 不参与）
  vec3 transmit = vec3(1.0);
  float cover = 0.0;
  for (int i = 0; i < 4; i++) {
    if (i >= uFigureCount) break;
    vec4 f = sampleFigure(i, vUv);
    float m = f.a;
    transmit *= mix(vec3(1.0), f.rgb, m);
    cover = max(cover, m);
  }
  vec3 scene = screen * transmit;

  // 未被遮挡的幕底略暗于镂空透光，强化“镂空处透亮”
  vec3 holeGlow = backLight * (1.0 - cover) * uBloom * 0.18;
  scene += holeGlow;

  // 灯晕雾化（离幕虚影的空气感）
  vec3 haze = backLight * 0.03 * (1.0 - spot);
  scene += haze;

  outColor = vec4(linearToSrgb(clamp(scene, 0.0, 1.0)), 1.0);
}
`;

// ---------------------------------------------------------------------------
// 4. 2D 调试覆盖层（钉眼、签子、关节范围），编辑器用
// ---------------------------------------------------------------------------
export const DEBUG_VS = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec2 aPos;
uniform vec2 uViewScale;
uniform vec2 uViewOffset;
void main() {
  gl_Position = vec4(aPos * uViewScale + uViewOffset, 0.0, 1.0);
  gl_PointSize = 7.0;
}
`;

export const DEBUG_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() { outColor = uColor; }
`;
