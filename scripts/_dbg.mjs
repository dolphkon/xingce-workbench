import { chromium } from 'playwright-core'
const b=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true})
const p=await b.newPage()
await p.goto('http://localhost:5173/')
await p.goto('http://localhost:5173/#/question-bank')
await p.waitForSelector('.page-title')
await p.waitForTimeout(800)
// 注入两题
console.log('setup', await p.evaluate(async()=>{
  const {listAll,put}=await import('/src/lib/db.ts')
  const all=await listAll('bank')
  const src=(all[0]?.source||'').split(' · ')[0]
  const g=all.filter(q=>(q.source||'').startsWith(src)).slice(0,2)
  const shared='E2E共用材料段落：某省2025年粮食产量同比增长百分之五。'
  for(let i=0;i<g.length;i++) await put('bank',{...g[i],module:'资料分析',material:shared,materialHtml:'',materialGroupId:'mat-e2e-shared-group',no:60+i,stem:`E2E共用材料设问${i+1}？`,updatedAt:Date.now()})
  return {src, ids:g.map(q=>q.id)}
}))
await p.reload(); await p.waitForSelector('.bank-item'); await p.waitForTimeout(1000)
console.log('after reload', await p.evaluate(async()=>{
  const {listAll}=await import('/src/lib/db.ts')
  const all=await listAll('bank')
  return all.filter(q=>(q.materialGroupId||'').includes('e2e')).map(q=>({no:q.no,mgid:q.materialGroupId,stem:q.stem?.slice(0,20)}))
}))
await p.locator('.qb-inline-search input').fill('E2E共用材料设问'); await p.waitForTimeout(500)
console.log('DOM groups', await p.locator('.bank-shared-group').count())
console.log('DOM items', (await p.locator('.bank-item-stem').allTextContents()).slice(0,5))
await b.close()
