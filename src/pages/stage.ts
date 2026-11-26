import { store } from '../core/store';
import type { AssembledFigure, FigureTemplate, FigureTrack, Keyframe, Performance, Vec2 } from '../types';
import { btn, clear, h, slider, toast } from '../ui/dom';
import { navigate } from '../ui/router';
import { resolveFigure, sampleKeyframes, solvePose } from '../core/skeleton';
import { drawPart2D } from '../ui/thumb';
import { DEFAULT_LIGHT, DEFAULT_SCREEN } from '../render/preview';
import { uid } from '../core/math';

export async function mountStagePage(params: string[]): Promise<void> {
  const [figures, assembledList, performances] = await Promise.all([
    store.getFigures(), store.getAssembled(), store.getPerformances()]);
  const initialAsm = assembledList.find((a) => a.id === params[0]) ?? assembledList[0];
  if (!initialAsm) { clear(document.getElementById('page')!).append(h('div', { class: 'empty' }, '请先在装配页组合影人')); return; }

  let perf: Performance = performances[0] ?? {
    id: 'perf-' + uid(), name: '新演出', duration: 8, width: 1920, height: 1080,
    tracks: [], light: DEFAULT_LIGHT, screen: DEFAULT_SCREEN, createdAt: Date.now(), updatedAt: Date.now(),
  };
  if (!perf.tracks.find((t) => t.figureId === initialAsm.id)) {
    perf.tracks.push({ id: 'trk-' + uid(), figureId: initialAsm.id, name: initialAsm.name, color: '#d98a3d', keyframes: [], baseDepth: 0 });
  }

  const page = document.getElementById('page')!;
  const stage = h('div', { class: 'stage' });
  const canvas = h('canvas', { width: 960, height: 600, class: 'overlay' }) as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  stage.append(canvas);
  const side = h('div', { class: 'panel-side' });

  const tlWrap = h('div', { class: 'timeline-wrap' });
  clear(page).append(
    h('div', { class: 'page-head' },
      h('div', {}, h('div', { class: 'page-title' }, '演出编排'),
        h('div', { class: 'page-desc' }, '时间线打关键帧；拖签子摆姿势，骨骼 IK 自动求解并录制')),
      h('div', { class: 'spacer' }),
      btn('灯影预览', () => navigate('/preview/' + perf.id)),
      btn('保存演出', save, true)),
    h('div', { class: 'page-body' },
      h('div', { style: 'flex:1;display:flex;flex-direction:column;min-width:0' }, stage, tlWrap)),
    side);

  const scale = 1.7;
  const center = { x: 480, y: 180 };
  let currentTime = 0;
  let playing = false;
  let raf = 0;
  let lastTick = 0;
  let selectedTrack = perf.tracks[0]?.id ?? null;
  const rodWorld: Record<string, Vec2> = {};
  let rodDrag: string | null = null;

  function asmOf(track: FigureTrack): AssembledFigure | undefined {
    return assembledList.find((a) => a.id === track.figureId);
  }
  function resolvedOf(asm: AssembledFigure) {
    const head = figures.find((f) => f.id === asm.headId) ?? null;
    const body = figures.find((f) => f.id === asm.bodyId) ?? null;
    return resolveFigure(asm, head, body);
  }

  function frameKfs(trackId: string): Keyframe[] {
    return perf.tracks.find((t) => t.id === trackId)?.keyframes ?? [];
  }

  function drawStage(): void {
    ctx.fillStyle = '#150f09';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // 幕布底光
    const g = ctx.createRadialGradient(480, 260, 40, 480, 300, 520);
    g.addColorStop(0, 'rgba(255,214,150,.28)');
    g.addColorStop(1, 'rgba(60,40,20,.15)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (const track of perf.tracks) {
      const asm = asmOf(track);
      if (!asm) continue;
      const resolved = resolvedOf(asm);
      const opts = sampleKeyframes(track.keyframes, currentTime);
      opts.depth = track.baseDepth;
      for (const k of Object.keys(rodWorld)) if (!opts.rodTargets[k]) opts.rodTargets[k] = rodWorld[k];
      const pose = solvePose(resolved, opts);
      ctx.save();
      ctx.translate(center.x, center.y);
      ctx.scale(scale, scale);
      const partMap = new Map(resolved.parts.map((p) => [p.id, p]));
      for (const partId of pose.zOrder) {
        const part = partMap.get(partId)!;
        const p = pose.parts[partId];
        ctx.save();
        ctx.translate(p.pos.x, p.pos.y);
        ctx.rotate(p.angle);
        ctx.translate(-part.pivot.x, -part.pivot.y);
        drawPart2D(ctx, part, (q) => [q.x, q.y]);
        ctx.restore();
      }
      // 签子
      if (track.id === selectedTrack) {
        for (const rod of resolved.rods) {
          const tip = pose.rodTips[rod.id];
          ctx.strokeStyle = 'rgba(232,194,122,.65)';
          ctx.lineWidth = 1.2 / scale * 2.2;
          ctx.beginPath(); ctx.moveTo(tip.x, 300); ctx.lineTo(tip.x, tip.y); ctx.stroke();
          ctx.fillStyle = rodDrag === rod.id ? '#ffe3a6' : '#d98a3d';
          ctx.beginPath(); ctx.arc(tip.x, tip.y, 3.4, 0, Math.PI * 2); ctx.fill();
        }
      }
      ctx.restore();
    }
  }

  // ---- 签子拖拽与录制 ----
  function toWorld(e: PointerEvent): Vec2 {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - center.x) / scale, y: (e.clientY - r.top - center.y) / scale };
  }
  canvas.addEventListener('pointerdown', (e) => {
    const track = perf.tracks.find((t) => t.id === selectedTrack);
    if (!track) return;
    const asm = asmOf(track); if (!asm) return;
    const resolved = resolvedOf(asm);
    const opts = sampleKeyframes(track.keyframes, currentTime);
    const pose = solvePose(resolved, opts);
    const w = toWorld(e);
    for (const rod of resolved.rods) {
      if (Math.hypot(pose.rodTips[rod.id].x - w.x, pose.rodTips[rod.id].y - w.y) < 9 / scale) {
        rodDrag = rod.id;
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!rodDrag) return;
    rodWorld[rodDrag] = toWorld(e);
    drawStage();
  });
  window.addEventListener('pointerup', () => {
    if (rodDrag) { recordKeyframe(); rodDrag = null; }
  });

  function recordKeyframe(): void {
    const track = perf.tracks.find((t) => t.id === selectedTrack);
    if (!track) return;
    const asm = asmOf(track); if (!asm) return;
    const resolved = resolvedOf(asm);
    const opts = sampleKeyframes(track.keyframes, currentTime);
    const pose = solvePose(resolved, { ...opts, rodTargets: { ...opts.rodTargets, ...rodWorld } });
    const partAngles: Record<string, number> = {};
    for (const p of resolved.parts) partAngles[p.id] = pose.parts[p.id].angle - p.baseAngle - opts.rootAngle;
    const kf: Keyframe = {
      t: Math.round(currentTime * 100) / 100,
      partAngles,
      rodPositions: { ...rodWorld },
      rootX: opts.rootX, rootY: opts.rootY, rootAngle: opts.rootAngle,
      depth: track.baseDepth,
    };
    const idx = track.keyframes.findIndex((k) => Math.abs(k.t - kf.t) < 0.05);
    if (idx >= 0) track.keyframes[idx] = kf; else track.keyframes.push(kf);
    track.keyframes.sort((a, b) => a.t - b.t);
    buildTimeline();
    toast('已记录关键帧 @' + kf.t.toFixed(2) + 's', 'ok');
  }

  // ---- 时间线 ----
  function buildTimeline(): void {
    const ruler = h('div', { class: 'timeline-ruler' });
    const ticks = Math.ceil(perf.duration);
    for (let s = 0; s <= ticks; s++) {
      const tick = h('div', { class: 'ruler-tick', style: `left:${(s / perf.duration) * 100}%` }, s + 's');
      ruler.append(tick);
    }
    const playhead = h('div', { class: 'tl-playhead', style: `left:${(currentTime / perf.duration) * 100}%` });
    ruler.append(playhead);
    ruler.addEventListener('click', (e) => {
      const r = ruler.getBoundingClientRect();
      currentTime = ((e.clientX - r.left) / r.width) * perf.duration;
      drawStage(); buildTimeline();
    });

    const rows = h('div', { style: 'flex:1;overflow-y:auto' });
    for (const track of perf.tracks) {
      const row = h('div', { class: 'tl-row', style: track.id === selectedTrack ? 'background:rgba(217,138,61,.08)' : '' });
      row.append(h('span', { class: 'tl-label' }, track.name));
      for (const kf of track.keyframes) {
        const mark = h('div', { class: 'tl-kf', style: `left:${(kf.t / perf.duration) * 100}%;background:${track.color}` });
        mark.addEventListener('click', (e) => {
          e.stopPropagation();
          currentTime = kf.t; selectedTrack = track.id;
          drawStage(); buildTimeline(); buildSide();
        });
        row.append(mark);
      }
      row.addEventListener('click', () => { selectedTrack = track.id; buildTimeline(); buildSide(); });
      rows.append(row);
    }
    tlWrap.replaceChildren(ruler, rows, buildTransport());
  }

  function buildTransport(): HTMLElement {
    const playBtn = btn(playing ? '⏸ 暂停' : '▶ 播放', () => {
      playing = !playing;
      if (playing) { lastTick = performance.now(); loop(); }
      buildTimeline();
    }, true);
    const addKf = btn('● 打关键帧', recordKeyframe);
    const addTrack = btn('+ 加影人轨道', addTrackDialog);
    const delKf = btn('删当前帧', () => {
      const track = perf.tracks.find((t) => t.id === selectedTrack);
      if (!track) return;
      track.keyframes = track.keyframes.filter((k) => Math.abs(k.t - currentTime) >= 0.05);
      buildTimeline(); toast('已删除', 'ok');
    });
    delKf.classList.add('btn-danger');
    return h('div', { style: 'display:flex;gap:8px;padding:8px 12px;align-items:center;background:var(--bg-2)' },
      playBtn, addKf, delKf, addTrack,
      h('span', { class: 'muted', style: 'margin-left:auto' }, `t = ${currentTime.toFixed(2)}s / ${perf.duration}s · ${perf.tracks.length} 轨`));
  }

  function loop(): void {
    if (!playing) return;
    const now = performance.now();
    currentTime += (now - lastTick) / 1000;
    lastTick = now;
    if (currentTime >= perf.duration) { currentTime = 0; playing = false; buildTimeline(); }
    drawStage();
    const head = tlWrap.querySelector('.tl-playhead') as HTMLElement | null;
    if (head) head.style.left = (currentTime / perf.duration) * 100 + '%';
    raf = requestAnimationFrame(loop);
  }

  function addTrackDialog(): void {
    const free = assembledList.filter((a) => !perf.tracks.some((t) => t.figureId === a.id));
    if (free.length === 0) { toast('所有装配影人都已在场上', 'info'); return; }
    const name = prompt('加入哪个影人？\n' + free.map((a, i) => `${i + 1}. ${a.name}`).join('\n'), '1');
    const idx = parseInt(name ?? '0') - 1;
    const asm = free[idx];
    if (!asm) return;
    perf.tracks.push({
      id: 'trk-' + uid(), figureId: asm.id, name: asm.name,
      color: ['#6fae8f', '#c8503f', '#e8c27a', '#7fa8d9'][perf.tracks.length % 4],
      keyframes: [], baseDepth: 0,
    });
    selectedTrack = perf.tracks[perf.tracks.length - 1].id;
    buildTimeline(); buildSide();
  }

  function buildSide(): void {
    const track = perf.tracks.find((t) => t.id === selectedTrack);
    side.replaceChildren(
      h('div', { class: 'section' },
        h('h3', {}, '演出设置'),
        slider('时长（秒）', perf.duration, 2, 30, 0.5, (v) => { perf.duration = v; buildTimeline(); }, (v) => v + 's')),
      h('div', { class: 'section' },
        h('h3', {}, '当前轨道离幕深度'),
        track ? slider('离幕 mm', track.baseDepth, 0, 120, 1, (v) => { track.baseDepth = v; drawStage(); }, (v) => v + 'mm') : h('div', { class: 'hint' }, '未选择轨道')),
      h('div', { class: 'section' },
        h('h3', {}, '操作流程'),
        h('div', { class: 'hint' },
          '1. 时间线上点选时间 → 2. 在幕布拖金色签头摆姿势（两骨 IK 自动解算，关节限位）→ 3. 松开自动记帧 → 4. 播放看骨骼动画 → 5. 可多影人同场，轨道叠压顺序即遮挡顺序')),
    );
  }

  async function save(): Promise<void> {
    cancelAnimationFrame(raf);
    await store.savePerformance(perf);
    toast('演出已保存，可去灯影预览导出视频', 'ok');
  }

  buildTimeline();
  buildSide();
  drawStage();
}
