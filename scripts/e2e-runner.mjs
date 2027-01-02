// 统一 E2E 入口：自动启动/关闭 Vite，依次运行全部浏览器用例，任一失败即整体失败。
// 用法：npm run test:e2e；可用 E2E_PORT / CHROME_PATH 覆盖端口与浏览器路径。
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.E2E_PORT) || 5173
const BASE = `http://localhost:${PORT}/`
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const SCRIPTS = [
  // e2e-workbench.mjs 已退役：其测试的「试卷题目校对/添加工作台」已从在线刷题页移除
  // （题目维护统一在题库管理页），新界面主路径由 e2e-bank-sets.mjs 覆盖。
  'e2e-bank-import.mjs',
  'e2e-bank-sets.mjs',
  'e2e-bank-material-layout.mjs',
  'e2e-real-exam.mjs',
  'e2e-bank-seed.mjs',
  'e2e-bank-images-order.mjs',
  'e2e-bank-image-sync.mjs',
  'e2e-bank-cache-quota.mjs',
  'e2e-answer-review.mjs',
  'e2e-owner-migration.mjs',
  'e2e-bank-index.mjs',
  'e2e-material-group.mjs',
  'e2e-material-boundaries.mjs',
  'e2e-bank-edit-sync.mjs',
  'e2e-editor-placeholder.mjs',
  'e2e-selection-stability.mjs',
  'e2e-cross-block-selection.mjs',
  'e2e-cross-block-no-highlight.mjs',
  'e2e-cross-block-highlight-lifecycle.mjs',
  'e2e-cross-block-realops.mjs',
  'e2e-cross-ops-boundaries.mjs',
  'e2e-cross-format-clipboard.mjs',
  'e2e-cross-wordlike.mjs',
  'e2e-selection-unified.mjs',
  'e2e-selection-wordlike-fixes.mjs',
  'e2e-clipboard-selection.mjs',
  'e2e-contextmenu-selection.mjs',
  'e2e-multiselect-residual.mjs',
  'e2e-selection-cancel.mjs',
  'e2e-macos-selection-cancel.mjs',
  'e2e-slash-menu.mjs',
  'e2e-editing-keys.mjs',
  'e2e-heading-hint-formula.mjs',
  'e2e-editor-number-list.mjs',
  'e2e-bullet-indent.mjs',
  'e2e-enter-ordered-list.mjs',
  'e2e-doc-sketch.mjs',
  'e2e-editor-images-outline.mjs',
  'e2e-editor-outline-context.mjs',
  'e2e-editor-toolbar.mjs',
  'e2e-editor-format-preserve.mjs',
  'e2e-exam-category.mjs',
  'e2e-bank-mistake-sync.mjs',
  'e2e-inline-formula.mjs',
  'e2e-analysis-image-scale.mjs',
  'e2e-mistake-image-backfill.mjs',
  'e2e-eb-sync.mjs',
  'e2e-doc-sync.mjs',
  'e2e-sync-entry.mjs',
  'e2e-sync-autolink.mjs',
  'e2e-editor-format-delete.mjs',
  'e2e-clear-format-all.mjs',
  'e2e-clear-format-rich.mjs',
  'e2e-link-insert.mjs',
  'e2e-editor-typora.mjs',
  'e2e-newline-no-paragraph-spacing.mjs',
  'e2e-typing-performance.mjs',
  'e2e-cloud-session-recovery.mjs',
  'e2e-local-reset.mjs',
  'e2e-button-system.mjs',
  'e2e-modal-portal.mjs',
  'e2e-cross-highlight-cancel.mjs',
  'e2e-login-persistence.mjs',
  'e2e-cross-page-ipad-lock.mjs',
  'e2e-editor-attach.mjs',
  'e2e-insert-document.mjs',
  'e2e-quote-callout.mjs',
  'e2e-outline-flowus.mjs',
  'e2e-sidebar-collapse.mjs',
  'e2e-sidebar-tree.mjs',
  'e2e-mobile-knowledge.mjs',
  'e2e-ipad-cloud-paper.mjs',
  'e2e-ipad-mistake-image.mjs',
]

async function waitForServer(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return
    } catch {
      // 服务尚未就绪，继续等待
    }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
  throw new Error(`Vite 未在 ${timeoutMs}ms 内就绪：${url}`)
}

function runScript(name) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', name)], {
      cwd: ROOT,
      env: { ...process.env, E2E_BASE: BASE, CHROME_PATH: CHROME },
      stdio: 'inherit',
    })
    child.on('error', () => resolve(1))
    child.on('exit', (code) => resolve(code ?? 1))
  })
}

const server = spawn('npm', ['run', 'dev', '--', '--port', String(PORT)], {
  cwd: ROOT,
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverLog = ''
server.stdout?.on('data', (chunk) => { serverLog += String(chunk) })
server.stderr?.on('data', (chunk) => { serverLog += String(chunk) })

let stopped = false
const stopServer = () => {
  if (stopped || server.exitCode !== null) return
  stopped = true
  server.kill('SIGTERM')
}
process.on('exit', stopServer)
process.on('SIGINT', () => { stopServer(); process.exit(130) })

try {
  await waitForServer(BASE)
  console.log(`E2E 服务就绪：${BASE}`)
} catch (err) {
  console.error(String(err))
  console.error(serverLog.slice(-2000))
  stopServer()
  process.exit(1)
}

const failed = []
for (const name of SCRIPTS) {
  console.log(`\n===== E2E: ${name} =====`)
  const code = await runScript(name)
  if (code !== 0) failed.push(name)
}
stopServer()

if (failed.length) {
  console.error(`\nE2E FAIL（${failed.length}/${SCRIPTS.length}）：${failed.join(', ')}`)
  process.exit(1)
}
console.log(`\nE2E PASS（${SCRIPTS.length}/${SCRIPTS.length}）`)
process.exit(0)
