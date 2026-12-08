/**
 * GitHub 网络层通用工具：超时控制 + 错误归一化。
 *
 * 背景：连接 GitHub 时所有请求直连 api.github.com。国内网络下 fetch 可能
 * 既不 resolve 也不 reject（连接挂起），导致 UI 永久停在「连接中…」。
 * 这里用 AbortController 给每个请求加硬超时，并把任意异常归一化为可展示的中文提示。
 *
 * 本模块刻意不依赖 window / 项目其它模块，便于在 Node 单测中直接导入验证。
 */

/** 单次 GitHub API 请求超时（毫秒）。国内网络不通时 10s 内给出明确反馈，而非永久转圈。 */
export const GITHUB_TIMEOUT_MS = 10_000

/** 超时专用错误类型，便于上层区分「网络挂起」与「鉴权失败」。 */
export class GithubTimeoutError extends Error {
  constructor(message = '连接 GitHub 超时') {
    super(message)
    this.name = 'GithubTimeoutError'
  }
}

/**
 * 带硬超时的 fetch。超时后 abort 请求并抛 GithubTimeoutError；
 * 其余网络异常（DNS/连接被拒/CORS）原样抛出，由 normalizeGithubNetworkError 归一化。
 */
export async function githubFetch(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number = GITHUB_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } catch (err) {
    if (controller.signal.aborted) throw new GithubTimeoutError('连接 GitHub 超时（10 秒无响应）')
    throw err
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 把任意 fetch 异常归一化为可展示的中文提示。
 * 覆盖：超时、断网/CORS、以及未知异常，绝不吞错、绝不返回空串。
 */
export function normalizeGithubNetworkError(err: unknown): string {
  if (err instanceof GithubTimeoutError) {
    return `${err.message}。请检查网络：国内访问 GitHub 可能不稳定，可切换网络或使用代理后重试`
  }
  if (err instanceof TypeError) {
    // 浏览器 fetch 在断网 / DNS 失败 / CORS 被拒时统一抛 TypeError: Failed to fetch
    return '无法连接 GitHub（网络不可达或被浏览器拦截）。请检查网络、关闭拦截插件，或切换网络/使用代理后重试'
  }
  const message = err instanceof Error ? err.message : ''
  return message ? `连接 GitHub 失败：${message}` : '连接 GitHub 失败，请稍后重试'
}
