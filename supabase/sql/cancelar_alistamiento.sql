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
