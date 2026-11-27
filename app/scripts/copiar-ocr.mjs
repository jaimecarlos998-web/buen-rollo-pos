// Copia los archivos del OCR (tesseract) a public/ocr para servirlos desde la propia app
import { cpSync, mkdirSync } from 'node:fs'
const dest = new URL('../public/ocr/', import.meta.url)
mkdirSync(dest, { recursive: true })
const nm = new URL('../node_modules/', import.meta.url)
cpSync(new URL('tesseract.js/dist/worker.min.js', nm), new URL('worker.min.js', dest))
for (const f of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'])
  cpSync(new URL(`tesseract.js-core/${f}`, nm), new URL(f, dest))
cpSync(new URL('@tesseract.js-data/spa/4.0.0_best_int/spa.traineddata.gz', nm), new URL('spa.traineddata.gz', dest))
console.log('OCR copiado a public/ocr')
