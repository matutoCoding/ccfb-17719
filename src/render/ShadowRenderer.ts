import type { FigurePose, ResolvedFigure } from '../core/skeleton';
import type { LeatherSpec, LightSpec, ScreenSpec } from '../types';
import { BuiltMesh } from '../core/mesh';
import { BLUR_FS, BLUR_VS, DEBUG_FS, DEBUG_VS, FIGURE_FS, FIGURE_VS, SCREEN_FS, SCREEN_VS } from './shaders';

export interface Camera {
  /** 世界 mm → 屏幕像素 的缩放与中心（世界原点映射到屏幕中心） */
  pxPerMm: number;
  centerX: number; // 像素
  centerY: number;
}

interface FigureGPU {
  drawFBO: WebGLFramebuffer;   // 挂 MSAA renderbuffer，实际绘制目标
  resolveFBO: WebGLFramebuffer; // 挂纹理，blit 目标
  msaa: WebGLRenderbuffer;
  tex: WebGLTexture;
  width: number;
  height: number;
  worldMinX: number;
  worldMinY: number;
}

interface MeshGPU {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  rbo: WebGLBuffer;
  count: number;
}

interface FigureEntry {
  fig: ResolvedFigure;
  pose: FigurePose;
  leatherOf: (partId: string) => LeatherSpec;
  regions: { pigment: [number, number, number]; density: number }[];
  depthMm: number;
  meshOf: (partId: string) => BuiltMesh | null;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('着色器编译失败: ' + log);
  }
  return sh;
}
function program(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('程序链接失败: ' + gl.getProgramInfoLog(p));
  return p;
}
const loc = (gl: WebGL2RenderingContext, p: WebGLProgram, n: string) => gl.getUniformLocation(p, n);

export class ShadowRenderer {
  readonly gl: WebGL2RenderingContext;
  private figProgram: WebGLProgram;
  private blurProgram: WebGLProgram;
  private screenProgram: WebGLProgram;
  private debugProgram: WebGLProgram;
  private meshCache = new Map<string, MeshGPU>();
  private fboPool = new Map<string, FigureGPU>();
  private workPool: { tex: WebGLTexture; fbo: WebGLFramebuffer; w: number; h: number }[] = [];
  private uvRects = new Float32Array(16);
  private screenTex: WebGLTexture;
  camera: Camera = { pxPerMm: 1.4, centerX: 960, centerY: 420 };
  fps = 0;
  private frameTimes: number[] = [];
  private lastTime = performance.now();

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      antialias: false,
      alpha: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('当前浏览器不支持 WebGL2');
    this.gl = gl;
    this.figProgram = program(gl, FIGURE_VS, FIGURE_FS);
    this.blurProgram = program(gl, BLUR_VS, BLUR_FS);
    this.screenProgram = program(gl, SCREEN_VS, SCREEN_FS);
    this.debugProgram = program(gl, DEBUG_VS, DEBUG_FS);

    this.screenTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.screenTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const ext = gl.getExtension('EXT_color_buffer_float');
    if (!ext) { /* RGBA8 也可运行 */ }
    gl.enable(gl.BLEND);
  }

  resize(w: number, h: number) {
    const c = this.gl.canvas as HTMLCanvasElement;
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
      this.camera.centerX = w / 2;
      this.camera.centerY = h / 2;
    }
  }

  uploadMesh(key: string, mesh: BuiltMesh) {
    const gl = this.gl;
    let gpu = this.meshCache.get(key);
    if (!gpu) {
      gpu = { vao: gl.createVertexArray()!, vbo: gl.createBuffer()!, rbo: gl.createBuffer()!, count: 0 };
      this.meshCache.set(key, gpu);
    }
    // 交错顶点：每顶点 12 字节 = float x + float y + uint8 region + 3 字节填充
    const vcount = mesh.positions.length / 2;
    const interleaved = new ArrayBuffer(vcount * 12);
    const f32 = new Float32Array(interleaved);
    const u8 = new Uint8Array(interleaved);
    for (let i = 0; i < vcount; i++) {
      f32[i * 3] = mesh.positions[i * 2];
      f32[i * 3 + 1] = mesh.positions[i * 2 + 1];
      u8[i * 12 + 8] = mesh.regionOfVertex[i] ?? 0;
    }
    gl.bindVertexArray(gpu.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gpu.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, interleaved, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 12, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.UNSIGNED_BYTE, true, 12, 8);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gpu.rbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.DYNAMIC_DRAW);
    gpu.count = mesh.indices.length;
    gl.bindVertexArray(null);
  }

  private acquireFBO(key: string, w: number, h: number, minX: number, minY: number): FigureGPU {
    const gl = this.gl;
    let gpu = this.fboPool.get(key);
    if (!gpu || gpu.width !== w || gpu.height !== h) {
      if (gpu) {
        gl.deleteFramebuffer(gpu.drawFBO);
        gl.deleteFramebuffer(gpu.resolveFBO);
        gl.deleteRenderbuffer(gpu.msaa);
        gl.deleteTexture(gpu.tex);
      }
      const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);

      const msaa = gl.createRenderbuffer()!;
      gl.bindRenderbuffer(gl.RENDERBUFFER, msaa);
      if (samples >= 2) {
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, w, h);
      } else {
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
      }

      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const drawFBO = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, drawFBO);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, msaa);

      const resolveFBO = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, resolveFBO);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

      gpu = { drawFBO, resolveFBO, msaa, tex, width: w, height: h, worldMinX: minX, worldMinY: minY };
      this.fboPool.set(key, gpu);
    }
    gpu.worldMinX = minX;
    gpu.worldMinY = minY;
    return gpu;
  }

  /** 渲染一整场：figures 按叠压顺序（先远后近） */
  render(entries: FigureEntry[], light: LightSpec, screen: ScreenSpec, timeSec: number, flicker: number) {
    const gl = this.gl;
    const W = (gl.canvas as HTMLCanvasElement).width;
    const H = (gl.canvas as HTMLCanvasElement).height;
    const cam = this.camera;

    gl.disable(gl.BLEND);
    const figureTextures: { tex: WebGLTexture; minX: number; minY: number; w: number; h: number; depth: number }[] = [];

    for (const entry of entries) {
      // 计算世界包围盒 → 紧凑 FBO
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const part of entry.fig.parts) {
        const mesh = entry.meshOf(part.id);
        if (!mesh || mesh.positions.length === 0) continue;
        const pose = entry.pose.parts[part.id];
        for (let i = 0; i < mesh.positions.length; i += 2) {
          const lx = mesh.positions[i], ly = mesh.positions[i + 1];
          const c = Math.cos(pose.angle), s = Math.sin(pose.angle);
          const wx = c * (lx - part.pivot.x) - s * (ly - part.pivot.y) + pose.pos.x;
          const wy = s * (lx - part.pivot.x) + c * (ly - part.pivot.y) + pose.pos.y;
          if (wx < minX) minX = wx; if (wx > maxX) maxX = wx;
          if (wy < minY) minY = wy; if (wy > maxY) maxY = wy;
        }
      }
      if (!isFinite(minX)) continue;
      const pad = 12;
      minX -= pad; minY -= pad; maxX += pad; maxY += pad;
      const fw = Math.min(W, Math.max(4, Math.ceil((maxX - minX) * cam.pxPerMm)));
      const fh = Math.min(H, Math.max(4, Math.ceil((maxY - minY) * cam.pxPerMm)));
      const key = entry.fig.assembled.id;
      const gpu = this.acquireFBO(key, fw, fh, minX, minY);

      // MSAA FBO（离屏渲染）→ resolve FBO（纹理）
      gl.bindFramebuffer(gl.FRAMEBUFFER, gpu.drawFBO);
      gl.viewport(0, 0, fw, fh);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.useProgram(this.figProgram);
      gl.uniform2f(loc(gl, this.figProgram, 'uWorldMin'), minX, minY);
      gl.uniform2f(loc(gl, this.figProgram, 'uFboSize'), fw, fh);
      gl.uniform1f(loc(gl, this.figProgram, 'uPxPerMm'), cam.pxPerMm);
      gl.uniform1i(loc(gl, this.figProgram, 'uRegionCount'), Math.min(8, entry.regions.length));
      const pigArr = new Float32Array(24);
      const denArr = new Float32Array(8);
      entry.regions.slice(0, 8).forEach((r, i) => {
        pigArr[i * 3] = r.pigment[0]; pigArr[i * 3 + 1] = r.pigment[1]; pigArr[i * 3 + 2] = r.pigment[2];
        denArr[i] = r.density;
      });
      gl.uniform3fv(loc(gl, this.figProgram, 'uRegionPigments'), pigArr);
      gl.uniform1fv(loc(gl, this.figProgram, 'uRegionDensity'), denArr);

      for (const partId of entry.pose.zOrder) {
        const mesh = entry.meshOf(partId);
        const gpuMesh = this.meshCache.get(partId);
        if (!mesh || !gpuMesh || gpuMesh.count === 0) continue;
        const part = entry.fig.parts.find((p) => p.id === partId)!;
        const pose = entry.pose.parts[partId];
        const leather = entry.leatherOf(partId);
        gl.uniform2f(loc(gl, this.figProgram, 'uPivot'), part.pivot.x, part.pivot.y);
        gl.uniform2f(loc(gl, this.figProgram, 'uPivotWorld'), pose.pos.x, pose.pos.y);
        gl.uniform1f(loc(gl, this.figProgram, 'uAngle'), pose.angle);
        gl.uniform3f(loc(gl, this.figProgram, 'uPigment'), leather.pigment.r, leather.pigment.g, leather.pigment.b);
        gl.uniform1f(loc(gl, this.figProgram, 'uThickness'), leather.thickness);
        gl.uniform1f(loc(gl, this.figProgram, 'uBaseAbsorb'), leather.baseAbsorb);
        gl.uniform1f(loc(gl, this.figProgram, 'uDensity'), leather.pigmentDensity);
        gl.uniform1f(loc(gl, this.figProgram, 'uScatter'), leather.scatter);
        gl.bindVertexArray(gpuMesh.vao);
        gl.drawElements(gl.TRIANGLES, gpuMesh.count, gl.UNSIGNED_INT, 0);
      }
      gl.bindVertexArray(null);

      // resolve 到纹理 FBO
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, gpu.drawFBO);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, gpu.resolveFBO);
      gl.blitFramebuffer(0, 0, fw, fh, 0, 0, fw, fh, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      // 生成 mip（供深度虚化采样）
      gl.bindTexture(gl.TEXTURE_2D, gpu.tex);
      gl.generateMipmap(gl.TEXTURE_2D);

      figureTextures.push({ tex: gpu.tex, minX, minY, w: fw, h: fh, depth: entry.depthMm });
    }

    // ---- 深度虚化 pass：在影人本地尺寸纹理上做 mip 虚化 ----
    gl.disable(gl.DEPTH_TEST);
    const work: { tex: WebGLTexture; minX: number; minY: number; w: number; h: number }[] = [];
    gl.useProgram(this.blurProgram);
    gl.uniform1i(loc(gl, this.blurProgram, 'uTex'), 0);
    gl.uniform1f(loc(gl, this.blurProgram, 'uBloom'), screen.bloom);
    let workIdx = 0;
    const acquireWork = (w: number, h: number): { tex: WebGLTexture; fbo: WebGLFramebuffer } => {
      let slot = this.workPool[workIdx];
      if (!slot || slot.w !== w || slot.h !== h) {
        if (slot) { gl.deleteTexture(slot.tex); gl.deleteFramebuffer(slot.fbo); }
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const fbo = gl.createFramebuffer()!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        slot = { tex, fbo, w, h };
        this.workPool[workIdx] = slot;
      }
      workIdx++;
      return slot;
    };
    for (const ft of figureTextures) {
      // 虚化半径：离幕距离 mm → 像素（一寸 ≈ 33mm 即明显发虚）
      const blurPx = ft.depth * cam.pxPerMm * 0.9;
      const slot = acquireWork(ft.w, ft.h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, slot.fbo);
      gl.viewport(0, 0, ft.w, ft.h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, ft.tex);
      gl.uniform2f(loc(gl, this.blurProgram, 'uTexel'), 1 / ft.w, 1 / ft.h);
      gl.uniform1f(loc(gl, this.blurProgram, 'uBlurRadius'), blurPx);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      work.push({ tex: slot.tex, minX: ft.minX, minY: ft.minY, w: ft.w, h: ft.h });
    }

    // ---- 幕布合成 pass ----
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.useProgram(this.screenProgram);
    this.uvRects.fill(0);
    for (let i = 0; i < work.length && i < 4; i++) {
      const ft = work[i];
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, ft.tex);
      gl.uniform1i(loc(gl, this.screenProgram, `uFigures[${i}]`), i);
      // FBO 内 NDC 已对 y 取负（世界 minY 在纹理 v=0 底）；屏幕 uv v=0 也在底，
      // 但屏幕像素 py 向下增大，故矩形在 uv 中的底边 = 1-(py0+h)/H
      const px0 = cam.centerX + ft.minX * cam.pxPerMm;
      const py0 = cam.centerY + ft.minY * cam.pxPerMm;
      this.uvRects[i * 4 + 0] = px0 / W;
      this.uvRects[i * 4 + 1] = 1 - (py0 + ft.h) / H;
      this.uvRects[i * 4 + 2] = ft.w / W;
      this.uvRects[i * 4 + 3] = ft.h / H;
    }
    gl.uniform4fv(loc(gl, this.screenProgram, 'uUvRects[0]'), this.uvRects);
    gl.uniform1i(loc(gl, this.screenProgram, 'uFigureCount'), Math.min(4, work.length));
    gl.uniform3f(loc(gl, this.screenProgram, 'uLightColor'), light.color.r, light.color.g, light.color.b);
    gl.uniform1f(loc(gl, this.screenProgram, 'uIntensity'), light.intensity);
    gl.uniform1f(loc(gl, this.screenProgram, 'uFlicker'), flicker);
    gl.uniform2f(loc(gl, this.screenProgram, 'uLightPos'), light.pos.x, light.pos.y);
    gl.uniform1f(loc(gl, this.screenProgram, 'uLightRadius'), light.radius);
    gl.uniform3f(loc(gl, this.screenProgram, 'uScreenTint'), screen.tint.r, screen.tint.g, screen.tint.b);
    gl.uniform1f(loc(gl, this.screenProgram, 'uScreenTrans'), screen.transmittance);
    gl.uniform1f(loc(gl, this.screenProgram, 'uWeaveScale'), screen.weaveScale);
    gl.uniform1f(loc(gl, this.screenProgram, 'uWeaveAmp'), screen.weaveAmp);
    gl.uniform1f(loc(gl, this.screenProgram, 'uTime'), timeSec);
    gl.uniform1f(loc(gl, this.screenProgram, 'uBloom'), screen.bloom);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // FPS 统计
    const now = performance.now();
    this.frameTimes.push(now - this.lastTime);
    this.lastTime = now;
    if (this.frameTimes.length > 60) this.frameTimes.shift();
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.fps = Math.round(1000 / avg);
  }

  /** 编辑器覆盖层：画点/线段（钉眼、签子、关节范围） */
  debugDraw(mode: 'points' | 'lines', verts: number[], color: [number, number, number, number]) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.useProgram(this.debugProgram);
    const vbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STREAM_DRAW);
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const cam = this.camera;
    gl.uniform2f(loc(gl, this.debugProgram, 'uViewScale'), cam.pxPerMm / ((gl.canvas as HTMLCanvasElement).width / 2),
      -cam.pxPerMm / ((gl.canvas as HTMLCanvasElement).height / 2));
    gl.uniform2f(loc(gl, this.debugProgram, 'uViewOffset'),
      (cam.centerX / (gl.canvas as HTMLCanvasElement).width) * 2 - 1,
      1 - (cam.centerY / (gl.canvas as HTMLCanvasElement).height) * 2);
    gl.uniform4f(loc(gl, this.debugProgram, 'uColor'), ...color);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArrays(mode === 'points' ? gl.POINTS : gl.LINES, 0, verts.length / 2);
    gl.bindVertexArray(null);
    gl.deleteBuffer(vbo);
    gl.deleteVertexArray(vao);
  }

  worldToScreen(wx: number, wy: number): [number, number] {
    return [this.camera.centerX + wx * this.camera.pxPerMm, this.camera.centerY + wy * this.camera.pxPerMm];
  }
  screenToWorld(sx: number, sy: number): [number, number] {
    return [(sx - this.camera.centerX) / this.camera.pxPerMm, (sy - this.camera.centerY) / this.camera.pxPerMm];
  }

  dispose() {
    const gl = this.gl;
    for (const g of this.meshCache.values()) {
      gl.deleteVertexArray(g.vao); gl.deleteBuffer(g.vbo); gl.deleteBuffer(g.rbo);
    }
    for (const g of this.fboPool.values()) {
      gl.deleteFramebuffer(g.drawFBO); gl.deleteFramebuffer(g.resolveFBO);
      gl.deleteRenderbuffer(g.msaa); gl.deleteTexture(g.tex);
    }
    for (const s of this.workPool) { gl.deleteTexture(s.tex); gl.deleteFramebuffer(s.fbo); }
    gl.deleteTexture(this.screenTex);
  }
}

export type { FigureEntry };
