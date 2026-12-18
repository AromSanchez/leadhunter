# LeadHunter Trujillo

Buscador personal de negocios reales en Trujillo, La Libertad, Perú. Astro + Tailwind CSS + Leaflet.
Consulta OpenStreetMap (Overpass API) directamente desde el navegador. No hay base de datos ni datos de ejemplo.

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
- `src/lib/business.ts`: normaliza los datos y une duplicados (mismo nombre a menos de 75 m).
- `src/lib/verify.ts`: comprueba desde el navegador si las URL registradas responden.
- `src/scripts/app.ts`: interfaz, tabla y mapa.

## Estados de página web

| Estado | Significado |
| --- | --- |
| Web encontrada | OSM trae una URL y respondió. |
| Sin web registrada | OSM no trae URL. No prueba que el negocio no tenga web. |
| Web inaccesible | Hay URL, pero no respondió en dos intentos. |
| Pendiente de verificación | Hay URL y aún no se comprueba. |

## Límites y licencia

- Overpass pública: una consulta a la vez, con caché de 24 h en el navegador. No la uses en ráfagas.
- Los datos son © OpenStreetMap contributors, licencia ODbL. La atribución está en el pie y en el mapa.
- La cobertura depende de lo que hayan mapeado los voluntarios en OSM. Una categoría con pocos resultados no significa que haya pocos negocios.
