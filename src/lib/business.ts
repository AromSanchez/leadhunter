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

/** Devuelve una URL http(s) válida o cadena vacía. No inventa dominios. */
export function cleanUrl(raw: string | undefined): string {
  if (!raw) return '';
  let u = String(raw).trim().split(/[;\s]/)[0];
  if (!u) return '';
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(u)) u = 'https://' + u;
  try {
    const p = new URL(u);
    const ok = (p.protocol === 'http:' || p.protocol === 'https:') && p.hostname.includes('.');
    return ok ? p.href : '';
  } catch {
    return '';
  }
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
  const social = [t['contact:facebook'] || t.facebook, t['contact:instagram'] || t.instagram]
    .filter((s): s is string => !!s)
    .map((s) => s.trim())
    .filter((s) => /^https?:\/\//i.test(s));

  return {
    id: `${e.type}/${e.id}`,
    name,
    category: categoryLabel || t.amenity || t.shop || t.tourism || t.leisure || t.healthcare || '',
    address,
    phone: t.phone || t['contact:phone'] || t['contact:mobile'] || '',
    url: cleanUrl(t.website || t['contact:website'] || t.url),
    social,
    lat,
    lon,
    sources: [{ name: 'OpenStreetMap', href: `https://www.openstreetmap.org/${e.type}/${e.id}` }],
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
    for (const s of it.social) if (!dup.social.includes(s)) dup.social.push(s);
    dup.sources.push(...it.sources);
  }
  for (const it of out) it.state = it.url ? 'pendiente' : 'sin';
  return out;
}
