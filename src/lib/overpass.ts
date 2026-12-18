import type { Resolved } from './catalog';
import type { OverpassElement } from './types';

/** Ids de área de Overpass = 3600000000 + id de la relación de OpenStreetMap. */
export const ZONES = {
  provincia: { label: 'Provincia de Trujillo', hint: '11 distritos', area: 3601967977 }, // relación 1967977
  distrito: { label: 'Distrito de Trujillo', hint: 'solo el centro', area: 3601968056 }, // relación 1968056
} as const;

export type ZoneId = keyof typeof ZONES;

export const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export function buildQuery(res: Resolved, areaId: number): string {
  let body = '';
  if (res.entry) {
    for (const t of res.entry.tags) {
      const [k, v] = t.split('=');
      body += `nwr["${k}"="${v}"](area.a);`;
    }
  } else {
    const term = res.term.replace(/[^a-z0-9 ]/g, '').trim();
    body += `nwr["name"~"${term}",i](area.a);`;
  }
  return `[out:json][timeout:40];area(${areaId})->.a;(${body});out center tags;`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runOverpass(
  query: string,
  onStatus: (msg: string) => void,
): Promise<OverpassElement[]> {
  const errs: Record<string, string> = {};
  for (let round = 0; round < 2; round++) {
    for (const ep of ENDPOINTS) {
      const host = new URL(ep).host;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 50_000);
      try {
        onStatus(`Consultando OpenStreetMap (${host})…`);
        const r = await fetch(ep, {
          method: 'POST',
          signal: ctl.signal,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'data=' + encodeURIComponent(query),
        });
        if (!r.ok) {
          let body = '';
          try {
            body = (await r.text()).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
          } catch {
            /* sin cuerpo */
          }
          errs[host] = `HTTP ${r.status}${body ? ' – ' + body : ''}`;
          continue;
        }
        const j = await r.json();
        if (j.remark && /error|timed out|out of memory/i.test(j.remark)) {
          errs[host] = j.remark;
          continue;
        }
        return (j.elements ?? []) as OverpassElement[];
      } catch (e) {
        errs[host] =
          (e as Error)?.name === 'AbortError'
            ? 'tiempo de espera agotado'
            : 'el navegador no pudo conectar (red, bloqueador de anuncios, VPN o servidor caído)';
      } finally {
        clearTimeout(timer);
      }
    }
    if (round === 0) {
      onStatus('Servidores ocupados, reintentando en unos segundos…');
      await sleep(4000);
    }
  }
  const detail = Object.entries(errs)
    .map(([h, m]) => `${h}: ${m}`)
    .join(' | ');
  throw new Error('Overpass no respondió. ' + detail);
}
