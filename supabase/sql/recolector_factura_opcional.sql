-- YA APLICADO en Jasta (ktksdoedeazkvohewqzx).
-- La foto de la factura deja de ser obligatoria al registrar una compra del recolector.
-- Se quitó de public.recoleccion_registrar_compra(numeric,text,text,text[],bigint,integer,numeric) la línea:
--   if cardinality(v_ev) = 0 then raise exception 'Sube la foto de la factura'; end if;
-- (las fotos que sí se suban se siguen validando con privado.comprobantes_validos).
do $$
declare d text; a text := '  if cardinality(v_ev) = 0 then raise exception ''Sube la foto de la factura''; end if;' || chr(10);
begin
  d := replace(pg_get_functiondef('public.recoleccion_registrar_compra(numeric,text,text,text[],bigint,integer,numeric)'::regprocedure), chr(13), '');
  if strpos(d, a) = 0 then raise exception 'ancla no encontrada'; end if;
  execute replace(d, a, '');
end $$;
