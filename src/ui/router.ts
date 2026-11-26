export type RouteHandler = (params: string[]) => void;

interface Route {
  hash: string;
  title: string;
  handler: RouteHandler;
}

const routes: Route[] = [];
let notFound: RouteHandler = () => {};

export function registerRoute(hash: string, title: string, handler: RouteHandler): void {
  routes.push({ hash, title, handler });
}

export function navigate(hash: string): void {
  if (location.hash === '#' + hash) {
    dispatch();
  } else {
    location.hash = hash;
  }
}

function dispatch(): void {
  const raw = (location.hash || '#/library').slice(1);
  const parts = raw.split('/').filter(Boolean);
  const head = '/' + (parts[0] ?? 'library');
  const route = routes.find((r) => r.hash === head);
  if (route) {
    route.handler(parts.slice(1));
  } else {
    notFound(parts);
  }
  document.querySelectorAll('#nav a').forEach((a) => {
    a.classList.toggle('nav-active', a.getAttribute('href') === '#' + head);
  });
}

export function startRouter(navEl: HTMLElement, items: { hash: string; label: string; icon: string }[]): void {
  navEl.replaceChildren(...items.map((it) => {
    const a = document.createElement('a');
    a.href = '#' + it.hash;
    a.innerHTML = `<span class="nav-icon">${it.icon}</span><span>${it.label}</span>`;
    return a;
  }));
  window.addEventListener('hashchange', dispatch);
  if (!location.hash) location.hash = '/library';
  dispatch();
}

export function setNotFound(fn: RouteHandler): void { notFound = fn; }
