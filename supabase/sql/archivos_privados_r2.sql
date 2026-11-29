-- Comprobantes y adjuntos del chat pasan a Cloudflare R2 (bucket privado jasta-privado).
-- En la base siguen guardados igual: 'sb://comprobantes/<ruta>' y 'sb://chat/<ruta>'.
-- La función r2-subir revisa los permisos con archivo_privado_ok (lo mismo que hacían
-- las políticas de Storage) y da enlaces firmados para subir y para ver.

-- 1) Registro de lo que se subió (antes se revisaba en storage.objects)
create table if not exists privado.archivos_privados (
  bucket text not null check (bucket in ('comprobantes', 'chat')),
  nombre text not null,
  subido_por uuid,
  created_at timestamptz not null default now(),
  primary key (bucket, nombre)
);
alter table privado.archivos_privados enable row level security;
revoke all on privado.archivos_privados from public, anon, authenticated;

-- Lo que ya estaba en Supabase Storage
insert into privado.archivos_privados (bucket, nombre, subido_por, created_at)
select bucket_id, name, owner, created_at from storage.objects
where bucket_id in ('comprobantes', 'chat')
on conflict do nothing;

-- 2) ¿Puede quien llama subir/ver este archivo? (copia de las políticas comprobantes_* y chat_*)
create or replace function public.archivo_privado_ok(p_bucket text, p_nombre text, p_accion text)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select case
    when auth.uid() is null or p_nombre is null then false
    when p_bucket = 'chat' then public.chat_carpeta_ok(p_nombre)
    when p_bucket = 'comprobantes' and p_accion = 'subir' then
      split_part(p_nombre, '/', 1) = auth.uid()::text
      and (public.tiene_rol('admin') or public.tiene_rol('mensajero') or public.tiene_rol('venta_local') or public.tiene_rol('recolector'))
    when p_bucket = 'comprobantes' and p_accion = 'ver' then
      split_part(p_nombre, '/', 1) = auth.uid()::text
      or public.tiene_rol('admin') or public.tiene_rol('cuadres') or public.tiene_rol('venta_local')
      or exists (select 1 from public.pedidos p
                 where ('sb://comprobantes/' || p_nombre) = any (p.evidencias)
                   and (p.vendedora_id = public.mi_usuario_id() or p.mensajero_id = public.mi_usuario_id()))
      or exists (select 1 from public.liquidaciones l
                 where ('sb://comprobantes/' || p_nombre) = any (l.comprobantes)
                   and l.vendedora_id = public.mi_usuario_id())
    else false
  end
$function$;
revoke all on function public.archivo_privado_ok(text, text, text) from public, anon, authenticated;

-- 3) Los comprobantes se validan contra el registro (ya no contra storage.objects)
create or replace function privado.comprobantes_validos(p_rutas text[])
 returns text[]
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare r text; v_uid text := (select auth.uid())::text; out text[] := '{}';
begin
  if coalesce(cardinality(p_rutas), 0) > 5 then raise exception 'Máximo 5 fotos de comprobante'; end if;
  foreach r in array coalesce(p_rutas, '{}') loop
    if r !~ ('^sb://comprobantes/' || v_uid || '/[A-Za-z0-9._-]+$') then raise exception 'Comprobante inválido'; end if;
    -- storage.objects: lo que suba una versión vieja de la app mientras se actualiza
    if not exists (select 1 from privado.archivos_privados a where a.bucket = 'comprobantes' and a.nombre = substr(r, 19))
       and not exists (select 1 from storage.objects o where o.bucket_id = 'comprobantes' and o.name = substr(r, 19)) then
      raise exception 'No se encontró la foto del comprobante, vuelve a subirla';
    end if;
    out := out || r;
  end loop;
  return out;
end $function$;
