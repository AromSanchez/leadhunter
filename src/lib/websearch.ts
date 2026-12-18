import { norm } from './catalog';
import { cleanUrl, socialPlatform } from './business';
import type { Business } from './types';

/* =========================================================================
 * Búsqueda de la página web real de un negocio en varias fuentes:
 *  - etiquetas de OpenStreetMap (se resuelven en business.ts / verify.ts)
 *  - buscador web (Startpage → Bing → Yahoo, a través de r.jina.ai)
 *  - dominios probables comprobados por DNS (dns.google)
 *  - perfiles sociales encontrados (Facebook, Instagram, TikTok…)
 * Todas las APIs usadas permiten CORS desde el navegador.
 * ========================================================================= */

export interface PageMeta {
  ok: boolean;
  title: string;
  description: string;
  finalUrl: string;
  parked: boolean;
  /** `cardyb` = metadatos reales de la página; `none` = no se pudo consultar. */
  via: 'cardyb' | 'none';
}

export interface Discovery {
  url: string;
  source: string;
  social: string[];
  note: string;
  /** `true` si la búsqueda externa se completó (aunque no haya web). */
  checked: boolean;
}

const LEGAL = /\b(s a c|s a|e i r l|s r l|sac|eirl|srl|sa|cia|ltda|sociedad anonima)\b/g;
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'en', 'a', 'al', 'the', 'and', 'of', 'for', 'con', 'por', 'para']);
const GENERIC = new Set([
  'veterinaria', 'veterinarias', 'veterinario', 'veterinarios',
  'clinica', 'clinicas', 'dental', 'dentales', 'odontologia', 'odontologico',
  'restaurante', 'restaurantes', 'polleria', 'pollos', 'cevicheria', 'chifa', 'cafe', 'cafeteria', 'cafeterias',
  'ferreteria', 'ferreterias', 'gimnasio', 'gimnasios', 'fitness',
  'salon', 'salones', 'belleza', 'peluqueria', 'barberia', 'estetica', 'spa',
  'hotel', 'hoteles', 'hostal', 'hostales', 'hospedaje', 'alojamiento',
  'taller', 'talleres', 'mecanico', 'mecanicos', 'automotriz', 'automotores',
  'farmacia', 'farmacias', 'botica', 'boticas', 'panaderia', 'panaderias', 'pasteleria', 'pastelerias',
  'centro', 'medico', 'medicos', 'hospital', 'consultorio', 'consultorios',
  'servicio', 'servicios', 'negocio', 'empresa', 'tienda', 'local', 'grupo', 'corporacion', 'inversiones',
]);

/** Palabras significativas del nombre (sin artículos, preposiciones ni formas societarias). */
export function nameTokens(name: string): string[] {
  return norm(name)
    .replace(LEGAL, ' ')
    .split(' ')
    .filter((t) => t.length >= 2 && !STOP.has(t));
}

const LOCATION_RE = /\b(trujillo|la libertad|peru|huanchaco|moche|victor larco|el porvenir|florencia de mora|la esperanza|villa el salvador|salaverry|laredo)\b/;

function hasLocation(text: string, b: Business): boolean {
  const n = norm(text);
  if (LOCATION_RE.test(n)) return true;
  const street = norm(b.address)
    .split(' ')
    .find((w) => w.length >= 4 && !GENERIC.has(w) && !STOP.has(w));
  return !!street && n.includes(street);
}

interface NameScore {
  tokens: string[];
  matched: number;
  ratio: number;
  phrase: boolean;
  hostMatch: boolean;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function scoreName(name: string, text: string, url: string): NameScore {
  const tokens = nameTokens(name);
  const textNorm = norm(text);
  const words = new Set(textNorm.split(' ').filter(Boolean));
  const host = hostOf(url).replace(/[^a-z0-9]/g, '');
  let matched = 0;
  let hostMatched = 0;
  for (const t of tokens) {
    const inHost = host.includes(t);
    if (inHost) hostMatched++;
    if (words.has(t) || inHost) matched++;
  }
  const phrase = tokens.length > 0 && textNorm.replace(/\s+/g, ' ').includes(tokens.join(' '));
  return { tokens, matched, ratio: tokens.length ? matched / tokens.length : 0, phrase, hostMatch: tokens.length > 0 && hostMatched === tokens.length };
}

/* ---------------- Metadatos y estado real de una URL ---------------- */

const PARKED_RE = /\b(domain (is )?for sale|buy this domain|this domain (name )?(is|may be) for sale|domain is parked|parked (domain|free)|domain parking|se vende (este )?dominio|dominio en venta|dominio aparcado|expired domain|domain expired|domain has expired|afternic|hugedomains|undeveloped\.com|sedo\.com)\b/i;

export function isParked(text: string): boolean {
  return PARKED_RE.test(text) || /\b(domain|dominio)\b.*\b(for sale|en venta|aparcado|parked)\b/i.test(text);
}

function timedSignal(parent: AbortSignal | undefined, ms: number): AbortSignal {
  const own = AbortSignal.timeout(ms);
  return parent ? AbortSignal.any([parent, own]) : own;
}

/** Consulta título/descripción reales de la URL (API de tarjetas de Bluesky, con CORS). */
export async function fetchMeta(url: string, parent?: AbortSignal, timeoutMs = 12000): Promise<PageMeta> {
  const none: PageMeta = { ok: false, title: '', description: '', finalUrl: '', parked: false, via: 'none' };
  try {
    const r = await fetch('https://cardyb.bsky.app/v1/extract?url=' + encodeURIComponent(url), {
      signal: timedSignal(parent, timeoutMs),
    });
    if (!r.ok) return none;
    const j = (await r.json()) as { error?: string; url?: string; title?: string; description?: string; likely_type?: string };
    if (j.error) return none;
    const title = String(j.title ?? '');
    const description = String(j.description ?? '');
    if (!title && !description) return none;
    return {
      ok: true,
      title,
      description,
      finalUrl: String(j.url ?? ''),
      parked: isParked(`${title} ${description}`),
      via: 'cardyb',
    };
  } catch {
    return none;
  }
}

/** Comprueba si la URL responde algo (aunque no se pueda leer la respuesta por CORS). */
export async function probeUrl(url: string, parent?: AbortSignal, timeoutMs = 8000): Promise<boolean> {
  try {
    await fetch(url, { mode: 'no-cors', cache: 'no-store', signal: timedSignal(parent, timeoutMs) });
    return true;
  } catch {
    return false;
  }
}

/* ---------------- Búsqueda en buscadores vía lector con CORS ---------------- */

interface SerpResult {
  title: string;
  url: string;
  snippet: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function jinaRead(target: string, signal: AbortSignal, timeoutMs = 28000): Promise<string> {
  const clean = target.replace(/^https?:\/\//, '');
  const r = await fetch('https://r.jina.ai/http://' + clean, { signal: timedSignal(signal, timeoutMs) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

const BLOCKED_RE = /captcha|unusual traffic|verify(ing)? (you are|that you are)|not a robot|are you a robot|checking your browser|too many requests|access denied|challenge/i;

function decodeBingUrl(raw: string): string {
  try {
    const u = new URL(raw.replace(/&amp;/g, '&'));
    if (!/(^|\.)bing\.com$/i.test(u.hostname) || !u.pathname.startsWith('/ck/')) return raw;
    const b = u.searchParams.get('u') ?? '';
    if (!b.startsWith('a1')) return '';
    const b64 = b.slice(2).replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(pad), (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

function decodeYahooUrl(raw: string): string {
  try {
    const u = new URL(raw.replace(/&amp;/g, '&'));
    if (!/(^|\.)yahoo\.com$/i.test(u.hostname)) return raw;
    const m = u.pathname.match(/\/RU=([^/]+)\//);
    if (!m) return '';
    return decodeURIComponent(m[1]);
  } catch {
    return '';
  }
}

function decodeResultUrl(raw: string): string {
  let u = raw.replace(/&amp;/g, '&');
  if (/(^|\.)bing\.com$/i.test(hostOf(u))) u = decodeBingUrl(u);
  else if (/(^|\.)yahoo\.com$/i.test(hostOf(u))) u = decodeYahooUrl(u);
  u = cleanUrl(u);
  if (!u) return '';
  const h = hostOf(u).toLowerCase();
  // Enlaces internos o de publicidad de los buscadores.
  if (/(^|\.)(startpage\.com|bing\.com|yahoo\.com|r\.search\.yahoo\.com|google\.[a-z.]+|duckduckgo\.com|yandex\.[a-z.]+|r\.jina\.ai)$/.test(h)) return '';
  return u;
}

function stripMd(s: string): string {
  return s
    .replace(/\*\*?/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Extrae resultados (título, URL, fragmento) del markdown que devuelve el lector. */
function parseSerp(markdown: string): SerpResult[] {
  let text = markdown;
  const start = text.search(/Web results|Search Results|resultados/i);
  if (start > 0) {
    // En Startpage/Bing el bloque útil empieza en "Web results"; si no hay suficientes resultados se usa todo.
    const tail = text.slice(start);
    if (/^#{2,3}\s+\[/m.test(tail)) text = tail;
  }
  const lines = text.split(/\r?\n/);
  const out: SerpResult[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^#{2,3}\s+\[(.+?)\]\((https?:\/\/[^\s)]+)\)\s*$/);
    if (!m) continue;
    const url = decodeResultUrl(m[2]);
    const title = stripMd(m[1]);
    if (!url || !title) continue;
    const snippetParts: string[] = [];
    for (let j = i + 1; j < lines.length && j < i + 9; j++) {
      const l = lines[j].trim();
      if (!l) {
        if (snippetParts.length) break;
        continue;
      }
      if (/^#{2,3}\s+\[/.test(l) || /^\[(Visit in Anonymous View|Read more|Leer más)/i.test(l)) break;
      if (/^\[!\[/.test(l) || /^\[.*\]\(https?:/.test(l) && l.length < 120 && !l.startsWith('[' + title.slice(0, 3))) continue;
      snippetParts.push(stripMd(l));
      if (snippetParts.join(' ').length > 320) break;
    }
    const key = url.replace(/[?#].*$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, url, snippet: snippetParts.join(' ').slice(0, 400) });
    if (out.length >= 16) break;
  }
  return out;
}

const PROVIDERS: { name: string; build: (q: string) => string }[] = [
  { name: 'Startpage (Google)', build: (q) => `https://www.startpage.com/sp/search?query=${encodeURIComponent(q)}` },
  { name: 'Bing', build: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=es&cc=pe` },
  { name: 'Yahoo', build: (q) => `https://search.yahoo.com/search?p=${encodeURIComponent(q)}` },
];

async function searchEngines(query: string, signal: AbortSignal): Promise<{ provider: string; results: SerpResult[]; worked: boolean }> {
  for (const p of PROVIDERS) {
    if (signal.aborted) return { provider: '', results: [], worked: false };
    try {
      const text = await jinaRead(p.build(query), signal);
      if (BLOCKED_RE.test(text) && !/^#{2,3}\s+\[/m.test(text)) continue;
      const results = parseSerp(text);
      if (results.length) return { provider: p.name, results, worked: true };
    } catch {
      /* se prueba el siguiente buscador */
    }
  }
  return { provider: '', results: [], worked: false };
}

/* ---------------- Dominios probables (DNS sobre HTTPS) ---------------- */

export async function domainResolves(domain: string, parent?: AbortSignal): Promise<boolean> {
  try {
    const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=A`, {
      signal: timedSignal(parent, 6000),
    });
    if (!r.ok) return false;
    const j = (await r.json()) as { Status?: number; Answer?: { type: number; data: string }[] };
    return j.Status === 0 && Array.isArray(j.Answer) && j.Answer.some((a) => a.type === 1 || a.type === 5);
  } catch {
    return false;
  }
}

function domainGuesses(b: Business): string[] {
  const tokens = nameTokens(b.name);
  if (!tokens.length) return [];
  const brand = tokens.filter((t) => !GENERIC.has(t));
  const bases: string[] = [];
  const addBase = (s: string) => {
    const x = s.replace(/[^a-z0-9]/g, '');
    if (x.length >= 4 && x.length <= 36 && !bases.includes(x)) bases.push(x);
  };
  const full = tokens.join('');
  addBase(full);
  addBase(full + 'trujillo');
  if (brand.length) {
    const br = brand.join('');
    addBase(br);
    addBase(br + 'trujillo');
    addBase(br + 'peru');
    if (brand.length > 1) addBase(brand[0] + brand[brand.length - 1]);
  }
  const tlds = ['com', 'pe', 'com.pe', 'net'];
  const out: string[] = [];
  for (const base of bases) {
    for (const tld of tlds) {
      const d = `${base}.${tld}`;
      if (!out.includes(d) && out.length < 12) out.push(d);
    }
  }
  return out;
}

/* ---------------- Perfiles sociales y directorios ---------------- */

const SOCIAL_HOST_RE = /(^|\.)(facebook\.com|fb\.com|fb\.me|instagram\.com|tiktok\.com|youtube\.com|youtu\.be|linkedin\.com|twitter\.com|x\.com)$/i;

const DIRECTORY_RE = /(^|\.)(waze\.com|google\.[a-z.]+|bing\.com|yahoo\.com|startpage\.com|duckduckgo\.com|yandex\.[a-z.]+|tripadvisor\.[a-z.]+|yelp\.[a-z.]+|foursquare\.com|booking\.com|airbnb\.[a-z.]+|expedia\.[a-z.]+|despegar\.[a-z.]+|uber\.com|rappi\.com|pedidosya\.[a-z.]+|glovoapp\.com|paginasamarillas\.[a-z.]+|infobel\.com|cylex\.[a-z.]+|tuugo\.[a-z.]+|hotfrog\.[a-z.]+|misterwhat\.[a-z.]+|empresite\.[a-z.]+|einforma\.[a-z.]+|axesor\.es|infoisinfo\.[a-z.]+|universidadperu\.com|lollymap\.com|setmore\.com|doctoralia\.[a-z.]+|doctolib\.[a-z.]+|openstreetmap\.org|apple\.com|here\.com|nicelocal\.[a-z.]+|yellow\.place|top-rated\.online|cybo\.com|minube\.com|triposo\.com|wanderlog\.com|guia\.[a-z.]+|directorio\.[a-z.]+|amarillas\.[a-z.]+|paginas\.net|infoisinfo\.com|restaurantguru\.[a-z.]+|sluurpy\.[a-z.]+|menupages\.[a-z.]+|pedir\.com|rappi\.com\.pe|ubber\.com|deperu\.com|peru\.com|amarillasperu\.net|paginasamarillas\.com\.pe|limeo\.pe|restaurantguru\.com|carta\.menu|menupromos\.com)$/i;

function isDirectoryHost(url: string): boolean {
  const h = hostOf(url).toLowerCase();
  return DIRECTORY_RE.test(h) || /\b(directorio|amarillas|guia|turismo|opiniones|reviews?)\b/.test(h);
}

const SOCIAL_RESERVED: Record<string, string[]> = {
  Facebook: ['posts', 'videos', 'watch', 'groups', 'events', 'marketplace', 'photo', 'photos', 'permalink.php', 'story.php', 'share', 'reel', 'reels', 'login', 'help', 'policies', 'privacy', 'ads', 'business', 'gaming', 'fundraisers', 'hashtag', 'search', 'settings', 'messages', 'notifications', 'bookmarks', 'feed', 'home.php', 'login.php', 'sharer', 'dialog', 'plugins', 'notes'],
  Instagram: ['reel', 'reels', 'p', 'tv', 'explore', 'stories', 'accounts', 'direct', 'about'],
  LinkedIn: ['feed', 'posts', 'jobs', 'login', 'help', 'pulse'],
  'X / Twitter': ['intent', 'share', 'home', 'search', 'i', 'hashtag', 'login', 'signup', 'settings'],
};

/** Solo perfiles (no publicaciones, reels, videos ni enlaces sueltos). */
function isSocialProfile(url: string): boolean {
  const p = socialPlatform(url);
  if (!p) return false;
  let seg: string[];
  try {
    seg = new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    return false;
  }
  if (!seg.length) return false;
  const first = seg[0].toLowerCase();
  const reserved = SOCIAL_RESERVED[p.name] ?? [];
  switch (p.name) {
    case 'Facebook':
      if (first === 'p' || first === 'pages') return seg.length >= 2 && !['posts', 'videos', 'photos', 'reviews', 'about', 'mentions'].includes((seg[1] || '').toLowerCase());
      return seg.length === 1 && !reserved.includes(first) && !reserved.includes(seg[0]);
    case 'Instagram':
      return seg.length === 1 && !reserved.includes(first);
    case 'TikTok':
      return seg.length === 1 && seg[0].startsWith('@') && seg[0].length > 1;
    case 'YouTube':
      return (seg[0].startsWith('@') && seg[0].length > 1) || (['channel', 'c', 'user'].includes(first) && seg.length >= 2);
    case 'LinkedIn':
      return ['company', 'in', 'school'].includes(first) && seg.length >= 2;
    case 'X / Twitter':
      return seg.length === 1 && !reserved.includes(first) && !['status', 'statuses', 'lists'].includes(first);
  }
  return false;
}

function addSocial(list: string[], url: string, limit = 4): void {
  if (!isSocialProfile(url)) return;
  let canon = url;
  try {
    const u = new URL(url);
    u.search = '';
    u.hash = '';
    u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    canon = u.toString().replace(/\/$/, '');
  } catch {
    return;
  }
  const p = socialPlatform(canon);
  if (!p || list.includes(canon)) return;
  if (list.filter((s) => socialPlatform(s)?.name === p.name).length >= 2) return;
  if (list.length >= limit) return;
  list.push(canon);
}

/* ---------------- Descubrimiento completo ---------------- */

/** ¿Los metadatos de la página confirman que es el negocio? */
function metaConfirms(b: Business, meta: PageMeta, url: string, strict: boolean): boolean {
  const tokens = nameTokens(b.name);
  if (!tokens.length) return false;
  const text = `${meta.title} ${meta.description}`;
  const s = scoreName(b.name, text, url);
  const loc = hasLocation(`${text} ${url}`, b);
  if (tokens.length === 1) {
    const tok = tokens[0];
    return s.matched === 1 && (s.hostMatch || loc || (s.phrase && tok.length >= 4));
  }
  const min = strict ? Math.max(2, Math.ceil(tokens.length * 0.6)) : 1;
  if (s.matched < min || s.ratio < 0.5) return false;
  if (strict) {
    // Dominio adivinado: debe coincidir el nombre completo o al menos 2 palabras + ubicación.
    return s.matched === tokens.length || (s.matched >= 2 && loc);
  }
  return s.matched === tokens.length || loc || s.hostMatch;
}

function serpConfirms(b: Business, r: SerpResult): boolean {
  const tokens = nameTokens(b.name);
  if (!tokens.length) return false;
  const s = scoreName(b.name, `${r.title} ${r.snippet} ${r.url}`, r.url);
  const loc = hasLocation(`${r.title} ${r.snippet} ${r.url}`, b);
  if (tokens.length === 1) {
    const tok = tokens[0];
    return s.matched === 1 && (s.hostMatch || (loc && tok.length >= 4));
  }
  if (s.matched < 2 || s.ratio < 0.6) return false;
  return s.matched === tokens.length || loc || s.phrase || s.hostMatch;
}

export async function discoverWebsite(b: Business, isCurrent: () => boolean): Promise<Discovery> {
  const ctl = new AbortController();
  // Si la búsqueda del usuario cambia, se abortan las peticiones en curso.
  const watcher = setInterval(() => {
    if (!isCurrent()) ctl.abort();
  }, 250);
  try {
    return await discoverWebsiteCore(b, isCurrent, ctl.signal);
  } finally {
    clearInterval(watcher);
  }
}

async function discoverWebsiteCore(b: Business, isCurrent: () => boolean, signal: AbortSignal): Promise<Discovery> {
  const social: string[] = [...b.social];
  const notes: string[] = [];

  const query = `"${b.name}" Trujillo`;
  const pageCache = new Map<string, string | null>();
  const readPage = async (url: string): Promise<string | null> => {
    const key = url.replace(/[?#].*$/, '').replace(/\/$/, '');
    if (pageCache.has(key)) return pageCache.get(key)!;
    let text: string | null = null;
    try {
      const t = await jinaRead(url, signal, 20000);
      // Si el lector devolvió un captcha o una página vacía, no se puede concluir nada.
      text = t.length >= 120 && !BLOCKED_RE.test(t.slice(0, 4000)) ? t : null;
    } catch {
      text = null;
    }
    pageCache.set(key, text);
    return text;
  };

  /** Confirma que la página corresponde a un negocio de Trujillo (no a otro del mismo nombre). */
  const confirmPresence = async (url: string, meta: PageMeta): Promise<'yes' | 'no' | 'unknown'> => {
    if (hasLocation(`${meta.title} ${meta.description}`, b)) return 'yes';
    const text = await readPage(url);
    if (text == null) return 'unknown';
    if (hasLocation(text, b)) return 'yes';
    const digits = b.phone.replace(/\D/g, '');
    if (digits.length >= 6 && text.replace(/\D/g, '').includes(digits.slice(-6))) return 'yes';
    const street = norm(b.address)
      .split(' ')
      .filter((w) => w.length >= 4 && !STOP.has(w) && !GENERIC.has(w) && !/^(trujillo|peru|libertad|avenida|jiron|calle|pasaje|urbanizacion|urb)$/.test(w));
    if (street.length && street.every((t) => norm(text).includes(t))) return 'yes';
    return 'no';
  };

  const [searchRes, guessed] = await Promise.all([
    searchEngines(query, signal).catch(() => ({ provider: '', results: [] as SerpResult[], worked: false })),
    (async () => {
      const domains = domainGuesses(b);
      const resolved: string[] = [];
      for (let i = 0; i < domains.length; i += 4) {
        if (!isCurrent()) return [];
        const batch = domains.slice(i, i + 4);
        const flags = await Promise.all(batch.map((d) => domainResolves(d, signal)));
        batch.forEach((d, k) => {
          if (flags[k]) resolved.push(d);
        });
      }
      return resolved;
    })().catch(() => [] as string[]),
  ]);
  if (!isCurrent()) return { url: b.url, source: '', social, note: '', checked: false };

  /* 1) Resultados del buscador: perfiles sociales y candidatos a web propia. */
  const webCandidates: { url: string; provider: string; strong: boolean; score: NameScore }[] = [];
  for (const r of searchRes.results) {
    const host = hostOf(r.url).toLowerCase();
    if (SOCIAL_HOST_RE.test(host)) {
      // Un perfil social con el nombre del negocio se guarda como red social, no como web.
      if (serpConfirms(b, r) || (r.title && scoreName(b.name, `${r.title} ${r.url}`, r.url).ratio >= 0.6 && hasLocation(`${r.title} ${r.snippet}`, b))) {
        addSocial(social, r.url);
      }
      continue;
    }
    if (isDirectoryHost(r.url)) continue;
    if (!serpConfirms(b, r)) continue;
    const s = scoreName(b.name, `${r.title} ${r.snippet}`, r.url);
    const strong = s.matched === nameTokens(b.name).length || s.hostMatch || s.phrase;
    webCandidates.push({ url: r.url, provider: searchRes.provider, strong, score: s });
  }
  webCandidates.sort((a, z) => Number(z.strong) - Number(a.strong) || z.score.ratio - a.score.ratio);

  const tryUrl = async (url: string, strictMeta: boolean, hostStrong: boolean): Promise<PageMeta | null> => {
    if (!isCurrent()) return null;
    const meta = await fetchMeta(url, signal);
    if (!meta.ok || meta.parked) return null;
    if (metaConfirms(b, meta, url, strictMeta)) return meta;
    // Metadatos pobres ("Inicio", sin descripción) pero el dominio contiene todo el nombre.
    if (hostStrong && !strictMeta) return meta;
    return null;
  };

  /* 2) Verificar candidatos de búsqueda. */
  const seen = new Set<string>();
  for (const c of webCandidates.slice(0, 4)) {
    const canon = c.url.replace(/[?#].*$/, '').replace(/\/$/, '');
    if (seen.has(canon)) continue;
    seen.add(canon);
    const meta = await tryUrl(c.url, false, c.score.hostMatch);
    if (meta) {
      // Un dominio propio suele llevar el nombre del negocio en el host. Si no,
      // solo se acepta una página corta con el nombre completo y la ubicación
      // (evita directorios como deperu.com/comercios/... que listan el negocio).
      const brandTokens = nameTokens(b.name).filter((t) => !GENERIC.has(t) && t.length >= 4);
      const hostCompact = hostOf(c.url).toLowerCase().replace(/[^a-z0-9]/g, '');
      let segs = 0;
      try {
        segs = new URL(c.url).pathname.split('/').filter(Boolean).length;
      } catch {
        /* URL ya validada */
      }
      const hostHasBrand = brandTokens.some((t) => hostCompact.includes(t));
      const clean = cleanUrl(meta.finalUrl) || c.url;
      const presence = await confirmPresence(clean, meta);
      if (presence === 'no') continue;
      const confirmed = metaConfirms(b, meta, c.url, false);
      const shortOwnPage = presence === 'yes' && metaConfirms(b, meta, c.url, true) && confirmed && segs <= 2;
      if (!hostHasBrand && !shortOwnPage) continue;
      return {
        url: clean,
        source: `Buscador web (${c.provider})`,
        social,
        note: meta.title ? `Título: ${meta.title}` : '',
        checked: true,
      };
    }
  }

  /* 3) Verificar dominios probables que sí existen en DNS. */
  for (const domain of guessed.slice(0, 6)) {
    const url = 'https://' + domain + '/';
    const meta = await fetchMeta(url, signal);
    if (!meta.ok || meta.parked) continue;
    if (!metaConfirms(b, meta, url, true)) continue;
    const clean = cleanUrl(meta.finalUrl) || url;
    // Debe confirmarse desde el contenido que el negocio está en Trujillo
    // (evita aceptar otro negocio homónimo en otra ciudad o país).
    const presence = await confirmPresence(clean, meta);
    if (presence !== 'yes') continue;
    return {
      url: clean,
      source: `Dominio propio (${domain})`,
      social,
      note: meta.title ? `Título: ${meta.title}` : '',
      checked: true,
    };
  }

  /* 4) Sin web propia: se devuelven solo los perfiles sociales encontrados. */
  const socialNames = [...new Set(social.map((s) => socialPlatform(s)?.name).filter(Boolean))];
  const onlySocial = social.length > b.social.length;
  if (onlySocial && socialNames.length) notes.push(`Solo ${socialNames.join(', ')} (sin web propia)`);
  if (!searchRes.worked) notes.push('El buscador externo no respondió; se revisó OSM y dominios probables');
  return {
    url: '',
    source: '',
    social,
    note: notes.join(' · '),
    checked: searchRes.worked,
  };
}
