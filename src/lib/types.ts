export type WebState = 'encontrada' | 'sin' | 'inaccesible' | 'pendiente';

export interface SourceRef {
  name: string;
  href: string;
}

export interface Business {
  id: string;
  name: string;
  category: string;
  address: string;
  phone: string;
  url: string;
  social: string[];
  lat: number;
  lon: number;
  sources: SourceRef[];
  state: WebState;
  key: string;
  /** Dónde se encontró (o se comprobó) la página web: OSM, buscador, DNS, etc. */
  webSource?: string;
  /** `true` cuando ya se buscó en todas las fuentes disponibles. */
  webChecked?: boolean;
  /** Aclaración corta sobre la comprobación (p. ej. solo redes sociales). */
  webNote?: string;
}

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}
