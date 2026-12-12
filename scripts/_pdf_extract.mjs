import fs from 'fs'
import * as pdfjs from 'pdfjs-dist'
const data = new Uint8Array(fs.readFileSync('/tmp/gk2027.pdf'))
const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise
console.log('PAGES=', doc.numPages)
let all = ''
for (let i = 1; i <= doc.numPages; i++) {
  const page = await doc.getPage(i)
  const tc = await page.getTextContent()
  // 按行重组：利用 transform[5] (y) 分组
  const items = tc.items.filter(it => 'str' in it && it.str.trim())
  const rows = new Map()
  for (const it of items) {
    const y = Math.round(it.transform[5])
    const x = it.transform[4]
    if (!rows.has(y)) rows.set(y, [])
    rows.get(y).push({ x, s: it.str })
  }
  const ykeys = [...rows.keys()].sort((a,b) => b-a)
  let pageText = ''
  for (const y of ykeys) {
    const line = rows.get(y).sort((a,b)=>a.x-b.x).map(o=>o.s).join('')
    pageText += line + '\n'
  }
  all += `\n===== PAGE ${i} =====\n` + pageText
}
fs.writeFileSync('/tmp/27gk.txt', all)
console.log('WROTE chars=', all.length)
