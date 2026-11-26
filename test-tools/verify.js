const { chromium } = require('playwright-core');

const BASE = 'http://127.0.0.1:5260/';
const OUT = 'C:/Users/Administrator/Downloads/puppet-shots';
const fs = require('fs');
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message + '\n' + (e.stack || '')));

  const routes = [
    ['#/library', '01-library'],
    ['#/carve', '02-carve'],
    ['#/assembly', '03-assembly'],
    ['#/paint', '04-paint'],
    ['#/stage', '05-stage'],
    ['#/preview', '06-preview'],
  ];
  for (const [hash, name] of routes) {
    await page.goto(BASE + hash);
    await page.waitForTimeout(1600);
    await page.screenshot({ path: `${OUT}/${name}.png` });
    console.log('shot', name);
  }

  // 预览页 FPS 采样（软渲染只验证管线跑通，不代表真机性能）
  await page.goto(BASE + '#/preview');
  await page.waitForTimeout(3500);
  const fps = await page.evaluate(() => {
    const el = document.querySelector('.fps-badge');
    return el ? el.textContent : 'no badge';
  });
  console.log('FPS_BADGE=' + fps);

  // 独立 WebGL 能力探测（不复用页面已占用的上下文）
  const glInfo = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return 'no-webgl2';
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
  });
  console.log('GL_RENDERER=' + glInfo);

  console.log('ERRORS_BEGIN');
  console.log(errors.length ? errors.join('\n---\n') : 'none');
  console.log('ERRORS_END');
  await browser.close();
})();
