// detailPath 回归：错题/母题 ID 含 # 等 URL 保留字符时，详情链接必须编码，
// 且 react-router v6 的 matchRoutes（useParams 底层）能把参数完整还原。
// 复现 bug：云端套卷错题 ID 形如「2027年国考卷#118」，旧代码直接拼 /mistakes/${id}，
// HashRouter 把 #118 当 fragment 截断，useParams 拿到残缺 ID → 详情显示「不存在或已被删除」。
import { matchRoutes } from '@remix-run/router'
import { detailPath } from '../node_modules/.cache/arch-uid.mjs'

let pass = 0
let fail = 0
function ok(name, cond) {
  if (cond) { pass++; console.log('  ✓', name) }
  else { fail++; console.error('  ✗', name) }
}

const idWithHash = '2027年国家公务员录用考试《行测》题（行政执法卷网友回忆版）#118'
const plainId = '0b941ecc-f1f3-45ef-afae-f36356e8e36a'
const idWithSlash = '题库/管理#7'

console.log('detailPath 编码 + react-router 还原闭环：')

// 1. 含 # 的 ID：编码后不含裸 #，能被 matchRoutes 完整还原
const encoded = detailPath('/mistakes', idWithHash)
ok('含 # ID 生成的路径不含裸 #', !encoded.slice('/mistakes/'.length).includes('#'))
ok('含 # ID 用 %23 编码', encoded.includes('%23'))
const m1 = matchRoutes([{ path: '/mistakes/:id' }], encoded)
ok('含 # ID 经 useParams 完整还原', m1?.[0]?.params?.id === idWithHash)

// 2. 普通 UUID：编码后不变，仍能还原
const encoded2 = detailPath('/mistakes', plainId)
ok('普通 UUID 路径不变', encoded2 === `/mistakes/${plainId}`)
const m2 = matchRoutes([{ path: '/mistakes/:id' }], encoded2)
ok('普通 UUID 完整还原', m2?.[0]?.params?.id === plainId)

// 3. 同时含 / 和 # 的 ID：斜杠编码为 %2F，不会被当成路径分隔符
const encoded3 = detailPath('/mistakes', idWithSlash)
ok('含 / ID 编码为 %2F', encoded3.includes('%2F'))
const m3 = matchRoutes([{ path: '/mistakes/:id' }], encoded3)
ok('含 / 与 # ID 完整还原', m3?.[0]?.params?.id === idWithSlash)

// 4. 反证：旧写法（不编码）确实会截断
const broken = `/mistakes/${idWithHash}`
const m4 = matchRoutes([{ path: '/mistakes/:id' }], broken)
ok('旧写法确实拿不到完整 ID（证明 bug 存在）', m4?.[0]?.params?.id !== idWithHash)

// 5. 查库闭环：库里按完整 ID 存储，修复后 useParams 还原的 ID 能命中，残缺 ID 命中不了
const store = new Map([[idWithHash, { id: idWithHash, title: '第118题' }]])
ok('修复后还原的 ID 能查到错题', store.has(m1[0].params.id))
ok('修复前截断的 ID 查不到（详情页误报不存在的直接原因）', !store.has(m4[0].params.id))

console.log(`\n通过 ${pass} / ${pass + fail}`)
if (fail) process.exit(1)
