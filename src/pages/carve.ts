import { store } from '../core/store';
import type { FigureTemplate, Part } from '../types';
import { btn, clear, h, hexToLinear, linearToHex, slider, toast } from '../ui/dom';
import { navigate } from '../ui/router';
import { CarveCanvas, type CarveTool, type EditorState } from '../ui/carve-canvas';
import { ShadowRenderer } from '../render/ShadowRenderer';
import { buildEntry, DEFAULT_LIGHT, DEFAULT_SCREEN, flickerValue } from '../render/preview';
import { CRAFT_LIMITS, validateCarving, type CarveWarning } from '../core/carve';
import { meshService } from '../core/meshService';

export async function mountCarvePage(params: string[]): Promise<void> {
  const figures = await store.getFigures();
  let fig = figures.find((f) => f.id === params[0]);
  if (!fig) fig = figures[0];
  if (!fig) {
    clear(document.getElementById('page')!).append(h('div', { class: 'empty' }, '请先在影人库创建模板'));
    return;
  }
  const work: FigureTemplate = JSON.parse(JSON.stringify(fig));
  let partId = work.parts[0].id;
  const getPart = (): Part => work.parts.find((p) => p.id === partId)!;

  const page = document.getElementById('page')!;
  const stage = h('div', { class: 'stage' });
  const editCanvas = h('canvas', { width: 760, height: 720, class: 'overlay' }) as HTMLCanvasElement;
  const previewCanvas = h('canvas', { width: 420, height: 720 }) as HTMLCanvasElement;
  const warnBox = h('div', { class: 'warn-list' });
  stage.append(editCanvas, previewCanvas, warnBox);
  Object.assign(previewCanvas.style, {
    position: 'absolute', right: '12px', top: '12px', width: '280px', height: '480px',
    borderRadius: '12px', border: '1px solid var(--line)',
  });

  const side = h('div', { class: 'panel-side wide' });
  clear(page).append(
    h('div', { class: 'page-head' },
      h('div', {}, h('div', { class: 'page-title' }, '雕镂设计'),
        h('div', { class: 'page-desc' }, '阳刻留线、阴刻挖孔；线细于工艺极限自动报警')),
      h('div', { class: 'spacer' }),
      btn('返回影人库', () => navigate('/library')),
      btn('保存作品', save, true)),
    h('div', { class: 'page-body' }, stage, side));

  let renderer: ShadowRenderer | null = null;
  try {
    renderer = new ShadowRenderer(previewCanvas);
    renderer.resize(420, 720);
  } catch (e) { toast((e as Error).message, 'error'); }

  let depthMm = 0;
  let currentTool: CarveTool = 'yang';
  let yangWidth = 1.2;

  const editorState: EditorState = {
    part: getPart(),
    tool: currentTool,
    yangWidth,
    showWarnings: true,
    onChange: () => { renderWarnings(); schedulePreview(); },
  };
  const editor = new CarveCanvas(editCanvas, editorState);

  function renderWarnings(): void {
    warnBox.replaceChildren();
    const ws: CarveWarning[] = editor.warnings;
    if (ws.length === 0) {
      warnBox.append(h('div', { class: 'warn-item', style: 'border-left-color:var(--ok);color:var(--ok)' }, '纹样工艺校验通过，可下刀'));
      return;
    }
    for (const w of ws.slice(0, 6)) {
      warnBox.append(h('div', { class: 'warn-item ' + w.level }, (w.level === 'error' ? '⛔ ' : '⚠ ') + w.message));
    }
  }

  let previewTimer = 0;
  function schedulePreview(): void {
    clearTimeout(previewTimer);
    previewTimer = window.setTimeout(doPreview, 120);
  }

  function doPreview(): void {
    if (!renderer) return;
    for (const p of work.parts) meshService.invalidate(p.id);
    const entry = buildEntry(renderer, {
      assembled: {
        id: 'preview-' + work.id, name: work.name,
        headId: work.kind === 'head' ? work.id : null,
        bodyId: work.kind === 'head' ? null : work.id,
        partOverrides: {}, createdAt: 0, updatedAt: 0,
      },
      head: work.kind === 'head' ? work : null,
      body: work.kind === 'head' ? null : work,
      depth: depthMm,
    });
    // 自动取景：按当前部件包围盒适配
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    for (const p of work.parts) for (const q of p.outline) {
      minY = Math.min(minY, q.y); maxY = Math.max(maxY, q.y);
      minX = Math.min(minX, q.x); maxX = Math.max(maxX, q.x);
    }
    const spanY = Math.max(40, maxY - minY), spanX = Math.max(40, maxX - minX);
    renderer.camera.pxPerMm = Math.min(380 / spanY, 300 / spanX, 3.2);
    renderer.camera.centerX = 210;
    renderer.camera.centerY = 240 - ((minY + maxY) / 2) * renderer.camera.pxPerMm;
    const t = performance.now() / 1000;
    renderer.render([entry], DEFAULT_LIGHT, DEFAULT_SCREEN, t, flickerValue(DEFAULT_LIGHT, t));
  }

  function buildSide(): void {
    const part = getPart();
    const toolBtn = (tool: CarveTool, label: string) => {
      const b = btn(label, () => {
        currentTool = tool;
        editorState.tool = tool;
        editor.setState({ tool });
        buildSide();
      });
      if (currentTool === tool) b.classList.add('btn-primary');
      return b;
    };

    side.replaceChildren(
      h('div', { class: 'section' },
        h('h3', {}, '部件（' + work.name + '）'),
        h('div', { style: 'display:flex;flex-direction:column;gap:6px;max-height:190px;overflow-y:auto' },
          ...work.parts.map((p) => {
            const item = h('div', { class: 'list-item' + (p.id === partId ? ' sel' : '') },
              h('span', { class: 'grow' }, p.name),
              h('span', { class: 'muted' }, p.carvePaths.length + ' 纹'));
            item.addEventListener('click', () => {
              partId = p.id;
              editorState.part = getPart();
              editor.setState({ part: getPart() });
              editor.revalidate();
              buildSide();
            });
            return item;
          }))),

      h('div', { class: 'section' },
        h('h3', {}, '刻刀工具'),
        h('div', { class: 'btn-row' },
          toolBtn('outline', '外轮廓'), toolBtn('yang', '阳刻'), toolBtn('yin', '阴刻'),
          toolBtn('pivot', '钉眼'), toolBtn('erase', '擦纹样'), toolBtn('pan', '平移')),
        slider('阳刻留线宽度 mm', yangWidth, CRAFT_LIMITS.minYangLine, 4, 0.1,
          (v) => { yangWidth = v; editorState.yangWidth = v; editor.setState({ yangWidth: v }); },
          (v) => v.toFixed(1)),
        h('div', { class: 'hint' },
          `工艺极限：阳刻 ≥${CRAFT_LIMITS.minYangLine}mm · 阴刻内宽 ≥${CRAFT_LIMITS.minYinHole}mm · 距边 ≥${CRAFT_LIMITS.minEdgeMargin}mm · 皮丝 ≥${CRAFT_LIMITS.minWeb}mm。滚轮缩放，手绘闭合纹样。`)),

      h('div', { class: 'section' },
        h('h3', {}, '皮料透光参数'),
        (() => {
          const ci = h('input', { type: 'color', value: linearToHex(part.leather.pigment) }) as HTMLInputElement;
          ci.addEventListener('input', () => { part.leather.pigment = hexToLinear(ci.value); schedulePreview(); });
          return h('label', { class: 'ctrl ctrl-row' }, h('span', { class: 'ctrl-label' }, '颜料色（叠在皮上）'), ci);
        })(),
        slider('皮厚 mm', part.leather.thickness, 0.3, 2, 0.05, (v) => { part.leather.thickness = v; schedulePreview(); }, (v) => v.toFixed(2)),
        slider('颜料浓度', part.leather.pigmentDensity, 0, 2, 0.05, (v) => { part.leather.pigmentDensity = v; schedulePreview(); }, (v) => v.toFixed(2)),
        slider('漫透射（皮内散光）', part.leather.scatter, 0, 1, 0.05, (v) => { part.leather.scatter = v; schedulePreview(); }, (v) => v.toFixed(2))),

      h('div', { class: 'section' },
        h('h3', {}, '离幕虚化测试'),
        slider('离幕距离 mm', depthMm, 0, 120, 1, (v) => { depthMm = v; doPreview(); }, (v) => v + 'mm'),
        h('div', { class: 'hint' }, '贴幕（0mm）轮廓锐利；离幕一寸（约33mm）即明显发虚')),
    );
  }

  async function save(): Promise<void> {
    const errors = work.parts.flatMap((p) =>
      validateCarving(p.outline, p.carvePaths)
        .filter((w) => w.level === 'error')
        .map((w) => `[${p.name}] ${w.message}`));
    if (errors.length > 0 && !confirm('存在 ' + errors.length + ' 处刻不出来的硬伤，仍要保存吗？\n' + errors.slice(0, 3).join('\n'))) return;
    await store.saveFigure(work);
    toast('已保存到 IndexedDB', 'ok');
  }

  buildSide();
  renderWarnings();
  doPreview();
}
