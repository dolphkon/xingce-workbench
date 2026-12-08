#!/usr/bin/env node
/**
 * sync-obsidian-bank.mjs — 把 Obsidian 题库（唯一真相源）同步到主站官方题库
 *
 * 用法：node scripts/sync-obsidian-bank.mjs
 *
 * 流程：
 *   1. 调用 vault 的 build.js 重新生成 questions.json（保证读到最新 md）
 *   2. 读取主站 src/data/officialBank.json 作为基底（保留 source/category/时间戳等已清洗字段）
 *   3. 逐题同步 vault 的 stem/options/answer/analysis/material/module
 *   4. 把 md 里的 ![[图片]] 转成 base64 DataURL 写入 images 字段，并从文本中移除 wikilink
 *   5. 写回 officialBank.json；输出 JSON 报告（changed=true 表示内容有实质变化，需发布）
 *
 * 设计要点：
 *   - 幂等：不更新时间戳，重复运行结果完全一致，便于自动化判断是否真的需要发布
 *   - 保守：只同步内容字段；保留主站已清洗的 source、category；vault 删除的题不自动删除（仅在报告列出）
 *   - 自包含：仅用 Node 内置模块
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PROJECT = path.resolve(HERE, '..')
const VAULT = process.env.OBSIDIAN_VAULT || '/Users/kondolph/WorkBuddy/xingce-vault'
const OUT_FILE = path.join(PROJECT, 'src', 'data', 'officialBank.json')
const META_FILE = path.join(PROJECT, 'src', 'data', 'officialBankMeta.json')
const INDEX_FILE = path.join(PROJECT, 'src', 'data', 'bank', 'index.json')
const BUILD_SCRIPT = path.join(VAULT, 'build.js')
const BANK_DIR = path.join(VAULT, '01-题库')
const VAULT_Q_JSON = path.join(VAULT, 'data', 'questions.json')

const MODULE_ALIAS = { 常识判断: '常识', 政治: '政治理论' }

/** 建 vault 内全部图片的索引：小写文件名 → 绝对路径 */
function indexImages(root) {
  const map = new Map()
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['.obsidian', '.git', 'node_modules'].includes(entry.name)) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(entry.name)) {
        if (!map.has(entry.name.toLowerCase())) map.set(entry.name.toLowerCase(), full)
      }
    }
  }
  if (fs.existsSync(root)) walk(root)
  return map
}

const MIME = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', gif: 'gif', webp: 'webp', bmp: 'bmp', svg: 'svg+xml' }

/**
 * 从文本中抽出 ![[图片名]]，转 DataURL；返回清洗后的文本与图片数组。
 * 同一题多张图按出现顺序保留，去重避免重复嵌入。
 */
function extractImages(text, imageIndex, vault) {
  const images = []
  const seen = new Set()
  const re = /!\[\[([^\]|]+\.(?:png|jpe?g|gif|webp|bmp|svg))\]\]/gi
  const cleaned = String(text ?? '').replace(re, (_match, rawName) => {
    const name = rawName.trim().toLowerCase()
    const file = imageIndex.get(name) || imageIndex.get(path.basename(name))
    if (!file) {
      console.error(`[警告] 图片未找到：${rawName}`)
      return ''
    }
    if (seen.has(file)) return ''
    seen.add(file)
    const ext = path.extname(file).slice(1).toLowerCase()
    const data = fs.readFileSync(file).toString('base64')
    images.push(`data:image/${MIME[ext] || 'png'};base64,${data}`)
    return ''
  })
  // 清掉 wikilink 后收尾换行，避免题干末尾残留空行
  return { text: cleaned.replace(/\n{3,}/g, '\n\n').trim(), images }
}

/** 选项对象 {A,B,C,D} → 定长数组；已是数组则补齐到 4 项 */
function normalizeOptions(raw) {
  const arr = Array.isArray(raw)
    ? raw.slice(0, 4)
    : ['A', 'B', 'C', 'D'].map((c) => (raw && typeof raw === 'object' ? raw[c] ?? '' : ''))
  return [...arr.map((v) => String(v ?? '').trim()), ...Array(4 - arr.length).fill('')].slice(0, 4)
}

/**
 * 拆题阶段 AI 推导答案 → 主站 aiDerivation。
 * derivedAt 用笔记创建时间而非同步时间，保证重复同步不产生无意义变更。
 */
function toAiDerivation(q) {
  const answer = String(q.aiAnswer ?? '').toUpperCase().replace(/[^A-D]/g, '')
  if (!answer) return undefined
  const parsed = Date.parse(String(q.created || ''))
  return {
    answer,
    confidence: String(q.aiConfidence ?? '').toLowerCase() === 'high' ? 'high' : 'low',
    derivedAt: Number.isFinite(parsed) ? parsed : 0,
  }
}

/** 判断两题的内容字段是否一致（不含 source/category/时间戳等基底字段） */
function contentChanged(a, b) {
  const keys = ['stem', 'material', 'analysis', 'answer', 'module', 'no', 'subModule']
  for (const k of keys) if ((a[k] ?? '') !== (b[k] ?? '')) return true
  if (JSON.stringify(a.options) !== JSON.stringify(b.options)) return true
  if (JSON.stringify(a.images ?? []) !== JSON.stringify(b.images ?? [])) return true
  if (JSON.stringify(a.aiDerivation ?? null) !== JSON.stringify(b.aiDerivation ?? null)) return true
  return false
}

/**
 * 种子签名：题库内容（含 base64 图片）的指纹。
 * 前端启动时只读 officialBankMeta.json（几十字节）比对签名，不一致才去加载 670KB 的题库 chunk，
 * 因此签名必须完全跟随内容变化——图片内容变更也要能被检测到。
 */
function seedSignature(list) {
  const hash = crypto.createHash('sha1')
  for (const q of list) {
    hash.update(
      [
        q.id,
        q.stem ?? '',
        q.material ?? '',
        q.analysis ?? '',
        q.answer ?? '',
        q.module ?? '',
        String(q.no ?? ''),
        q.subModule ?? '',
        (q.options ?? []).join('\u0001'),
        (q.images ?? []).join('\u0002'),
        JSON.stringify(q.aiDerivation ?? null),
      ].join('\u0003'),
    )
    hash.update('\u0004')
  }
  return hash.digest('hex').slice(0, 16)
}

// ---- 主流程 ----
if (!fs.existsSync(BUILD_SCRIPT)) {
  console.error(`[失败] vault build.js 不存在：${BUILD_SCRIPT}`)
  process.exit(1)
}
if (!fs.existsSync(OUT_FILE)) {
  console.error(`[失败] 主站题库不存在：${OUT_FILE}`)
  process.exit(1)
}

// 1. 重跑 vault build，确保读到最新 md
execFileSync(process.execPath, [BUILD_SCRIPT], { cwd: VAULT, stdio: 'pipe' })
const payload = JSON.parse(fs.readFileSync(VAULT_Q_JSON, 'utf8'))
const imageIndex = indexImages(VAULT)

// 2. 读基底
const beforeRaw = fs.readFileSync(OUT_FILE, 'utf8')
const before = JSON.parse(beforeRaw)
const byId = new Map(before.map((q) => [q.id.replace(/^ob-/, ''), q]))

// 3. 同步
const updated = []
const added = []
const untouched = []
const usedIds = new Set()

for (const q of payload.questions) {
  const rawId = String(q.id ?? '').trim()
  if (!rawId) continue
  usedIds.add(rawId)
  const mdFile = path.join(BANK_DIR, q.file || '')
  const mdText = fs.existsSync(mdFile) ? fs.readFileSync(mdFile, 'utf8') : ''
  const stemImg = extractImages(q.stem, imageIndex, VAULT)
  const matImg = extractImages(q.material, imageIndex, VAULT)
  const anaImg = extractImages(q.analysis, imageIndex, VAULT)
  const images = [...stemImg.images, ...matImg.images, ...anaImg.images]
  const base = byId.get(rawId)
  const next = {
    id: base?.id || `ob-${rawId}`,
    category: base?.category || (String(q.answer ?? '').length > 1 ? '多选题' : '单选题'),
    module: MODULE_ALIAS[q.module] || q.module || '常识',
    material: matImg.text,
    stem: stemImg.text,
    options: normalizeOptions(q.options),
    answer: String(q.answer ?? '').toUpperCase().replace(/[^A-D]/g, ''),
    analysis: anaImg.text,
    images,
    source: base?.source || String(q.source ?? ''),
    no: typeof q.no === 'number' ? q.no : base?.no,
    subModule: q.subModule || base?.subModule || '',
    createdAt: base?.createdAt ?? Date.parse(q.created || '') ?? Date.now(),
    updatedAt: base?.updatedAt ?? Date.now(),
  }
  const aiDerivation = toAiDerivation(q)
  if (aiDerivation) next.aiDerivation = aiDerivation
  if (images.length) next.hasImage = true
  else if (base && 'hasImage' in base) delete next.hasImage

  if (!base) {
    added.push(rawId)
    updated.push(next)
  } else if (contentChanged(base, next)) {
    updated.push(next)
  } else {
    untouched.push(base)
  }
}

const removed = before.filter((q) => !usedIds.has(q.id.replace(/^ob-/, ''))).map((q) => q.id)

// 保持原顺序：在基底顺序上替换/追加
const finalList = before.map((q) => {
  const rawId = q.id.replace(/^ob-/, '')
  return updated.find((u) => u.id === `ob-${rawId}`) || q
})
for (const q of updated) {
  if (!finalList.some((x) => x.id === q.id)) finalList.push(q)
}

const afterRaw = JSON.stringify(finalList, null, 2) + '\n'
const changed = afterRaw !== beforeRaw
if (changed) fs.writeFileSync(OUT_FILE, afterRaw, 'utf8')

// 种子版本元数据：供前端启动时做增量合并判断（内容不变则不重写，保持 git 干净）
const imageCount = finalList.reduce((n, q) => n + (q.images?.length || 0), 0)
const sig = seedSignature(finalList)
const metaRaw = JSON.stringify({ sig, total: finalList.length, imageCount }, null, 2) + '\n'
const metaBefore = fs.existsSync(META_FILE) ? fs.readFileSync(META_FILE, 'utf8') : ''
const metaChanged = metaRaw !== metaBefore
if (metaChanged) fs.writeFileSync(META_FILE, metaRaw, 'utf8')

// 分层索引 sig 必须与种子元数据一致（test-owner / e2e-bank-index 会校验），随同步一起维护
if (fs.existsSync(INDEX_FILE)) {
  const indexRaw = fs.readFileSync(INDEX_FILE, 'utf8')
  try {
    const index = JSON.parse(indexRaw)
    if (index.sig !== sig) {
      index.sig = sig
      fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2) + '\n', 'utf8')
    }
  } catch {
    // 索引格式异常时不阻断题库同步，由单测暴露
  }
}

const report = {
  changed,
  total: finalList.length,
  updated: updated.filter((u) => byId.has(u.id.replace(/^ob-/, ''))).map((u) => u.id),
  added: added.map((id) => `ob-${id}`),
  removedFromVault: removed,
  imageCount,
  aiDerivationCount: finalList.filter((q) => q.aiDerivation).length,
  seedSig: sig,
  metaChanged,
  outFile: OUT_FILE,
}
console.log(JSON.stringify(report, null, 2))
