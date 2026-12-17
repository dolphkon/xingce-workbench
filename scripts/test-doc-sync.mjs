// 回归：知识库跨设备同步——打开文档不刷新时间戳（防本地旧版压制云端新版）+ 同步落地实时刷新
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const src = readFileSync(new URL('../src/features/knowledge/DocWorkspace.tsx', import.meta.url), 'utf8')
let n = 0
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1 }

// ① 脏标记：只有真实编辑才写库
ok(/const dirtyRef = useRef\(false\)/.test(src), '需有脏标记 ref')
ok(/if \(!doc \|\| !docId \|\| !dirtyRef\.current\) return/.test(src),
  'saveNow 必须在无编辑时直接返回，不写库、不刷新 updatedAt')
ok(/onChangeBlocks=\{\(next\) => \{\s*dirtyRef\.current = true/.test(src), '正文块编辑需置脏')
ok(/const update = \(patch: Partial<KnowledgeDoc>\) => \{\s*dirtyRef\.current = true/.test(src), '标题编辑需置脏')

// ② 单调时间戳：本地编辑始终晚于已加载版本（含其它设备时间），避免设备时钟偏差导致写输
ok(/dirtyRef\.current = false\s*\n\s*\/\/ 单调时间戳/.test(src), '保存时先清脏标记')
ok(/const now = Math\.max\(Date\.now\(\), loadedUpdatedAtRef\.current \+ 1\)/.test(src),
  '保存时间戳需单调，确保本地新版在仲裁中胜出')

// ③ 切换/加载文档时重置脏标记并记录已加载版本
ok(/dirtyRef\.current = false\s*\n\s*loadedUpdatedAtRef\.current = Number\(cached\.updatedAt \?\? 0\)/.test(src),
  '加载文档需重置脏标记并记录版本基线')

// ④ 同步落地/另一设备写入后，无未保存编辑时用最新内容刷新正在查看的文档
ok(/if \(!docId \|\| dirtyRef\.current\) return\s*\n\s*const fresh = docs\.find\(\(d\) => d\.id === docId\)/.test(src),
  '有未保存编辑时不打断书写，否则查找最新文档')
ok(/if \(incoming <= loadedUpdatedAtRef\.current\) return/.test(src), '仅当云端版本更新时才刷新')
ok(/\}, \[docs, docId\]\)/.test(src), '需监听 docs 变化实时刷新')
ok(/setBlocks\(fresh\.blocks\?\.length \? fresh\.blocks : markdownToBlocks\(fresh\.content\)\)/.test(src),
  '刷新时优先使用云端 blocks，兼容旧 content')

// ⑤ 不得回到「无条件 Date.now() 写库」的旧行为
ok(!/const saved = \{ \.\.\.doc, blocks, content: blocksToMarkdown\(blocks\), updatedAt: Date\.now\(\) \}/.test(src),
  '不得无条件用 Date.now() 覆盖 updatedAt')

console.log(`doc-sync: ${n}/${n} 断言通过`)
