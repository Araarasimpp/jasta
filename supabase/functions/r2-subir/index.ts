// Edge Function r2-subir: fotos y videos en Cloudflare R2 (en vez de Supabase Storage).
//
// POST { accion: 'subir', archivos: [{ bucket, ruta, tipo }] }
//   -> { urls: [url firmada para PUT, …] }  (válidas 10 min; el navegador sube directo a R2
//      con los encabezados Content-Type = tipo y Cache-Control = CACHE)
// POST { accion: 'borrar', archivos: [{ bucket, ruta }] }  -> { borrados }
//
// "bucket" es la carpeta de arriba dentro del bucket de R2 (como los buckets de antes):
//   wp      fotos de productos (y wp/mini/…)  → solo admin
//   videos  videos de productos               → solo admin
//   avatars fotos de perfil                   → cada quien en su carpeta (su auth uid)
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
const BASE = `https://${Deno.env.get('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com/${Deno.env.get('R2_BUCKET')}`;
const CACHE = 'public, max-age=31536000, immutable';
const TIPOS = /^(image\/(jpeg|png|webp)|video\/(mp4|quicktime|webm|3gpp|x-m4v))$/;
const MAX_ARCHIVOS = 10;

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

async function esAdmin(c: Record<string, unknown>): Promise<boolean> {
  return await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify(c)}, true)`;
    const [f] = await tx`select public.tiene_rol('admin') as ok`;
    return !!f?.ok;
  });
}

interface Archivo {
  bucket: string;
  ruta: string;
  tipo?: string;
}

/** Ruta limpia: letras, números, - _ . y carpetas; nada de "..", ni empezar con "/" */
const rutaOk = (r: string) => /^[A-Za-z0-9_\-.]+(\/[A-Za-z0-9_\-.]+)*$/.test(r) && !r.split('/').some((p) => p === '..' || p === '.');

function permitido(a: Archivo, uid: string, admin: boolean): boolean {
  if (typeof a?.bucket !== 'string' || typeof a?.ruta !== 'string' || a.ruta.length > 300 || !rutaOk(a.ruta)) return false;
  if (a.bucket === 'wp' || a.bucket === 'videos') return admin;
  if (a.bucket === 'avatars') return a.ruta.split('/')[0] === uid;
  return false;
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
  const archivos = Array.isArray(cuerpo.archivos) ? cuerpo.archivos : [];
  if (!archivos.length || archivos.length > MAX_ARCHIVOS) return json({ error: 'Datos inválidos' }, 400);

  // Solo se pregunta a la base si hace falta (las fotos de perfil no lo necesitan)
  const admin = archivos.some((a) => a?.bucket !== 'avatars') ? await esAdmin(c!) : false;
  if (!archivos.every((a) => permitido(a, uid, admin))) return json({ error: 'No tienes permiso para subir aquí' }, 403);

  try {
    if (cuerpo.accion === 'subir') {
      if (!archivos.every((a) => TIPOS.test(a.tipo ?? ''))) return json({ error: 'Tipo de archivo no permitido' }, 400);
      const urls = await Promise.all(
        archivos.map(async (a) => {
          const url = new URL(`${BASE}/${a.bucket}/${a.ruta}`);
          url.searchParams.set('X-Amz-Expires', '600');
          const firmado = await r2.sign(
            new Request(url, { method: 'PUT', headers: { 'content-type': a.tipo!, 'cache-control': CACHE } }),
            // allHeaders: sin esto aws4fetch no firma Content-Type y se podría subir otro tipo (p. ej. HTML)
            { aws: { signQuery: true, allHeaders: true } },
          );
          return firmado.url;
        }),
      );
      return json({ urls });
    }

    if (cuerpo.accion === 'borrar') {
      // Borrar fotos de perfil no se ofrece: solo los videos/fotos que el admin descarta
      if (archivos.some((a) => a.bucket === 'avatars')) return json({ error: 'No permitido' }, 403);
      const res = await Promise.all(archivos.map((a) => r2.fetch(`${BASE}/${a.bucket}/${a.ruta}`, { method: 'DELETE' })));
      return json({ borrados: res.filter((r) => r.ok || r.status === 404).length });
    }

    return json({ error: 'Acción desconocida' }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: 'No se pudo preparar la subida' }, 500);
  }
});
