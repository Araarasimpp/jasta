-- Garantía paso a paso (venta local y demás roles que registran devoluciones):
-- busca compras entregadas por # de pedido, QR del ticket (/seguimiento/<uuid>) o del rótulo
-- (JASTA-<n> o ?id=<n>), teléfono o nombre del cliente. Sin texto, las últimas ventas del local.
CREATE OR REPLACE FUNCTION public.garantia_buscar_compras(p_texto text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t text := trim(coalesce(p_texto, ''));
  v_id bigint; v_cod uuid; v_tel text; v_nom text;
begin
  if not privado.puede_devoluciones() then raise exception 'Sin permiso'; end if;
  if t ~* 'seguimiento/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' then v_cod := (regexp_match(t, 'seguimiento/([0-9a-f-]{36})', 'i'))[1]::uuid;
  elsif t ~* 'JASTA[\s:#-]*\d{1,9}' then v_id := (regexp_match(t, 'JASTA[\s:#-]*(\d{1,9})', 'i'))[1]::bigint;
  elsif t ~ '[?&]id=\d{1,9}' then v_id := (regexp_match(t, '[?&]id=(\d{1,9})'))[1]::bigint;
  elsif t ~ '^#?\s*\d{1,6}$' then v_id := regexp_replace(t, '\D', '', 'g')::bigint;
  elsif length(regexp_replace(t, '\D', '', 'g')) >= 7 then v_tel := right(regexp_replace(t, '\D', '', 'g'), 10);
  elsif length(t) >= 2 then v_nom := lower(t);
  end if;

  return coalesce((select jsonb_agg(x order by (x->>'fecha') desc) from (
    select jsonb_build_object(
      'id', p.id, 'canal', p.canal, 'fecha', coalesce(p.entregado_at, p.created_at), 'cliente', p.cliente_nombre,
      'telefono', p.cliente_telefono, 'direccion', p.direccion, 'barrio', p.barrio, 'valor_domicilio', p.valor_domicilio,
      'total', p.total, 'seguimiento', p.seguimiento,
      'items', coalesce((select jsonb_agg(jsonb_build_object(
          'id', i.id, 'nombre', i.nombre, 'color', i.color, 'talla', i.talla, 'cantidad', i.cantidad,
          'precio_venta', i.precio_venta, 'precio_base', i.precio_base, 'imagen', pr.imagen_url,
          'garantia_abierta', exists (select 1 from public.devolucion_items di join public.devoluciones d on d.id = di.devolucion_id
                                      where di.item_id = i.id and d.tipo = 'garantia' and d.resuelta_at is null
                                        and coalesce(d.garantia_estado, '') not in ('entregada', 'sin_arreglo')))
          order by i.id)
        from public.pedido_items i left join public.productos pr on pr.id = i.producto_id where i.pedido_id = p.id), '[]'::jsonb)) x
    from public.pedidos p
    where p.estado = 'entregado'
      and case
        when v_id is not null then p.id = v_id
        when v_cod is not null then p.seguimiento = v_cod
        when v_tel is not null then regexp_replace(coalesce(p.cliente_telefono, ''), '\D', '', 'g') like '%' || v_tel
        when v_nom is not null then lower(p.cliente_nombre) like '%' || v_nom || '%' and p.created_at > now() - interval '2 years'
        else p.canal = 'local' and p.created_at > now() - interval '30 days'
      end
    order by coalesce(p.entregado_at, p.created_at) desc
    limit case when v_id is null and v_cod is null and v_tel is null and v_nom is null then 8 else 12 end
  ) s), '[]'::jsonb);
end $function$;
revoke execute on function public.garantia_buscar_compras(text) from public, anon;
grant execute on function public.garantia_buscar_compras(text) to authenticated;
