// 跨段富文本剪贴板载荷：序列化/反序列化、纯文本降级、块级属性合并与光标落点回归
import assert from 'node:assert/strict'
import {
  KB_BLOCKS_MIME,
  serializeClipboardPayload,
  parseClipboardPayload,
  piecesToPlainText,
  mergeClipboardPieces,
  blocksFromPieces,
  stashClipboardPayload,
  readCachedPayload,
} from '../node_modules/.cache/clipboard-blocks.mjs'

// Node 无 session/localStorage：单测注入内存桩（同时挂 window 供 storage 兜底层读取）
const makeStorage = () => {
  const store = new Map()
  return {
    store,
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }
}
const store = makeStorage()
const localStore = makeStorage()
globalThis.sessionStorage = store
globalThis.localStorage = localStore
globalThis.window = { sessionStorage: store, localStorage: localStore }

assert.equal(KB_BLOCKS_MIME, 'application/x-xingce-blocks')

const pieces = [
  { type: 'h2', html: '<b>标题</b>', text: '标题', align: 'center' },
  {
    type: 'bullet', html: '<span style="color:#f00">二级项</span>', text: '二级项',
    indent: 1, numberLabel: undefined,
  },
  {
    type: 'number', html: '第一项', text: '第一项', numberLabel: '7、',
  },
  {
    type: 'quote', html: '<i>引用正文</i>', text: '引用正文', quoteTitle: '来源标题',
  },
  { type: 'todo', html: '待办', text: '待办', checked: true },
]

// ① JSON 载荷无损往返
const raw = serializeClipboardPayload(pieces)
const parsed = parseClipboardPayload(raw)
assert.ok(parsed, '自定义载荷应可解析')
assert.deepEqual(parsed.pieces.map((p) => p.type), ['h2', 'bullet', 'number', 'quote', 'todo'])
assert.deepEqual(parsed.pieces.map((p) => p.html), pieces.map((p) => p.html))
assert.equal(parsed.pieces[0].align, 'center')
assert.equal(parsed.pieces[1].indent, 1)
assert.equal(parsed.pieces[2].numberLabel, '7、')
assert.equal(parsed.pieces[3].quoteTitle, '来源标题')
assert.equal(parsed.pieces[4].checked, true)

// ② 非法/空载荷安全拒绝
assert.equal(parseClipboardPayload(''), null)
assert.equal(parseClipboardPayload('not json'), null)
assert.equal(parseClipboardPayload(JSON.stringify({ v: 1, source: 'other', pieces: [] })), null)
assert.equal(parseClipboardPayload(JSON.stringify({ v: 1, source: 'xingce-blocks', pieces: [{ type: 'script' }] })).pieces[0].type, 'text')

// ③ 纯文本降级：每段一行，保留空段
assert.equal(piecesToPlainText(pieces), '标题\n二级项\n第一项\n引用正文\n待办')
assert.equal(piecesToPlainText([{ type: 'text', html: '', text: '' }]), '')

// ④ 折叠光标处粘贴多段：保留全部块属性，head/tail 接到首/末段，光标落末段粘贴内容之后
const base = [
  { id: 'a', type: 'text', html: '前缀', text: '前缀' },
  { id: 'b', type: 'h1', html: '后缀', text: '后缀' },
]
const merged = mergeClipboardPieces({
  all: base,
  lo: 0,
  hi: 0,
  head: { html: '前', text: '前' },
  tail: { html: '后', text: '后' },
  pieces,
})
assert.ok(merged)
assert.equal(merged.next.length, 6)
assert.equal(merged.next[0].id, 'a')
assert.equal(merged.next[0].type, 'h2')
assert.equal(merged.next[0].align, 'center')
assert.equal(merged.next[0].text, '前标题')
assert.equal(merged.next[1].type, 'bullet')
assert.equal(merged.next[1].indent, 1)
assert.equal(merged.next[2].type, 'number')
assert.equal(merged.next[2].numberLabel, '7、')
assert.equal(merged.next[3].type, 'quote')
assert.equal(merged.next[3].quoteTitle, '来源标题')
assert.equal(merged.next[4].type, 'todo')
assert.equal(merged.next[4].checked, true)
assert.equal(merged.next[5].text, '后缀')
assert.equal(merged.caret.blockId, merged.next[4].id)
assert.equal(merged.caret.offset, '待办'.length)

// ⑤ 跨段选区替换：中间块全删、首尾块保留 head/tail，新插入块 id 不重复
const all = [
  { id: 'p0', type: 'text', html: '头', text: '头' },
  { id: 'p1', type: 'text', html: '删一', text: '删一' },
  { id: 'p2', type: 'text', html: '删二', text: '删二' },
  { id: 'p3', type: 'text', html: '尾', text: '尾' },
]
const replaced = mergeClipboardPieces({
  all,
  lo: 0,
  hi: 2,
  head: { html: '头', text: '头' },
  tail: { html: '', text: '' },
  pieces: pieces.slice(0, 2),
})
assert.ok(replaced)
assert.equal(replaced.next.length, 3)
assert.equal(replaced.next[0].id, 'p0')
assert.equal(replaced.next[0].type, 'h2')
assert.equal(replaced.next[0].text, '头标题')
assert.equal(replaced.next[1].type, 'bullet')
assert.equal(replaced.next[1].indent, 1)
assert.equal(replaced.next[2].id, 'p3')
assert.equal(replaced.next[2].text, '尾')
assert.equal(new Set(replaced.next.map((b) => b.id)).size, replaced.next.length)

// ⑥ 单段片段：head + 片段 + tail 合并到同一块，光标在片段末尾、tail 之前
const single = mergeClipboardPieces({
  all: base,
  lo: 0,
  hi: 0,
  head: { html: '<b>前</b>', text: '前' },
  tail: { html: '后', text: '后' },
  pieces: [pieces[0]],
})
assert.ok(single)
assert.equal(single.next.length, 2)
assert.equal(single.next[0].type, 'h2')
assert.equal(single.next[0].align, 'center')
assert.equal(single.next[0].text, '前标题后')
assert.equal(single.caret.blockId, 'a')
assert.equal(single.caret.offset, '前标题'.length)

// ⑦ 空输入安全返回
assert.equal(mergeClipboardPieces({ all, lo: 0, hi: 0, head: { html: '', text: '' }, tail: { html: '', text: '' }, pieces: [] }), null)
assert.equal(mergeClipboardPieces({ all, lo: 9, hi: 9, head: { html: '', text: '' }, tail: { html: '', text: '' }, pieces }), null)

// ⑧ 复制缓存：纯文本归一化匹配还原、不一致拒绝、尾部换行/CRLF/NBSP 容错、损坏安全
store.store.set('xingce-clip-payload-v1', '{broken json')
assert.equal(readCachedPayload('损坏缓存不命中'), null, '缓存损坏时安全返回 null')
assert.ok(blocksFromPieces(pieces).map((b) => b.type).join(',') === 'h2,bullet,number,quote,todo', '片段可独立成块并保留块类型')

stashClipboardPayload(piecesToPlainText(pieces), serializeClipboardPayload(pieces))
const cachedRaw = readCachedPayload('标题\n二级项\n第一项\n引用正文\n待办')
assert.ok(cachedRaw, '纯文本一致时应命中缓存')
const cachedPayload = parseClipboardPayload(cachedRaw)
assert.ok(cachedPayload && cachedPayload.pieces[0].type === 'h2' && cachedPayload.pieces[1].indent === 1)
assert.ok(localStore.store.has('xingce-clip-payload-v1'), '缓存同时写入 localStorage 供跨页签还原')
assert.equal(readCachedPayload('别的文本'), null, '纯文本不一致时不得命中缓存')
// 宿主/系统剪贴板常追加尾部换行、把换行改成 CRLF、把空格换成 NBSP：必须仍能命中，否则退化为纯文本拆块
assert.ok(readCachedPayload('标题\n二级项\n第一项\n引用正文\n待办\n'), '尾部追加换行仍应命中缓存')
assert.ok(readCachedPayload('标题\r\n二级项\r\n第一项\r\n引用正文\r\n待办'), 'CRLF 换行仍应命中缓存')
assert.equal(readCachedPayload('标题\n二级项\n第一项\n引用正文\n待办X'), null, '内容不同不命中')
assert.ok(readCachedPayload('标题\u00a0\n二级项\n第一项\n引用正文\n待办  \n'), '行尾空白/NBSP 差异仍应命中缓存')
assert.equal(readCachedPayload(''), null)

console.log('PASS: 跨段富文本剪贴板载荷序列化、块属性还原与合并光标落点')
