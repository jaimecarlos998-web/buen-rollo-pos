import { useMemo, useState } from 'react'
import * as XLSX from 'xlsx'
import Icono from '../components/Icono'
import { useProductosDueno } from '../lib/catalogo'
import { $, filtrar, hoyISO, n, norm, parsearPrecio, pct, similitud } from '../lib/formato'
import { leerArchivo } from '../lib/planillas'
import { mensajeError, supabase, type Producto } from '../lib/supabase'

type Mapeo = { fila: number; id: number; nombre: number; precio: number; costo: number }
type Estado = 'sku' | 'barras' | 'nombre' | 'parecido' | 'no'
type Renglon = { fila: number; idTxt: string; nombre: string; precio: number | null; costo: number | null; producto: Producto | null; estado: Estado; incluir: boolean }
type Filtro = 'todos' | 'suben' | 'bajan' | 'revisar' | 'igual' | 'margen'

const RE_ID = /^(sku|c[oó]d(igo)?|cod\.?|art[ií]culo\s*n|id)\b/i
const RE_NOMBRE = /^(producto|descripci[oó]n|nombre|art[ií]culo|detalle)/i
const RE_VENTA = /(venta|pvp|p\.?\s?v\.?|p[uú]blico|precio\s*(final|lista)?$)/i
const RE_COSTO = /(costo|compra)/i

/** Busca la fila de títulos y adivina qué columna es cada cosa */
function detectar(filas: unknown[][]): Mapeo {
  for (let r = 0; r < Math.min(filas.length, 30); r++) {
    const t = (filas[r] ?? []).map((c) => String(c ?? '').trim())
    const nombre = t.findIndex((x) => RE_NOMBRE.test(x))
    const costo = t.findIndex((x) => RE_COSTO.test(x))
    let precio = t.findIndex((x, i) => i !== costo && RE_VENTA.test(x))
    if (precio < 0) precio = t.findIndex((x, i) => i !== costo && /precio/i.test(x))
    if (nombre >= 0 && precio >= 0) return { fila: r, nombre, precio, costo, id: t.findIndex((x) => RE_ID.test(x)) }
  }
  return { fila: 0, id: -1, nombre: -1, precio: -1, costo: -1 }
}

/** Descarga la lista actual en Excel para completar los precios nuevos */
function descargarPlantilla(productos: Producto[]) {
  const filas = productos.map((p) => ({ SKU: p.sku, Producto: p.nombre, Categoría: p.categoria ?? '', 'Código de barras': p.codigo_barras ?? '', Costo: p.costo ?? '', 'Precio venta': p.precio }))
  const hoja = XLSX.utils.json_to_sheet(filas)
  hoja['!cols'] = [{ wch: 10 }, { wch: 45 }, { wch: 22 }, { wch: 16 }, { wch: 12 }, { wch: 12 }]
  const libro = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(libro, hoja, 'Precios')
  XLSX.writeFile(libro, `Buen Rollo - precios ${hoyISO()}.xlsx`)
}

export default function ImportarPrecios() {
  const { productos, recargar } = useProductosDueno()
  const [crudo, setCrudo] = useState<unknown[][]>([])
  const [libro, setLibro] = useState<{ hojas: string[]; filas: (h?: string) => unknown[][] } | null>(null)
  const [mapeo, setMapeo] = useState<Mapeo>({ fila: 0, id: -1, nombre: -1, precio: -1, costo: -1 })
  const [cambios, setCambios] = useState<Record<number, { producto?: Producto | null; incluir?: boolean }>>({})
  const [conCosto, setConCosto] = useState(false)
  const [filtro, setFiltro] = useState<Filtro>('todos')
  const [eligiendo, setEligiendo] = useState<number | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [guardando, setGuardando] = useState(false)
  const [archivo, setArchivo] = useState('')

  function cargar(f: unknown[][]) { setCrudo(f); const m = detectar(f); setMapeo(m); setConCosto(false); setCambios({}); setMsg(null) }
  async function alArchivo(file?: File) {
    if (!file) return
    try { const l = await leerArchivo(file); setLibro(l); setArchivo(file.name); cargar(l.filas()) } catch (e) { setMsg({ ok: false, t: mensajeError(e) }) }
  }

  const renglones: Renglon[] = useMemo(() => {
    if (mapeo.nombre < 0 && mapeo.id < 0) return []
    if (mapeo.precio < 0) return []
    const porSku = new Map(productos.map((p) => [p.sku.toUpperCase(), p]))
    const porBarras = new Map(productos.filter((p) => p.codigo_barras).map((p) => [p.codigo_barras!, p]))
    const porNombre = new Map(productos.map((p) => [norm(p.nombre), p]))
    return crudo.slice(mapeo.fila + 1).map((f, i) => {
      const idTxt = mapeo.id >= 0 ? String(f[mapeo.id] ?? '').replace(/\.0+$/, '').trim() : ''
      const nombre = mapeo.nombre >= 0 ? String(f[mapeo.nombre] ?? '').trim() : ''
      const precio = parsearPrecio(f[mapeo.precio])
      const costo = mapeo.costo >= 0 ? parsearPrecio(f[mapeo.costo]) : null
      let producto: Producto | null = null, estado: Estado = 'no'
      if (idTxt && porSku.get(idTxt.toUpperCase())) { producto = porSku.get(idTxt.toUpperCase())!; estado = 'sku' }
      else if (idTxt && porBarras.get(idTxt)) { producto = porBarras.get(idTxt)!; estado = 'barras' }
      else if (nombre && porNombre.get(norm(nombre))) { producto = porNombre.get(norm(nombre))!; estado = 'nombre' }
      else if (nombre) {
        let mejor: Producto | null = null, sc = 0
        for (const p of productos) { const x = similitud(nombre, p.nombre); if (x > sc) { sc = x; mejor = p } }
        if (mejor && sc >= 0.6) { producto = mejor; estado = 'parecido' }
      }
      const c = cambios[i]
      if (c && 'producto' in c) { producto = c.producto ?? null; estado = producto ? 'nombre' : 'no' }
      const valido = !!producto && precio != null && precio > 0
      return { fila: i, idTxt, nombre, precio, costo, producto, estado, incluir: c?.incluir ?? (valido && estado !== 'parecido') }
    }).filter((r) => r.nombre || r.idTxt)
  }, [crudo, mapeo, productos, cambios])

  const encontrados = renglones.filter((r) => r.producto && r.precio != null && r.precio > 0)
  const noEncontrados = renglones.filter((r) => !r.producto && r.precio != null)
  const variacion = (r: Renglon) => (r.producto && r.producto.precio > 0 && r.precio != null ? ((r.precio - r.producto.precio) / r.producto.precio) * 100 : null)
  const costoFinal = (r: Renglon) => (conCosto && r.costo != null ? r.costo : r.producto?.costo ?? null)
  const margenBajo = (r: Renglon) => { const c = costoFinal(r); return c != null && c > 0 && r.precio != null && r.precio <= c }
  const seleccion = encontrados.filter((r) => r.incluir)
  const cambian = seleccion.filter((r) => r.precio !== r.producto!.precio || (conCosto && r.costo != null && r.costo !== r.producto!.costo))
  const vars = seleccion.map(variacion).filter((v): v is number => v != null && Math.abs(v) > 0.001)
  const promedio = vars.length ? vars.reduce((a, b) => a + b, 0) / vars.length : null
  const duplicados = useMemo(() => {
    const vistos = new Map<number, number>()
    for (const r of seleccion) vistos.set(r.producto!.id, (vistos.get(r.producto!.id) ?? 0) + 1)
    return new Set([...vistos].filter(([, k]) => k > 1).map(([id]) => id))
  }, [seleccion])

  const visibles = encontrados.filter((r) => {
    const v = variacion(r) ?? 0
    switch (filtro) {
      case 'suben': return v > 0.001
      case 'bajan': return v < -0.001
      case 'igual': return Math.abs(v) <= 0.001
      case 'revisar': return r.estado === 'parecido' || duplicados.has(r.producto!.id)
      case 'margen': return margenBajo(r)
      default: return true
    }
  }).sort((a, b) => (variacion(b) ?? 0) - (variacion(a) ?? 0))

  async function aplicar() {
    if (!cambian.length) { setMsg({ ok: false, t: 'No hay precios distintos para actualizar' }); return }
    if (duplicados.size) { setMsg({ ok: false, t: `Hay ${duplicados.size} producto(s) que aparecen en más de un renglón. Revisalos en el filtro «Revisar».` }); return }
    if (!confirm(`¿Actualizar el precio de ${cambian.length} producto(s)${conCosto ? ' (y su costo)' : ''}?`)) return
    setGuardando(true); setMsg(null)
    try {
      let total = 0
      const items = cambian.map((r) => ({ id: r.producto!.id, precio: r.precio, ...(conCosto && r.costo != null ? { costo: r.costo } : {}) }))
      for (let i = 0; i < items.length; i += 300) {
        const { data, error } = await supabase.rpc('actualizar_precios', { p_items: items.slice(i, i + 300), p_motivo: `Importación de precios (${archivo || 'Excel'})` })
        if (error) throw error
        total += Number(data) || 0
      }
      setMsg({ ok: true, t: `Listo: se actualizaron ${total} producto(s). Cada cambio queda en el historial de precios.` })
      setCrudo([]); setCambios({})
      recargar()
    } catch (e) {
      setMsg({ ok: false, t: mensajeError(e) })
    } finally {
      setGuardando(false)
    }
  }

  const ncols = Math.max(0, ...crudo.slice(0, 40).map((f) => f.length))
  const titulos = crudo[mapeo.fila] ?? []
  const nombreCol = (c: number) => String(titulos[c] ?? '').trim() || `Columna ${String.fromCharCode(65 + c)}`
  const ETIQ: Record<Estado, [string, string]> = { sku: ['text-emerald-700', 'por SKU'], barras: ['text-emerald-700', 'por código de barras'], nombre: ['text-emerald-700', 'por nombre'], parecido: ['text-amber-700', '¿es este? (nombre parecido)'], no: ['text-red-600', 'no encontrado'] }

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-bold">Importar precios de venta</h1>

      <div className="tarjeta p-3 space-y-2">
        <p className="text-sm text-stone-600">La forma más fácil: descargá la lista actual, cambiá la columna <b>Precio venta</b> (y si querés <b>Costo</b>) en Excel o Google Sheets, y subila de nuevo.</p>
        <button onClick={() => descargarPlantilla(productos)} disabled={!productos.length} className="btn-secundario w-full"><Icono n="abajo" /> 1. Descargar lista actual ({productos.length} productos)</button>
        <label className="btn-primario w-full cursor-pointer"><Icono n="subir" /> 2. Subir Excel con los precios nuevos<input type="file" accept=".xlsx,.xls,.csv,.ods" className="hidden" onChange={(e) => { alArchivo(e.target.files?.[0]); e.target.value = '' }} /></label>
        <p className="text-xs text-stone-500">También sirve cualquier Excel con el nombre (o SKU) y el precio de cada producto.</p>
      </div>

      {msg && <p className={`rounded-xl px-3 py-2 ${msg.ok ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-700'}`}>{msg.t}</p>}

      {crudo.length > 0 && (
        <>
          <details className="tarjeta p-3" open={mapeo.precio < 0 || (mapeo.nombre < 0 && mapeo.id < 0)}>
            <summary className="text-sm font-semibold cursor-pointer">Columnas · {archivo} {mapeo.precio >= 0 ? `· ${renglones.length} renglones` : '· revisar'}</summary>
            <div className="space-y-2 mt-2">
              {libro && libro.hojas.length > 1 && (
                <div><label className="etiqueta">Hoja</label><select onChange={(e) => cargar(libro.filas(e.target.value))} className="campo">{libro.hojas.map((h) => <option key={h}>{h}</option>)}</select></div>
              )}
              <div className="grid grid-cols-2 gap-2">
                {([['id', 'SKU o código (opc.)'], ['nombre', 'Nombre del producto'], ['precio', 'Precio de venta'], ['costo', 'Costo (opc.)']] as const).map(([k, t]) => (
                  <div key={k}>
                    <label className="etiqueta">{t}</label>
                    <select value={mapeo[k]} onChange={(e) => setMapeo({ ...mapeo, [k]: Number(e.target.value) })} className="campo px-2 text-sm">
                      <option value={-1}>—</option>
                      {Array.from({ length: ncols }, (_, c) => <option key={c} value={c}>{nombreCol(c)}</option>)}
                    </select>
                  </div>
                ))}
              </div>
              <div><label className="etiqueta">Fila de títulos</label>
                <select value={mapeo.fila} onChange={(e) => setMapeo({ ...mapeo, fila: Number(e.target.value) })} className="campo px-2 text-sm">
                  {crudo.slice(0, 30).map((f, i) => <option key={i} value={i}>Fila {i + 1}: {f.slice(0, 4).map(String).join(' | ').slice(0, 60)}</option>)}
                </select>
              </div>
            </div>
          </details>

          {encontrados.length > 0 && (
            <div className="tarjeta p-4">
              <div className="flex justify-between items-end gap-3">
                <div><div className="etiqueta">Van a cambiar</div><div className="text-3xl font-extrabold num">{cambian.length}</div><div className="text-xs text-stone-500">de {encontrados.length} productos encontrados</div></div>
                <div className="text-right"><div className="etiqueta">Cambio promedio</div><div className={`text-2xl font-extrabold num ${promedio != null && promedio > 0 ? 'text-red-600' : 'text-emerald-700'}`}>{pct(promedio)}</div></div>
              </div>
              {noEncontrados.length > 0 && (
                <details className="text-sm text-stone-600 mt-2"><summary className="cursor-pointer text-red-700">{noEncontrados.length} renglón(es) no coinciden con ningún producto</summary>
                  <ul className="mt-1 space-y-1">{noEncontrados.slice(0, 100).map((r) => (
                    <li key={r.fila} className="flex justify-between gap-2"><span>{r.idTxt && `[${r.idTxt}] `}{r.nombre}</span><button onClick={() => setEligiendo(r.fila)} className="text-marca underline shrink-0">Elegir producto</button></li>
                  ))}</ul>
                </details>
              )}
              {mapeo.costo >= 0 && (
                <label className="flex items-center gap-2 text-sm mt-3"><input type="checkbox" checked={conCosto} onChange={(e) => setConCosto(e.target.checked)} className="w-5 h-5 accent-marca" /> Actualizar también el costo con la columna «{nombreCol(mapeo.costo)}»</label>
              )}
            </div>
          )}

          <div className="flex gap-2 overflow-x-auto no-scrollbar -mx-3 px-3">
            {([['todos', 'Todos'], ['suben', 'Suben'], ['bajan', 'Bajan'], ['igual', 'Sin cambio'], ['revisar', 'Revisar'], ['margen', 'Debajo del costo']] as [Filtro, string][]).map(([f, t]) => (
              <button key={f} onClick={() => setFiltro(f)} className={`shrink-0 px-3 py-1.5 rounded-full text-sm font-semibold border ${filtro === f ? 'bg-marca text-white border-marca' : 'bg-white border-stone-300 text-stone-700'}`}>{t}</button>
            ))}
          </div>

          <ul className="tarjeta divide-y divide-stone-100">
            {visibles.map((r) => {
              const v = variacion(r)
              const dup = duplicados.has(r.producto!.id)
              return (
                <li key={r.fila} className={`px-3 py-2 text-sm ${r.incluir ? '' : 'opacity-40'}`}>
                  <div className="flex items-start gap-2">
                    <input type="checkbox" checked={r.incluir} onChange={(e) => setCambios((c) => ({ ...c, [r.fila]: { ...c[r.fila], incluir: e.target.checked } }))} className="mt-0.5 w-4 h-4 accent-marca" />
                    <div className="flex-1 min-w-0">
                      <div className="font-medium leading-tight">{r.producto!.nombre}</div>
                      <button onClick={() => setEligiendo(r.fila)} className={`text-xs ${ETIQ[r.estado][0]}`}>
                        {r.nombre && norm(r.nombre) !== norm(r.producto!.nombre) ? `Excel: ${r.nombre} · ` : ''}{ETIQ[r.estado][1]}
                      </button>
                      {dup && <div className="text-xs text-red-600">Este producto aparece en más de un renglón</div>}
                      {margenBajo(r) && <div className="text-xs text-red-600">Precio por debajo del costo ({$(costoFinal(r))})</div>}
                      {conCosto && r.costo != null && r.costo !== r.producto!.costo && <div className="text-xs text-stone-500">Costo {$(r.producto!.costo)} → <b>{$(r.costo)}</b></div>}
                    </div>
                    <div className="text-right shrink-0 num">
                      <div className="font-bold">{$(r.precio)}</div>
                      <div className="text-xs"><span className="text-stone-400 line-through">{$(r.producto!.precio)}</span> {v != null && Math.abs(v) > 0.001 && <b className={v > 0 ? 'text-red-600' : 'text-emerald-700'}>{pct(v)}</b>}</div>
                    </div>
                  </div>
                </li>
              )
            })}
            {!visibles.length && <li className="p-4 text-center text-stone-500">{encontrados.length ? 'Nada con este filtro' : 'No encontré productos: revisá las columnas'}</li>}
          </ul>

          <button onClick={aplicar} disabled={guardando || !cambian.length} className="btn-primario w-full py-3.5">{guardando ? 'Actualizando…' : `Actualizar ${cambian.length} precio(s)`}</button>
          <p className="text-xs text-stone-500 text-center">Los renglones con nombre parecido (¿es este?) no se tildan solos: revisalos y marcalos si corresponden.</p>
        </>
      )}

      {eligiendo != null && (
        <Elegir productos={productos} texto={renglones.find((r) => r.fila === eligiendo)?.nombre ?? ''}
          onElegir={(p) => { setCambios((c) => ({ ...c, [eligiendo]: { ...c[eligiendo], producto: p, incluir: !!p } })); setEligiendo(null) }}
          onCerrar={() => setEligiendo(null)} />
      )}
    </div>
  )
}

function Elegir({ productos, texto, onElegir, onCerrar }: { productos: Producto[]; texto: string; onElegir: (p: Producto | null) => void; onCerrar: () => void }) {
  const [q, setQ] = useState('')
  const lista = useMemo(() => (q ? filtrar(productos, q, 30) : [...productos].map((p) => ({ p, s: similitud(texto, p.nombre) })).sort((a, b) => b.s - a.s).slice(0, 12).map((x) => x.p)), [q, productos, texto])
  return (
    <div className="fixed inset-0 z-50 bg-black/40 grid items-end" onClick={onCerrar}>
      <div onClick={(e) => e.stopPropagation()} className="bg-fondo rounded-t-3xl max-h-[85vh] overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="max-w-3xl mx-auto">
          <p className="text-sm text-stone-500">En el Excel dice:</p>
          <h3 className="font-bold mb-2">{texto}</h3>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} className="campo mb-2" placeholder="Buscar en mis productos…" />
          <ul className="tarjeta divide-y divide-stone-100">
            {lista.map((p) => <li key={p.id}><button onClick={() => onElegir(p)} className="w-full text-left px-3 py-2.5">{p.nombre} <span className="text-xs text-stone-500">{p.sku} · {$(p.precio)} · stock {n(p.stock)}</span></button></li>)}
          </ul>
          <button onClick={() => onElegir(null)} className="btn-secundario w-full mt-3">No es ninguno (ignorar este renglón)</button>
        </div>
      </div>
    </div>
  )
}
