import { rutaDe, urlPublica } from './archivos';

const COP = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const NUM = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });

export function pesos(v: number | null | undefined): string {
  return COP.format(Number(v ?? 0)).replace(/\s/g, ' ');
}

export function numero(v: number | null | undefined): string {
  return NUM.format(Number(v ?? 0));
}

/**
 * Rutas de WordPress ("2026/07/foto.jpg", copiadas al bucket wp con la misma ruta)
 * o URLs completas → URL que se puede mostrar
 */
export function urlImagen(ruta: string | null | undefined): string | null {
  if (!ruta) return null;
  if (/^https?:\/\//.test(ruta)) return ruta;
  return urlPublica('wp', ruta.replace(/^\/+/, ''));
}

/**
 * Miniatura (máx. 360 px, unos 25 KB) de una foto de productos, para listas y tarjetas.
 * Si alguna no existe todavía, la app vuelve sola a la foto original (ver AppComponent).
 */
export function urlMini(ruta: string | null | undefined): string | null {
  const u = urlImagen(ruta);
  const r = u ? rutaDe(u, 'wp') : null;
  if (!u || r === null || r.startsWith('mini/')) return u;
  return urlPublica('wp', 'mini/' + r);
}

/** La foto original de una miniatura (o null si no es una miniatura) */
export function sinMini(url: string): string | null {
  const r = rutaDe(url, 'wp');
  return r?.startsWith('mini/') ? url.replace('/wp/mini/', '/wp/') : null;
}

/** Mensaje legible a partir de un error de Supabase */
export function mensajeError(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e);
  return m.replace(/^.*?ERROR:\s*/, '');
}
