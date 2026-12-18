# LeadHunter Trujillo

Buscador personal de negocios reales en Trujillo, La Libertad, Perú. Astro + Tailwind CSS + Leaflet.
Consulta OpenStreetMap (Overpass API) directamente desde el navegador. No hay base de datos ni datos de ejemplo.
Los enlaces de cada negocio abren Google Maps; la verificación de webs busca en OSM, buscadores, DNS y redes sociales.

## Ejecutar

Requiere Node.js 20 o superior.

```bash
npm install
npm run dev
```

Abre http://localhost:4321 y pulsa una categoría o escribe la tuya.

Para generar la versión estática: `npm run build` (queda en `dist/`) y `npm run preview` para verla.
Debe servirse por http(s), no abrirse con doble clic en `dist/index.html`.

## Cómo funciona

- `src/lib/catalog.ts`: traduce el texto escrito (veterinarias, ferreterías…) a etiquetas de OpenStreetMap. Agrega tus categorías aquí.
- `src/lib/overpass.ts`: zonas, consulta y llamada a Overpass con reintentos y tres servidores. Un solo lugar para añadir distritos (id de área = 3600000000 + id de la relación de OSM).
- `src/lib/business.ts`: normaliza los datos, extrae webs/redes sociales de todas las etiquetas OSM, genera enlaces a Google Maps y une duplicados (mismo nombre a menos de 75 m).
- `src/lib/websearch.ts`: busca la web real del negocio en buscadores (Startpage/Bing/Yahoo a través de `r.jina.ai`), prueba dominios probables por DNS (`dns.google`) y confirma con metadatos/contenido que la página corresponde a un negocio de Trujillo; también recoge perfiles sociales.
- `src/lib/verify.ts`: comprueba las URL de OSM, busca las que faltan y guarda el resultado en caché 7 días.
- `src/scripts/app.ts`: interfaz, tabla y mapa.

## Estados de página web

| Estado | Significado |
| --- | --- |
| Web encontrada | Se encontró una URL (en OSM, buscador o dominio propio), responde y corresponde al negocio. |
| Sin web | Se revisó OSM, buscadores, dominios probables y redes: no se halló página propia. Puede quedar fuera una web privada o no indexada. |
| Web inaccesible | Hay URL, pero no respondió en dos intentos (o el dominio está aparcado/en venta). |
| Pendiente de verificación | Hay URL y aún no se comprueba. |

## Límites y licencia

- Overpass pública: una consulta a la vez, con caché de 24 h en el navegador. No la uses en ráfagas.
- La búsqueda externa usa servicios públicos sin clave (lector `r.jina.ai`, tarjetas de Bluesky y DNS de Google): puede tardar, limitarse o fallar puntualmente. Los resultados se guardan 7 días en `localStorage`.
- Los datos son © OpenStreetMap contributors, licencia ODbL. La atribución está en el pie y en el mapa (las teselas del mapa son de OSM; los enlaces de negocio van a Google Maps).
- La cobertura depende de lo que hayan mapeado los voluntarios en OSM. Una categoría con pocos resultados no significa que haya pocos negocios.
