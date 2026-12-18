import { norm } from './catalog';
import type { Business, OverpassElement } from './types';

export const DEDUPE_METERS = 75;

export function normName(s: string): string {
  return norm(s)
    .replace(/\b(s a c|s a|e i r l|s r l|sac|eirl|srl|el|la|los|las|de|del)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function haversine(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Enlace para abrir el negocio en Google Maps. */
export function googleMapsUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;
}

/** Devuelve una URL http(s) válida o cadena vacía. No inventa dominios. */
export function cleanUrl(raw: string | undefined): string {
  if (!raw) return '';
  let u = String(raw).trim().split(/[;\s]/)[0];
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) {
    // Dominios escritos sin esquema (ej. "negocio.pe" o "www.negocio.pe").
    if (!/^[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(u) && !/^www\./i.test(u)) return '';
    u = 'https://' + u;
  }
  try {
    const p = new URL(u);
    const ok = (p.protocol === 'http:' || p.protocol === 'https:') && p.hostname.includes('.');
    return ok ? p.href : '';
  } catch {
    return '';
  }
}

/* ---------------- Redes sociales ---------------- */
const SOCIAL_PLATFORMS: { name: string; re: RegExp; base: string }[] = [
  { name: 'Facebook', re: /(^|\.)(facebook\.com|fb\.com|fb\.me)$/, base: 'https://www.facebook.com/' },
  { name: 'Instagram', re: /(^|\.)instagram\.com$/, base: 'https://www.instagram.com/' },
  { name: 'TikTok', re: /(^|\.)tiktok\.com$/, base: 'https://www.tiktok.com/@' },
  { name: 'YouTube', re: /(^|\.)(youtube\.com|youtu\.be)$/, base: 'https://www.youtube.com/@' },
  { name: 'LinkedIn', re: /(^|\.)linkedin\.com$/, base: 'https://www.linkedin.com/' },
  { name: 'X / Twitter', re: /(^|\.)(twitter\.com|x\.com)$/, base: 'https://x.com/' },
];

export function socialPlatform(url: string): { name: string; handle: string } | null {
  try {
    const u = new URL(url);
    for (const p of SOCIAL_PLATFORMS) if (p.re.test(u.hostname.replace(/^www\./, ''))) return { name: p.name, handle: u.pathname.replace(/^\/+/, '').split('/')[0] || '' };
  } catch {
    /* URL inválida */
  }
  return null;
}

export function socialLabel(url: string): string {
  return socialPlatform(url)?.name ?? 'Red social';
}

/** Convierte un valor de etiqueta OSM (URL o usuario) en URL de red social, o '' si no se reconoce. */
export function normalizeSocial(raw: string | undefined, kindHint = ''): string {
  if (!raw) return '';
  const val = String(raw).trim().split(/[;\s]/)[0];
  if (!val) return '';
  const withScheme = /^https?:\/\//i.test(val);

  // Si ya es una URL (o un dominio con ruta) se valida directamente.
  if (withScheme || /^([\w-]+\.)+[a-z]{2,}\//i.test(val) || /^(www\.)?(facebook|fb|instagram|tiktok|youtube|linkedin|twitter|x)\.(com|me)\b/i.test(val)) {
    const url = withScheme ? val : 'https://' + val.replace(/^\/+/, '');
    const platform = socialPlatform(url);
    return platform ? cleanUrl(url) || url : '';
  }

  // Si solo es un usuario/@usuario, se arma con la red indicada por la etiqueta.
  const handle = val.replace(/^@/, '').replace(/^\/+/, '');
  if (!handle || !/^[\w.\-]+$/.test(handle)) return '';
  const hint = kindHint.toLowerCase();
  if (hint.includes('facebook') || hint === 'fb') return `https://www.facebook.com/${handle}`;
  if (hint.includes('instagram')) return `https://www.instagram.com/${handle}`;
  if (hint.includes('tiktok')) return `https://www.tiktok.com/@${handle}`;
  if (hint.includes('youtube')) return `https://www.youtube.com/@${handle}`;
  if (hint.includes('twitter') || hint === 'x') return `https://x.com/${handle}`;
  return '';
}

/** Todas las URLs sociales presentes en las etiquetas OSM del negocio. */
function socialFromTags(t: Record<string, string>): string[] {
  const out: string[] = [];
  const add = (u: string) => {
    if (u && !out.includes(u)) out.push(u);
  };
  for (const [k, v] of Object.entries(t)) {
    if (!/facebook|instagram|tiktok|youtube|linkedin|twitter|(^|:)x(:|$)/i.test(k)) continue;
    if (/^name|^description/i.test(k)) continue;
    for (const part of String(v).split(';')) add(normalizeSocial(part, k));
  }
  return out;
}

/** Elige la mejor URL de página web entre las etiquetas OSM (website tiene prioridad). */
function websiteFromTags(t: Record<string, string>): string {
  const keys = Object.keys(t)
    .filter((k) => /^(website|url|web|contact:website|contact:url|contact:webpage|brand:website|operator:website|website:.*|contact:website:.*)$/i.test(k))
    .sort((a, b) => {
      const rank = (k: string) => (/^website(:|$)/i.test(k) ? 0 : /^contact:website/i.test(k) ? 1 : /^(url|web)$/i.test(k) ? 2 : 3);
      return rank(a) - rank(b);
    });
  for (const k of keys) {
    const u = cleanUrl(t[k]);
    if (u) return u;
  }
  return '';
}

export function toBusiness(e: OverpassElement, categoryLabel: string): Business | null {
  const t = e.tags ?? {};
  const name = t.name || t['name:es'] || '';
  const lat = e.lat ?? e.center?.lat;
  const lon = e.lon ?? e.center?.lon;
  if (!name || lat == null || lon == null) return null;

  const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ');
  const address = [street, t['addr:suburb'] || t['addr:neighbourhood'] || t['addr:district'], t['addr:city']]
    .filter(Boolean)
    .join(', ');

  return {
    id: `${e.type}/${e.id}`,
    name,
    category: categoryLabel || t.amenity || t.shop || t.tourism || t.leisure || t.healthcare || '',
    address,
    phone: t.phone || t['contact:phone'] || t['contact:mobile'] || '',
    url: websiteFromTags(t),
    social: socialFromTags(t),
    lat,
    lon,
    sources: [{ name: 'Google Maps', href: googleMapsUrl(lat, lon) }],
    state: 'sin',
    key: normName(name),
  };
}

/** Une registros del mismo negocio (mismo nombre normalizado a menos de 75 m). */
export function dedupe(list: Business[]): Business[] {
  const out: Business[] = [];
  for (const it of list) {
    const dup = out.find((o) => o.key === it.key && haversine(o, it) < DEDUPE_METERS);
    if (!dup) {
      out.push(it);
      continue;
    }
    if (!dup.address && it.address) dup.address = it.address;
    if (!dup.phone && it.phone) dup.phone = it.phone;
    if (!dup.url && it.url) dup.url = it.url;
    if (!dup.webSource && it.webSource) dup.webSource = it.webSource;
    for (const s of it.social) if (!dup.social.includes(s)) dup.social.push(s);
    for (const s of it.sources) if (!dup.sources.some((o) => o.href === s.href)) dup.sources.push(s);
  }
  for (const it of out) it.state = it.url ? 'pendiente' : 'sin';
  return out;
}
