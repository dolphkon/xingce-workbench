import fs from 'fs'
import * as pdfjs from 'pdfjs-dist'
import { createCanvas, ImageData, Path2D, DOMMatrix } from '@napi-rs/canvas'
globalThis.ImageData = ImageData
globalThis.Path2D = Path2D
globalThis.DOMMatrix = DOMMatrix
const outDir = '/tmp/gk2027_pages'
fs.mkdirSync(outDir, { recursive: true })
const data = new Uint8Array(fs.readFileSync('/tmp/gk2027.pdf'))
const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise
const SCALE = 2
for (let i = 1; i <= doc.numPages; i++) {
  const page = await doc.getPage(i)
  const vp = page.getViewport({ scale: SCALE })
  const canvas = createCanvas(Math.floor(vp.width), Math.floor(vp.height))
  const ctx = canvas.getContext('2d')
  await page.render({ canvasContext: ctx, viewport: vp }).promise
  const buf = canvas.toBuffer('image/png')
  fs.writeFileSync(`${outDir}/page_${String(i).padStart(2,'0')}.png`, buf)
  if (i<=2 || i%10===0) console.log(`page ${i} saved ${Math.floor(vp.width)}x${Math.floor(vp.height)} ${buf.length}B`)
}
console.log('DONE pages', doc.numPages)
