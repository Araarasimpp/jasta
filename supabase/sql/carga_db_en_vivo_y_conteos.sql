-- YA APLICADO en Jasta (ktksdoedeazkvohewqzx).
-- Bajar la carga de la base de datos (se estaba gastando el cupo de disco):
--  1) Los cambios de pedidos se avisan con un mensaje corto (Realtime Broadcast, canal privado
--     'pedidos-cambios'), uno por transacción, en vez de que Realtime revise cada cambio de la
--     tabla para cada persona conectada (postgres_changes).
--  2) Los 5 conteos por estado de la página Pedidos se hacen en una sola consulta.

create or replace function privado.avisar_cambio_pedidos() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  -- Un solo aviso por transacción, sin datos: los clientes solo recargan
  if coalesce(current_setting('jasta.ping_pedidos', true), '') <> txid_current()::text then
    perform set_config('jasta.ping_pedidos', txid_current()::text, true);
    begin
      perform realtime.send('{}'::jsonb, 'cambio', 'pedidos-cambios', true);
    exception when others then null;
    end;
  end if;
  return null;
end $$;
revoke execute on function privado.avisar_cambio_pedidos() from public, anon, authenticated;

create or replace trigger pedidos_aviso_en_vivo
after insert or update or delete on public.pedidos
for each row execute function privado.avisar_cambio_pedidos();

do $$ begin
  if not exists (select 1 from pg_policy where polrelid = 'realtime.messages'::regclass and polname = 'staff escucha pedidos') then
    create policy "staff escucha pedidos" on realtime.messages for select to authenticated
      using (realtime.topic() = 'pedidos-cambios' and (select public.es_staff()));
  end if;
end $$;

create or replace function public.conteo_pedidos(
  p_desde timestamptz default null, p_hasta timestamptz default null, p_canal text default null,
  p_mensajero bigint default null, p_rotulo text default null, p_texto text default null, p_ids bigint[] default null)
returns jsonb language sql stable security invoker set search_path to '' as $$
  -- Cuántos pedidos hay en cada estado (una sola pasada; respeta lo que cada quien puede ver)
  select coalesce(jsonb_object_agg(estado, n), '{}'::jsonb) from (
    select p.estado::text estado, count(*) n
    from public.pedidos p
    where (p_desde is null or p.created_at >= p_desde)
      and (p_hasta is null or p.created_at <= p_hasta)
      and (p_canal is null or p.canal = p_canal)
      and (p_mensajero is null or p.mensajero_id = p_mensajero)
      and (p_rotulo is distinct from 'pendiente' or p.rotulo_impreso_at is null)
      and (p_rotulo is distinct from 'impreso' or p.rotulo_impreso_at is not null)
      and (coalesce(p_texto, '') = '' or (
        case when p_texto ~ '^\d+$'
          then p.id::text = p_texto or p.cliente_telefono ilike '%' || p_texto || '%'
          else p.cliente_nombre ilike '%' || p_texto || '%' or p.barrio ilike '%' || p_texto || '%' or p.direccion ilike '%' || p_texto || '%'
        end
        or p.id = any(coalesce(p_ids, '{}'))))
    group by p.estado
  ) t
$$;
revoke execute on function public.conteo_pedidos(timestamptz,timestamptz,text,bigint,text,text,bigint[]) from public, anon;
grant execute on function public.conteo_pedidos(timestamptz,timestamptz,text,bigint,text,text,bigint[]) to authenticated;

-- 3) cuadres_pendientes_dia: índice para los entregados sin cuadre y permisos evaluados una sola vez
--    (antes revisaba los roles fila por fila: ~250 ms, ahora ~8 ms).
create index if not exists pedidos_sin_cuadre_idx on public.pedidos (mensajero_id) where estado = 'entregado' and cuadre_id is null;
do $$
declare d text; a text := 'and (public.tiene_rol(''admin'') or public.tiene_rol(''cuadres'') or p.mensajero_id = public.mi_usuario_id())';
begin
  d := replace(pg_get_functiondef('public.cuadres_pendientes_dia()'::regprocedure), chr(13), '');
  if strpos(d, a) = 0 then raise exception 'ancla no encontrada'; end if;
  execute replace(d, a, 'and ((select public.tiene_rol(''admin'')) or (select public.tiene_rol(''cuadres'')) or p.mensajero_id = (select public.mi_usuario_id()))');
end $$;

-- 4) El historial de tareas automáticas (cron) solo guarda 3 días
select cron.schedule('limpiar-historial-cron', '37 8 * * *', $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);

-- 5) pedidos ya no va por postgres_changes (usa el aviso de arriba) y usuarios no lo escucha nadie:
--    se sacan de la publicación de Realtime para que no revise cada cambio para cada conectado.
alter publication supabase_realtime drop table public.pedidos;
alter publication supabase_realtime drop table public.usuarios;

-- 6) conteo_pedidos: los alistados que el mensajero devolvió con novedad (novedad después de
--    alistarlo) se cuentan aparte como 'novedad' (pestaña "Con novedad" en Pedidos).
do $$
declare d text; a text := 'select p.estado::text estado, count(*) n';
begin
  d := replace(pg_get_functiondef('public.conteo_pedidos(timestamptz,timestamptz,text,bigint,text,text,bigint[])'::regprocedure), chr(13), '');
  if strpos(d, a) = 0 then raise exception 'ancla no encontrada'; end if;
  d := replace(d, a, 'select case when p.estado = ''alistado'' and p.novedad_at is not null and (p.alistado_at is null or p.novedad_at > p.alistado_at)
             then ''novedad'' else p.estado::text end estado, count(*) n');
  d := replace(d, 'group by p.estado', 'group by 1');
  d := replace(d, '-- Cuántos pedidos hay en cada estado', '-- Cuántos pedidos hay en cada estado (los alistados devueltos con novedad cuentan aparte, como ''novedad'')');
  execute d;
end $$;

-- 7) resumen (Inicio) y resumen_operacion (Tablero): en por_estado los alistados devueltos con
--    novedad van aparte como 'novedad' (no se suman a 'alistado').
do $$
declare d text;
  nov text := 'case when estado = ''alistado'' and novedad_at is not null and (alistado_at is null or novedad_at > alistado_at) then ''novedad'' else estado::text end';
  a1 text := 'select estado, count(*) n from public.pedidos where estado not in (''entregado'',''cancelado'') group by estado';
  a2 text := 'select estado, count(*) n from public.pedidos where canal <> ''local'' and estado in (''por_alistar'', ''alistado'', ''despachado'') group by estado';
begin
  d := replace(pg_get_functiondef('public.resumen(date,date)'::regprocedure), chr(13), '');
  if strpos(d, a1) = 0 then raise exception 'ancla resumen'; end if;
  execute replace(d, a1, 'select ' || nov || ' estado, count(*) n from public.pedidos where estado not in (''entregado'',''cancelado'') group by 1');
  d := replace(pg_get_functiondef('public.resumen_operacion(date)'::regprocedure), chr(13), '');
  if strpos(d, a2) = 0 then raise exception 'ancla operacion'; end if;
  execute replace(d, a2, 'select ' || nov || ' estado, count(*) n from public.pedidos where canal <> ''local'' and estado in (''por_alistar'', ''alistado'', ''despachado'') group by 1');
end $$;

-- 8) Campanita: cada aviso nuevo le llega a su dueño por su canal privado 'avisos-<usuario_id>'
--    (Broadcast), en vez de postgres_changes sobre notificaciones.
create or replace function privado.enviar_aviso_en_vivo() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  -- El aviso le llega a su dueño por su canal privado ('avisos-<usuario_id>')
  begin
    perform realtime.send(
      jsonb_build_object('id', new.id, 'tipo', new.tipo, 'titulo', new.titulo, 'cuerpo', new.cuerpo, 'url', new.url,
                         'pedido_id', new.pedido_id, 'leida', new.leida, 'created_at', new.created_at),
      'aviso', 'avisos-' || new.usuario_id, true);
  exception when others then null;
  end;
  return null;
end $$;
revoke execute on function privado.enviar_aviso_en_vivo() from public, anon, authenticated;

create or replace trigger notificaciones_aviso_en_vivo
after insert on public.notificaciones
for each row execute function privado.enviar_aviso_en_vivo();

do $$ begin
  if not exists (select 1 from pg_policy where polrelid = 'realtime.messages'::regclass and polname = 'cada quien escucha sus avisos') then
    create policy "cada quien escucha sus avisos" on realtime.messages for select to authenticated
      using (realtime.topic() = 'avisos-' || (select public.mi_usuario_id())::text);
  end if;
end $$;
alter publication supabase_realtime drop table public.notificaciones;

-- 9) Chat y recolector por canales privados (Broadcast) en vez de postgres_changes
create or replace function privado.chat_en_vivo() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  -- Mensajes y chulos de lectura le llegan al canal privado del chat ('chat-<pedido_id>')
  begin
    perform realtime.send(to_jsonb(new), case when tg_table_name = 'pedido_mensajes' then 'mensaje' else 'lectura' end,
                          'chat-' || new.pedido_id, true);
  exception when others then null;
  end;
  return null;
end $$;
revoke execute on function privado.chat_en_vivo() from public, anon, authenticated;
create or replace trigger pedido_mensajes_en_vivo after insert on public.pedido_mensajes
for each row execute function privado.chat_en_vivo();
create or replace trigger pedido_chat_lecturas_en_vivo after insert or update on public.pedido_chat_lecturas
for each row execute function privado.chat_en_vivo();

create or replace function privado.recoleccion_en_vivo() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  -- Un solo aviso "algo cambió" por transacción al canal privado 'recoleccion'
  if coalesce(current_setting('jasta.ping_recoleccion', true), '') = txid_current()::text then return null; end if;
  perform set_config('jasta.ping_recoleccion', txid_current()::text, true);
  begin
    perform realtime.send('{}'::jsonb, 'cambio', 'recoleccion', true);
  exception when others then null;
  end;
  return null;
end $$;
revoke execute on function privado.recoleccion_en_vivo() from public, anon, authenticated;
create or replace trigger recoleccion_bases_en_vivo after insert or update or delete on public.recoleccion_bases
for each row execute function privado.recoleccion_en_vivo();
create or replace trigger recoleccion_compras_en_vivo after insert or update or delete on public.recoleccion_compras
for each row execute function privado.recoleccion_en_vivo();
create or replace trigger recoleccion_entregas_en_vivo after insert or update or delete on public.recoleccion_entregas
for each row execute function privado.recoleccion_en_vivo();

create policy "participantes escuchan su chat" on realtime.messages for select to authenticated
  using (case when realtime.topic() ~ '^chat-[0-9]{1,18}$' then public.participa_en_pedido(substr(realtime.topic(), 6)::bigint) else false end);
create policy "staff escucha recoleccion" on realtime.messages for select to authenticated
  using (realtime.topic() = 'recoleccion' and (select public.es_staff()));

alter publication supabase_realtime drop table public.pedido_mensajes, public.pedido_chat_lecturas,
  public.recoleccion_bases, public.recoleccion_compras, public.recoleccion_entregas;
