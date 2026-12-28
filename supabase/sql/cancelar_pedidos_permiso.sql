-- Alistamiento (quien despacha) también puede cancelar pedidos que aún no se entregan.
-- cambiar_estado ya impide a quien no es admin tocar un pedido entregado o cancelado.
do $$
declare d text; a text := 'if not v_admin then raise exception ''Solo el admin puede cancelar pedidos''; end if;';
begin
  d := replace(pg_get_functiondef('public.cambiar_estado'::regproc), chr(13), '');
  if strpos(d, a) > 0 then
    execute replace(d, a, '-- El admin y alistamiento (despacho) pueden cancelar; un entregado solo el admin (ver arriba)
    if not (v_admin or public.tiene_rol(''alistador'')) then raise exception ''Solo el admin o alistamiento pueden cancelar pedidos''; end if;');
  end if;
end $$;

-- Alistamiento también reactiva pedidos cancelados (vuelven a Por alistar)
do $$
declare d text;
  a1 text := 'if p.estado in (''entregado'',''cancelado'') and not v_admin then raise exception ''El pedido ya está %'', lower(public.estado_label(p.estado)); end if;';
  a2 text := 'if not (v_admin or (public.tiene_rol(''alistador'') and p.estado = ''alistado'')) then';
begin
  d := replace(pg_get_functiondef('public.cambiar_estado'::regproc), chr(13), '');
  if strpos(d, a1) = 0 or strpos(d, a2) = 0 then return; end if;
  d := replace(d, a1, '-- Un cancelado solo se toca para reactivarlo (por alistar): el admin o alistamiento
  if p.estado in (''entregado'',''cancelado'') and not v_admin
     and not (p.estado = ''cancelado'' and p_estado = ''por_alistar'' and public.tiene_rol(''alistador'')) then
    raise exception ''El pedido ya está %'', lower(public.estado_label(p.estado));
  end if;');
  d := replace(d, a2, '-- Alistamiento también quita de alistados y reactiva cancelados
    if not (v_admin or (public.tiene_rol(''alistador'') and p.estado in (''alistado'', ''cancelado''))) then');
  execute d;
end $$;

-- Cambio: ya no es por el rol de alistamiento. Cancelar y reactivar pedidos es un permiso
-- ('cancelar-pedidos') que el admin le da a quien quiera desde Usuarios (usuarios.permisos).
do $$
declare d text;
  a1 text := 'and not (p.estado = ''cancelado'' and p_estado = ''por_alistar'' and public.tiene_rol(''alistador'')) then';
  a2 text := 'if not (v_admin or public.tiene_rol(''alistador'')) then raise exception ''Solo el admin o alistamiento pueden cancelar pedidos''; end if;';
  a3 text := 'if not (v_admin or (public.tiene_rol(''alistador'') and p.estado in (''alistado'', ''cancelado''))) then';
begin
  d := replace(pg_get_functiondef('public.cambiar_estado'::regproc), chr(13), '');
  if strpos(d, a1) = 0 or strpos(d, a2) = 0 or strpos(d, a3) = 0 then return; end if;
  d := replace(d, a1, 'and not (p.estado = ''cancelado'' and p_estado = ''por_alistar'' and public.puede(''cancelar-pedidos'')) then');
  d := replace(d, a2, 'if not public.puede(''cancelar-pedidos'') then raise exception ''No tienes permiso para cancelar pedidos''; end if;');
  d := replace(d, a3, 'if not (v_admin or (public.tiene_rol(''alistador'') and p.estado = ''alistado'')
            or (p.estado = ''cancelado'' and public.puede(''cancelar-pedidos''))) then');
  execute d;
end $$;
-- guardar_permisos acepta también 'cancelar-pedidos'
do $$
declare d text; a text := '''cuentas'',''deudas'',''actividad'',''quietos'',''cupones'',''productos'',''barrios''';
begin
  d := replace(pg_get_functiondef('public.guardar_permisos(bigint,text[])'::regprocedure), chr(13), '');
  if strpos(d, 'cancelar-pedidos') = 0 then execute replace(d, a, a || ',''cancelar-pedidos'''); end if;
end $$;
