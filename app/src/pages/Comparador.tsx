import { useEffect, useMemo, useRef, useState } from 'react'
import Icono from '../components/Icono'
import { useProductosDueno } from '../lib/catalogo'
import { $, $2, fecha, filtrar, hoyISO, n, norm, parsearPrecio, pct, similitud } from '../lib/formato'
import { adivinarColumnas, detectarTablas, leerArchivo, leerRenglones, leerTexto } from '../lib/planillas'
import { mensajeError, supabase, type Producto } from '../lib/supabase'

type Fila = { proveedor: string; producto_id: number; sku: string; nombre: string; costo_actual: number | null; precio_venta: number; precio_proveedor: number; fecha_lista: string; es_mas_barato: boolean; dif_vs_costo_pct: number | null }

export default function Comparador() {
  const [vista, setVista] = useState<'factura' | 'comparar' | 'subir'>('factura')
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 bg-stone-200/70 rounded-xl p-1">
        {(['factura', 'comparar', 'subir'] as const).map((v) => (
          <button key={v} onClick={() => setVista(v)} className={`py-2 rounded-lg font-semibold text-sm ${vista === v ? 'bg-white shadow-sm' : 'text-stone-600'}`}>
            {v === 'factura' ? 'Por factura' : v === 'comparar' ? 'Todos los productos' : 'Lista nueva'}
          </button>
        ))}
      </div>
      {vista === 'factura' ? <PorFactura /> : vista === 'comparar' ? <Comparar /> : <SubirLista onListo={() => setVista('comparar')} />}
    </div>
  )
}

function Comparar() {
  const [filas, setFilas] = useState<Fila[]>([])
  const [q, setQ] = useState('')
  const [soloAhorro, setSoloAhorro] = useState(false)
  const [cargando, setCargando] = useState(true)
  useEffect(() => { supabase.rpc('comparar_precios').then(({ data }) => { setFilas(((data as Fila[]) ?? []).map((f) => ({ ...f, precio_proveedor: Number(f.precio_proveedor), costo_actual: f.costo_actual == null ? null : Number(f.costo_actual) }))); setCargando(false) }) }, [])

  const grupos = useMemo(() => {
    const m = new Map<number, Fila[]>()
    for (const f of filas) m.set(f.producto_id, [...(m.get(f.producto_id) ?? []), f])
    let lista = [...m.values()].map((fs) => ({ p: fs[0], ofertas: fs.sort((a, b) => a.precio_proveedor - b.precio_proveedor) }))
    if (soloAhorro) lista = lista.filter((g) => g.p.costo_actual != null && g.ofertas[0].precio_proveedor < g.p.costo_actual)
    const qq = norm(q)
    if (qq) lista = lista.filter((g) => norm(g.p.nombre + ' ' + g.p.sku).includes(qq))
    return lista
  }, [filas, q, soloAhorro])

  const ahorroTotal = grupos.reduce((s, g) => s + (g.p.costo_actual != null ? Math.max(0, g.p.costo_actual - g.ofertas[0].precio_proveedor) : 0), 0)

  if (cargando) return <p className="text-stone-500">Cargando…</p>
  if (!filas.length) return (
    <div className="tarjeta p-6 text-center text-stone-600">
      <Icono n="balanza" className="w-10 h-10 mx-auto text-stone-400 mb-2" />
      Todavía no hay listas de proveedores cargadas.<br />Subí la primera desde <b>Subir lista de proveedor</b>.
    </div>
  )
  return (
    <>
      <input value={q} onChange={(e) => setQ(e.target.value)} className="campo" placeholder="Buscar producto…" />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={soloAhorro} onChange={(e) => setSoloAhorro(e.target.checked)} className="w-5 h-5 accent-marca" /> Sólo donde hay un proveedor más barato que mi costo</label>
      {soloAhorro && <p className="text-sm text-emerald-800">Ahorro posible por unidad sumando todo: <b className="num">{$(ahorroTotal)}</b></p>}
      <ul className="space-y-2">
        {grupos.map(({ p, ofertas }) => (
          <li key={p.producto_id} className="tarjeta p-3">
            <div className="flex justify-between gap-2">
              <div className="font-semibold leading-tight">{p.nombre}<span className="block text-xs font-normal text-stone-500">{p.sku} · mi costo {$(p.costo_actual)} · vendo a {$(p.precio_venta)}</span></div>
            </div>
            <div className="mt-2 space-y-1">
              {ofertas.map((o) => {
                const dif = p.costo_actual ? ((o.precio_proveedor - p.costo_actual) / p.costo_actual) * 100 : null
                return (
                  <div key={o.proveedor} className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-sm ${o.es_mas_barato ? 'bg-emerald-50 ring-1 ring-emerald-200' : 'bg-stone-50'}`}>
                    <span>{o.es_mas_barato && '🏆 '}<b>{o.proveedor}</b> <span className="text-xs text-stone-500">{fecha(o.fecha_lista)}</span></span>
                    <span className="num"><b>{$(o.precio_proveedor)}</b> {dif != null && <span className={dif > 0 ? 'text-red-600' : dif < 0 ? 'text-emerald-700' : 'text-stone-500'}>{pct(dif)}</span>}</span>
                  </div>
                )
              })}
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

type Previo = { precio: number; fecha: string }
type Renglon = { desc: string; codigo: string; precio: number | null; producto: Producto | null; estado: 'equivalencia' | 'codigo' | 'sugerido' | 'sin'; incluir: boolean; previo?: Previo }
type Mapeo = { fila: number; desc: number; precio: number; codigo: number }
type Eq = { codigo_proveedor: string | null; descripcion_proveedor: string; producto_id: number }

/** Parecido entre dos nombres de lista. "SECCIÓN · Variante": compara la variante sólo si la sección coincide. */
function parecido(a: string, b: string) {
  const [pa, va] = a.includes(' · ') ? a.split(' · ') : ['', a]
  const [pb, vb] = b.includes(' · ') ? b.split(' · ') : ['', b]
  if (pa && pb) return similitud(pa, pb) >= 0.8 ? similitud(va, vb) : 0
  if (pa || pb) return similitud(va, vb) * 0.8
  return similitud(a, b)
}

/** Precios de una lista vieja leída de un archivo, usando la columna de precio indicada */
function previosDe(filas: unknown[][], m: Mapeo, colPrecio: number) {
  return filas.slice(m.fila + 1).map((f) => ({
    codigo: m.codigo >= 0 ? String(f[m.codigo] ?? '').replace(/^\*/, '').replace(/\.0+$/, '').trim() || null : null,
    descripcion: String(f[m.desc] ?? '').trim(), producto_id: null as number | null,
    precio: parsearPrecio(f[colPrecio]) ?? NaN, fecha_lista: '',
  })).filter((r) => r.descripcion && r.precio > 0)
}

/** Encuentra la tabla de la lista (títulos en cualquier fila) o adivina las columnas */
function detectarMapeo(filas: unknown[][]): Mapeo {
  const tablas = detectarTablas(filas).filter((t) => t.columnas.descripcion != null && (t.columnas.precio != null || t.columnas.total != null))
  if (tablas.length) {
    const mejor = tablas.map((t) => ({ t, n: leerRenglones(filas, t).length })).sort((a, b) => b.n - a.n)[0].t
    return { fila: mejor.fila, desc: mejor.columnas.descripcion!, precio: mejor.columnas.precio ?? mejor.columnas.total!, codigo: mejor.columnas.codigo ?? -1 }
  }
  const a = adivinarColumnas(filas)
  return { fila: a.tieneEncabezado ? 0 : -1, desc: a.desc, precio: a.precio, codigo: a.codigo }
}

const FILTROS = [['todos', 'Todos'], ['subio', 'Aumentaron'], ['bajo', 'Bajaron'], ['igual', 'Sin cambio'], ['nuevo', 'Sin precio anterior']] as const
type FiltroLista = (typeof FILTROS)[number][0]

function SubirLista({ onListo }: { onListo: () => void }) {
  const { productos } = useProductosDueno()
  const [proveedores, setProveedores] = useState<string[]>([])
  const [proveedor, setProveedor] = useState('')
  const [dia, setDia] = useState(hoyISO())
  const [crudo, setCrudo] = useState<unknown[][]>([])
  const [mapeo, setMapeo] = useState<Mapeo>({ fila: -1, desc: -1, precio: -1, codigo: -1 })
  const [texto, setTexto] = useState('')
  const [libro, setLibro] = useState<{ hojas: string[]; filas: (h?: string) => unknown[][] } | null>(null)
  const [ivaPct, setIvaPct] = useState(0)
  const [eqs, setEqs] = useState<Eq[]>([])
  const [previos, setPrevios] = useState<{ codigo: string | null; descripcion: string; producto_id: number | null; precio: number; fecha_lista: string }[]>([])
  const [cambios, setCambios] = useState<Record<number, { producto?: Producto | null; incluir?: boolean }>>({})
  const [eligiendo, setEligiendo] = useState<number | null>(null)
  const [filtro, setFiltro] = useState<FiltroLista>('todos')
  const [actualizarCostos, setActualizarCostos] = useState(false)
  const [msg, setMsg] = useState('')
  const [leyendo, setLeyendo] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [origen, setOrigen] = useState<'guardados' | 'archivo'>('guardados')
  const [viejo, setViejo] = useState<{ nombre: string; previos: typeof previos } | null>(null)
  const [leyendoViejo, setLeyendoViejo] = useState(false)
  const [progreso, setProgreso] = useState('')
  const viejoFilas = useRef<{ filas: unknown[][]; m: Mapeo } | null>(null)

  useEffect(() => { supabase.from('proveedores').select('nombre').order('nombre').then(({ data }) => setProveedores((data ?? []).map((p) => p.nombre))) }, [])

  // precios anteriores y equivalencias de este proveedor (última factura o lista cargada)
  useEffect(() => {
    const prov = proveedores.find((p) => norm(p) === norm(proveedor))
    if (!prov) { setEqs([]); setPrevios([]); return }
    supabase.from('equivalencias').select('codigo_proveedor,descripcion_proveedor,producto_id,proveedores!inner(nombre)').eq('proveedores.nombre', prov)
      .then(({ data }) => setEqs((data as unknown as Eq[]) ?? []))
    supabase.from('precios_proveedor').select('codigo:codigo_proveedor,descripcion,producto_id,precio,fecha_lista,proveedores!inner(nombre)').eq('proveedores.nombre', prov)
      .order('fecha_lista', { ascending: false }).order('id', { ascending: false }).limit(5000)
      .then(({ data }) => setPrevios(((data as unknown as typeof previos) ?? []).map((r) => ({ ...r, precio: Number(r.precio) }))))
  }, [proveedor, proveedores])

  async function filasDeArchivo(file: File) {
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') {
      const { leerPdf } = await import('../lib/pdf')
      try { return { filas: await leerPdf(file, setProgreso), libro: null } } finally { setProgreso('') }
    }
    const l = await leerArchivo(file)
    return { filas: l.filas(), libro: l }
  }

  /** Lista VIEJA desde un archivo: se usa como precios anteriores */
  async function alArchivoViejo(file?: File) {
    if (!file) return
    setLeyendoViejo(true); setMsg('')
    try {
      const { filas } = await filasDeArchivo(file)
      const m = detectarMapeo(filas)
      if (m.desc < 0 || m.precio < 0) throw new Error('No encontré descripción y precio en la lista vieja')
      viejoFilas.current = { filas, m }
      const prev = previosDe(filas, m, mapeo.precio >= 0 && crudo.length ? mapeo.precio : m.precio)
      if (!prev.length) throw new Error('No pude leer precios de la lista vieja')
      setViejo({ nombre: file.name, previos: prev })
    } catch (e) { setMsg(mensajeError(e)) } finally { setLeyendoViejo(false) }
  }

  function cargarFilas(f: unknown[][]) { setCrudo(f); setMapeo(detectarMapeo(f)); setCambios({}); setMsg('') }
  async function alArchivo(file?: File) {
    if (!file) return
    setLeyendo(true); setMsg('')
    try { const r = await filasDeArchivo(file); setLibro(r.libro); cargarFilas(r.filas) } catch (e) { setMsg(mensajeError(e)) } finally { setLeyendo(false) }
  }

  const renglones: Renglon[] = useMemo(() => {
    if (mapeo.desc < 0 || mapeo.precio < 0 || !productos.length) return []
    const porId = new Map(productos.map((p) => [p.id, p]))
    const porBarras = new Map(productos.filter((p) => p.codigo_barras).map((p) => [p.codigo_barras!, p]))
    const prevCod = new Map<string, Previo>(), prevDesc = new Map<string, Previo>(), prevProd = new Map<number, Previo>()
    const fuente = origen === 'archivo' ? viejo?.previos ?? [] : previos
    for (const r of fuente) { // vienen del más nuevo al más viejo: gana el primero
      const v = { precio: r.precio, fecha: r.fecha_lista }
      if (r.codigo && !prevCod.has(r.codigo)) prevCod.set(r.codigo, v)
      if (!prevDesc.has(norm(r.descripcion))) prevDesc.set(norm(r.descripcion), v)
      if (r.producto_id && !prevProd.has(r.producto_id)) prevProd.set(r.producto_id, v)
    }
    const factor = 1 + ivaPct / 100
    // renglones de la lista vieja que ya tienen pareja exacta (código o nombre) en la nueva: no se usan para parecidos
    const usados = new Set<string>()
    if (origen === 'archivo') for (const f of crudo.slice(mapeo.fila + 1)) {
      const cod = mapeo.codigo >= 0 ? String(f[mapeo.codigo] ?? '').trim() : ''
      if (cod && prevCod.has(cod)) usados.add('c:' + cod)
      const d = norm(String(f[mapeo.desc] ?? ''))
      if (prevDesc.has(d)) usados.add('d:' + d)
    }
    return crudo.slice(mapeo.fila + 1).map((f, i) => {
      const desc = String(f[mapeo.desc] ?? '').trim()
      const codigo = mapeo.codigo >= 0 ? String(f[mapeo.codigo] ?? '').replace(/^\*/, '').replace(/\.0+$/, '').trim() : ''
      const bruto = parsearPrecio(f[mapeo.precio])
      const precio = bruto == null ? null : Math.round(bruto * factor * 100) / 100
      let producto: Producto | null = null, estado: Renglon['estado'] = 'sin'
      const eq = eqs.find((e) => codigo && e.codigo_proveedor === codigo) ?? eqs.find((e) => norm(e.descripcion_proveedor) === norm(desc))
      if (eq && porId.get(eq.producto_id)) { producto = porId.get(eq.producto_id)!; estado = 'equivalencia' }
      else if (codigo && porBarras.get(codigo)) { producto = porBarras.get(codigo)!; estado = 'codigo' }
      else if (desc) {
        let mejor: Producto | null = null, sc = 0
        for (const p of productos) { const x = similitud(desc, p.nombre); if (x > sc) { sc = x; mejor = p } }
        if (mejor && sc >= 0.45) { producto = mejor; estado = 'sugerido' }
      }
      const c = cambios[i]
      if (c && 'producto' in c) { producto = c.producto ?? null; estado = producto ? 'equivalencia' : 'sin' }
      let previo = (codigo && prevCod.get(codigo)) || prevDesc.get(norm(desc)) || (producto ? prevProd.get(producto.id) : undefined)
      if (!previo && desc && origen === 'archivo') {
        // listas con nombres levemente distintos: el renglón más parecido de la lista vieja
        let mejor: Previo | undefined, sc = 0
        for (const r of fuente) {
          if (usados.has('d:' + norm(r.descripcion)) || (r.codigo && usados.has('c:' + r.codigo))) continue
          if (codigo && r.codigo && codigo !== r.codigo) continue // códigos distintos: no es el mismo producto
          const x = parecido(desc, r.descripcion)
          if (x > sc) { sc = x; mejor = { precio: r.precio, fecha: r.fecha_lista } }
        }
        if (sc >= 0.75) previo = mejor
      }
      return { desc, codigo, precio, producto, estado, previo, incluir: c?.incluir ?? (!!desc && precio != null && precio > 0) }
    })
  }, [crudo, mapeo, productos, eqs, previos, ivaPct, cambios, origen, viejo])

  const validos = renglones.map((r, i) => ({ r, i })).filter(({ r }) => r.desc && r.precio != null && r.precio > 0)
  const comparados = validos.filter(({ r }) => r.previo)
  const variacion = (r: Renglon) => (r.previo && r.precio != null ? ((r.precio - r.previo.precio) / r.previo.precio) * 100 : null)
  const vars = comparados.map(({ r }) => variacion(r)!)
  const promedio = vars.length ? vars.reduce((a, b) => a + b, 0) / vars.length : null
  const subieron = vars.filter((v) => v > 0.05).length, bajaron = vars.filter((v) => v < -0.05).length
  const maximo = comparados.reduce<{ r: Renglon; v: number } | null>((m, { r }) => { const v = variacion(r)!; return !m || v > m.v ? { r, v } : m }, null)
  // productos que estaban en la lista vieja y no aparecen en la nueva
  const faltantes = origen === 'archivo' && viejo
    ? viejo.previos.filter((o) => !validos.some(({ r }) => (o.codigo && r.codigo === o.codigo) || norm(r.desc) === norm(o.descripcion) || similitud(r.desc, o.descripcion) >= 0.6))
    : []
  const visibles = validos.filter(({ r }) => {
    const v = variacion(r)
    return filtro === 'todos' || (filtro === 'nuevo' ? v == null : v != null && (filtro === 'subio' ? v > 0.05 : filtro === 'bajo' ? v < -0.05 : Math.abs(v) <= 0.05))
  }).sort((a, b) => (variacion(b.r) ?? -999) - (variacion(a.r) ?? -999))

  async function guardar() {
    if (!proveedor.trim()) { setMsg('Elegí el proveedor'); return }
    const sel = validos.filter(({ r }) => r.incluir).map(({ r }) => r)
    if (!sel.length) { setMsg('No hay renglones para guardar'); return }
    setGuardando(true); setMsg('')
    const { data: prov, error: e1 } = await supabase.from('proveedores').upsert({ nombre: proveedor.trim() }, { onConflict: 'nombre' }).select('id').single()
    if (e1) { setGuardando(false); setMsg(mensajeError(e1)); return }
    const { error } = await supabase.from('precios_proveedor').insert(sel.map((r) => ({
      proveedor_id: prov.id, producto_id: r.producto?.id ?? null, codigo_proveedor: r.codigo || null, descripcion: r.desc, precio: r.precio, fecha_lista: dia,
    })))
    if (error) { setGuardando(false); setMsg(mensajeError(error)); return }
    let actualizados = 0
    if (actualizarCostos) {
      for (const r of sel.filter((x) => x.producto && x.estado !== 'sugerido')) {
        const { error: e } = await supabase.from('productos').update({ costo: r.precio }).eq('id', r.producto!.id)
        if (!e) actualizados++
      }
    }
    setGuardando(false)
    alert(`Lista guardada: ${sel.length} precios de ${proveedor}.${actualizarCostos ? ` Se actualizó el costo de ${actualizados} producto(s).` : ''}`)
    onListo()
  }

  const ncols = Math.max(0, ...crudo.slice(0, 60).map((f) => f.length))
  // columnas que parecen de precio (Lista 1, Lista 2, Precio…)
  const columnasPrecio = mapeo.fila >= 0 ? (crudo[mapeo.fila] ?? []).map((t, i) => (/^(lista\s*\d|precio)/i.test(String(t).trim()) ? i : -1)).filter((i) => i >= 0) : []
  function elegirColumnaPrecio(c: number) {
    setMapeo({ ...mapeo, precio: c })
    // la lista vieja usa la misma columna (Lista 1 con Lista 1)
    const v = viejoFilas.current
    if (v && c < (v.filas[v.m.fila] ?? []).length) {
      setViejo((x) => x && { ...x, previos: previosDe(v.filas, v.m, c) })
    }
  }
  const titulos = mapeo.fila >= 0 ? crudo[mapeo.fila] ?? [] : []
  const nombreCol = (c: number) => String(titulos[c] ?? '').trim() || `Columna ${String.fromCharCode(65 + c)}`
  const CHIP: Record<Renglon['estado'], string> = { equivalencia: 'text-emerald-700', codigo: 'text-emerald-700', sugerido: 'text-amber-700', sin: 'text-stone-500' }

  return (
    <div className="space-y-3">
      <div className="tarjeta p-3 space-y-2">
        <div>
          <label className="etiqueta">Proveedor</label>
          <input list="provs2" value={proveedor} onChange={(e) => setProveedor(e.target.value)} className="campo" placeholder="Nombre del proveedor" />
          <datalist id="provs2">{proveedores.map((p) => <option key={p} value={p} />)}</datalist>
          {proveedor && <p className="text-xs text-stone-500 mt-1">{previos.length ? `Tengo ${new Set(previos.map((p) => p.codigo || norm(p.descripcion))).size} precios anteriores de ${proveedor} (último: ${fecha(previos[0].fecha_lista)}) para comparar.` : 'No hay precios anteriores de este proveedor: se guarda como primera lista.'}</p>}
        </div>
        <div><label className="etiqueta">Fecha de la lista nueva</label><input type="date" value={dia} onChange={(e) => setDia(e.target.value)} className="campo" /></div>
      </div>

      <div className="tarjeta p-3 space-y-2">
        <span className="etiqueta">Comparar la lista nueva contra</span>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => setOrigen('guardados')} className={`px-3 py-2 rounded-xl border text-sm font-semibold ${origen === 'guardados' ? 'bg-marca text-white border-marca' : 'bg-white border-stone-300'}`}>Última factura / lista guardada</button>
          <button onClick={() => setOrigen('archivo')} className={`px-3 py-2 rounded-xl border text-sm font-semibold ${origen === 'archivo' ? 'bg-marca text-white border-marca' : 'bg-white border-stone-300'}`}>Otro archivo (lista vieja)</button>
        </div>
        {origen === 'archivo' && (
          viejo ? (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-stone-50 px-3 py-2 text-sm">
              <span>📄 <b>Lista vieja:</b> {viejo.nombre} · {viejo.previos.length} precios</span>
              <button onClick={() => setViejo(null)} className="text-stone-500 underline shrink-0">Cambiar</button>
            </div>
          ) : (
            <label className={`btn-secundario w-full py-3 cursor-pointer ${leyendoViejo ? 'opacity-60 pointer-events-none' : ''}`}><Icono n="subir" /> {leyendoViejo ? (progreso || 'Leyendo…') : '1. Subir la lista VIEJA (PDF o Excel)'}<input type="file" accept=".pdf,.xlsx,.xls,.csv,.ods,application/pdf" className="hidden" onChange={(e) => { alArchivoViejo(e.target.files?.[0]); e.target.value = '' }} /></label>
          )
        )}
      </div>

      {!crudo.length && (
        <div className="tarjeta p-3 space-y-3">
          <label className={`btn-primario w-full py-3 cursor-pointer ${leyendo ? 'opacity-60 pointer-events-none' : ''}`}><Icono n="subir" /> {leyendo ? (progreso || 'Leyendo…') : origen === 'archivo' ? '2. Subir la lista NUEVA (PDF o Excel)' : 'Subir PDF, Excel o CSV'}<input type="file" accept=".pdf,.xlsx,.xls,.csv,.ods,application/pdf" className="hidden" onChange={(e) => { alArchivo(e.target.files?.[0]); e.target.value = '' }} /></label>
          <p className="text-xs text-stone-500 text-center">Si el PDF es una imagen o tiene el texto ilegible, la app lo lee como imagen (tarda 1 o 2 minutos la primera vez).</p>
          <div className="text-center text-sm text-stone-500">o pegá la lista (copiada de WhatsApp, PDF o mail)</div>
          <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={5} className="campo font-mono text-sm" placeholder={'LAVANDINA X 5 LT   $3.950\nCLORO 5L   4.200'} />
          <button onClick={() => cargarFilas(leerTexto(texto))} disabled={!texto.trim()} className="btn-secundario w-full">Leer lista pegada</button>
          {msg && <p className="text-red-600 text-sm">{msg}</p>}
        </div>
      )}

      {crudo.length > 0 && (
        <>
          <details className="tarjeta p-3" open={mapeo.desc < 0 || mapeo.precio < 0}>
            <summary className="text-sm font-semibold cursor-pointer">Columnas de la lista {mapeo.desc >= 0 && mapeo.precio >= 0 ? `· ${validos.length} productos leídos` : '· revisar'}</summary>
            <div className="space-y-2 mt-2">
              {libro && libro.hojas.length > 1 && (
                <div><label className="etiqueta">Hoja</label><select onChange={(e) => cargarFilas(libro.filas(e.target.value))} className="campo">{libro.hojas.map((h) => <option key={h}>{h}</option>)}</select></div>
              )}
              <div className="grid grid-cols-3 gap-2">
                {(['desc', 'precio', 'codigo'] as const).map((k) => (
                  <div key={k}>
                    <label className="etiqueta">{k === 'desc' ? 'Descripción' : k === 'precio' ? 'Precio' : 'Código (opc.)'}</label>
                    <select value={mapeo[k]} onChange={(e) => setMapeo({ ...mapeo, [k]: Number(e.target.value) })} className="campo px-2 text-sm">
                      <option value={-1}>—</option>
                      {Array.from({ length: ncols }, (_, c) => <option key={c} value={c}>{nombreCol(c)}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <button onClick={() => { setCrudo([]); setLibro(null) }} className="text-sm text-stone-500 underline">Cargar otra lista</button>
            </div>
          </details>

          {columnasPrecio.length > 1 && (
            <div className="tarjeta p-3">
              <span className="etiqueta">Esta lista tiene varios precios. Comparar usando</span>
              <div className="flex gap-2 flex-wrap">
                {columnasPrecio.map((c) => (
                  <button key={c} onClick={() => elegirColumnaPrecio(c)} className={`px-3.5 py-2 rounded-xl border font-semibold text-sm ${mapeo.precio === c ? 'bg-marca text-white border-marca' : 'bg-white border-stone-300'}`}>{nombreCol(c)}</button>
                ))}
              </div>
            </div>
          )}

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={ivaPct > 0} onChange={(e) => setIvaPct(e.target.checked ? 21 : 0)} className="w-5 h-5 accent-marca" />
            Los precios de la lista nueva no incluyen IVA: sumar
            <input value={ivaPct || 21} onChange={(e) => setIvaPct(Number(e.target.value) || 0)} disabled={!ivaPct} className="campo w-16 py-1 px-2 num" inputMode="decimal" />%
          </label>

          {comparados.length > 0 ? (
            <div className="tarjeta p-4">
              <div className="etiqueta">{origen === 'archivo' && viejo ? `Comparado con la lista vieja (${viejo.nombre})` : `Comparado con los precios anteriores de ${proveedor}`}</div>
              <div className="flex items-end justify-between gap-3 mt-1">
                <div><div className={`text-3xl font-extrabold num ${promedio! > 0 ? 'text-red-600' : 'text-emerald-700'}`}>{pct(promedio)}</div><div className="text-xs text-stone-500">aumento promedio en {comparados.length} productos</div></div>
                <div className="text-right text-sm"><div><b className="text-red-600">{subieron}</b> subieron · <b className="text-emerald-700">{bajaron}</b> bajaron</div><div className="text-stone-500">{comparados.length - subieron - bajaron} sin cambio · {validos.length - comparados.length} sin precio anterior</div></div>
              </div>
              {maximo && maximo.v > 0 && <p className="text-xs text-stone-600 mt-2">Mayor aumento: <b>{maximo.r.desc}</b> {pct(maximo.v)}</p>}
              {faltantes.length > 0 && (
                <details className="text-xs text-stone-600 mt-1"><summary className="cursor-pointer">{faltantes.length} producto(s) de la lista vieja ya no están en la nueva</summary>
                  <ul className="mt-1 list-disc pl-4">{faltantes.map((f, k) => <li key={k}>{f.codigo ? `[${f.codigo}] ` : ''}{f.descripcion} · {$2(f.precio)}</li>)}</ul>
                </details>
              )}
            </div>
          ) : (
            origen === 'archivo' && !viejo ? <p className="tarjeta p-3 text-sm text-amber-800">Subí también la lista vieja para ver la comparación.</p> :
            proveedor && validos.length > 0 && <p className="tarjeta p-3 text-sm text-stone-600">No encontré precios anteriores de estos productos para {proveedor || 'este proveedor'}. Se van a guardar como referencia para la próxima lista.</p>
          )}

          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-3 px-3">
            {FILTROS.map(([f, t]) => (
              <button key={f} onClick={() => setFiltro(f)} className={`shrink-0 px-3 py-1.5 rounded-full text-sm font-semibold border ${filtro === f ? 'bg-marca text-white border-marca' : 'bg-white border-stone-300 text-stone-700'}`}>{t}</button>
            ))}
          </div>

          <ul className="tarjeta divide-y divide-stone-100">
            {visibles.map(({ r, i }) => {
              const v = variacion(r)
              return (
                <li key={i} className={`px-3 py-2 text-sm ${r.incluir ? '' : 'opacity-40'}`}>
                  <div className="flex items-start gap-2">
                    <input type="checkbox" checked={r.incluir} onChange={(e) => setCambios((c) => ({ ...c, [i]: { ...c[i], incluir: e.target.checked } }))} className="mt-0.5 w-4 h-4 accent-marca" />
                    <div className="flex-1 min-w-0">
                      <div className="font-medium leading-tight">{r.codigo && <span className="text-stone-400">[{r.codigo}] </span>}{r.desc}</div>
                      <button onClick={() => setEligiendo(i)} className={`text-xs ${CHIP[r.estado]}`}>
                        {r.producto ? `→ ${r.producto.nombre}${r.estado === 'sugerido' ? ' (¿es este?)' : ''}` : '→ sin vincular (tocar para elegir)'}
                      </button>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-bold num">{$2(r.precio)}</div>
                      {r.previo ? (
                        <div className="text-xs num"><span className="text-stone-400 line-through">{$2(r.previo.precio)}</span> <b className={v! > 0.05 ? 'text-red-600' : v! < -0.05 ? 'text-emerald-700' : 'text-stone-500'}>{pct(v)}</b></div>
                      ) : <div className="text-[11px] text-sky-700">nuevo</div>}
                    </div>
                  </div>
                </li>
              )
            })}
            {!visibles.length && <li className="p-4 text-center text-stone-500 text-sm">Nada para mostrar con este filtro</li>}
          </ul>

          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={actualizarCostos} onChange={(e) => setActualizarCostos(e.target.checked)} className="mt-0.5 w-5 h-5 accent-marca" />
            <span>Actualizar también el <b>costo</b> de mis productos vinculados con estos precios <span className="text-stone-500">(los "¿es este?" no se tocan). Después revisá en Stock → "Margen bajo" cuáles conviene aumentar.</span></span>
          </label>
          {msg && <p className="text-red-600">{msg}</p>}
          <button onClick={guardar} disabled={guardando || !validos.length} className="btn-primario w-full py-3.5">{guardando ? 'Guardando…' : 'Guardar lista nueva'}</button>
        </>
      )}

      {eligiendo != null && renglones[eligiendo] && (
        <ElegirProducto productos={productos} sugerencia={renglones[eligiendo].desc}
          onElegir={(p) => { setCambios((c) => ({ ...c, [eligiendo]: { ...c[eligiendo], producto: p } })); setEligiendo(null) }}
          onCerrar={() => setEligiendo(null)} />
      )}
    </div>
  )
}

function ElegirProducto({ productos, sugerencia, onElegir, onCerrar }: { productos: Producto[]; sugerencia: string; onElegir: (p: Producto | null) => void; onCerrar: () => void }) {
  const [q, setQ] = useState('')
  const lista = useMemo(() => (q ? filtrar(productos, q, 30) : [...productos].map((p) => ({ p, s: similitud(sugerencia, p.nombre) })).sort((a, b) => b.s - a.s).slice(0, 15).map((x) => x.p)), [q, productos, sugerencia])
  return (
    <div className="fixed inset-0 z-50 bg-black/40 grid items-end" onClick={onCerrar}>
      <div onClick={(e) => e.stopPropagation()} className="bg-fondo rounded-t-3xl max-h-[85vh] overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="max-w-3xl mx-auto">
          <p className="text-sm text-stone-500">Lista del proveedor:</p>
          <h3 className="font-bold mb-2">{sugerencia}</h3>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} className="campo mb-2" placeholder="Buscar en mis productos…" />
          <ul className="tarjeta divide-y divide-stone-100">
            {lista.map((p) => <li key={p.id}><button onClick={() => onElegir(p)} className="w-full text-left px-3 py-2.5">{p.nombre} <span className="text-xs text-stone-500">{p.sku}</span></button></li>)}
          </ul>
          <button onClick={() => onElegir(null)} className="btn-secundario w-full mt-3">No es ninguno de mis productos</button>
        </div>
      </div>
    </div>
  )
}

type CompraRef = { id: number; fecha: string; nro_comprobante: string | null; total: number; proveedor_id: number; proveedores: { nombre: string } | null }
type ItemRef = { producto_id: number | null; nombre: string; cantidad: number; costo_unit: number }
type ProdRef = { id: number; costo: number | null; precio: number }

/** Toma la última factura de un proveedor como lista de referencia y la compara con lo que ofrecen los demás. */
function PorFactura() {
  const [compras, setCompras] = useState<CompraRef[]>([])
  const [proveedor, setProveedor] = useState('')
  const [compraId, setCompraId] = useState<number | null>(null)
  const [items, setItems] = useState<ItemRef[]>([])
  const [ofertas, setOfertas] = useState<Fila[]>([])
  const [prods, setProds] = useState<Map<number, ProdRef>>(new Map())
  const [soloMejores, setSoloMejores] = useState(false)
  const [cargando, setCargando] = useState(true)

  useEffect(() => {
    Promise.all([
      supabase.from('compras').select('id,fecha,nro_comprobante,total,proveedor_id,proveedores(nombre)').not('proveedor_id', 'is', null).order('fecha', { ascending: false }).order('id', { ascending: false }).limit(500),
      supabase.rpc('comparar_precios'),
    ]).then(([c, o]) => {
      const lista = (c.data as unknown as CompraRef[]) ?? []
      setCompras(lista)
      setOfertas(((o.data as Fila[]) ?? []).map((f) => ({ ...f, precio_proveedor: Number(f.precio_proveedor) })))
      if (lista.length) { setProveedor(lista[0].proveedores?.nombre ?? ''); setCompraId(lista[0].id) }
      setCargando(false)
    })
  }, [])

  const proveedores = useMemo(() => [...new Set(compras.map((c) => c.proveedores?.nombre ?? ''))].filter(Boolean).sort(), [compras])
  const deEste = compras.filter((c) => c.proveedores?.nombre === proveedor)
  const compra = compras.find((c) => c.id === compraId)

  useEffect(() => {
    if (!compraId) { setItems([]); return }
    supabase.from('compra_items').select('producto_id,nombre,cantidad,costo_unit').eq('compra_id', compraId).order('id').then(async ({ data }) => {
      const its = ((data as ItemRef[]) ?? []).map((i) => ({ ...i, cantidad: Number(i.cantidad), costo_unit: Number(i.costo_unit) }))
      setItems(its)
      const ids = its.map((i) => i.producto_id).filter((x): x is number => x != null)
      if (ids.length) {
        const { data: ps } = await supabase.from('productos').select('id,costo,precio').in('id', ids)
        setProds(new Map(((ps as ProdRef[]) ?? []).map((p) => [p.id, { ...p, costo: p.costo == null ? null : Number(p.costo), precio: Number(p.precio) }])))
      }
    })
  }, [compraId])

  function elegirProveedor(nombre: string) {
    setProveedor(nombre)
    setCompraId(compras.find((c) => c.proveedores?.nombre === nombre)?.id ?? null)
  }

  // ofertas de OTROS proveedores por producto (último precio de cada uno)
  const otros = useMemo(() => {
    const m = new Map<number, Fila[]>()
    for (const f of ofertas) if (f.proveedor !== proveedor) m.set(f.producto_id, [...(m.get(f.producto_id) ?? []), f])
    m.forEach((v) => v.sort((a, b) => a.precio_proveedor - b.precio_proveedor))
    return m
  }, [ofertas, proveedor])

  const filas = items.map((i) => {
    const alt = i.producto_id != null ? otros.get(i.producto_id) ?? [] : []
    const mejor = alt[0]
    const ahorroUnit = mejor && mejor.precio_proveedor < i.costo_unit ? i.costo_unit - mejor.precio_proveedor : 0
    return { i, alt, mejor, ahorroUnit, ahorro: ahorroUnit * i.cantidad, p: i.producto_id != null ? prods.get(i.producto_id) : undefined }
  })
  const totalFactura = filas.reduce((s, f) => s + f.i.cantidad * f.i.costo_unit, 0)
  const ahorroTotal = filas.reduce((s, f) => s + f.ahorro, 0)
  const conAlternativa = filas.filter((f) => f.alt.length).length
  const mas_baratos = filas.filter((f) => f.ahorro > 0).length
  const visibles = soloMejores ? filas.filter((f) => f.ahorro > 0) : filas

  if (cargando) return <p className="text-stone-500">Cargando…</p>
  if (!compras.length) return <div className="tarjeta p-6 text-center text-stone-600">Todavía no hay compras cargadas con proveedor. Cuando cargues una en Compras, la podés usar acá como referencia.</div>

  return (
    <div className="space-y-3">
      <div className="tarjeta p-3 space-y-2">
        <div>
          <label className="etiqueta">Proveedor</label>
          <select value={proveedor} onChange={(e) => elegirProveedor(e.target.value)} className="campo">
            {proveedores.map((p) => <option key={p}>{p}</option>)}
          </select>
        </div>
        <div>
          <label className="etiqueta">Factura de referencia</label>
          <select value={compraId ?? ''} onChange={(e) => setCompraId(Number(e.target.value))} className="campo">
            {deEste.map((c, k) => (
              <option key={c.id} value={c.id}>{k === 0 ? 'Última · ' : ''}{fecha(c.fecha)}{c.nro_comprobante ? ` · ${c.nro_comprobante}` : ''} · {$(c.total)}</option>
            ))}
          </select>
        </div>
      </div>

      {compra && (
        <div className="tarjeta p-4">
          <div className="flex justify-between items-end">
            <div><div className="etiqueta">Factura de {proveedor}</div><div className="text-2xl font-extrabold num">{$(totalFactura)}</div><div className="text-xs text-stone-500">{items.length} productos · {conAlternativa} con precio de otro proveedor</div></div>
            <div className="text-right">
              <div className="etiqueta">Ahorro posible</div>
              <div className={`text-2xl font-extrabold num ${ahorroTotal > 0 ? 'text-emerald-700' : 'text-stone-400'}`}>{$(ahorroTotal)}</div>
              <div className="text-xs text-stone-500">{mas_baratos} producto(s) más baratos en otro lado</div>
            </div>
          </div>
          {conAlternativa === 0 && <p className="text-sm text-amber-800 mt-2">Ningún producto de esta factura tiene precio cargado de otro proveedor. Subí la lista de otro proveedor (pestaña «Subir lista») o cargá sus facturas para poder comparar.</p>}
        </div>
      )}

      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={soloMejores} onChange={(e) => setSoloMejores(e.target.checked)} className="w-5 h-5 accent-marca" /> Mostrar sólo los que están más baratos en otro proveedor</label>

      <ul className="space-y-2">
        {visibles.map(({ i, alt, mejor, ahorro, p }, k) => (
          <li key={k} className={`tarjeta p-3 ${ahorro > 0 ? 'ring-2 ring-emerald-200' : ''}`}>
            <div className="flex justify-between gap-2">
              <div className="font-semibold leading-tight">{i.nombre}<span className="block text-xs font-normal text-stone-500">Compraste {n(i.cantidad)} u. · vendés a {$(p?.precio)}</span></div>
              <div className="text-right shrink-0"><div className="text-xs text-stone-500">{proveedor}</div><div className="font-bold num">{$2(i.costo_unit)}</div></div>
            </div>
            {alt.length > 0 ? (
              <div className="mt-2 space-y-1">
                {alt.map((o) => {
                  const dif = ((o.precio_proveedor - i.costo_unit) / i.costo_unit) * 100
                  return (
                    <div key={o.proveedor} className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-sm ${o === mejor && dif < 0 ? 'bg-emerald-50 ring-1 ring-emerald-200' : 'bg-stone-50'}`}>
                      <span>{o === mejor && dif < 0 && '🏆 '}<b>{o.proveedor}</b> <span className="text-xs text-stone-500">{fecha(o.fecha_lista)}</span></span>
                      <span className="num"><b>{$2(o.precio_proveedor)}</b> <span className={dif > 0 ? 'text-red-600' : dif < 0 ? 'text-emerald-700' : 'text-stone-500'}>{pct(dif)}</span></span>
                    </div>
                  )
                })}
                {ahorro > 0 && <p className="text-xs text-emerald-800">Con {mejor!.proveedor} te habrías ahorrado <b className="num">{$(ahorro)}</b> en esta compra.</p>}
              </div>
            ) : (
              <p className="text-xs text-stone-400 mt-1">{i.producto_id == null ? 'No está vinculado a un producto.' : 'Sin precios de otros proveedores.'}</p>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
