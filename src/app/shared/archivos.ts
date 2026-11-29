import { SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';

/**
 * Todos los archivos de la app están en Cloudflare R2 (nada en Supabase Storage).
 * La función r2-subir revisa permisos y devuelve direcciones firmadas; el navegador
 * sube (y, los privados, descarga) directo de R2.
 *
 *  · Públicos (`environment.archivosUrl`): fotos de productos (wp), videos y fotos de perfil.
 *    Se guardan en la base con su dirección pública.
 *  · Privados: comprobantes y adjuntos del chat. Se guardan en la base como
 *    'sb://comprobantes/<ruta>' y 'sb://chat/<ruta>', y se ven con un enlace de 1 hora.
 */
export type BucketPublico = 'wp' | 'videos' | 'avatars';
export type BucketPrivado = 'comprobantes' | 'chat';
export type Bucket = BucketPublico | BucketPrivado;

const R2 = environment.archivosUrl.replace(/\/?$/, '/');
// Direcciones viejas de Supabase Storage (por si queda alguna guardada en un navegador)
const SUPABASE = `${environment.supabaseUrl}/storage/v1/object/public/`;
const PRIVADOS = new Set<Bucket>(['comprobantes', 'chat']);
const CACHE_PUBLICO = 'public, max-age=31536000, immutable';
const CACHE_PRIVADO = 'private, max-age=31536000, immutable';

export interface PorSubir {
  bucket: Bucket;
  ruta: string;
  blob: Blob;
  tipo: string;
}

/** Dirección pública de un archivo ya subido */
export function urlPublica(bucket: BucketPublico, ruta: string): string {
  return R2 + `${bucket}/${ruta}`;
}

/** Cómo queda guardado en la base: la dirección pública, o 'sb://<bucket>/<ruta>' si es privado */
function referencia(bucket: Bucket, ruta: string): string {
  return PRIVADOS.has(bucket) ? `sb://${bucket}/${ruta}` : urlPublica(bucket as BucketPublico, ruta);
}

/** Ruta dentro del bucket a partir de su dirección pública (de R2 o de Supabase) */
export function rutaDe(url: string, bucket: BucketPublico): string | null {
  for (const base of [R2 + bucket + '/', SUPABASE + bucket + '/']) {
    if (url.startsWith(base)) return decodeURIComponent(url.slice(base.length));
  }
  return null;
}

/**
 * Sube varios archivos de una vez y devuelve, en el mismo orden, la referencia
 * de cada uno (dirección pública o 'sb://…') o el error con que falló.
 */
export async function subirVarios(sb: SupabaseClient, lista: PorSubir[]): Promise<(string | Error)[]> {
  const { data, error } = await sb.functions.invoke<{ urls?: string[]; error?: string }>('r2-subir', {
    body: { accion: 'subir', archivos: lista.map(({ bucket, ruta, tipo }) => ({ bucket, ruta, tipo })) },
  });
  if (error || !data?.urls) throw new Error(data?.error ?? (await mensajeFuncion(error)) ?? 'No se pudo preparar la subida');
  return Promise.all(
    lista.map(async (a, i) => {
      try {
        const cache = PRIVADOS.has(a.bucket) ? CACHE_PRIVADO : CACHE_PUBLICO;
        const r = await fetch(data.urls![i], { method: 'PUT', body: a.blob, headers: { 'content-type': a.tipo, 'cache-control': cache } });
        return r.ok ? referencia(a.bucket, a.ruta) : new Error(r.status === 413 ? 'El archivo es demasiado grande' : `No se pudo subir (${r.status})`);
      } catch {
        return new Error('No se pudo subir: revisa tu conexión');
      }
    }),
  );
}

/** Sube un archivo y devuelve su referencia (dirección pública o 'sb://…') */
export async function subirArchivo(sb: SupabaseClient, a: PorSubir): Promise<string> {
  const [r] = await subirVarios(sb, [a]);
  if (r instanceof Error) throw r;
  return r;
}

/**
 * Enlaces de 1 hora para ver archivos privados ('sb://comprobantes/…', 'sb://chat/…').
 * Devuelve referencia → enlace; las que no tienen permiso (o fallan) no aparecen.
 */
export async function verPrivados(sb: SupabaseClient, refs: string[]): Promise<Map<string, string>> {
  const lista = [...new Set(refs)]
    .map((ref) => ({ ref, m: ref.match(/^sb:\/\/(comprobantes|chat)\/(.+)$/) }))
    .filter((x): x is { ref: string; m: RegExpMatchArray } => !!x.m);
  const mapa = new Map<string, string>();
  for (let i = 0; i < lista.length; i += 60) {
    const parte = lista.slice(i, i + 60);
    const { data } = await sb.functions.invoke<{ urls?: (string | null)[] }>('r2-subir', {
      body: { accion: 'ver', archivos: parte.map((x) => ({ bucket: x.m[1], ruta: x.m[2] })) },
    });
    parte.forEach((x, k) => {
      const u = data?.urls?.[k];
      if (u) mapa.set(x.ref, u);
    });
  }
  return mapa;
}

/** Borra fotos o videos de productos por su dirección pública (los de otro bucket se ignoran) */
export async function borrarArchivos(sb: SupabaseClient, bucket: 'wp' | 'videos', urls: string[]): Promise<void> {
  const rutas = urls.filter((u) => u.startsWith(R2)).map((u) => rutaDe(u, bucket)).filter((r): r is string => !!r);
  for (let i = 0; i < rutas.length; i += 10) {
    await sb.functions.invoke('r2-subir', {
      body: { accion: 'borrar', archivos: rutas.slice(i, i + 10).map((ruta) => ({ bucket, ruta })) },
    });
  }
}

/** El mensaje que mandó la función (viene en el cuerpo de la respuesta con error) */
async function mensajeFuncion(e: unknown): Promise<string | null> {
  try {
    const ctx = (e as { context?: Response })?.context;
    const j = ctx ? await ctx.json() : null;
    return (j?.error as string) ?? null;
  } catch {
    return null;
  }
}
