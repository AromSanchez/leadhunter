import type { Business, WebState } from './types';
import { discoverWebsite, fetchMeta, probeUrl } from './websearch';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const CACHE_TTL_MS = 7 * 24 * 3600 * 1000;
const CACHE_PREFIX = 'lh3:web:';

export interface VerifyProgress {
  phase: 'check' | 'search' | 'done';
  done: number;
  total: number;
}

interface CachedWeb {
  url: string;
  state: WebState;
  webSource?: string;
  webChecked?: boolean;
  webNote?: string;
  social: string[];
}

function cacheKey(b: Business): string {
  return `${CACHE_PREFIX}${b.id}:${b.key}:${b.lat.toFixed(4)}:${b.lon.toFixed(4)}`;
}

function cacheGet(key: string): CachedWeb | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const o = JSON.parse(raw) as { t: number; d: CachedWeb };
    if (Date.now() - o.t > CACHE_TTL_MS || !o.d) return null;
    return o.d;
  } catch {
    return null;
  }
}

function cacheSet(key: string, b: Business): void {
  try {
    const d: CachedWeb = {
      url: b.url,
      state: b.state,
      webSource: b.webSource,
      webChecked: b.webChecked,
      webNote: b.webNote,
      social: b.social,
    };
    localStorage.setItem(key, JSON.stringify({ t: Date.now(), d }));
  } catch {
    /* sin espacio o almacenamiento bloqueado */
  }
}

function applyCache(b: Business, c: CachedWeb): void {
  b.url = c.url || '';
  b.state = c.state || (b.url ? 'pendiente' : 'sin');
  b.webSource = c.webSource;
  b.webChecked = c.webChecked;
  b.webNote = c.webNote;
  if (Array.isArray(c.social)) for (const s of c.social) if (!b.social.includes(s)) b.social.push(s);
}

/** Comprueba una URL que ya venía en OpenStreetMap. */
async function verifyExisting(b: Business, isCurrent: () => boolean): Promise<void> {
  const url = b.url;
  const meta = await fetchMeta(url);
  if (!isCurrent()) return;

  if (meta.ok) {
    if (meta.parked) {
      // El dominio está aparcado o en venta: no es una web real del negocio.
      b.url = '';
      b.state = 'sin';
      b.webSource = '';
      b.webChecked = true;
      b.webNote = 'La URL de OpenStreetMap ya no es un sitio real (dominio aparcado o en venta)';
      return;
    }
    b.state = 'encontrada';
    b.webSource = 'OpenStreetMap';
    b.webChecked = true;
    b.webNote = meta.title ? `Título: ${meta.title}` : '';
    return;
  }

  // Sin metadatos: se comprueba si al menos responde algo en dos intentos.
  let ok = await probeUrl(url);
  if (!ok && isCurrent()) {
    await sleep(1800);
    ok = await probeUrl(url);
  }
  if (!isCurrent()) return;

  b.webSource = 'OpenStreetMap';
  b.webChecked = true;
  if (ok) {
    b.state = 'encontrada';
    b.webNote = 'La web respondió (sin metadatos legibles)';
  } else {
    b.state = 'inaccesible';
    b.webNote = 'No respondió en dos intentos';
  }
}

/** Busca web propia y perfiles sociales en buscadores, DNS y etiquetas. */
async function searchMissing(b: Business, isCurrent: () => boolean): Promise<void> {
  const res = await discoverWebsite(b, isCurrent);
  if (!isCurrent()) return;
  for (const s of res.social) if (!b.social.includes(s)) b.social.push(s);
  b.url = res.url;
  b.state = res.url ? 'encontrada' : 'sin';
  b.webSource = res.source;
  b.webChecked = res.checked;
  b.webNote = res.note;
}

async function runPool<T>(queue: T[], concurrency: number, isCurrent: () => boolean, fn: (x: T) => Promise<void>): Promise<void> {
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    while (queue.length && isCurrent()) {
      const x = queue.shift()!;
      await fn(x);
    }
  });
  await Promise.all(workers);
}

export async function verifyAll(
  items: Business[],
  opts: { ignoreCache: boolean },
  isCurrent: () => boolean,
  onProgress: (p: VerifyProgress) => void,
): Promise<void> {
  const pendingCheck: Business[] = [];
  const pendingSearch: Business[] = [];

  for (const b of items) {
    if (!opts.ignoreCache) {
      const c = cacheGet(cacheKey(b));
      if (c) {
        applyCache(b, c);
        continue;
      }
    }
    if (b.url) pendingCheck.push(b);
    else pendingSearch.push(b);
  }

  /* 1) Webs que ya venían en OpenStreetMap (u otras etiquetas). */
  const checkTotal = pendingCheck.length;
  if (checkTotal) {
    onProgress({ phase: 'check', done: 0, total: checkTotal });
    let done = 0;
    await runPool(pendingCheck, 4, isCurrent, async (b) => {
      await verifyExisting(b, isCurrent);
      if (!isCurrent()) return;
      cacheSet(cacheKey(b), b);
      done++;
      onProgress({ phase: 'check', done, total: checkTotal });
    });
  }

  /* 2) Negocios sin URL: búsqueda en varias fuentes. */
  if (!isCurrent()) return;
  const searchTotal = pendingSearch.length;
  if (searchTotal) {
    onProgress({ phase: 'search', done: 0, total: searchTotal });
    let done = 0;
    await runPool(pendingSearch, 2, isCurrent, async (b) => {
      await searchMissing(b, isCurrent);
      if (!isCurrent()) return;
      cacheSet(cacheKey(b), b);
      done++;
      onProgress({ phase: 'search', done, total: searchTotal });
      await sleep(350); // suaviza el ritmo contra el lector web
    });
  }

  if (isCurrent()) onProgress({ phase: 'done', done: 0, total: 0 });
}
