import { store } from '../core/store';
import type { AssembledFigure, FigureTemplate, Part, Vec2 } from '../types';
import { btn, clear, h, slider, toast } from '../ui/dom';
import { navigate } from '../ui/router';
import { resolveFigure, solvePose, type ResolvedFigure } from '../core/skeleton';
import { drawPart2D } from '../ui/thumb';
import { meshService } from '../core/meshService';
import { deg, rad, uid } from '../core/math';

export async function mountAssemblyPage(params: string[]): Promise<void> {
  const [figures, assembledList] = await Promise.all([store.getFigures(), store.getAssembled()]);
  const heads = figures.filter((f) => f.kind === 'head');
  const bodies = figures.filter((f) => f.kind === 'body' || f.kind === 'full');

  let asm: AssembledFigure = assembledList.find((a) => a.id === params[0])
    ?? { id: 'asm-' + uid(), name: '新装配影人', headId: heads[0]?.id ?? null, bodyId: bodies[0]?.id ?? null, partOverrides: {}, createdAt: Date.now(), updatedAt: Date.now() };

  const page = document.getElementById('page')!;
  const stage = h('div', { class: 'stage' });
  const canvas = h('canvas', { width: 900, height: 760, class: 'overlay' }) as HTMLCanvasElement;
  const ctx = canvas.getContext('2d')!;
  stage.append(canvas);
  const side = h('div', { class: 'panel-side wide' });

  clear(page).append(
    h('div', { class: 'page-head' },
      h('div', {}, h('div', { class: 'page-title' }, '关节装配'),
        h('div', { class: 'page-desc' }, '头茬配身段、钉眼对接、关节活动角度与签子位置；拖签子实时 IK 试演')),
      h('div', { class: 'spacer' }),
      btn('返回影人库', () => navigate('/library')),
      btn('保存装配', save, true)),
    h('div', { class: 'page-body' }, stage, side));

  let selectedPart: string | null = null;
  let rodDrag: string | null = null;
  const rodWorld: Record<string, Vec2> = {};
  const scale = 1.9;
  const center = { x: 460, y: 210 };

  function current(): { head: FigureTemplate | null; body: FigureTemplate | null; resolved: ResolvedFigure } {
    const head = figures.find((f) => f.id === asm.headId) ?? null;
    const body = figures.find((f) => f.id === asm.bodyId) ?? null;
    const resolved = resolveFigure(asm, head, body);
    return { head, body, resolved };
  }

  function draw(): void {
    const { resolved } = current();
    const targets: Record<string, Vec2> = {};
    for (const r of resolved.rods) if (rodWorld[r.id]) targets[r.id] = rodWorld[r.id];
    const pose = solvePose(resolved, { rootX: 0, rootY: 0, rootAngle: 0, depth: 0, angles: {}, rodTargets: targets });

    ctx.fillStyle = '#100c08';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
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
      // 选中高亮
      if (partId === selectedPart) {
        ctx.strokeStyle = '#7fd0ff';
        ctx.lineWidth = 1.2 / scale * 2.6;
        ctx.beginPath();
        part.outline.forEach((q, i) => i === 0 ? ctx.moveTo(q.x, q.y) : ctx.lineTo(q.x, q.y));
        ctx.closePath(); ctx.stroke();
      }
      ctx.restore();
    }

    // 签子（从幕底到控制点的操纵杆）
    for (const rod of resolved.rods) {
      const tip = pose.rodTips[rod.id];
      const base = { x: tip.x, y: 320 };
      ctx.strokeStyle = rodDrag === rod.id ? '#ffd98a' : 'rgba(232,194,122,.7)';
      ctx.lineWidth = 1.4 / scale * 2.6;
      ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
      ctx.fillStyle = rodDrag === rod.id ? '#ffe3a6' : '#d98a3d';
      ctx.beginPath(); ctx.arc(tip.x, tip.y, 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e8c27a';
      ctx.font = `${11 / scale * 2.6}px sans-serif`;
      ctx.fillText(rod.name, tip.x + 6, tip.y);
    }
    ctx.restore();
  }

  function toWorld(e: PointerEvent): Vec2 {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - center.x) / scale, y: (e.clientY - r.top - center.y) / scale };
  }

  canvas.addEventListener('pointerdown', (e) => {
    const { resolved } = current();
    const w = toWorld(e);
    const pose = solvePose(resolved, { rootX: 0, rootY: 0, rootAngle: 0, depth: 0, angles: {}, rodTargets: rodWorld });
    // 优先抓签子
    for (const rod of resolved.rods) {
      if (Math.hypot(pose.rodTips[rod.id].x - w.x, pose.rodTips[rod.id].y - w.y) < 8 / scale) {
        rodDrag = rod.id;
        canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
    // 选部件
    let hit: string | null = null;
    for (const partId of [...pose.zOrder].reverse()) {
      const part = resolved.parts.find((p) => p.id === partId)!;
      const p = pose.parts[partId];
      const local = invTransform(w, part, p.pos, p.angle);
      if (pointIn(local, part.outline)) { hit = partId; break; }
    }
    selectedPart = hit;
    buildSide();
    draw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!rodDrag) return;
    rodWorld[rodDrag] = toWorld(e);
    draw();
  });
  window.addEventListener('pointerup', () => { rodDrag = null; });

  function buildSide(): void {
    const { head, body, resolved } = current();
    const part = selectedPart ? resolved.parts.find((p) => p.id === selectedPart) : null;

    side.replaceChildren(
      h('div', { class: 'section' },
        h('h3', {}, '头茬 × 身段 组合'),
        h('label', { class: 'ctrl ctrl-row' }, h('span', { class: 'ctrl-label' }, '头茬'),
          selectEl(heads.map((x) => ({ value: x.id, text: x.name })), asm.headId ?? '',
            (v) => { asm.headId = v || null; refresh(); })),
        h('label', { class: 'ctrl ctrl-row' }, h('span', { class: 'ctrl-label' }, '身段/整具'),
          selectEl(bodies.map((x) => ({ value: x.id, text: x.name })), asm.bodyId ?? '',
            (v) => { asm.bodyId = v || null; refresh(); })),
        h('div', { class: 'hint' }, '颈钉自动对接：头茬颈锚点与身段领口重合，一个头茬可配任意身段')),

      h('div', { class: 'section' },
        h('h3', {}, '骨骼与关节（' + resolved.parts.length + ' 节）'),
        h('div', { style: 'max-height:220px;overflow-y:auto;display:flex;flex-direction:column;gap:6px' },
          ...resolved.parts.map((p) => {
            const item = h('div', { class: 'list-item' + (p.id === selectedPart ? ' sel' : '') },
              h('span', { class: 'grow' }, p.name),
              h('span', { class: 'muted' }, `±${deg(Math.max(Math.abs(p.minAngle), Math.abs(p.maxAngle))).toFixed(0)}°`));
            item.addEventListener('click', () => { selectedPart = p.id; buildSide(); });
            return item;
          }))),
    );

    if (part) {
      const angleSlider = (label: string, key: 'minAngle' | 'maxAngle' | 'baseAngle') =>
        slider(label, deg(part[key]), -180, 180, 1, (v) => {
          part[key] = rad(v);
          const tpl = findTemplatePart(part.id);
          if (tpl) tpl[key] = rad(v);
          draw();
        }, (v) => v.toFixed(0) + '°');
      side.append(
        h('div', { class: 'section' },
          h('h3', {}, '关节：' + part.name),
          angleSlider('静止角 baseAngle', 'baseAngle'),
          angleSlider('最小活动角 minAngle', 'minAngle'),
          angleSlider('最大活动角 maxAngle', 'maxAngle'),
          h('div', { class: 'hint' }, '角度超出范围时 IK 会被限位钳制；钉眼位置在雕镂页移动'),
          btn('在此部件加签子', () => addRod(part), true),
        ),
      );
    }

    side.append(
      h('div', { class: 'section' },
        h('h3', {}, '签子（' + resolved.rods.length + ' 根）'),
        ...resolved.rods.map((r) => h('div', { class: 'list-item' },
          h('span', { class: 'grow' }, r.name),
          h('span', { class: 'muted' }, r.partId.split(':')[1] ?? r.partId),
          (() => { const b = btn('删', () => removeRod(r.id), false); b.classList.add('btn-sm', 'btn-danger'); return b; })())),
        h('div', { class: 'hint' }, '在幕布上拖动金色签头，骨骼按两骨 IK 跟随，关节自动限位')),
    );
    void head; void body;
  }

  function findTemplatePart(resolvedId: string): Part | undefined {
    const [tag, rawId] = resolvedId.split(':');
    const tpl = figures.find((f) => (tag === 'h' && f.kind === 'head') || (tag === 'b' && f.kind !== 'head'));
    return tpl?.parts.find((p) => p.id === rawId);
  }

  function addRod(part: Part): void {
    const tpl = figures.find((f) => f.parts.some((p) => p.id === part.id.split(':')[1]));
    if (!tpl) return;
    tpl.rods.push({ id: 'rod-' + uid(), name: part.name + '签', partId: part.id.split(':')[1], pos: { ...part.pivot } });
    toast('签子已加到钉眼位置，可在模板里微调', 'ok');
    refresh();
  }
  function removeRod(rodFullId: string): void {
    const [, rawRod] = [rodFullId.split(':')[0], rodFullId.split(':')[1]];
    const realId = rodFullId.includes(':') ? rodFullId.slice(rodFullId.indexOf(':') + 1) : rodFullId;
    void rawRod;
    for (const f of figures) {
      const i = f.rods.findIndex((r) => rodFullId.endsWith(r.id));
      if (i >= 0) { f.rods.splice(i, 1); void realId; break; }
    }
    refresh();
  }

  function refresh(): void { buildSide(); draw(); }

  async function save(): Promise<void> {
    // 把模板的关节修改持久化
    for (const f of figures) await store.saveFigure(f);
    const exists = assembledList.some((a) => a.id === asm.id);
    if (!exists) assembledList.push(asm);
    await store.saveAssembled(asm);
    meshService.clear();
    toast('装配与关节参数已保存', 'ok');
  }

  buildSide();
  draw();
}

// ---------- 小工具 ----------
function selectEl(options: { value: string; text: string }[], value: string, onChange: (v: string) => void): HTMLSelectElement {
  const sel = h('select', { class: 'select' },
    h('option', { value: '' }, '（无）'),
    ...options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.text))) as HTMLSelectElement;
  sel.addEventListener('change', () => onChange(sel.value));
  return sel;
}
function invTransform(w: Vec2, part: Part, pos: Vec2, angle: number): Vec2 {
  const dx = w.x - pos.x, dy = w.y - pos.y;
  const c = Math.cos(-angle), s = Math.sin(-angle);
  const lx = dx * c - dy * s + part.pivot.x;
  const ly = dx * s + dy * c + part.pivot.y;
  return { x: lx, y: ly };
}
function pointIn(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if (yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
