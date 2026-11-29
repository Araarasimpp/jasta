import { SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';

/**
 * Archivos públicos (fotos de productos, videos y fotos de perfil).
 *
 * Con `environment.archivosUrl` se guardan en Cloudflare R2: la función r2-subir
 * revisa permisos y devuelve una dirección firmada, y el navegador sube directo a R2.
 * Sin `archivosUrl` (vacío) se siguen guardando en Supabase Storage como antes.
 */
export type Bucket = 'wp' | 'videos' | 'avatars';

const R2 = environment.archivosUrl.replace(/\/?$/, '/');
export const enR2 = !!environment.archivosUrl;
const SUPABASE = `${environment.supabaseUrl}/storage/v1/object/public/`;
const CACHE = 'public, max-age=31536000, immutable';

export interface PorSubir {
  bucket: Bucket;
  ruta: string;
  blob: Blob;
  tipo: string;
}

/** Dirección pública de un archivo ya subido */
export function urlPublica(bucket: Bucket, ruta: string): string {
  return (enR2 ? R2 : SUPABASE) + `${bucket}/${ruta}`;
}

/** Ruta dentro del bucket a partir de su dirección pública (de R2 o de Supabase) */
export function rutaDe(url: string, bucket: Bucket): string | null {
  for (const base of enR2 ? [R2 + bucket + '/', SUPABASE + bucket + '/'] : [SUPABASE + bucket + '/']) {
    if (url.startsWith(base)) return decodeURIComponent(url.slice(base.length));
  }
  return null;
}

/**
 * Sube varios archivos de una vez y devuelve, en el mismo orden, la dirección pública
 * de cada uno o el error con que falló (no se detiene en el primero).
 */
export async function subirVarios(sb: SupabaseClient, lista: PorSubir[]): Promise<(string | Error)[]> {
  if (!enR2) {
    return Promise.all(
      lista.map(async (a) => {
        const { error } = await sb.storage.from(a.bucket).upload(a.ruta, a.blob, { contentType: a.tipo, upsert: false, cacheControl: '31536000' });
        return error ? new Error(error.message) : urlPublica(a.bucket, a.ruta);
      }),
    );
  }
  const { data, error } = await sb.functions.invoke<{ urls?: string[]; error?: string }>('r2-subir', {
    body: { accion: 'subir', archivos: lista.map(({ bucket, ruta, tipo }) => ({ bucket, ruta, tipo })) },
  });
  if (error || !data?.urls) throw new Error(data?.error ?? (await mensajeFuncion(error)) ?? 'No se pudo preparar la subida');
  return Promise.all(
    lista.map(async (a, i) => {
      try {
        const r = await fetch(data.urls![i], { method: 'PUT', body: a.blob, headers: { 'content-type': a.tipo, 'cache-control': CACHE } });
        return r.ok ? urlPublica(a.bucket, a.ruta) : new Error(r.status === 413 ? 'El archivo es demasiado grande' : `No se pudo subir (${r.status})`);
      } catch {
        return new Error('No se pudo subir: revisa tu conexión');
      }
    }),
  );
}

/** Sube un archivo y devuelve su dirección pública */
export async function subirArchivo(sb: SupabaseClient, a: PorSubir): Promise<string> {
  const [r] = await subirVarios(sb, [a]);
  if (r instanceof Error) throw r;
  return r;
}

/** Borra archivos por su dirección pública (los que no son de ese bucket se ignoran) */
export async function borrarArchivos(sb: SupabaseClient, bucket: Exclude<Bucket, 'avatars'>, urls: string[]): Promise<void> {
  const enR2Rutas: string[] = [];
  const enSupabase: string[] = [];
  for (const u of urls) {
    const r = rutaDe(u, bucket);
    if (!r) continue;
    (enR2 && u.startsWith(R2) ? enR2Rutas : enSupabase).push(r);
  }
  if (enSupabase.length) await sb.storage.from(bucket).remove(enSupabase);
  for (let i = 0; i < enR2Rutas.length; i += 10) {
    await sb.functions.invoke('r2-subir', {
      body: { accion: 'borrar', archivos: enR2Rutas.slice(i, i + 10).map((ruta) => ({ bucket, ruta })) },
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
