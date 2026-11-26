import './styles.css';
import { startRouter, navigate } from './ui/router';
import { store } from './core/store';
import { buildSeedFigures } from './core/seed';
import { toast } from './ui/dom';
import { mountLibraryPage } from './pages/library';
import { mountCarvePage } from './pages/carve';
import { mountAssemblyPage } from './pages/assembly';
import { mountPaintPage } from './pages/paint';
import { mountStagePage } from './pages/stage';
import { mountPreviewPage } from './pages/preview';

async function boot(): Promise<void> {
  try {
    await store.ensureSeeded(buildSeedFigures);
  } catch (e) {
    console.error(e);
    toast('IndexedDB 初始化失败，作品将无法保存', 'error');
  }

  startRouter(document.getElementById('nav')!, [
    { hash: '/library', label: '影人库', icon: '库' },
    { hash: '/carve', label: '雕镂设计', icon: '镂' },
    { hash: '/assembly', label: '关节装配', icon: '节' },
    { hash: '/paint', label: '上色', icon: '彩' },
    { hash: '/stage', label: '演出编排', icon: '戏' },
    { hash: '/preview', label: '灯影预览', icon: '灯' },
  ]);

  window.addEventListener('hashchange', () => {
    if (!location.hash || location.hash === '#/') navigate('/library');
  });
}

const routes: Record<string, (p: string[]) => void> = {
  '/library': mountLibraryPage,
  '/carve': mountCarvePage,
  '/assembly': mountAssemblyPage,
  '/paint': mountPaintPage,
  '/stage': mountStagePage,
  '/preview': mountPreviewPage,
};

// 路由在 boot 内注册（保证种子数据先就绪）
import { registerRoute } from './ui/router';
for (const [hash, fn] of Object.entries(routes)) registerRoute(hash, hash, fn);

void boot();
