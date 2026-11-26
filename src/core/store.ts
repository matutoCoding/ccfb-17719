import type { AssembledFigure, FigureTemplate, Performance } from '../types';
import { uid } from './math';

const DB_NAME = 'shadow-puppet-studio';
const DB_VERSION = 1;
const STORE = 'kv';

type Listener = () => void;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  if (!dbPromise) dbPromise = openDB();
  return dbPromise;
}

async function kvGet<T>(key: string, fallback: T): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? fallback);
    req.onerror = () => reject(req.error);
  });
}

async function kvPut(key: string, value: unknown): Promise<void> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const KEYS = { figures: 'figures', assembled: 'assembled', performances: 'performances', seeded: 'seeded-v3' };

class StudioStore {
  private listeners = new Set<Listener>();

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() { this.listeners.forEach((l) => l()); }

  async getFigures(): Promise<FigureTemplate[]> { return kvGet(KEYS.figures, []); }
  async getAssembled(): Promise<AssembledFigure[]> { return kvGet(KEYS.assembled, []); }
  async getPerformances(): Promise<Performance[]> { return kvGet(KEYS.performances, []); }

  async saveFigure(fig: FigureTemplate): Promise<void> {
    const all = await this.getFigures();
    const idx = all.findIndex((f) => f.id === fig.id);
    fig.updatedAt = Date.now();
    if (idx >= 0) all[idx] = fig; else all.push(fig);
    await kvPut(KEYS.figures, all);
    this.emit();
  }
  async deleteFigure(id: string): Promise<void> {
    const all = await this.getFigures();
    await kvPut(KEYS.figures, all.filter((f) => f.id !== id));
    const asm = await this.getAssembled();
    await kvPut(KEYS.assembled, asm.filter((a) => a.headId !== id && a.bodyId !== id));
    this.emit();
  }

  async saveAssembled(fig: AssembledFigure): Promise<void> {
    const all = await this.getAssembled();
    const idx = all.findIndex((f) => f.id === fig.id);
    fig.updatedAt = Date.now();
    if (idx >= 0) all[idx] = fig; else all.push(fig);
    await kvPut(KEYS.assembled, all);
    this.emit();
  }
  async deleteAssembled(id: string): Promise<void> {
    const all = await this.getAssembled();
    await kvPut(KEYS.assembled, all.filter((f) => f.id !== id));
    this.emit();
  }

  async savePerformance(p: Performance): Promise<void> {
    const all = await this.getPerformances();
    const idx = all.findIndex((x) => x.id === p.id);
    p.updatedAt = Date.now();
    if (idx >= 0) all[idx] = p; else all.push(p);
    await kvPut(KEYS.performances, all);
    this.emit();
  }
  async deletePerformance(id: string): Promise<void> {
    const all = await this.getPerformances();
    await kvPut(KEYS.performances, all.filter((p) => p.id !== id));
    this.emit();
  }

  /** 首次启动写入内置样例（生角、旦角、马） */
  async ensureSeeded(factory: () => { figures: FigureTemplate[]; assembled: AssembledFigure[] }): Promise<boolean> {
    const done = await kvGet<boolean>(KEYS.seeded, false);
    if (done) return false;
    const seed = factory();
    await kvPut(KEYS.figures, seed.figures);
    await kvPut(KEYS.assembled, seed.assembled);
    await kvPut(KEYS.seeded, true);
    this.emit();
    return true;
  }

  async exportAll(): Promise<string> {
    const [figures, assembled, performances] = await Promise.all([this.getFigures(), this.getAssembled(), this.getPerformances()]);
    return JSON.stringify({ figures, assembled, performances, exportedAt: Date.now() }, null, 2);
  }
  async importAll(json: string): Promise<void> {
    const data = JSON.parse(json);
    if (Array.isArray(data.figures)) await kvPut(KEYS.figures, data.figures);
    if (Array.isArray(data.assembled)) await kvPut(KEYS.assembled, data.assembled);
    if (Array.isArray(data.performances)) await kvPut(KEYS.performances, data.performances);
    this.emit();
  }
}

export const store = new StudioStore();
export { uid };
