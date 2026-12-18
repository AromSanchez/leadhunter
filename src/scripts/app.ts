import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { resolveCategory } from '../lib/catalog';
import { ZONES, buildQuery, runOverpass, type ZoneId } from '../lib/overpass';
import { dedupe, googleMapsUrl, socialLabel, toBusiness } from '../lib/business';
import { verifyAll } from '../lib/verify';
import type { Business, WebState } from '../lib/types';

type WebFilter = 'sin' | 'todos' | 'con';
type View = 'ambos' | 'tabla' | 'mapa';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const CACHE_TTL_MS = 24 * 3600 * 1000;

const STATE_LABEL: Record<WebState, [string, string]> = {
  encontrada: ['Web encontrada', 'ok'],
  sin: ['Sin web', 'warn'],
  inaccesible: ['Web inaccesible', 'bad'],
  pendiente: ['Pendiente de verificación', 'idle'],
};

let items: Business[] = [];
let webFilter: WebFilter = 'sin';
let selectedId: string | null = null;
let runToken = 0;
let context = '';
let verifyNote = '';
let map: L.Map | null = null;
let markers = new Map<string, L.Marker>();
let markerLayer: L.LayerGroup | null = null;

const esc = (s: string) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/* ---------------- Mapa ---------------- */
function initMap() {
  map = L.map('map', { scrollWheelZoom: true }).setView([-8.112, -79.029], 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '© OpenStreetMap contributors',
  }).addTo(map);
  markerLayer = L.layerGroup().addTo(map);
}

function pinIcon(state: WebState, selected: boolean) {
  return L.divIcon({
    className: selected ? 'is-sel' : '',
    html: `<div class="pin ${state}"></div>`,
    iconSize: [16, 16],
    iconAnchor: [8, 8],
    popupAnchor: [0, -10],
  });
}

function updateMap(list: Business[], fit: boolean) {
  if (!map || !markerLayer) return;
  markerLayer.clearLayers();
  markers.clear();
  for (const b of list) {
    const gmap = googleMapsUrl(b.lat, b.lon);
    const m = L.marker([b.lat, b.lon], { icon: pinIcon(b.state, b.id === selectedId) })
      .bindPopup(`<b>${esc(b.name)}</b><br>${esc(b.address || b.category)}<br><a href="${esc(gmap)}" target="_blank" rel="noopener noreferrer">Ver en Google Maps</a>`)
      .on('click', () => select(b.id, { fly: false, scroll: true }))
      .addTo(markerLayer);
    markers.set(b.id, m);
  }
  if (fit && list.length) {
    map.fitBounds(L.latLngBounds(list.map((b) => [b.lat, b.lon] as [number, number])).pad(0.12));
  }
}

/* ---------------- Datos visibles ---------------- */
function visible(): Business[] {
  return items
    .filter((b) => (webFilter === 'sin' ? !b.url : webFilter === 'con' ? !!b.url : true))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

function rowHtml(b: Business): string {
  const [label, cls] = STATE_LABEL[b.state];
  const webNote = (b.webNote || '').trim();
  const web = b.url
    ? `<a href="${esc(b.url)}"${webNote ? ` title="${esc(webNote)}"` : ''} target="_blank" rel="noopener noreferrer">${esc(b.url.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a>${
        b.webSource ? `<div class="soc">Encontrada en: ${esc(b.webSource)}</div>` : ''
      }`
    : `<span class="dim">—</span>${
        webNote
          ? `<div class="soc">${esc(webNote)}</div>`
          : b.webChecked
            ? '<div class="soc">Revisado en OSM, buscadores, dominios y redes</div>'
            : ''
      }`;
  const soc = b.social
    .map((s) => `<div class="soc"><a href="${esc(s)}" target="_blank" rel="noopener noreferrer">${esc(socialLabel(s))}</a></div>`)
    .join('');
  const links = b.sources
    .filter((s, i, arr) => arr.findIndex((o) => o.href === s.href) === i)
    .map((s) => `<a href="${esc(s.href)}" target="_blank" rel="noopener noreferrer">Ver en ${esc(s.name)}</a>`)
    .join('<br>');
  const gmap = googleMapsUrl(b.lat, b.lon);
  return `<tr data-id="${esc(b.id)}" tabindex="0" class="${b.id === selectedId ? 'sel' : ''}">
    <td class="first"><div class="nm">${esc(b.name)}</div><div class="cat">${esc(b.category)}</div></td>
    <td data-label="Dirección">${b.address ? esc(b.address) : '<span class="dim">—</span>'}</td>
    <td data-label="Teléfono">${b.phone ? esc(b.phone) : '<span class="dim">—</span>'}</td>
    <td data-label="Página web">${web}${soc}</td>
    <td data-label="Estado web"><span class="pill ${cls}">${label}</span></td>
    <td data-label="Origen">${links}<div class="mono"><a href="${esc(gmap)}" target="_blank" rel="noopener noreferrer">${b.lat.toFixed(5)}, ${b.lon.toFixed(5)}</a></div></td>
  </tr>`;
}

/* ---------------- Render ---------------- */
let raf = 0;
function scheduleRender() {
  if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(false); });
}

function render(fit: boolean) {
  const list = visible();
  const withUrl = items.filter((b) => b.url).length;
  $('c-sin').textContent = String(items.length - withUrl);
  $('c-con').textContent = String(withUrl);
  $('c-todos').textContent = String(items.length);

  $('rows').innerHTML = list.map(rowHtml).join('');
  const empty = $('empty');
  if (items.length && !list.length) {
    empty.innerHTML = '<strong>Ningún negocio cumple este filtro</strong><span>Cambia el filtro de páginas web para ver los demás.</span>';
    empty.classList.add('show');
  } else if (!items.length) {
    empty.classList.add('show');
  } else {
    empty.classList.remove('show');
  }

  if (items.length) {
    $('summary').innerHTML = `<b>${list.length}</b> de ${items.length} negocios · ${esc(context)}${esc(verifyNote)}`;
  }
  updateMap(list, fit);
}

function select(id: string, opts: { fly: boolean; scroll: boolean }) {
  selectedId = id;
  document.querySelectorAll('#rows tr').forEach((tr) => tr.classList.toggle('sel', (tr as HTMLElement).dataset.id === id));
  markers.forEach((m, mid) => {
    const b = items.find((x) => x.id === mid);
    if (b) m.setIcon(pinIcon(b.state, mid === id));
  });
  const b = items.find((x) => x.id === id);
  if (opts.scroll) document.querySelector(`#rows tr[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  if (b && map && opts.fly) map.flyTo([b.lat, b.lon], Math.max(map.getZoom(), 17), { duration: 0.6 });
  markers.get(id)?.openPopup();
}

/* ---------------- Avisos y carga ---------------- */
function notice(kind: 'err' | 'info' | null, html = '') {
  const n = $('notice');
  if (!kind) { n.hidden = true; n.innerHTML = ''; return; }
  n.hidden = false;
  n.className = `notice ${kind}`;
  n.innerHTML = html;
}

function showSkeleton() {
  $('rows').innerHTML = Array.from({ length: 6 }, () =>
    `<tr class="sk">${'<td><i></i></td>'.repeat(6)}</tr>`).join('');
  $('empty').classList.remove('show');
}

/* ---------------- Caché ---------------- */
function cacheGet(key: string): Business[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const o = JSON.parse(raw);
    return Date.now() - o.t < CACHE_TTL_MS ? (o.d as Business[]) : null;
  } catch { return null; }
}
function cacheSet(key: string, data: unknown) {
  try { localStorage.setItem(key, JSON.stringify({ t: Date.now(), d: data })); } catch { /* sin espacio */ }
}

/* ---------------- Búsqueda ---------------- */
async function onSearch(ev: Event) {
  ev.preventDefault();
  const text = ($('cat') as HTMLInputElement).value.trim();
  if (!text) return;
  const zoneId = ($('zone') as HTMLSelectElement).value as ZoneId;
  const zone = ZONES[zoneId];
  const res = resolveCategory(text);
  const btn = $('go') as HTMLButtonElement;
  const token = ++runToken;
  btn.disabled = true;
  items = []; selectedId = null; verifyNote = '';
  notice(null);
  showSkeleton();
  $('summary').textContent = 'Consultando OpenStreetMap…';
  updateMap([], false);

  const query = buildQuery(res, zone.area);
  const key = `lh2:${zone.area}:${query}`;
  try {
    let raw: Business[] | null = null;
    let fromCache = false;
    if (!($('nocache') as HTMLInputElement).checked) {
      raw = cacheGet(key);
      fromCache = !!raw;
    }
    let unnamed = 0;
    if (!raw) {
      const els = await runOverpass(query, (m) => { if (token === runToken) $('summary').textContent = m; });
      const mapped = els.map((e) => toBusiness(e, res.entry ? res.entry.label : ''));
      raw = mapped.filter((b): b is Business => !!b);
      unnamed = els.length - raw.length;
      cacheSet(key, raw);
    }
    if (token !== runToken) return;
    items = dedupe(raw.map((b) => ({ ...b, sources: b.sources.map((s) => ({ ...s })) })));
    context = `${zone.label}${res.entry ? '' : ' · búsqueda por nombre (menos precisa)'}${fromCache ? ' · desde caché' : ''}`;

    if (!items.length) {
      $('summary').textContent = 'Sin resultados en OpenStreetMap.';
      $('rows').innerHTML = '';
      $('empty').innerHTML = '<strong>Sin resultados</strong><span>No significa que no existan: OpenStreetMap puede no tenerlos mapeados.</span>';
      $('empty').classList.add('show');
      return;
    }
    if (!res.entry) notice('info', `<p>«${esc(text)}» no está en el catálogo de categorías. Se buscó ese texto dentro del nombre de los negocios, así que puede traer resultados ajenos o dejar fuera algunos.</p>`);
    else if (unnamed) notice('info', `<p>${unnamed} elementos sin nombre en OpenStreetMap se omitieron.</p>`);
    render(true);
    if (($('verify') as HTMLInputElement).checked) {
      const ignoreCache = ($('nocache') as HTMLInputElement).checked;
      verifyAll(items, { ignoreCache }, () => token === runToken, (p) => {
        if (token !== runToken) return;
        if (p.phase === 'done') {
          const checked = items.filter((b) => b.webChecked).length;
          verifyNote = ` · ${checked} de ${items.length} negocios verificados`;
        } else if (p.done < p.total) {
          verifyNote = p.phase === 'check'
            ? ` · comprobando webs ${p.done}/${p.total}`
            : ` · buscando web en otras fuentes ${p.done}/${p.total}`;
        } else if (p.phase === 'search') {
          verifyNote = ' · terminando búsqueda…';
        }
        scheduleRender();
      });
    }
  } catch (e) {
    if (token !== runToken) return;
    const msg = (e as Error).message || 'Error inesperado.';
    $('rows').innerHTML = '';
    $('summary').textContent = 'La búsqueda no se pudo completar.';
    $('empty').classList.add('show');
    $('empty').innerHTML = '<strong>Sin datos</strong><span>Revisa el aviso de arriba.</span>';
    const tip = msg.includes('no pudo conectar')
      ? '<p>Si los tres servidores fallan igual, el navegador está bloqueando la conexión: prueba sin VPN ni bloqueador de anuncios, o abre https://overpass-api.de/api/status para ver si tu red llega.</p>'
      : '<p>Espera un minuto y vuelve a pulsar Buscar.</p>';
    notice('err', `<p><b>${esc(msg)}</b></p>${tip}`);
  } finally {
    if (token === runToken) btn.disabled = false;
  }
}

/* ---------------- Eventos ---------------- */
function setWebFilter(f: WebFilter) {
  webFilter = f;
  document.querySelectorAll<HTMLButtonElement>('#webf button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === f)));
  if (items.length) render(true);
}
function setView(v: View) {
  $('views').querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v)));
  document.querySelector<HTMLElement>('.results')!.dataset.view = v;
  setTimeout(() => map?.invalidateSize(), 60);
}

initMap();
document.querySelector<HTMLElement>('.results')!.dataset.view = 'ambos';
$('f').addEventListener('submit', onSearch);
$('webf').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (b?.dataset.f) setWebFilter(b.dataset.f as WebFilter);
});
$('views').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (b?.dataset.v) setView(b.dataset.v as View);
});
$('chips').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b?.dataset.cat) return;
  ($('cat') as HTMLInputElement).value = b.dataset.cat;
  ($('f') as HTMLFormElement).requestSubmit();
});
$('rows').addEventListener('click', (e) => {
  if ((e.target as HTMLElement).closest('a')) return;
  const tr = (e.target as HTMLElement).closest('tr');
  if (tr?.dataset.id) select(tr.dataset.id, { fly: true, scroll: false });
});
$('rows').addEventListener('keydown', (e) => {
  const tr = (e.target as HTMLElement).closest('tr');
  if ((e as KeyboardEvent).key === 'Enter' && tr?.dataset.id) select(tr.dataset.id, { fly: true, scroll: false });
});
$('empty').classList.add('show');
