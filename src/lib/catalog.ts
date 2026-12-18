export interface CatalogEntry {
  id: string;
  label: string;
  /** Se prueba contra el texto normalizado (minúsculas, sin tildes). */
  re: RegExp;
  /** Etiquetas de OpenStreetMap, formato clave=valor. */
  tags: string[];
  quick?: boolean;
}

// El orden importa: "clínica dental" debe resolverse antes que "clínica".
export const CATALOG: CatalogEntry[] = [
  { id: 'vet', label: 'Veterinarias', re: /veterinari|petshop|pet shop|mascota/, tags: ['amenity=veterinary'], quick: true },
  { id: 'dental', label: 'Clínicas dentales', re: /dental|dentist|odontolog/, tags: ['amenity=dentist', 'healthcare=dentist'], quick: true },
  { id: 'rest', label: 'Restaurantes', re: /restaur|polleri|cevicher|chifa/, tags: ['amenity=restaurant'], quick: true },
  { id: 'ferr', label: 'Ferreterías', re: /ferreter|materiales de construccion/, tags: ['shop=hardware', 'shop=doityourself'], quick: true },
  { id: 'gym', label: 'Gimnasios', re: /gimnasi|gym|fitness/, tags: ['leisure=fitness_centre'], quick: true },
  { id: 'belleza', label: 'Salones de belleza', re: /belleza|peluquer|barber|salon|estetica|\bspa\b/, tags: ['shop=hairdresser', 'shop=beauty'], quick: true },
  { id: 'hotel', label: 'Hoteles', re: /hotel|hostal|hospedaj|alojamiento/, tags: ['tourism=hotel', 'tourism=hostel', 'tourism=guest_house'], quick: true },
  { id: 'taller', label: 'Talleres mecánicos', re: /taller|mecanic|automotri/, tags: ['shop=car_repair'], quick: true },
  { id: 'farmacia', label: 'Farmacias', re: /farmaci|botica/, tags: ['amenity=pharmacy'] },
  { id: 'panaderia', label: 'Panaderías', re: /panaderi|pasteleri/, tags: ['shop=bakery'] },
  { id: 'cafe', label: 'Cafeterías', re: /cafe/, tags: ['amenity=cafe'] },
  { id: 'clinica', label: 'Clínicas y centros médicos', re: /clinica|centro medico|consultorio/, tags: ['amenity=clinic', 'amenity=doctors', 'amenity=hospital'] },
];

export function norm(s: string): string {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface Resolved {
  entry: CatalogEntry | null;
  /** Texto normalizado, usado cuando no hay coincidencia en el catálogo. */
  term: string;
}

export function resolveCategory(text: string): Resolved {
  const term = norm(text);
  const entry = CATALOG.find((c) => c.re.test(term)) ?? null;
  return { entry, term };
}
