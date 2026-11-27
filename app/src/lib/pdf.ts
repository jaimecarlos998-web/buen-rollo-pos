// Lee listas de precios / facturas en PDF (PDF con texto, no fotos escaneadas)
// y las convierte en filas de celdas, como si fuera un Excel.
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

type Trozo = { x: number; fin: number; y: number; t: string }
type Linea = { y: number; celdas: { x: number; fin: number; t: string }[] }

const ES_ENCABEZADO = /^(c[oó]d|art|descrip|detalle|producto|precio|p\.? ?unit|cant|importe|total|bulto|unid)/i
const PARECE_PRECIO = /^\$?\s*-?\d{1,3}([.,\s]\d{3})*([.,]\d{1,2})?$|^\$?\s*-?\d+([.,]\d{1,2})?$/

export async function leerPdf(file: File): Promise<unknown[][]> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
  const lineas: Linea[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const pagina = await doc.getPage(n)
    const contenido = await pagina.getTextContent()
    const trozos: Trozo[] = []
    for (const it of contenido.items as { str: string; transform: number[]; width: number }[]) {
      const t = it.str?.trim()
      if (!t) continue
      trozos.push({ x: it.transform[4], fin: it.transform[4] + it.width, y: it.transform[5], t })
    }
    // agrupar por renglón (misma altura, con tolerancia)
    trozos.sort((a, b) => b.y - a.y || a.x - b.x)
    const deLaPagina: Linea[] = []
    for (const tr of trozos) {
      const l = deLaPagina.find((x) => Math.abs(x.y - tr.y) <= 3)
      if (l) l.celdas.push({ x: tr.x, fin: tr.fin, t: tr.t })
      else deLaPagina.push({ y: tr.y, celdas: [{ x: tr.x, fin: tr.fin, t: tr.t }] })
    }
    // juntar trozos pegados en una misma celda
    for (const l of deLaPagina) {
      l.celdas.sort((a, b) => a.x - b.x)
      const unidas: Linea['celdas'] = []
      for (const c of l.celdas) {
        const u = unidas[unidas.length - 1]
        if (u && c.x - u.fin < 4) { u.t += (c.x - u.fin > 0.8 ? ' ' : '') + c.t; u.fin = c.fin }
        else unidas.push({ ...c })
      }
      l.celdas = unidas
    }
    lineas.push(...deLaPagina)
  }
  if (!lineas.length) throw new Error('El PDF no tiene texto (parece una foto escaneada). Pasalo a Excel o pegá el texto.')

  // Si hay un renglón de títulos, se alinean las columnas según su posición
  const idx = lineas.findIndex((l) => l.celdas.filter((c) => ES_ENCABEZADO.test(c.t)).length >= 2)
  if (idx >= 0) {
    const cols = lineas[idx].celdas.map((c) => ({ x: c.x, fin: c.fin }))
    const centro = (c: { x: number; fin: number }) => (c.x + c.fin) / 2
    const filas: unknown[][] = lineas.slice(0, idx).map((l) => l.celdas.map((c) => c.t))
    filas.push(lineas[idx].celdas.map((c) => c.t))
    for (const l of lineas.slice(idx + 1)) {
      const fila: string[] = cols.map(() => '')
      for (const c of l.celdas) {
        // columna cuyo rango se superpone más, si no la de centro más cercano
        let mejor = 0, dist = Infinity
        cols.forEach((k, i) => {
          const solape = Math.min(k.fin, c.fin) - Math.max(k.x, c.x)
          const d = solape > 0 ? -solape : Math.abs(centro(k) - centro(c))
          if (d < dist) { dist = d; mejor = i }
        })
        fila[mejor] = fila[mejor] ? `${fila[mejor]} ${c.t}` : c.t
      }
      filas.push(fila)
    }
    return filas
  }

  // Sin títulos: [código, descripción, precio] adivinando por el formato de cada renglón
  const filas: unknown[][] = [['Código', 'Descripción', 'Precio']]
  for (const l of lineas) {
    const textos = l.celdas.map((c) => c.t)
    const iPrecio = [...textos].reverse().findIndex((t) => PARECE_PRECIO.test(t))
    if (iPrecio < 0) continue
    const precio = textos[textos.length - 1 - iPrecio]
    const resto = textos.slice(0, textos.length - 1 - iPrecio)
    const codigo = resto.length > 1 && /^[\w*.-]{2,15}$/.test(resto[0]) && /\d/.test(resto[0]) ? resto.shift()! : ''
    const descripcion = resto.filter((t) => !PARECE_PRECIO.test(t)).join(' ')
    if (descripcion) filas.push([codigo, descripcion, precio])
  }
  return filas
}
