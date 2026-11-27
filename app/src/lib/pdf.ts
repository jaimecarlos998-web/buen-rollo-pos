// Lee listas de precios / facturas en PDF y las convierte en filas de celdas, como si fuera un Excel.
// - PDF con texto: se lee el texto directamente.
// - PDF con texto ilegible (fuentes mal guardadas, típico de PDFs "impresos" desde el celular)
//   o PDF escaneado: se lee con OCR (reconocimiento de texto en la imagen), sin internet externo.
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PRECIO, parsearLineas } from './lineas'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export type Progreso = (texto: string) => void
type Celda = { x: number; fin: number; t: string }
type Linea = { y: number; celdas: Celda[] }

const ENC_DESC = /^(c[oó]d|art[ií]culo|descrip|detalle|producto)/i
const ENC_PRECIO = /^(precio|p\.? ?unit|importe|total|valor)/i

export async function leerPdf(file: File, progreso?: Progreso, forzarOcr = false): Promise<unknown[][]> {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
  if (!forzarOcr) {
    progreso?.('Leyendo el PDF…')
    const lineas = await lineasDeTexto(doc)
    // 1) tabla clásica con títulos Código / Descripción / Precio
    const tabla = alinearTabla(lineas)
    if (tabla && cuantosConPrecio(tabla) >= 3) return tabla
    // 2) lista "libre" (nombre + uno o más precios por renglón)
    const filas = parsearLineas(lineas.map((l) => l.celdas.map((c) => c.t).join('  ')))
    if (filas.length > 3) return filas
  }
  // 3) el texto no sirve: OCR
  return parsearLineas(await lineasPorOcr(doc, progreso))
}

const cuantosConPrecio = (filas: unknown[][]) => filas.filter((f) => f.some((c) => PRECIO.test(String(c).trim()))).length

async function lineasDeTexto(doc: pdfjs.PDFDocumentProxy): Promise<Linea[]> {
  const todas: Linea[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const contenido = await (await doc.getPage(n)).getTextContent()
    const trozos = (contenido.items as { str: string; transform: number[]; width: number }[])
      .filter((it) => it.str?.trim())
      .map((it) => ({ x: it.transform[4], fin: it.transform[4] + it.width, y: it.transform[5], t: it.str.trim() }))
      .sort((a, b) => b.y - a.y || a.x - b.x)
    const pagina: Linea[] = []
    for (const tr of trozos) {
      const l = pagina.find((x) => Math.abs(x.y - tr.y) <= 3)
      if (l) l.celdas.push(tr); else pagina.push({ y: tr.y, celdas: [tr] })
    }
    for (const l of pagina) {
      l.celdas.sort((a, b) => a.x - b.x)
      const unidas: Celda[] = []
      for (const c of l.celdas) {
        const u = unidas[unidas.length - 1]
        if (u && c.x - u.fin < 4) { u.t += (c.x - u.fin > 0.8 ? ' ' : '') + c.t; u.fin = c.fin } else unidas.push({ ...c })
      }
      l.celdas = unidas
    }
    todas.push(...pagina)
  }
  return todas
}

/** Si hay un renglón de títulos con descripción y precio, alinea cada celda a su columna */
function alinearTabla(lineas: Linea[]): unknown[][] | null {
  const idx = lineas.findIndex((l) => l.celdas.some((c) => ENC_DESC.test(c.t)) && l.celdas.some((c) => ENC_PRECIO.test(c.t)))
  if (idx < 0) return null
  const cols = lineas[idx].celdas
  const centro = (c: { x: number; fin: number }) => (c.x + c.fin) / 2
  const filas: unknown[][] = [cols.map((c) => c.t)]
  for (const l of lineas.slice(idx + 1)) {
    const fila: string[] = cols.map(() => '')
    for (const c of l.celdas) {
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

// ───────────── OCR ─────────────
async function lineasPorOcr(doc: pdfjs.PDFDocumentProxy, progreso?: Progreso): Promise<string[]> {
  progreso?.('El PDF no tiene texto legible: lo leo como imagen (puede tardar 1 o 2 minutos)…')
  const { createWorker, PSM } = await import('tesseract.js')
  const base = new URL(`${import.meta.env.BASE_URL}ocr`, location.href).href
  const worker = await createWorker('spa', 1, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base, gzip: true })
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_COLUMN, preserve_interword_spaces: '1' })
  const lineas: string[] = []
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      progreso?.(`Leyendo como imagen: página ${n} de ${doc.numPages}…`)
      const pagina = await doc.getPage(n)
      const vista = pagina.getViewport({ scale: 2.8 })
      const canvas = document.createElement('canvas')
      canvas.width = vista.width; canvas.height = vista.height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!
      await pagina.render({ canvas, canvasContext: ctx, viewport: vista }).promise
      // blanco y negro: saca fondos de color (renglones resaltados) que confunden al OCR
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
      limpiarImagen(img)
      ctx.putImageData(img, 0, 0)
      const { data } = await worker.recognize(canvas)
      lineas.push(...data.text.split('\n'))
    }
  } finally {
    await worker.terminate()
  }
  return lineas
}

/** Blanco y negro + borra las líneas de los recuadros (largas rectas horizontales/verticales) */
function limpiarImagen(img: ImageData) {
  const { width: w, height: h, data: d } = img
  const negro = new Uint8Array(w * h)
  for (let i = 0, p = 0; i < d.length; i += 4, p++) negro[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2] > 170 ? 0 : 1
  const borrar = new Uint8Array(w * h)
  const minH = Math.round(w * 0.08), minV = Math.round(h * 0.025)
  for (let y = 0; y < h; y++) {
    let ini = -1
    for (let x = 0; x <= w; x++) {
      const b = x < w && negro[y * w + x]
      if (b && ini < 0) ini = x
      if (!b && ini >= 0) { if (x - ini >= minH) for (let k = ini; k < x; k++) borrar[y * w + k] = 1; ini = -1 }
    }
  }
  for (let x = 0; x < w; x++) {
    let ini = -1
    for (let y = 0; y <= h; y++) {
      const b = y < h && negro[y * w + x]
      if (b && ini < 0) ini = y
      if (!b && ini >= 0) { if (y - ini >= minV) for (let k = ini; k < y; k++) borrar[k * w + x] = 1; ini = -1 }
    }
  }
  for (let p = 0, i = 0; p < negro.length; p++, i += 4) {
    const v = negro[p] && !borrar[p] ? 0 : 255
    d[i] = d[i + 1] = d[i + 2] = v
  }
}
