-- Categorías de productos + pedido sugerido a proveedores

alter table public.productos add column if not exists categoria text;
alter table public.proveedores add column if not exists telefono text;

-- Asignación inicial por nombre (se puede corregir desde la app o la planilla)
update public.productos set categoria = case
  when nombre ~ '^COD|MAXIROLLO|PAÑUELO|ROLLO COCINA|SERVILLETA|TOALLA TOILETTE|TOALLAS INTERCALADAS' then 'Papel'
  when nombre ~ 'RAID|FUYI|^OFF |CUCA|SAETA|SELTON|DERRIBANTE|CYGON|ESPIRAL|ACAROINA|GORRION|HORTAL' then 'Insecticidas'
  when nombre ~ 'SAHUMERIO|BOMBA|SAPHIRUS|AROMANZA|AER POWER|DIFUSOR|ROUTE 66|^TEXTIL|VELA|CANDILITO' then 'Aromas y sahumerios'
  when nombre ~ 'ALWAYS|CAREFREE|DONCELLA (PROTECTOR|TANGA)|LADYSOFT|^LINA |NOSOTRAS|S\.LIBRE|BABYSEC|TOALLITAS' then 'Higiene femenina y bebé'
  when nombre ~ '^DOVE|REXONA|NIVEA|SECRET|COLG|KOLINOS|LUX|PLUSB|^PALM|SEDAL|TRESEMME|OTOWIL|DOREE|ROBY|PREAL|GILLETE|VENUS|HISOPOS|ALGODON|COTONETES|TALC|CURITAS|QUITAESMALTE|ALGABO|PEINE|PARA MANOS' then 'Perfumería e higiene'
  when nombre ~ 'BOLSA' then 'Bolsas'
  when nombre ~ 'LAVANDINA|AYUDIN LAV|CLORO|ODEX|DESINFECTANTE|AMONIACO|ALCOHOL' then 'Lavandina y desinfección'
  when nombre ~ '^ALA |SKIP|ZORRO|ARIEL|SUAVIZ|DOWNY|COMFORT|QUERUBIN|VIVERE|WOOLITE|ROPA FINA|AYUDIN (ROPA|R/COL)|PERFUMINA|POWERFULL|CAPSULA|LAVARROPAS|GRANBY|JABON (BLANCO|LEÑO|LIQUIDO|TIPO)|GIGANTE|TRES PATITOS|PRECARBONATO' then 'Ropa'
  when nombre ~ 'ESPONJA|VIRULANA|FIBRA|TRAPO|FRANELA|REJILLA|GUANTE|ESCOB|SECADOR|PALA|PALO|MOPA|BALDE|CEPILLO DE MANO|CEPILLO INODORO|PALANGANA|BROCHE|VALERINA' then 'Accesorios de limpieza'
  when nombre ~ 'DETERGENTE|MAGISTRAL|CIF|MR MUSCULO|PROCENEX|BLEM|POETT|PARA DILUIR|PISOS|ANTIGRASA|CERA|DRIVE|HARPIC|PATO|PASTILLA|NEUTRALIZADOR|ECHO EN BALDE|ANTIHONGO|TRENET|AUTOS' then 'Limpieza del hogar'
  when nombre ~ 'TUPPER|6 EN 1|HERMETICO|CANASTA|CESTO|ORGANIZADOR|ENSALADERA|RATAN|CAJA CON RUEDAS|ALFOMBRA|CORTINA|FILM|ALUMINIO|FILTRO' then 'Bazar'
  when nombre ~ 'ENCENDEDOR|CHISPERO|PILAS|LINTERNA' then 'Varios'
  else null end
where categoria is null;

-- Pedido sugerido: cuánto pedir de cada producto según lo vendido, el stock y el mínimo.
-- Proveedor habitual = el de la última compra del producto (o el de su equivalencia).
create or replace function public.pedido_sugerido(p_dias_historial int default 30, p_dias_cobertura int default 15)
returns table (producto_id bigint, sku text, nombre text, categoria text, stock numeric, stock_minimo numeric,
               vendidos numeric, por_dia numeric, sugerido numeric, proveedor text, telefono text,
               codigo_proveedor text, descripcion_proveedor text, unidades_por_bulto numeric, costo numeric)
language sql stable security definer set search_path = '' as $$
  with v as (
    select vi.producto_id, sum(vi.cantidad) vendidos
    from public.venta_items vi join public.ventas ve on ve.id = vi.venta_id
    where not ve.anulada and ve.fecha > now() - make_interval(days => greatest(p_dias_historial, 1))
    group by 1
  ), ult as (
    select distinct on (ci.producto_id) ci.producto_id, c.proveedor_id
    from public.compra_items ci join public.compras c on c.id = ci.compra_id
    where c.proveedor_id is not null and ci.producto_id is not null
    order by ci.producto_id, c.fecha desc, c.id desc
  ), eq1 as (
    select distinct on (e.producto_id) e.producto_id, e.proveedor_id
    from public.equivalencias e order by e.producto_id, e.actualizado_en desc
  ), base as (
    select p.*, coalesce(v.vendidos, 0) vend, coalesce(u.proveedor_id, e1.proveedor_id) prov_id
    from public.productos p
    left join v on v.producto_id = p.id
    left join ult u on u.producto_id = p.id
    left join eq1 e1 on e1.producto_id = p.id
    where p.activo and not p.eliminado and public.es_dueno()
  )
  select b.id, b.sku, b.nombre, b.categoria, b.stock, b.stock_minimo, b.vend,
         round(b.vend / greatest(p_dias_historial, 1), 2),
         greatest(0, ceil(b.vend / greatest(p_dias_historial, 1) * p_dias_cobertura + b.stock_minimo - greatest(b.stock, 0))),
         pr.nombre, pr.telefono, e.codigo_proveedor, e.descripcion_proveedor, coalesce(e.unidades_por_bulto, 1), b.costo
  from base b
  left join public.proveedores pr on pr.id = b.prov_id
  left join lateral (
    select eq.codigo_proveedor, eq.descripcion_proveedor, eq.unidades_por_bulto
    from public.equivalencias eq where eq.producto_id = b.id and eq.proveedor_id = b.prov_id
    order by eq.actualizado_en desc limit 1
  ) e on true
  order by pr.nombre nulls last, b.nombre;
$$;
revoke execute on function public.pedido_sugerido(int, int) from anon, public;
grant execute on function public.pedido_sugerido(int, int) to authenticated;

-- Catálogo de venta con categoría (catalogo() queda para versiones viejas de la app)
create or replace function public.catalogo_venta()
returns table (id bigint, sku text, nombre text, codigo_barras text,
               precio numeric, stock numeric, stock_minimo numeric, categoria text)
language sql stable security definer set search_path = '' as $$
  select id, sku, nombre, codigo_barras, precio, stock, stock_minimo, categoria
  from public.productos
  where activo and not eliminado and public.es_usuario_activo()
  order by nombre;
$$;
revoke execute on function public.catalogo_venta() from anon, public;
grant execute on function public.catalogo_venta() to authenticated;

-- Planilla: columna Categoría (después de Producto) en exportación e importación
do $$
declare def text;
begin
  def := pg_get_functiondef('public.sync_exportar(text)'::regprocedure);
  def := replace(def, 'p.sku, p.nombre, p.codigo_barras, p.costo,', 'p.sku, p.nombre, p.categoria, p.codigo_barras, p.costo,');
  execute def;
  def := pg_get_functiondef('public.sync_productos(text, jsonb)'::regprocedure);
  def := replace(def, '        nombre = upper(trim(f->>''nombre'')),', '        nombre = upper(trim(f->>''nombre'')),
        categoria = case when f ? ''categoria'' then nullif(trim(f->>''categoria''), '''') else categoria end,');
  def := replace(def, 'insert into public.productos (sku, nombre, codigo_barras, costo, precio, stock, stock_minimo)
      values (coalesce(v_sku, public.nuevo_sku(f->>''nombre'')), upper(trim(f->>''nombre'')),',
    'insert into public.productos (sku, nombre, categoria, codigo_barras, costo, precio, stock, stock_minimo)
      values (coalesce(v_sku, public.nuevo_sku(f->>''nombre'')), upper(trim(f->>''nombre'')), nullif(trim(f->>''categoria''), ''''),');
  execute def;
end $$;
