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
}

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}
