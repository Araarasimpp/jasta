// Edge Function r2-subir: todos los archivos de la app en Cloudflare R2 (nada en Supabase Storage).
//
// POST { accion: 'subir', archivos: [{ bucket, ruta, tipo }] }
//   -> { urls: [url firmada para PUT, …] }  (válidas 10 min; el navegador sube directo a R2
//      con los encabezados Content-Type = tipo y Cache-Control = el de su bucket)
// POST { accion: 'ver', archivos: [{ bucket, ruta }] }   (solo comprobantes y chat)
//   -> { urls: [url firmada para GET (1 hora) o null si no tiene permiso, …] }
// POST { accion: 'borrar', archivos: [{ bucket, ruta }] }  -> { borrados }   (solo wp y videos)
//
// "bucket" es la carpeta de arriba dentro de R2 (como los buckets de antes):
//   Públicos, en R2_BUCKET (jasta-archivos, con dirección pública r2.dev):
//     wp       fotos de productos (y wp/mini/…)  → solo admin
//     videos   videos de productos               → solo admin
//     avatars  fotos de perfil                   → cada quien en su carpeta (su auth uid)
//   Privados, en R2_BUCKET_PRIVADO (jasta-privado, sin dirección pública):
//     comprobantes  y  chat → los permisos de public.archivo_privado_ok (los de las
//     antiguas políticas de Storage). En la base se guardan como 'sb://comprobantes/…'.
//
// Las llaves de R2 están en los secretos de la función (nunca llegan al navegador):
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
// verify_jwt queda activo: el gateway ya revisó la firma del token.
import postgres from 'npm:postgres@3.4.5';
import { AwsClient } from 'npm:aws4fetch@1.0.20';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 2 });
const r2 = new AwsClient({
  accessKeyId: Deno.env.get('R2_ACCESS_KEY_ID')!,
  secretAccessKey: Deno.env.get('R2_SECRET_ACCESS_KEY')!,
  service: 's3',
  region: 'auto',
});
const CUENTA = `https://${Deno.env.get('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`;
const PUBLICO = `${CUENTA}/${Deno.env.get('R2_BUCKET')}`;
const PRIVADO = `${CUENTA}/${Deno.env.get('R2_BUCKET_PRIVADO') ?? 'jasta-privado'}`;
const PUBLICOS = new Set(['wp', 'videos', 'avatars']);
const PRIVADOS = new Set(['comprobantes', 'chat']);
const CACHE_PUBLICO = 'public, max-age=31536000, immutable';
const CACHE_PRIVADO = 'private, max-age=31536000, immutable';
const TIPOS: Record<string, RegExp> = {
  wp: /^image\/(jpeg|png|webp)$/,
  avatars: /^image\/(jpeg|png|webp)$/,
  videos: /^video\/(mp4|quicktime|webm|3gpp|x-m4v)$/,
  comprobantes: /^image\/(jpeg|png|webp)$/,
  chat: /^(image\/(jpeg|png|webp)|audio\/(mp4|webm|ogg|mpeg|aac|x-m4a))$/,
};
const MAX_ARCHIVOS = 10;
const MAX_VER = 60;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(datos: unknown, status = 200): Response {
  return new Response(JSON.stringify(datos), { status, headers: { ...CORS, 'content-type': 'application/json' } });
}

function claims(req: Request): Record<string, unknown> | null {
  const t = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const parte = t.split('.')[1];
  if (!parte) return null;
  try {
    return JSON.parse(atob(parte.replace(/-/g, '+').replace(/_/g, '/')));
  } catch {
    return null;
  }
}

interface Archivo {
  bucket: string;
  ruta: string;
  tipo?: string;
}

/** Ruta limpia: letras, números, - _ . y carpetas; nada de "..", ni empezar con "/" */
const rutaOk = (r: unknown): r is string =>
  typeof r === 'string' && r.length <= 300 && /^[A-Za-z0-9_\-.]+(\/[A-Za-z0-9_\-.]+)*$/.test(r) && !r.split('/').some((p) => p === '..' || p === '.');

const urlDe = (a: Archivo) => `${PRIVADOS.has(a.bucket) ? PRIVADO : PUBLICO}/${a.bucket}/${a.ruta}`;

/**
 * Permiso de cada archivo según quien llama (con sus claims, como lo vería la base).
 * Públicos: wp/videos solo admin; avatars en la carpeta propia. Privados: archivo_privado_ok.
 */
async function permisos(c: Record<string, unknown>, uid: string, archivos: Archivo[], accion: 'subir' | 'ver'): Promise<boolean[]> {
  const necesitaBase = archivos.some((a) => a.bucket !== 'avatars');
  if (!necesitaBase) return archivos.map((a) => a.ruta.split('/')[0] === uid);
  return await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify(c)}, true)`;
    const [{ admin }] = await tx`select public.tiene_rol('admin') as admin`;
    const privados = archivos.filter((a) => PRIVADOS.has(a.bucket));
    const ok = new Map<string, boolean>();
    if (privados.length) {
      const filas = await tx`
        select x.b, x.r, public.archivo_privado_ok(x.b, x.r, ${accion}) as ok
        from unnest(${privados.map((a) => a.bucket)}::text[], ${privados.map((a) => a.ruta)}::text[]) as x(b, r)`;
      for (const f of filas) ok.set(`${f.b}/${f.r}`, !!f.ok);
    }
    return archivos.map((a) => {
      if (a.bucket === 'avatars') return a.ruta.split('/')[0] === uid;
      if (a.bucket === 'wp' || a.bucket === 'videos') return !!admin;
      return ok.get(`${a.bucket}/${a.ruta}`) ?? false;
    });
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const c = claims(req);
  const uid = typeof c?.sub === 'string' ? c.sub : '';
  if (!uid || c?.role !== 'authenticated') return json({ error: 'Inicia sesión otra vez' }, 401);

  let cuerpo: { accion?: string; archivos?: Archivo[] };
  try {
    cuerpo = await req.json();
  } catch {
    return json({ error: 'Datos inválidos' }, 400);
  }
  const accion = cuerpo.accion;
  const archivos = Array.isArray(cuerpo.archivos) ? cuerpo.archivos : [];
  const max = accion === 'ver' ? MAX_VER : MAX_ARCHIVOS;
  if (!archivos.length || archivos.length > max) return json({ error: 'Datos inválidos' }, 400);
  if (!archivos.every((a) => (PUBLICOS.has(a?.bucket) || PRIVADOS.has(a?.bucket)) && rutaOk(a?.ruta))) {
    return json({ error: 'Datos inválidos' }, 400);
  }

  try {
    if (accion === 'subir') {
      if (!archivos.every((a) => TIPOS[a.bucket].test(a.tipo ?? ''))) return json({ error: 'Tipo de archivo no permitido' }, 400);
      const ok = await permisos(c!, uid, archivos, 'subir');
      if (ok.includes(false)) return json({ error: 'No tienes permiso para subir aquí' }, 403);
      const urls = await Promise.all(
        archivos.map(async (a) => {
          const url = new URL(urlDe(a));
          url.searchParams.set('X-Amz-Expires', '600');
          const cache = PRIVADOS.has(a.bucket) ? CACHE_PRIVADO : CACHE_PUBLICO;
          const firmado = await r2.sign(
            new Request(url, { method: 'PUT', headers: { 'content-type': a.tipo!, 'cache-control': cache } }),
            // allHeaders: sin esto aws4fetch no firma Content-Type y se podría subir otro tipo (p. ej. HTML)
            { aws: { signQuery: true, allHeaders: true } },
          );
          return firmado.url;
        }),
      );
      // Los privados quedan anotados: privado.comprobantes_validos revisa que existan
      const privados = archivos.filter((a) => PRIVADOS.has(a.bucket));
      if (privados.length) {
        await sql`
          insert into privado.archivos_privados (bucket, nombre, subido_por)
          select b, r, ${uid}::uuid from unnest(${privados.map((a) => a.bucket)}::text[], ${privados.map((a) => a.ruta)}::text[]) as x(b, r)
          on conflict do nothing`;
      }
      return json({ urls });
    }

    if (accion === 'ver') {
      if (!archivos.every((a) => PRIVADOS.has(a.bucket))) return json({ error: 'Datos inválidos' }, 400);
      const ok = await permisos(c!, uid, archivos, 'ver');
      const urls = await Promise.all(
        archivos.map(async (a, i) => {
          if (!ok[i]) return null;
          const url = new URL(urlDe(a));
          url.searchParams.set('X-Amz-Expires', '3600');
          return (await r2.sign(new Request(url, { method: 'GET' }), { aws: { signQuery: true } })).url;
        }),
      );
      return json({ urls });
    }

    if (accion === 'borrar') {
      // Solo las fotos/videos de productos que el admin descarta
      if (!archivos.every((a) => a.bucket === 'wp' || a.bucket === 'videos')) return json({ error: 'No permitido' }, 403);
      const ok = await permisos(c!, uid, archivos, 'subir');
      if (ok.includes(false)) return json({ error: 'No permitido' }, 403);
      const res = await Promise.all(archivos.map((a) => r2.fetch(urlDe(a), { method: 'DELETE' })));
      return json({ borrados: res.filter((r) => r.ok || r.status === 404).length });
    }

    return json({ error: 'Acción desconocida' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: 'No se pudo completar' }, 500);
  }
});
