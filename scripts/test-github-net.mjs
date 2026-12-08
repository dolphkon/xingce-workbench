/**
 * GitHub 网络层回归测试：验证超时控制与错误归一化，杜绝「永久连接中…」。
 * 运行前需先 esbuild 打包 githubNet.ts → node_modules/.cache/github-net.mjs
 */
import { githubFetch, normalizeGithubNetworkError, GithubTimeoutError, GITHUB_TIMEOUT_MS } from '../node_modules/.cache/github-net.mjs'

const originalFetch = globalThis.fetch
let passed = 0
let failed = 0

function check(name, cond, detail = '') {
  if (cond) { passed += 1; console.log(`  ✅ ${name}`) }
  else { failed += 1; console.log(`  ❌ ${name}${detail ? ' :: ' + detail : ''}`) }
}

async function run() {
  console.log('GitHub 网络层超时与错误归一化：')

  // 1. 超时：fetch 模拟真实行为——挂起但监听 AbortSignal，abort 时以 AbortError reject
  globalThis.fetch = (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => {
      const e = new Error('The operation was aborted')
      e.name = 'AbortError'
      reject(e)
    })
  })
  let timeoutThrown = false
  const t0 = Date.now()
  try {
    await githubFetch('https://api.github.com/user', undefined, 60)
  } catch (err) {
    timeoutThrown = err instanceof GithubTimeoutError
  }
  const elapsed = Date.now() - t0
  check('挂起请求在超时后抛 GithubTimeoutError', timeoutThrown)
  check('超时及时触发（<1000ms）', elapsed < 1000, `实际 ${elapsed}ms`)

  // 2. 正常响应：透传 Response
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '{}' })
  const okResp = await githubFetch('https://api.github.com/user', undefined, 1000)
  check('正常响应被透传', okResp && okResp.status === 200)

  // 3. 网络异常归一化：TypeError（断网/CORS）→ 明确中文提示
  const netMsg = normalizeGithubNetworkError(new TypeError('Failed to fetch'))
  check('断网/CORS 归一化含「无法连接 GitHub」', netMsg.includes('无法连接 GitHub'), netMsg)
  check('断网提示含可操作指引（检查网络/代理）', netMsg.includes('网络') && netMsg.includes('代理'), netMsg)

  // 4. 超时错误归一化：含「超时」与「网络」指引
  const timeoutMsg = normalizeGithubNetworkError(new GithubTimeoutError())
  check('超时错误归一化含「超时」', timeoutMsg.includes('超时'), timeoutMsg)
  check('超时提示含网络指引', timeoutMsg.includes('网络'), timeoutMsg)

  // 5. 未知错误也不吞：返回非空可读文案
  const unknownMsg = normalizeGithubNetworkError(new Error('boom'))
  check('未知异常返回非空可读文案', unknownMsg.length > 0 && unknownMsg.includes('boom'), unknownMsg)
  const nullMsg = normalizeGithubNetworkError(null)
  check('null 异常返回兜底文案', nullMsg.length > 0, nullMsg)

  // 6. 常量合理性：超时在 5~30 秒之间（既不过短误伤，也不过长卡死）
  check('默认超时在 5~30 秒', GITHUB_TIMEOUT_MS >= 5000 && GITHUB_TIMEOUT_MS <= 30000, `${GITHUB_TIMEOUT_MS}ms`)

  globalThis.fetch = originalFetch
  console.log(`\nGitHub 网络层：${passed}/${passed + failed} 通过`)
  if (failed > 0) process.exit(1)
}

void run().catch((err) => {
  globalThis.fetch = originalFetch
  console.error('测试脚本异常：', err)
  process.exit(1)
})
