import { store } from '../core/store';
import type { FigureTemplate, PaintRegion, Part, Vec2 } from '../types';
import { btn, clear, h, hexToLinear, linearToHex, slider, toast } from '../ui/dom';
import { navigate } from '../ui/router';
import { ShadowRenderer } from '../render/ShadowRenderer';
import { buildEntry, DEFAULT_LIGHT, DEFAULT_SCREEN } from '../render/preview';
import { meshService } from '../core/meshService';
import { uid } from '../core/math';
import { pointInPoly } from '../core/math';

export async function mountPaintPage(params: string[]): Promise<void> {
  const figures = await store.getFigures();
  const fig = figures.find((f) => f.id === params[0]) ?? figures[0];
  if (!fig) { clear(document.getElementById('page')!).append(h('div', { class: 'empty' }, '暂无模板')); return; }
  const work: FigureTemplate = JSON.parse(JSON.stringify(fig));
  let partId = work.parts[0].id;
  let regionId: string | null = work.parts[0].paintRegions[0]?.id ?? null;
  const getPart = (): Part => work.parts.find((p) => p.id === partId)!;

  const page = document.getElementById('page')!;
  const stage = h('div', { class: 'stage' });
  const canvas = h('canvas', { width: 900, height: 720 }) as HTMLCanvasElement;
  stage.append(canvas);
  const side = h('div', { class: 'panel-side wide' });
  clear(page).append(
    h('div', { class: 'page-head' },
      h('div', {}, h('div', { class: 'page-title' }, '上色 · 牛皮透光叠色'),
        h('div', { class: 'page-desc' }, '颜色经 Beer-Lambert 吸收后随灯光透皮而出，皮越厚色越沉；非平涂')),
      h('div', { class: 'spacer' }),
      btn('返回影人库', () => navigate('/library')),
      btn('保存配色', save, true)),
    h('div', { class: 'page-body' }, stage, side));

  let renderer: ShadowRenderer;
  try {
    renderer = new ShadowRenderer(canvas);
    renderer.resize(900, 720);
  } catch (e) { toast((e as Error).message, 'error'); return; }

  // 局部染色区域手绘
  let drawing: Vec2[] = [];
  let isDown = false;
  const scale2 = 2.4;
  canvas.addEventListener('pointerdown', (e) => {
    if (regionId !== '__new__') return;
    isDown = true; drawing = [toLocal(e)];
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!isDown) return;
    const p = toLocal(e);
    const last = drawing[drawing.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) > 1.5) drawing.push(p);
  });
  window.addEventListener('pointerup', () => {
    if (!isDown) return;
    isDown = false;
    if (drawing.length < 3) { drawing = []; return; }
    const part = getPart();
    const inside = drawing.filter((p) => pointInPoly(p, part.outline));
    if (inside.length < 3) { toast('染色区域要落在皮料轮廓内', 'error'); drawing = []; return; }
    const reg: PaintRegion = {
      id: 'reg-' + uid(), name: '染色区' + (part.paintRegions.length + 1),
      polygon: inside, pigment: { r: 0.6, g: 0.1, b: 0.1 }, pigmentDensity: 1.0,
    };
    part.paintRegions.push(reg);
    regionId = reg.id;
    drawing = [];
    refresh();
  });
  function toLocal(e: PointerEvent): Vec2 {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - 450) / scale2, y: (e.clientY - r.top - 90) / scale2 };
  }

  function refresh(): void { buildSide(); doPreview(); }

  let previewTimer = 0;
  function schedulePreview(): void {
    clearTimeout(previewTimer);
    previewTimer = window.setTimeout(doPreview, 80);
  }

  function doPreview(): void {
    for (const p of work.parts) meshService.invalidate(p.id);
    const entry = buildEntry(renderer, {
      assembled: {
        id: 'paint-' + work.id, name: work.name,
        headId: work.kind === 'head' ? work.id : null,
        bodyId: work.kind === 'head' ? null : work.id,
        partOverrides: {}, createdAt: 0, updatedAt: 0,
      },
      head: work.kind === 'head' ? work : null,
      body: work.kind === 'head' ? null : work,
    });
    // 按模板包围盒自动取景，保证完整可见
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    for (const p of work.parts) for (const q of p.outline) {
      minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y);
      minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x);
    }
    const spanY = Math.max(40, maxY - minY), spanX = Math.max(40, maxX - minX);
    renderer.camera.pxPerMm = Math.min(620 / spanY, 760 / spanX, 2.6);
    renderer.camera.centerX = 450;
    renderer.camera.centerY = 360 - ((minY + maxY) / 2) * renderer.camera.pxPerMm;
    renderer.render([entry], DEFAULT_LIGHT, DEFAULT_SCREEN, 0, 1);
  }

  function buildSide(): void {
    const part = getPart();
    const region = part.paintRegions.find((r) => r.id === regionId) ?? null;

    side.replaceChildren(
      h('div', { class: 'section' },
        h('h3', {}, '部件'),
        h('div', { style: 'max-height:150px;overflow-y:auto;display:flex;flex-direction:column;gap:6px' },
          ...work.parts.map((p) => {
            const item = h('div', { class: 'list-item' + (p.id === partId ? ' sel' : '') },
              h('span', { class: 'grow' }, p.name), h('span', { class: 'muted' }, p.paintRegions.length + ' 色区'));
            item.addEventListener('click', () => { partId = p.id; regionId = p.paintRegions[0]?.id ?? null; refresh(); });
            return item;
          }))),

      h('div', { class: 'section' },
        h('h3', {}, '整皮透光染色'),
        colorRow('皮料颜料', part.leather.pigment, (c) => { part.leather.pigment = c; schedulePreview(); }),
        slider('皮厚 mm', part.leather.thickness, 0.3, 2, 0.05, (v) => { part.leather.thickness = v; schedulePreview(); }, (v) => v.toFixed(2)),
        slider('颜料浓度', part.leather.pigmentDensity, 0, 2, 0.05, (v) => { part.leather.pigmentDensity = v; schedulePreview(); }, (v) => v.toFixed(2)),
        slider('基础吸收（裸皮）', part.leather.baseAbsorb, 0.05, 0.8, 0.01, (v) => { part.leather.baseAbsorb = v; schedulePreview(); }, (v) => v.toFixed(2)),
        slider('漫透射散光', part.leather.scatter, 0, 1, 0.05, (v) => { part.leather.scatter = v; schedulePreview(); }, (v) => v.toFixed(2)),
        h('div', { class: 'hint' }, '透射率 T = e^-(裸皮吸收+(1-颜料色)×浓度)×皮厚；镂空处无几何，灯光全透，故天然比皮面亮')),

      h('div', { class: 'section' },
        h('h3', {}, '局部染色区域'),
        ...part.paintRegions.map((r) => {
          const item = h('div', { class: 'list-item' + (r.id === regionId ? ' sel' : '') },
            h('span', { class: 'grow' }, r.name),
            (() => { const b = btn('删', () => { part.paintRegions = part.paintRegions.filter((x) => x.id !== r.id); regionId = null; refresh(); }); b.classList.add('btn-sm', 'btn-danger'); return b; })());
          item.addEventListener('click', () => { regionId = r.id; buildSide(); });
          return item;
        }),
        (() => { const b = btn('+ 手绘新染色区', () => { regionId = '__new__'; buildSide(); }, true); if (regionId === '__new__') b.classList.add('btn-primary'); return b; })(),
        regionId === '__new__' ? h('div', { class: 'hint' }, '在左侧皮料上按住圈出闭合区域，松开即生成') : null,
        region ? colorRow('区域颜色', region.pigment, (c) => { region.pigment = c; schedulePreview(); }) : null,
        region ? slider('区域浓度', region.pigmentDensity, 0, 2, 0.05, (v) => { region.pigmentDensity = v; schedulePreview(); }, (v) => v.toFixed(2)) : null),
    );
  }

  function colorRow(label: string, c: { r: number; g: number; b: number }, onInput: (c: { r: number; g: number; b: number }) => void): HTMLElement {
    const ci = h('input', { type: 'color', value: linearToHex(c) }) as HTMLInputElement;
    ci.addEventListener('input', () => onInput(hexToLinear(ci.value)));
    return h('label', { class: 'ctrl ctrl-row' }, h('span', { class: 'ctrl-label' }, label), ci);
  }

  async function save(): Promise<void> {
    await store.saveFigure(work);
    toast('配色已保存', 'ok');
  }

  buildSide();
  doPreview();
}
