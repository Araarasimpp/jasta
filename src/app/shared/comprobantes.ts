import { SupabaseClient } from '@supabase/supabase-js';
import { prepararFoto } from './fotos';
import { urlImagen } from './formato';
import { subirArchivo, verPrivados } from './archivos';

/** Los comprobantes van a la carpeta privada "comprobantes" de R2 y se guardan así en pedidos.evidencias */
const PREFIJO = 'sb://comprobantes/';

/** Sube la foto del comprobante a la carpeta de quien la sube y devuelve 'sb://comprobantes/…' */
export async function subirComprobante(sb: SupabaseClient, archivo: Blob): Promise<string> {
  const { data } = await sb.auth.getUser();
  const uid = data.user?.id;
  if (!uid) throw new Error('Tu sesión se cerró, vuelve a entrar');
  const blob = await prepararFoto(archivo, 1600);
  const ruta = `${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  return subirArchivo(sb, { bucket: 'comprobantes', ruta, blob, tipo: 'image/jpeg' });
}

/**
 * Direcciones para ver los comprobantes: los privados (en R2) con un enlace
 * firmado de 1 hora; los viejos (de WordPress) con su dirección pública.
 */
export async function urlsComprobantes(sb: SupabaseClient, rutas: string[]): Promise<string[]> {
  let firmadas = new Map<string, string>();
  try {
    firmadas = await verPrivados(sb, rutas.filter((r) => r.startsWith(PREFIJO)));
  } catch {
    /* sin enlace: la foto se muestra vacía */
  }
  return rutas.map((r) => (r.startsWith(PREFIJO) ? firmadas.get(r) ?? '' : urlImagen(r) ?? ''));
}

/** Transferencia o mixto: el comprobante es obligatorio */
export function pideComprobante(tipo: string | null | undefined): boolean {
  return tipo === 'transferencia' || tipo === 'mixto';
}
