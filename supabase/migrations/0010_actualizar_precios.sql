-- Actualiza precios de venta (y opcionalmente costos) en bloque, desde un Excel importado.
-- p_items: [{ "id": 1, "precio": 1500, "costo": 900 | null }]
create or replace function public.actualizar_precios(p_items jsonb, p_motivo text default 'Importación de precios')
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.es_dueno() then raise exception 'Sólo el dueño puede cambiar precios'; end if;
  perform set_config('app.motivo', coalesce(nullif(trim(p_motivo), ''), 'Importación de precios'), true);
  update public.productos p set
    precio = coalesce((x->>'precio')::numeric, p.precio),
    costo = case when x ? 'costo' and nullif(x->>'costo', '') is not null then (x->>'costo')::numeric else p.costo end
  from jsonb_array_elements(p_items) x
  where p.id = (x->>'id')::bigint and not p.eliminado;
  get diagnostics n = row_count;
  return n;
end; $$;
revoke execute on function public.actualizar_precios(jsonb, text) from anon, public;
grant execute on function public.actualizar_precios(jsonb, text) to authenticated;
