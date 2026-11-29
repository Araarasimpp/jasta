// Copia los archivos de Supabase Storage a Cloudflare R2, con la misma ruta:
//   públicos (jasta-archivos): wp/… → wp/…, videos/… → videos/…, avatars/… → avatars/…
//   privados (jasta-privado):  comprobantes/… → comprobantes/…, chat/… → chat/…
//
// Se puede correr varias veces: lo que ya está en R2 (mismo tamaño) se salta.
// Nada se borra en Supabase; eso se hace a mano cuando todo esté revisado.
//
// Las llaves se leen de .env.r2 (no se sube a git) o de las variables de entorno:
//   SUPABASE_SERVICE_ROLE_KEY   (Supabase → Project Settings → API keys → secret)
//   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
//
//   node scripts/migrar-r2.mjs            copia todo
//   node scripts/migrar-r2.mjs --probar   solo cuenta lo que falta, sin copiar
import { readFileSync, existsSync } from 'node:fs';
import { AwsClient } from 'aws4fetch';

const SUPABASE = 'https://ktksdoedeazkvohewqzx.supabase.co';
const BUCKETS = ['wp', 'videos', 'avatars', 'comprobantes', 'chat'];
const PRIVADOS = new Set(['comprobantes', 'chat']);
const cache = (bucket) => (PRIVADOS.has(bucket) ? 'private' : 'public') + ', max-age=31536000, immutable';
const A_LA_VEZ = 8;
const PROBAR = process.argv.includes('--probar');

if (existsSync('.env.r2')) {
  for (const l of readFileSync('.env.r2', 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const falta = ['SUPABASE_SERVICE_ROLE_KEY', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'].filter((k) => !process.env[k]);
if (falta.length) {
  console.error('Faltan en .env.r2: ' + falta.join(', '));
  process.exit(1);
}
const SERVICIO = process.env.SUPABASE_SERVICE_ROLE_KEY;
// Las llaves nuevas (sb_secret_…) van solo en "apikey"; las viejas (JWT service_role) también en Authorization
const AUTH = SERVICIO.startsWith('sb_') ? { apikey: SERVICIO } : { apikey: SERVICIO, authorization: `Bearer ${SERVICIO}` };
const CUENTA = `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`;
const destinoDe = (bucket) => `${CUENTA}/${PRIVADOS.has(bucket) ? process.env.R2_BUCKET_PRIVADO || 'jasta-privado' : process.env.R2_BUCKET}`;
const r2 = new AwsClient({ accessKeyId: process.env.R2_ACCESS_KEY_ID, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto' });

const ruta = (r) => r.split('/').map(encodeURIComponent).join('/');

/** Todos los archivos de un bucket (la API lista por carpeta, así que se recorre) */
async function listar(bucket, carpeta = '') {
  const salida = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await fetch(`${SUPABASE}/storage/v1/object/list/${bucket}`, {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify({ prefix: carpeta, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }),
    });
    if (!r.ok) throw new Error(`No se pudo listar ${bucket}/${carpeta}: ${r.status} ${await r.text()}`);
    const items = await r.json();
    for (const it of items) {
      const nombre = carpeta ? `${carpeta}/${it.name}` : it.name;
      if (it.id === null) salida.push(...(await listar(bucket, nombre)));
      else if (it.name !== '.emptyFolderPlaceholder') salida.push({ nombre, tam: Number(it.metadata?.size ?? -1) });
    }
    if (items.length < 1000) return salida;
  }
}

async function yaEsta(bucket, clave, tam) {
  const r = await r2.fetch(`${destinoDe(bucket)}/${ruta(clave)}`, { method: 'HEAD' });
  return r.ok && (tam < 0 || Number(r.headers.get('content-length')) === tam);
}

async function copiar(bucket, { nombre, tam }) {
  const clave = `${bucket}/${nombre}`;
  if (await yaEsta(bucket, clave, tam)) return 'saltado';
  if (PROBAR) return 'falta';
  const origen = await fetch(`${SUPABASE}/storage/v1/object/${bucket}/${ruta(nombre)}`, { headers: AUTH });
  if (!origen.ok) throw new Error(`descarga ${origen.status}`);
  const cuerpo = new Uint8Array(await origen.arrayBuffer());
  const subida = await r2.fetch(`${destinoDe(bucket)}/${ruta(clave)}`, {
    method: 'PUT',
    body: cuerpo,
    headers: { 'content-type': origen.headers.get('content-type') ?? 'application/octet-stream', 'cache-control': cache(bucket) },
  });
  if (!subida.ok) throw new Error(`subida ${subida.status} ${await subida.text()}`);
  return 'copiado';
}

const cuenta = { copiado: 0, saltado: 0, falta: 0, error: 0 };
const errores = [];
for (const bucket of BUCKETS) {
  process.stdout.write(`Listando ${bucket}… `);
  const lista = await listar(bucket);
  console.log(`${lista.length} archivos`);
  let i = 0;
  const trabajador = async () => {
    while (i < lista.length) {
      const a = lista[i++];
      for (let intento = 1; ; intento++) {
        try {
          cuenta[await copiar(bucket, a)]++;
          break;
        } catch (e) {
          if (intento < 3) continue;
          cuenta.error++;
          errores.push(`${bucket}/${a.nombre}: ${e.message}`);
          break;
        }
      }
      const hechos = cuenta.copiado + cuenta.saltado + cuenta.falta + cuenta.error;
      if (hechos % 100 === 0) console.log(`  ${hechos} revisados (copiados ${cuenta.copiado}, ya estaban ${cuenta.saltado}, errores ${cuenta.error})`);
    }
  };
  await Promise.all(Array.from({ length: A_LA_VEZ }, trabajador));
}

console.log('\nListo:', PROBAR ? `faltan ${cuenta.falta}, ya están ${cuenta.saltado}` : `copiados ${cuenta.copiado}, ya estaban ${cuenta.saltado}`, `, errores ${cuenta.error}`);
if (errores.length) {
  console.log(errores.slice(0, 50).join('\n'));
  process.exitCode = 1;
}
