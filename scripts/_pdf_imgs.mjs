import fs from 'fs'
import * as pdfjs from 'pdfjs-dist'
const data = new Uint8Array(fs.readFileSync('/tmp/gk2027.pdf'))
const doc = await pdfjs.getDocument({ data, useSystemFonts: true }).promise
let total=0
for (let i = 1; i <= doc.numPages; i++) {
  const page = await doc.getPage(i)
  const opList = await page.getOperatorList()
  let imgs=0
  for (let j=0;j<opList.fnArray.length;j++) if (opList.fnArray[j]===opList.OPS?.paintImageXObject || opList.fnArray[j]===57) imgs++
  if(imgs>0){ console.log(`page ${i}: ${imgs} images`); total+=imgs }
}
console.log('TOTAL image draws', total)
