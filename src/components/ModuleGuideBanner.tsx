import { getModuleGuide } from '../lib/moduleGuide'

/**
 * 行测模块作答说明横幅（粉笔风格）。
 * 题库管理套卷列表与前台在线刷题套卷共用，保证推送前后显示一致。
 * count 由调用方按当前套卷该模块题目数动态传入。
 */
export default function ModuleGuideBanner({ module, count }: { module: string; count: number }) {
  const guide = getModuleGuide(module)
  if (!guide || count <= 0) return null
  return (
    <div className="module-guide-banner" data-module={module}>
      <div className="module-guide-art" aria-hidden="true">
        <svg viewBox="0 0 160 64" preserveAspectRatio="xMaxYMid slice">
          <path d="M96 64 C112 40 132 28 160 24 L160 64 Z" fill="currentColor" opacity=".16" />
          <path d="M120 64 C132 48 146 40 160 38 L160 64 Z" fill="currentColor" opacity=".12" />
        </svg>
      </div>
      <div className="module-guide-title">{guide.label}（{count}题）</div>
      <div className="module-guide-desc">{guide.description}</div>
    </div>
  )
}
