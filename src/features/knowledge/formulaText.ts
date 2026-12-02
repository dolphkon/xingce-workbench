/**
 * 公式 OCR 文本归一化：把识别结果收敛到 blockEditing / BlockEditor 中公式渲染器支持的语法。
 * 纯函数，不依赖 DOM，便于单独回归。
 */

const FULL_WIDTH_OFFSET = 0xfee0

/** 全角 ASCII（含中文标点括号）转半角，OCR 常把公式里的字母数字识别成全角 */
function toHalfWidth(value: string): string {
  return value.replace(/[\uFF01-\uFF5E]/g, (char) => String.fromCharCode(char.charCodeAt(0) - FULL_WIDTH_OFFSET))
    .replace(/。/g, '.')
    .replace(/，/g, ',')
    .replace(/：/g, ':')
}

const SYMBOLS: Record<string, string> = {
  'α': '\\alpha', 'β': '\\beta', 'γ': '\\gamma', 'δ': '\\delta', 'θ': '\\theta', 'λ': '\\lambda',
  'μ': '\\mu', 'σ': '\\sigma', 'φ': '\\phi', 'ω': '\\omega', 'π': '\\pi',
  '×': '\\times', '÷': '\\div', '±': '\\pm', '≤': '\\le', '≥': '\\ge', '≠': '\\ne', '≈': '\\approx', '∞': '\\infty',
  '−': '-', '–': '-', '—': '-', '⋅': '\\times', '·': '\\times',
}

/**
 * OCR 输出 → 可读公式源码：
 * 1. 合并被识别成多行的公式；
 * 2. 全角转半角；
 * 3. √(...)/√x 转 \\sqrt{...}（渲染器只认带花括号的形式）；
 * 4. Unicode 数学符号转渲染器认识的 LaTeX 命令。
 */
export function normalizeFormulaText(raw: string): string {
  let out = toHalfWidth(raw.replace(/\r/g, ''))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('')

  // 根号必须先处理：直接替换成 \sqrt 会丢失后面括号/字符的分组信息
  out = out.replace(/√\(([^()]+)\)/g, '\\sqrt{$1}')
  out = out.replace(/√([A-Za-z0-9])/g, '\\sqrt{$1}')

  Object.entries(SYMBOLS).forEach(([symbol, replacement]) => {
    out = out.split(symbol).join(replacement)
  })

  // 多余空白会让公式看起来断成一截截；运算符两侧留一个空格更利于阅读
  return out.replace(/\s+/g, ' ').trim()
}
