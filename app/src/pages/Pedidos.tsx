import { useCallback, useEffect, useMemo, useState } from 'react'
import Icono from '../components/Icono'
import { $, n } from '../lib/formato'
import { mensajeError, supabase } from '../lib/supabase'

type Fila = {
  producto_id: number; sku: string; nombre: string; categoria: string | null; stock: number; stock_minimo: number
  vendidos: number; por_dia: number; sugerido: number; proveedor: string | null; telefono: string | null
  codigo_proveedor: string | null; descripcion_proveedor: string | null; unidades_por_bulto: number; costo: number | null
}
type Linea = Fila & { incluir: boolean; cantidad: string; prov: string }  // cantidad en bultos si upb > 1

const SIN_PROV = 'Sin proveedor asignado'
const K_AJUSTES = 'br-pedido-ajustes'
const numero = (s: string) => { const x = Number(String(s).replace(',', '.')); return isNaN(x) ? 0 : x }

/** Pedido sugerido: qué pedir a cada proveedor según lo vendido, el stock y el mínimo. */
export default function Pedidos() {
  const [ajustes, setAjustes] = useState(() => {
    try { return { historial: 30, cobertura: 15, soloVendidos: true, ...JSON.parse(localStorage.getItem(K_AJUSTES) ?? '{}') } } catch { return { historial: 30, cobertura: 15, soloVendidos: true } }
  })
  const [lineas, setLineas] = useState<Linea[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [verTodos, setVerTodos] = useState(false)
  const [abierto, setAbierto] = useState<string | null>(null)
  const [telefonos, setTelefonos] = useState<Record<string, string>>({})

  const cargar = useCallback(async () => {
    setCargando(true)
    localStorage.setItem(K_AJUSTES, JSON.stringify(ajustes))
    const { data, error } = await supabase.rpc('pedido_sugerido', { p_dias_historial: ajustes.historial, p_dias_cobertura: ajustes.cobertura })
    setCargando(false)
    if (error) { setError(mensajeError(error)); return }
    setError('')
    const filas = ((data as Fila[]) ?? []).map((f) => {
      const num = { ...f, stock: Number(f.stock), stock_minimo: Number(f.stock_minimo), vendidos: Number(f.vendidos), por_dia: Number(f.por_dia), sugerido: Number(f.sugerido), unidades_por_bulto: Number(f.unidades_por_bulto) || 1, costo: f.costo == null ? null : Number(f.costo) }
      const bultos = num.unidades_por_bulto > 1 ? Math.ceil(num.sugerido / num.unidades_por_bulto) : num.sugerido
      const incluir = num.sugerido > 0 && (!ajustes.soloVendidos || num.vendidos > 0)
      return { ...num, incluir, cantidad: String(bultos), prov: num.proveedor ?? SIN_PROV }
    })
    setLineas(filas)
    const tel: Record<string, string> = {}
    for (const f of filas) if (f.proveedor && f.telefono) tel[f.proveedor] = f.telefono
    setTelefonos(tel)
  }, [ajustes])
  useEffect(() => { cargar() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const proveedores = useMemo(() => [...new Set(lineas.map((l) => l.prov))].sort((a, b) => (a === SIN_PROV ? 1 : b === SIN_PROV ? -1 : a.localeCompare(b, 'es'))), [lineas])
  const grupos = useMemo(() => proveedores.map((p) => {
    const todas = lineas.filter((l) => l.prov === p)
    const visibles = verTodos ? todas : todas.filter((l) => l.incluir)
    const pedidas = todas.filter((l) => l.incluir && numero(l.cantidad) > 0)
    const total = pedidas.reduce((s, l) => s + numero(l.cantidad) * (l.unidades_por_bulto || 1) * (l.costo ?? 0), 0)
    return { p, todas, visibles, pedidas, total }
  }).filter((g) => g.visibles.length || g.pedidas.length), [proveedores, lineas, verTodos])

  const upd = (id: number, c: Partial<Linea>) => setLineas((ls) => ls.map((l) => (l.producto_id === id ? { ...l, ...c } : l)))

  function texto(g: (typeof grupos)[number]) {
    const renglones = g.pedidas.map((l) => {
      const cant = numero(l.cantidad)
      const unidad = l.unidades_por_bulto > 1 ? (cant === 1 ? ' bulto' : ' bultos') : ''
      const cod = l.codigo_proveedor ? `[${l.codigo_proveedor}] ` : ''
      return `• ${n(cant)}${unidad} × ${cod}${l.descripcion_proveedor || l.nombre}`
    })
    return `Hola! Te paso el pedido de *Buen Rollo*:\n\n${renglones.join('\n')}\n\nGracias!`
  }

  async function guardarTelefono(prov: string, tel: string) {
    setTelefonos((t) => ({ ...t, [prov]: tel }))
    await supabase.from('proveedores').update({ telefono: tel || null }).eq('nombre', prov)
  }

  function enviarWhatsApp(g: (typeof grupos)[number]) {
    const tel = (telefonos[g.p] ?? '').replace(/\D/g, '')
    const numeroWa = tel ? (tel.startsWith('54') ? tel : `549${tel.replace(/^0/, '').replace(/^15/, '')}`) : ''
    window.open(`https://wa.me/${numeroWa}?text=${encodeURIComponent(texto(g))}`, '_blank')
  }

  async function copiar(g: (typeof grupos)[number]) {
    try { await navigator.clipboard.writeText(texto(g)); alert('Pedido copiado') } catch { prompt('Copiá el pedido:', texto(g)) }
  }

  const totalGeneral = grupos.reduce((s, g) => s + g.total, 0)

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-bold">Pedido a proveedores</h1>

      <div className="tarjeta p-3 space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <div><label className="etiqueta">Mirar ventas de los últimos</label>
            <select value={ajustes.historial} onChange={(e) => setAjustes({ ...ajustes, historial: Number(e.target.value) })} className="campo py-2">
              {[7, 15, 30, 60, 90].map((d) => <option key={d} value={d}>{d} días</option>)}
            </select></div>
          <div><label className="etiqueta">Que me alcance para</label>
            <select value={ajustes.cobertura} onChange={(e) => setAjustes({ ...ajustes, cobertura: Number(e.target.value) })} className="campo py-2">
              {[7, 10, 15, 21, 30, 45].map((d) => <option key={d} value={d}>{d} días</option>)}
            </select></div>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ajustes.soloVendidos} onChange={(e) => setAjustes({ ...ajustes, soloVendidos: e.target.checked })} className="w-5 h-5 accent-marca" /> Sugerir sólo productos que se vendieron en ese período</label>
        <button onClick={cargar} disabled={cargando} className="btn-primario w-full">{cargando ? 'Calculando…' : 'Calcular pedido'}</button>
        <p className="text-xs text-stone-500">Cantidad sugerida = lo que vendés por día × días que querés cubrir + stock mínimo − stock actual. El proveedor es el de la última factura de cada producto.</p>
      </div>

      {error && <p className="text-red-600">{error}</p>}

      {!cargando && (
        <div className="flex items-center justify-between">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={verTodos} onChange={(e) => setVerTodos(e.target.checked)} className="w-5 h-5 accent-marca" /> Mostrar todos los productos (para agregar a mano)</label>
          {totalGeneral > 0 && <span className="text-sm text-stone-600">Total aprox. <b className="num">{$(totalGeneral)}</b></span>}
        </div>
      )}

      {!cargando && !grupos.length && <div className="tarjeta p-6 text-center text-stone-500">No hay nada para pedir con estos criterios. 🎉</div>}

      {grupos.map((g) => {
        const sinProv = g.p === SIN_PROV
        const desplegado = abierto === g.p || grupos.length === 1
        return (
          <section key={g.p} className="tarjeta overflow-hidden">
            <button onClick={() => setAbierto(desplegado && grupos.length > 1 ? null : g.p)} className="w-full text-left px-3 py-3 flex items-center gap-3 bg-stone-50">
              <span className="w-9 h-9 rounded-xl bg-marca-claro text-marca grid place-items-center shrink-0"><Icono n="camion" /></span>
              <span className="flex-1"><b>{g.p}</b><span className="block text-xs text-stone-500">{g.pedidas.length} producto(s){g.total ? ` · aprox. ${$(g.total)}` : ''}</span></span>
              <Icono n="flecha" className={`w-4 h-4 text-stone-400 transition ${desplegado ? 'rotate-90' : ''}`} />
            </button>
            {desplegado && (
              <div className="p-3 space-y-2">
                {sinProv && <p className="text-xs text-amber-800">Estos productos no tienen factura cargada todavía. Podés pasarlos a un proveedor con el selector de cada uno.</p>}
                <ul className="divide-y divide-stone-100">
                  {g.visibles.map((l) => (
                    <li key={l.producto_id} className={`py-2 ${l.incluir ? '' : 'opacity-50'}`}>
                      <div className="flex items-start gap-2">
                        <input type="checkbox" checked={l.incluir} onChange={(e) => upd(l.producto_id, { incluir: e.target.checked, cantidad: e.target.checked && numero(l.cantidad) === 0 ? '1' : l.cantidad })} className="mt-1 w-5 h-5 accent-marca shrink-0" />
                        <div className="flex-1 min-w-0">
                          <div className="font-medium leading-tight">{l.nombre}</div>
                          {l.descripcion_proveedor && <div className="text-xs text-stone-500">Para el proveedor: {l.codigo_proveedor ? `[${l.codigo_proveedor}] ` : ''}{l.descripcion_proveedor}</div>}
                          <div className="text-xs text-stone-500 mt-0.5">Stock {n(l.stock)} · mín. {n(l.stock_minimo)} · vendiste {n(l.vendidos)} ({n(l.por_dia)}/día){l.costo ? ` · costo ${$(l.costo)}` : ''}</div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="flex items-center gap-1">
                            <button onClick={() => upd(l.producto_id, { cantidad: String(Math.max(0, numero(l.cantidad) - 1)), incluir: numero(l.cantidad) - 1 > 0 })} className="w-8 h-8 rounded-lg bg-stone-100 grid place-items-center"><Icono n="menos" className="w-4 h-4" /></button>
                            <input value={l.cantidad} onChange={(e) => upd(l.producto_id, { cantidad: e.target.value, incluir: numero(e.target.value) > 0 })} inputMode="decimal" className="w-12 campo py-1 px-1 text-center num" />
                            <button onClick={() => upd(l.producto_id, { cantidad: String(numero(l.cantidad) + 1), incluir: true })} className="w-8 h-8 rounded-lg bg-stone-100 grid place-items-center"><Icono n="sumar" className="w-4 h-4" /></button>
                          </div>
                          <div className="text-[11px] text-stone-500 mt-0.5">{l.unidades_por_bulto > 1 ? `bultos de ${n(l.unidades_por_bulto)} u.` : 'unidades'}</div>
                        </div>
                      </div>
                      {(sinProv || verTodos) && (
                        <select value={l.prov} onChange={(e) => upd(l.producto_id, { prov: e.target.value })} className="campo py-1 mt-1 text-xs">
                          {[...proveedores.filter((p) => p !== SIN_PROV), SIN_PROV].map((p) => <option key={p}>{p}</option>)}
                        </select>
                      )}
                    </li>
                  ))}
                </ul>
                {!sinProv && g.pedidas.length > 0 && (
                  <div className="pt-2 border-t border-stone-100 space-y-2">
                    <div className="flex gap-2 items-center">
                      <label className="text-xs text-stone-500 shrink-0">WhatsApp</label>
                      <input value={telefonos[g.p] ?? ''} onChange={(e) => setTelefonos((t) => ({ ...t, [g.p]: e.target.value }))} onBlur={(e) => guardarTelefono(g.p, e.target.value.trim())} inputMode="tel" placeholder="Ej: 11 2345 6789" className="campo py-1.5 text-sm" />
                    </div>
                    <div className="flex gap-2">
                      <button onClick={() => enviarWhatsApp(g)} className="btn-primario flex-1"><Icono n="envio" /> Enviar por WhatsApp</button>
                      <button onClick={() => copiar(g)} className="btn-secundario">Copiar</button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}
