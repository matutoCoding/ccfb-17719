import { store } from '../core/store';
import type { AssembledFigure, FigureTemplate } from '../types';
import { btn, clear, h, toast } from '../ui/dom';
import { drawTemplateThumb } from '../ui/thumb';
import { navigate } from '../ui/router';
import { uid } from '../core/math';
import { LEATHER, ellipse } from '../core/seed';

export async function mountLibraryPage(): Promise<void> {
  const page = document.getElementById('page')!;
  const [figures, assembled] = await Promise.all([store.getFigures(), store.getAssembled()]);

  const head = h('div', { class: 'page-head' },
    h('div', {}, h('div', { class: 'page-title' }, '影人库'),
      h('div', { class: 'page-desc' }, '头茬与身段分开建档，一个头茬可配多身；点卡片进入雕镂 / 装配 / 上色')),
    h('div', { class: 'spacer' }),
    btn('导入作品', () => importJSON()),
    btn('导出全部', () => exportJSON()),
    btn('+ 新建头茬', () => createFigure('head'), true),
    btn('+ 新建身段', () => createFigure('body'), true),
  );

  const tplGrid = h('div', { class: 'grid' });
  const asmGrid = h('div', { class: 'grid' });

  const body = h('div', { style: 'flex:1;overflow-y:auto;display:flex;flex-direction:column;gap:8px' },
    h('div', { style: 'padding:18px 22px 0;font-size:13px;color:var(--accent-2);letter-spacing:1px' },
      `雕镂模板（${figures.length}）`),
    tplGrid,
    h('div', { style: 'padding:8px 22px 0;font-size:13px;color:var(--accent-2);letter-spacing:1px' },
      `装配影人（${assembled.length}）`),
    asmGrid,
  );

  clear(page).append(head, body);

  // ---- 模板卡片 ----
  if (figures.length === 0) tplGrid.append(h('div', { class: 'empty' }, '暂无模板'));
  for (const fig of figures) {
    const canvas = h('canvas', { width: 230, height: 170 }) as HTMLCanvasElement;
    requestAnimationFrame(() => drawTemplateThumb(canvas, fig));
    const card = h('div', { class: 'card' },
      h('div', { class: 'card-thumb' }, canvas),
      h('div', { class: 'card-body' },
        h('div', { style: 'display:flex;gap:8px;align-items:center' },
          h('span', { class: 'card-title' }, fig.name),
          h('span', { class: fig.kind === 'head' ? 'tag' : 'tag jade' },
            fig.kind === 'head' ? '头茬' : fig.kind === 'body' ? '身段' : '整具')),
        h('span', { class: 'card-meta' }, `行当 ${fig.role} · ${fig.parts.length} 个部件 · ${fig.parts.reduce((n, p) => n + p.carvePaths.length, 0)} 处纹样`),
        h('div', { class: 'btn-row' },
          btn('雕镂', () => navigate('/carve/' + fig.id), false),
          btn('装配', () => navigate('/assembly/' + fig.id), false),
          btn('上色', () => navigate('/paint/' + fig.id), false),
          (() => { const b = btn('删除', () => removeTemplate(fig.id)); b.classList.add('btn-danger'); return b; })()),
      ),
    );
    tplGrid.append(card);
  }

  // ---- 装配卡片 ----
  if (assembled.length === 0) asmGrid.append(h('div', { class: 'empty' }, '暂无装配影人，去装配页组合头茬与身段'));
  for (const a of assembled) {
    const head = figures.find((f) => f.id === a.headId);
    const bod = figures.find((f) => f.id === a.bodyId);
    const canvas = h('canvas', { width: 230, height: 170 }) as HTMLCanvasElement;
    requestAnimationFrame(() => {
      const ctx = canvas.getContext('2d')!;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (bod) drawTemplateThumb(canvas, bod);
      if (head) drawTemplateThumb(canvas, head);
    });
    const card = h('div', { class: 'card' },
      h('div', { class: 'card-thumb' }, canvas),
      h('div', { class: 'card-body' },
        h('span', { class: 'card-title' }, a.name),
        h('span', { class: 'card-meta' }, `头：${head?.name ?? '—'} · 身：${bod?.name ?? '—'}`),
        h('div', { class: 'btn-row' },
          btn('编排动作', () => navigate('/stage/' + a.id), true),
          btn('灯影预览', () => navigate('/preview/' + a.id), false),
          btn('删除', () => removeAssembled(a.id), false)),
      ),
    );
    asmGrid.append(card);
  }
}

async function createFigure(kind: 'head' | 'body'): Promise<void> {
  const name = prompt(kind === 'head' ? '新头茬名称：' : '新身段名称：', kind === 'head' ? '新头茬' : '新身段');
  if (!name) return;
  const now = Date.now();
  const fig: FigureTemplate = {
    id: 'tpl-' + uid(), name, kind, role: '自定义',
    parts: [{
      id: 'p-root', name: '主体', outline: ellipse(0, 40, 30, 45, 32),
      carvePaths: [], pivot: { x: 0, y: 0 }, baseAngle: 0, minAngle: -0.5, maxAngle: 0.5,
      leather: LEATHER.warm([0.6, 0.35, 0.15], 0.9, 0.9), paintRegions: [], z: 1,
    }],
    skeleton: [{ partId: 'p-root', parentPartId: null, anchor: { x: 0, y: 0 }, children: [] }],
    rods: [], createdAt: now, updatedAt: now,
  };
  await store.saveFigure(fig);
  toast('已创建，进入雕镂设计', 'ok');
  navigate('/carve/' + fig.id);
}

async function removeTemplate(id: string): Promise<void> {
  if (!confirm('删除该模板？引用它的装配影人也会一并移除。')) return;
  await store.deleteFigure(id);
  toast('已删除', 'ok');
  mountLibraryPage();
}
async function removeAssembled(id: string): Promise<void> {
  if (!confirm('删除该装配影人？')) return;
  await store.deleteAssembled(id);
  mountLibraryPage();
}

async function exportJSON(): Promise<void> {
  const json = await store.exportAll();
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `皮影工坊作品-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast('已导出 JSON', 'ok');
}

async function importJSON(): Promise<void> {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      await store.importAll(await file.text());
      toast('导入成功', 'ok');
      mountLibraryPage();
    } catch {
      toast('导入失败：文件格式不正确', 'error');
    }
  };
  input.click();
}
