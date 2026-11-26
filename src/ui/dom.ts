// 极简 DOM 构建助手，避免引入框架
export type ElChild = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number | boolean | EventListener | undefined> = {},
  ...children: ElChild[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, val] of Object.entries(attrs)) {
    if (val === undefined || val === null || val === false) continue;
    if (k.startsWith('on') && typeof val === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), val as EventListener);
    } else if (k === 'class') {
      el.className = String(val);
    } else if (k === 'html') {
      el.innerHTML = String(val);
    } else {
      el.setAttribute(k, String(val));
    }
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el: HTMLElement): HTMLElement {
  el.replaceChildren();
  return el;
}

export function mount(el: HTMLElement, parent: HTMLElement): HTMLElement {
  parent.replaceChildren(el);
  return el;
}

export function slider(label: string, value: number, min: number, max: number, step: number,
  onInput: (v: number) => void, fmt?: (v: number) => string): HTMLElement {
  const val = h('span', { class: 'ctrl-val' }, fmt ? fmt(value) : String(value));
  const input = h('input', { type: 'range', min, max, step, value }) as HTMLInputElement;
  input.addEventListener('input', () => {
    const v = parseFloat(input.value);
    val.textContent = fmt ? fmt(v) : String(v);
    onInput(v);
  });
  return h('label', { class: 'ctrl' }, h('span', { class: 'ctrl-label' }, label), input, val);
}

export function colorInput(label: string, hex: string, onInput: (hex: string) => void): HTMLElement {
  const input = h('input', { type: 'color', value: hex }) as HTMLInputElement;
  input.addEventListener('input', () => onInput(input.value));
  return h('label', { class: 'ctrl ctrl-row' }, h('span', { class: 'ctrl-label' }, label), input);
}

export function numberInput(label: string, value: number, onInput: (v: number) => void, step = 1): HTMLElement {
  const input = h('input', { type: 'number', value, step }) as HTMLInputElement;
  input.addEventListener('input', () => onInput(parseFloat(input.value)));
  return h('label', { class: 'ctrl ctrl-row' }, h('span', { class: 'ctrl-label' }, label), input);
}

export function btn(label: string, onClick: () => void, primary = false): HTMLButtonElement {
  return h('button', { class: primary ? 'btn btn-primary' : 'btn', onClick }, label);
}

export function select(label: string, options: { value: string; text: string }[], value: string,
  onChange: (v: string) => void): HTMLElement {
  const sel = h('select', { class: 'select' },
    ...options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.text))) as HTMLSelectElement;
  sel.addEventListener('change', () => onChange(sel.value));
  return h('label', { class: 'ctrl ctrl-row' }, h('span', { class: 'ctrl-label' }, label), sel);
}

export function toast(msg: string, kind: 'info' | 'error' | 'ok' = 'info'): void {
  const root = document.getElementById('toast-root')!;
  const t = h('div', { class: `toast toast-${kind}` }, msg);
  root.append(t);
  setTimeout(() => { t.classList.add('toast-out'); setTimeout(() => t.remove(), 300); }, 2600);
}

/** sRGB 0~1 线性分量 → hex */
export function linearToHex(c: { r: number; g: number; b: number }): string {
  const f = (x: number) => {
    const s = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, s)) * 255).toString(16).padStart(2, '0');
  };
  return `#${f(c.r)}${f(c.g)}${f(c.b)}`;
}
export function hexToLinear(hex: string): { r: number; g: number; b: number } {
  const n = parseInt(hex.slice(1), 16);
  const srgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const lin = srgb.map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return { r: lin[0], g: lin[1], b: lin[2] };
}
