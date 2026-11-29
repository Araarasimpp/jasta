-- Fotos, videos y fotos de perfil pasan de Supabase Storage a Cloudflare R2 (bucket jasta-archivos).
-- Mismas rutas: …/object/public/wp/x → <R2>/wp/x, videos/… y avatars/… igual.
-- Se corre DESPUÉS de copiar los archivos (scripts/migrar-r2.mjs).
-- Comprobantes y chat siguen en Supabase Storage (son privados).

-- 1) Las fotos de perfil también pueden venir de R2
create or replace function public.cliente_foto(p_url text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_cli bigint := (select id from public.clientes_cuentas where auth_id = auth.uid());
begin
  if v_cli is null then raise exception 'Inicia sesión con tu cuenta de cliente'; end if;
  if p_url is not null
     and p_url not like 'https://ktksdoedeazkvohewqzx.supabase.co/storage/v1/object/public/avatars/' || auth.uid()::text || '/%'
     and p_url not like 'https://pub-e65cffc9cb7542ddaa7f0c2932a0804c.r2.dev/avatars/' || auth.uid()::text || '/%' then
    raise exception 'Foto inválida';
  end if;
  update public.clientes_cuentas set avatar_url = p_url, updated_at = now() where id = v_cli;
  return public.cliente_yo();
end $function$;

create or replace function public.mi_tienda_guardar(p_foto_url text, p_bio text, p_destacados bigint[])
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare v_yo bigint := public.mi_usuario_id(); v_dest bigint[];
begin
  if v_yo is null or not public.tiene_rol('vendedora') then raise exception 'Sin permiso'; end if;
  if p_foto_url is not null
     and p_foto_url !~ '^https://ktksdoedeazkvohewqzx\.supabase\.co/storage/v1/object/public/avatars/'
     and p_foto_url !~ '^https://pub-e65cffc9cb7542ddaa7f0c2932a0804c\.r2\.dev/avatars/' then
    raise exception 'Foto no válida';
  end if;
  select coalesce(array_agg(id order by o), '{}') into v_dest from (
    select d.id, min(d.o) o from unnest(coalesce(p_destacados, '{}')) with ordinality d(id, o)
    where exists (select 1 from public.productos p where p.id = d.id and p.activo) group by d.id order by 2 limit 8) x;
  insert into public.vendedoras_tienda (usuario_id, foto_url, bio, destacados, updated_at)
  values (v_yo, p_foto_url, nullif(left(trim(coalesce(p_bio, '')), 160), ''), v_dest, now())
  on conflict (usuario_id) do update set foto_url = excluded.foto_url, bio = excluded.bio, destacados = excluded.destacados, updated_at = now();
  return public.mi_tienda_perfil();
end $function$;

-- 2) Las direcciones guardadas apuntan a R2 (sin llenar el historial de actividad ni avisos de stock)
alter table public.productos disable trigger act_productos;
alter table public.productos disable trigger productos_alerta_stock;
alter table public.usuarios disable trigger act_usuarios;

do $$
declare
  v_old text := 'https://ktksdoedeazkvohewqzx.supabase.co/storage/v1/object/public/';
  v_new text := 'https://pub-e65cffc9cb7542ddaa7f0c2932a0804c.r2.dev/';
  v_re  text := '^https://ktksdoedeazkvohewqzx\.supabase\.co/storage/v1/object/public/(wp|videos|avatars)/';
begin
  update public.productos set
    imagen_url = case when imagen_url ~ v_re then replace(imagen_url, v_old, v_new) else imagen_url end,
    imagenes = coalesce((select array_agg(case when u ~ v_re then replace(u, v_old, v_new) else u end order by o)
                         from unnest(imagenes) with ordinality x(u, o)), imagenes),
    videos = coalesce((select array_agg(case when u ~ v_re then replace(u, v_old, v_new) else u end order by o)
                       from unnest(videos) with ordinality x(u, o)), videos)
  where imagen_url ~ v_re
     or exists (select 1 from unnest(imagenes) u where u ~ v_re)
     or exists (select 1 from unnest(videos) u where u ~ v_re);

  update public.producto_colores set imagen_url = replace(imagen_url, v_old, v_new) where imagen_url ~ v_re;
  update public.usuarios set avatar_url = replace(avatar_url, v_old, v_new) where avatar_url ~ v_re;
  update public.clientes_cuentas set avatar_url = replace(avatar_url, v_old, v_new) where avatar_url ~ v_re;
  update public.vendedoras_tienda set foto_url = replace(foto_url, v_old, v_new) where foto_url ~ v_re;
  update public.cuentas_pago set qr_url = replace(qr_url, v_old, v_new) where qr_url ~ v_re;
end $$;

alter table public.productos enable trigger act_productos;
alter table public.productos enable trigger productos_alerta_stock;
alter table public.usuarios enable trigger act_usuarios;
