-- Permisos por página: un admin le da a otra persona acceso a páginas de administrador
-- sin hacerla admin. Se guarda en usuarios.permisos (claves de página) y la base de datos
-- lo revisa con public.puede(...) en las funciones y reglas que usa cada página.

alter table public.usuarios add column if not exists permisos text[] not null default '{}';

-- ¿Soy admin o tengo permiso a alguna de estas páginas?
create or replace function public.puede(variadic p text[]) returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.usuarios
                 where auth_id = (select auth.uid()) and activo and ('admin' = any(roles) or permisos && p))
$$;
revoke execute on function public.puede(text[]) from public, anon;
grant execute on function public.puede(text[]) to authenticated;

-- Solo el admin cambia los permisos; solo se guardan claves conocidas
create or replace function public.guardar_permisos(p_usuario bigint, p_permisos text[]) returns void
language plpgsql security definer set search_path to '' as $$
begin
  if not public.tiene_rol('admin') then raise exception 'Solo el admin da permisos'; end if;
  update public.usuarios set permisos = coalesce((
    select array_agg(distinct k order by k) from unnest(p_permisos) k
    where k = any (array['inicio','rentabilidad','cierre-dia','gastos','gastos-personales','transferencias',
                         'cuentas','deudas','actividad','quietos','cupones','productos','barrios'])), '{}')
  where id = p_usuario;
  if not found then raise exception 'Ese usuario no existe'; end if;
end $$;
revoke execute on function public.guardar_permisos(bigint, text[]) from public, anon;
grant execute on function public.guardar_permisos(bigint, text[]) to authenticated;

-- Cada función deja pasar al admin o a quien tenga permiso a la página que la usa
do $$
declare r record; d text; n int;
begin
  for r in select * from (values
    ('public', 'resumen', 'inicio'), ('public', 'resumen_local', 'inicio'), ('public', 'ganancia_por_dia', 'inicio'),
    ('public', 'liquidaciones_pendientes', 'inicio'), ('public', 'gastos_resumen', 'inicio'',''gastos'),
    ('public', 'rentabilidad', 'rentabilidad'),
    ('public', 'anular_cierre_dia', 'cierre-dia'), ('public', 'anular_retiro_ahorro', 'cierre-dia'),
    ('public', 'cierre_dia_datos', 'cierre-dia'), ('public', 'cierres_dia_lista', 'cierre-dia'),
    ('public', 'guardar_meta_ahorro', 'cierre-dia'), ('public', 'pasar_pedido_dia_siguiente', 'cierre-dia'),
    ('public', 'retirar_ahorro', 'cierre-dia'),
    ('public', 'quitar_gasto', 'gastos'), ('public', 'registrar_gasto', 'gastos'),
    ('public', 'gastos_personales_resumen', 'gastos-personales'), ('public', 'quitar_gasto_personal', 'gastos-personales'),
    ('public', 'registrar_gasto_personal', 'gastos-personales'),
    ('public', 'transferencias_lista', 'transferencias'), ('public', 'revisar_transferencia', 'transferencias'),
    ('public', 'registrar_comprobante', 'transferencias'), ('public', 'comprobantes_leidos_de', 'transferencias'),
    ('privado', 'solo_admin_cuentas', 'cuentas'), ('privado', 'solo_admin', 'deudas'),
    ('public', 'inventario', 'cuentas'',''deudas'), ('public', 'registrar_compra', 'deudas'),
    ('public', 'productos_quietos', 'quietos'),
    ('public', 'cupones_lista', 'cupones'), ('public', 'guardar_cupon', 'cupones'), ('public', 'eliminar_cupon', 'cupones')
  ) v(esquema, nombre, claves)
  loop
    select replace(pg_get_functiondef(p.oid), chr(13), '') into d from pg_proc p
      where p.proname = r.nombre and p.pronamespace = r.esquema::regnamespace;
    if d is null then raise exception 'No existe %.%', r.esquema, r.nombre; end if;
    if strpos(d, 'public.puede(') > 0 then continue; end if;  -- ya aplicado
    n := (select count(*) from regexp_matches(d, '(public\.)?tiene_rol\(''admin''(::(public\.)?rol)?\)', 'g'));
    if n = 0 then raise exception 'Sin chequeo de admin en %', r.nombre; end if;
    execute regexp_replace(d, '(public\.)?tiene_rol\(''admin''(::(public\.)?rol)?\)', 'public.puede(''' || r.claves || ''')', 'g');
  end loop;
end $$;

-- Productos: cambiar productos agotados por variante
do $$
declare d text;
begin
  d := replace(pg_get_functiondef('public.guardar_variantes_agotadas'::regproc), chr(13), '');
  if strpos(d, 'public.puede(') = 0 then
    if strpos(d, 'if not privado.puede_inventario() then') = 0 then raise exception 'ancla variantes'; end if;
    execute replace(d, 'if not privado.puede_inventario() then', 'if not (privado.puede_inventario() or public.puede(''productos'')) then');
  end if;
end $$;

-- Reglas de las tablas
alter policy pedidos_ver on public.pedidos using (
  (select public.tiene_rol('admin')) or (select public.tiene_rol('alistador')) or (select public.tiene_rol('cuadres'))
  or vendedora_id = (select public.mi_usuario_id()) or mensajero_id = (select public.mi_usuario_id())
  or (canal = 'local' and (select public.tiene_rol('venta_local')))
  or (select public.puede('inicio', 'transferencias', 'actividad')));
alter policy actividad_admin on public.actividad using ((select public.puede('actividad')));
alter policy productos_admin on public.productos using ((select public.puede('productos'))) with check ((select public.puede('productos')));
alter policy producto_colores_admin on public.producto_colores using ((select public.puede('productos'))) with check ((select public.puede('productos')));
alter policy tarifas_domicilio_admin on public.tarifas_domicilio using ((select public.puede('barrios'))) with check ((select public.puede('barrios')));

-- Fotos y videos de productos, y comprobantes
alter policy wp_subir_admin on storage.objects with check (bucket_id = 'wp' and (select public.puede('productos')));
alter policy wp_cambiar_admin on storage.objects using (bucket_id = 'wp' and (select public.puede('productos')));
alter policy videos_admin on storage.objects using (bucket_id = 'videos' and (select public.puede('productos')))
  with check (bucket_id = 'videos' and (select public.puede('productos')));
alter policy comprobantes_subir on storage.objects with check (
  bucket_id = 'comprobantes' and (storage.foldername(name))[1] = (select auth.uid())::text
  and ((select public.tiene_rol('admin')) or (select public.tiene_rol('mensajero')) or (select public.tiene_rol('venta_local'))
       or (select public.tiene_rol('recolector')) or (select public.puede('gastos', 'cuentas', 'deudas', 'transferencias'))));
alter policy comprobantes_ver on storage.objects using (
  bucket_id = 'comprobantes' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select public.tiene_rol('admin')) or (select public.tiene_rol('cuadres')) or (select public.tiene_rol('venta_local'))
    or (select public.puede('gastos', 'cuentas', 'deudas', 'transferencias'))
    or exists (select 1 from public.pedidos p
               where ('sb://comprobantes/' || objects.name) = any (p.evidencias)
                 and (p.vendedora_id = (select public.mi_usuario_id()) or p.mensajero_id = (select public.mi_usuario_id())))));

-- Cuentas y deudas usan el inventario para elegir productos (con costo)
do $$
declare d text; a text := 'if not privado.puede_inventario() then raise exception ''Sin permiso''';
begin
  d := replace(pg_get_functiondef('public.inventario()'::regprocedure), chr(13), '');
  if strpos(d, a) > 0 then
    execute replace(d, a, 'if not (privado.puede_inventario() or public.puede(''cuentas'', ''deudas'')) then raise exception ''Sin permiso''');
  end if;
end $$;

-- Quien solo tiene permisos (sin rol) también cuenta como del equipo
create or replace function public.es_staff() returns boolean
language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.usuarios where auth_id = (select auth.uid()) and activo
                 and (cardinality(roles) > 0 or cardinality(permisos) > 0))
$$;
