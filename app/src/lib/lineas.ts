// Convierte renglones de texto (de un PDF o de OCR) en filas de lista de precios.

const SIN_STOCK = /^sin\s*stock$/i
// "$ 1.234", "1.234,50", "$1234" y también "5 1.234" / "S 1.234" (el OCR a veces lee el $ como 5 o S)
export const PRECIO = /^(?:(?:\$|[Ss]{1,2})\s?|5\s)?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?$|^8\s\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/
const EMOJI = /[\p{Extended_Pictographic}\u2600-\u27BF\uFE0F\u200D]/gu

const limpiar = (s: string) => s.replace(EMOJI, ' ').replace(/[|_“”"«»]/g, ' ').replace(/\s+/g, ' ').trim()
/** Saca basura que el OCR lee en los íconos al principio del renglón ("E TIPO ARIEL", "5] ROPA…") */
const sinBasuraInicial = (s: string) => s
  .replace(/^[^\p{L}\d]+/u, '')
  .replace(/^(?:\S{1,2}\s+)+(?=[A-ZÁÉÍÓÚÑ]{3,})/u, '')
  .replace(/\s+[$%>][^\p{L}]*$/u, '') // restos de íconos al final ("$ 2", "%> 2")
const primeraPalabraMayus = (s: string) => { const w = s.split(' ')[0] ?? ''; return w.length >= 3 && /\p{L}/u.test(w) && w === w.toUpperCase() }

/**
 * Lista "libre": cada renglón con precio(s) al final es un producto.
 * - Si hay varias columnas de precio (Lista 1, Lista 2…) salen como columnas separadas.
 * - Renglones sin precio en MAYÚSCULAS son títulos de sección; los productos que empiezan
 *   en minúscula ("Limón", "Jazmín") se nombran con el título: "CONCENTRADO TEXTIL · Limón".
 * - "COD 10" dentro del nombre se separa como código.
 */
export function parsearLineas(lineas: string[]): unknown[][] {
  const filas: string[][] = []
  let titulo = ''
  let nombresPrecios: string[] = []
  for (const cruda of lineas) {
    const partes = cruda.replace(/\s*\|\s*/g, '  ').split(/\s{2,}/).map((p) => limpiar(p)).filter(Boolean)
    if (!partes.length) continue
    const precios: string[] = []
    while (partes.length > 1 && (PRECIO.test(partes[partes.length - 1]) || SIN_STOCK.test(partes[partes.length - 1]))) {
      precios.unshift(partes.pop()!)
    }
    const texto = sinBasuraInicial(partes.join(' '))
    const listas = texto.match(/LISTA\s*\d/gi)
    if (listas && listas.length >= 2) nombresPrecios = listas.map((l) => l.replace(/\s+/g, ' ').replace(/lista/i, 'Lista'))
    if (!precios.length) {
      const sinListas = texto.replace(/LISTA\s*\d/gi, '').trim()
      if (primeraPalabraMayus(sinListas) && sinListas.length <= 60 && !/PRECIO/i.test(sinListas)) titulo = sinListas
      continue
    }
    if (!/\p{L}{2,}/u.test(texto)) continue
    let nombre = texto, codigo = ''
    const cod = nombre.match(/\bCOD\.?\s*(\w+)/i)
    if (cod) { codigo = cod[1]; nombre = nombre.replace(cod[0], ' ').replace(/\s+/g, ' ').trim() }
    if (!primeraPalabraMayus(nombre) && titulo) nombre = `${titulo} · ${nombre}`
    filas.push([codigo, nombre, ...precios.map((p) => (SIN_STOCK.test(p) ? '' : p.replace(/^(?:[Ss]{1,2}\s?|[58]\s)(?=\d)/, '$ ').replace(/^\$(?=\d)/, '$ ')))])
  }
  const n = Math.max(1, ...filas.map((f) => f.length - 2))
  const titulos = ['Código', 'Descripción', ...Array.from({ length: n }, (_, i) => nombresPrecios[i] ?? (n > 1 ? `Precio ${i + 1}` : 'Precio'))]
  return [titulos, ...filas.map((f) => [...f, ...Array(n + 2 - f.length).fill('')])]
}

