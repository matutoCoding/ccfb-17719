import { store } from '../core/store';
import type { Performance } from '../types';
import { btn, clear, colorInput, h, hexToLinear, linearToHex, slider, toast } from '../ui/dom';
import { navigate } from '../ui/router';
import { ShadowRenderer, type FigureEntry } from '../render/ShadowRenderer';
import { buildEntry, DEFAULT_LIGHT, DEFAULT_SCREEN, flickerValue } from '../render/preview';
import { sampleKeyframes } from '../core/skeleton';
import { meshService } from '../core/meshService';
export async function mountPreviewPage(params: string[]): Promise<void> {
  const [figures, assembledList, performances] = await Promise.all([
    store.getFigures(), store.getAssembled(), store.getPerformances()]);
  let perf: Performance = performances.find((p) => p.id === params[0])
    ?? performances[0]
    ?? {
      id: 'ad-hoc', name: '即时预览', duration: 8, width: 1920, height: 1080,
      tracks: assembledList.slice(0, 3).map((a, i) => ({
        id: 'trk' + i, figureId: a.id, name: a.name, color: '#d98a3d', keyframes: [], baseDepth: i * 20,
      })),
      light: { ...DEFAULT_LIGHT }, screen: { ...DEFAULT_SCREEN }, createdAt: Date.now(), updatedAt: Date.now(),
    };

  const page = document.getElementById('page')!;
  const stage = h('div', { class: 'stage' });
  const canvas = h('canvas') as HTMLCanvasElement;
  const fpsBadge = h('div', { class: 'fps-badge' }, '-- fps');
  stage.append(canvas, fpsBadge);
  const side = h('div', { class: 'panel-side' });

  clear(page).append(
    h('div', { class: 'page-head' },
      h('div', {}, h('div', { class: 'page-title' }, '灯影预览'),
        h('div', { class: 'page-desc' }, '灯在幕后、影人贴幕锐利离幕发虚；布纹、灯色、闪烁实时可调')),
      h('div', { class: 'spacer' }),
      btn('回编排', () => navigate('/stage/' + perf.id)),
      btn('导出视频', exportVideo, true)),
    h('div', { class: 'page-body' }, stage, side));

  const RENDER_W = 1280, RENDER_H = 720;
  canvas.width = RENDER_W; canvas.height = RENDER_H;
  let renderer: ShadowRenderer;
  try { renderer = new ShadowRenderer(canvas); renderer.resize(RENDER_W, RENDER_H); }
  catch (e) { toast((e as Error).message, 'error'); return; }

  let playing = true;
  let t = 0;
  let last = performance.now();
  let entries: FigureEntry[] = [];

  const STAGE_SLOTS = [-280, -60, 150]; // 同场影人横向站位 mm（马较宽，靠右留量）
  const GROUND_Y = 150;                 // 足底基准（世界 mm，y 向下）

  function buildEntries(timeSec: number): FigureEntry[] {
    const out: FigureEntry[] = [];
    perf.tracks.slice(0, 4).forEach((track, slotIdx) => {
      const asm = assembledList.find((a) => a.id === track.figureId);
      if (!asm) return;
      const head = figures.find((f) => f.id === asm.headId) ?? null;
      const body = figures.find((f) => f.id === asm.bodyId) ?? null;
      const opts = sampleKeyframes(track.keyframes, timeSec);
      opts.depth = track.baseDepth;
      // 无关键帧时给默认舞台站位；有关键帧则尊重编排
      const hasKf = track.keyframes.length > 0;
      if (!hasKf) {
        opts.rootX = STAGE_SLOTS[slotIdx] ?? 0;
        opts.rootY = GROUND_Y;
      }
      const { resolveFigure, solvePose } = await_core();
      const resolved = resolveFigure(asm, head, body);
      if (!hasKf) {
        // 足底对齐：先解一次姿态，按包围盒最低点反推 rootY，使足底落在地面线
        const pose0 = solvePose(resolved, opts);
        let maxY = -Infinity;
        for (const part of resolved.parts) {
          const mesh = meshService.getMesh(part);
          const pp = pose0.parts[part.id];
          for (let i = 0; i < mesh.positions.length; i += 2) {
            const lx = mesh.positions[i], ly = mesh.positions[i + 1];
            const c = Math.cos(pp.angle), s = Math.sin(pp.angle);
            const wy = s * (lx - part.pivot.x) + c * (ly - part.pivot.y) + pp.pos.y;
            if (wy > maxY) maxY = wy;
          }
        }
        if (isFinite(maxY)) opts.rootY = opts.rootY + (GROUND_Y - maxY);
      }
      const entry = buildEntry(renderer, { assembled: asm, head, body, opts, depth: track.baseDepth });
      entry.pose = solvePose(resolved, opts);
      out.push(entry);
    });
    return out;
  }

  function frame(now: number): void {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (playing) { t += dt; if (t >= perf.duration) t = 0; }
    entries = buildEntries(t);
    renderer.render(entries, perf.light, perf.screen, t, flickerValue(perf.light, t));
    const fps = renderer.fps;
    fpsBadge.textContent = fps + ' fps · ' + entries.length + ' 影人';
    fpsBadge.className = 'fps-badge ' + (fps >= 50 ? 'good' : 'bad');
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function buildSide(): void {
    const L = perf.light, S = perf.screen;
    side.replaceChildren(
      h('div', { class: 'section' },
        h('h3', {}, '幕后灯光'),
        colorInput('灯色', linearToHex(L.color), (hex) => { L.color = hexToLinear(hex); }),
        slider('灯亮度', L.intensity, 0.2, 3, 0.05, (v) => L.intensity = v, (v) => v.toFixed(2)),
        slider('光斑半径', L.radius, 0.3, 2, 0.05, (v) => L.radius = v, (v) => v.toFixed(2)),
        slider('灯位 X', L.pos.x, -1, 1, 0.02, (v) => L.pos.x = v, (v) => v.toFixed(2)),
        slider('灯位 Y', L.pos.y, -1, 1, 0.02, (v) => L.pos.y = v, (v) => v.toFixed(2)),
        slider('闪烁幅度', L.flickerAmp, 0, 0.4, 0.01, (v) => L.flickerAmp = v, (v) => v.toFixed(2)),
        slider('闪烁频率 Hz', L.flickerFreq, 0.5, 20, 0.1, (v) => L.flickerFreq = v, (v) => v.toFixed(1))),

      h('div', { class: 'section' },
        h('h3', {}, '幕布'),
        colorInput('幕布本色', linearToHex(S.tint), (hex) => S.tint = hexToLinear(hex)),
        slider('幕布透射率', S.transmittance, 0.4, 1, 0.02, (v) => S.transmittance = v, (v) => v.toFixed(2)),
        slider('布纹密度', S.weaveScale, 40, 320, 4, (v) => S.weaveScale = v, (v) => v.toFixed(0)),
        slider('布纹起伏', S.weaveAmp, 0, 0.25, 0.01, (v) => S.weaveAmp = v, (v) => v.toFixed(2)),
        slider('镂空散光 bloom', S.bloom, 0, 1.5, 0.05, (v) => S.bloom = v, (v) => v.toFixed(2))),

      h('div', { class: 'section' },
        h('h3', {}, '同场影人（' + perf.tracks.length + '）'),
        ...perf.tracks.map((tr, i) => {
          const asm = assembledList.find((a) => a.id === tr.figureId);
          return h('div', { class: 'list-item' },
            h('span', { style: `width:10px;height:10px;border-radius:50%;background:${tr.color}` }),
            h('span', { class: 'grow' }, asm?.name ?? tr.name),
            slider('离幕mm', tr.baseDepth, 0, 120, 1, (v) => { tr.baseDepth = v; }, (v) => v.toFixed(0)));
        }),
        h('div', { class: 'hint' }, '轨道顺序即遮挡：先上场者在幕后，后上场者贴幕；多层皮色按吸收累乘，重叠处自然加深')),

      h('div', { class: 'section' },
        h('h3', {}, '播放'),
        h('div', { class: 'btn-row' },
          btn(playing ? '暂停' : '播放', () => { playing = !playing; buildSide(); }, true),
          btn('回到开头', () => { t = 0; })),
        slider('时间', t, 0, perf.duration, 0.05, (v) => { t = v; playing = false; buildSide(); }, (v) => v.toFixed(2) + 's')),
    );
  }

  async function exportVideo(): Promise<void> {
    const hasCodec = 'VideoEncoder' in window;
    if (!hasCodec) {
      toast('当前浏览器不支持 WebCodecs，改为导出逐帧 PNG 序列说明', 'error');
      exportFallback();
      return;
    }
    try {
      await doEncode();
    } catch (e) {
      console.error(e);
      toast('编码失败：' + (e as Error).message, 'error');
    }
  }

  async function doEncode(): Promise<void> {
    const W = perf.width, H = perf.height;
    // 离屏画布按演出分辨率
    const off = document.createElement('canvas');
    off.width = W; off.height = H;
    const offRenderer = new ShadowRenderer(off);
    offRenderer.resize(W, H);
    offRenderer.camera.pxPerMm = renderer.camera.pxPerMm * (W / RENDER_W);

    const encoder = new VideoEncoder({
      output: (chunk, meta) => { chunks.push({ chunk, meta: meta ?? {} }); },
      error: (e) => { throw e; },
    });
    const support = await VideoEncoder.isConfigSupported({
      codec: 'vp9', width: W, height: H, bitrate: 8_000_000, framerate: 30,
    });
    const useVp9 = support.supported;
    encoder.configure(useVp9 ? {
      codec: 'vp9', width: W, height: H, bitrate: 8_000_000, framerate: 30,
    } : { codec: 'vp8', width: W, height: H, bitrate: 8_000_000, framerate: 30 });

    const chunks: { chunk: EncodedVideoChunk; meta: EncodedVideoChunkMetadata }[] = [];
    const fps = 30;
    const total = Math.round(perf.duration * fps);
    for (let i = 0; i < total; i++) {
      const timeSec = i / fps;
      const es: FigureEntry[] = [];
      for (const track of perf.tracks) {
        const asm = assembledList.find((a) => a.id === track.figureId);
        if (!asm) continue;
        const head = figures.find((f) => f.id === asm.headId) ?? null;
        const body = figures.find((f) => f.id === asm.bodyId) ?? null;
        const opts = sampleKeyframes(track.keyframes, timeSec);
        opts.depth = track.baseDepth;
        const entry = buildEntry(offRenderer, { assembled: asm, head, body, opts, depth: track.baseDepth });
        const { resolveFigure, solvePose } = await_core();
        entry.pose = solvePose(resolveFigure(asm, head, body), opts);
        es.push(entry);
      }
      offRenderer.render(es, perf.light, perf.screen, timeSec, flickerValue(perf.light, timeSec));
      const frame = new VideoFrame(off, { timestamp: Math.round((i / fps) * 1e6), duration: 1e6 / fps });
      encoder.encode(frame, { keyFrame: i === 0 });
      frame.close();
      if (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 16));
    }
    await encoder.flush();
    offRenderer.dispose();

    // 简易 WebM 容器（IVF 不支持 vp9 直接预览，改用 mp4 不可用 → 导出 webm blob 需 muxer；
    // 此处导出 Annex-B 风格原始码流并以 .ivf 存盘，VLC/PotPlayer 可播）
    const blob = buildIVF(chunks, W, H, fps, useVp9 ? 'VP90' : 'VP80');
    downloadBlob(blob, `${perf.name}-${W}x${H}.ivf`);
    toast(`已导出 ${total} 帧（IVF/VP9，VLC 可播；浏览器内录屏可用 MediaRecorder 得 webm）`, 'ok');
  }

  function exportFallback(): void {
    const off = document.createElement('canvas');
    off.width = perf.width; off.height = perf.height;
    const r2 = new ShadowRenderer(off);
    r2.resize(perf.width, perf.height);
    r2.camera.pxPerMm = renderer.camera.pxPerMm * (perf.width / RENDER_W);
    const es = buildEntries(0);
    r2.render(es, perf.light, perf.screen, 0, 1);
    off.toBlob((b) => { if (b) downloadBlob(b, perf.name + '-frame0.png'); }, 'image/png');
    toast('已导出首帧 PNG', 'ok');
  }

  buildSide();
}

// 静态依赖访问（避免在函数顶部产生循环初始化问题）
import { resolveFigure as _rf, solvePose as _sp } from '../core/skeleton';
function await_core() { return { resolveFigure: _rf, solvePose: _sp }; }

function downloadBlob(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

/** 拼 IVF 容器（VP8/VP9 均可被主流播放器识别） */
function buildIVF(chunks: { chunk: EncodedVideoChunk }[], w: number, h: number, fps: number, fourcc: string): Blob {
  const head = new ArrayBuffer(32);
  const dv = new DataView(head);
  dv.setUint16(0, 0x4644, true); // DK
  dv.setUint16(2, 0, true);
  dv.setUint8(4, 32); // header size
  dv.setUint8(5, 0);
  const cc = new TextEncoder().encode(fourcc);
  new Uint8Array(head).set(cc, 8);
  dv.setUint16(12, w, true);
  dv.setUint16(14, h, true);
  dv.setUint32(16, fps, true);
  dv.setUint32(20, 1, true);
  dv.setUint32(24, chunks.length, true);

  const parts: BlobPart[] = [head];
  chunks.forEach((c, i) => {
    const buf = new Uint8Array(c.chunk.byteLength ?? 0);
    c.chunk.copyTo(buf);
    const fh = new ArrayBuffer(12);
    const fv = new DataView(fh);
    fv.setUint32(0, buf.byteLength, true);
    fv.setBigUint64(4, BigInt(i), true);
    parts.push(fh, buf);
  });
  return new Blob(parts, { type: 'video/ivf' });
}
