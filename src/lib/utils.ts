/**
 * 错题/母题详情路由：对 ID 做 URI 编码后再拼路径。
 * 云端套卷错题的 ID 形如「2027年国考卷#118」，直接拼进 HashRouter 路由时，
 * `#` 会被浏览器当成 URL fragment 分隔符，useParams 只能拿到截断前的残缺 ID，
 * 导致详情页查库为空并显示「不存在或已被删除」。用 encodeURIComponent 把
 * `#`→`%23`，react-router 匹配参数时会自动 decode 回完整 ID。
 */
export function detailPath(base: string, id: string): string {
  return `${base}/${encodeURIComponent(id)}`
}

/** 本地日期转 YYYY-MM-DD */
export function dateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** YYYY-MM-DD 转本地 Date */
export function fromDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}

/** 周日开始的一周七天 */
export function weekOf(date: Date): Date[] {
  const start = new Date(date)
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - start.getDay())
  return Array.from({ length: 7 }, (_, i) => {
    const day = new Date(start)
    day.setDate(start.getDate() + i)
    return day
  })
}

/** 秒数转小时（如 0.0h / 1.5h） */
export function formatHours(seconds: number): string {
  return `${(seconds / 3600).toFixed(1)}h`
}

/** 秒数转计时显示 mm:ss 或 h:mm:ss */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

export function uid(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

export function formatDate(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** 完整录入时间：YYYY-MM-DD HH:mm:ss（本地时间，精确到秒） */
export function formatFullDateTime(ts: number): string {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function daysAgo(ts: number): number {
  return Math.floor((Date.now() - ts) / 86_400_000)
}

export function pluralDays(ts: number): string {
  const days = daysAgo(ts)
  if (days <= 0) return '今天'
  if (days === 1) return '昨天'
  return `${days} 天前`
}

/**
 * 清除富文本转纯文本时遗留的「[图]」占位符。
 * 题目图片由 images 字段单独展示，题干里不应再出现占位文字。
 * 同时收敛因删除占位符产生的多余空格与空行。
 */
export function stripImagePlaceholder(text: string): string {
  return (text ?? '')
    .replace(/\[图\]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '')
    .trim()
}

/** 把试卷题的 title 拆成「共用材料 / 题干」，与题库材料字段互转 */
export function splitQuizTitle(title: string): { material: string; stem: string } {
  const parts = title.split('【题目】')
  if (parts.length === 2) {
    return { material: parts[0].replace(/^【共用材料】/, '').trim(), stem: parts[1].trim() }
  }
  return { material: '', stem: title.trim() }
}

/** 依据答案字母推断题目类别：单个字母为单选题，多个不同字母为多选题。
 * 答案为文本（填空/简答）或无字母时归为单选题。 */
export function questionCategory(answer?: string): '单选题' | '多选题' {
  const letters = (answer ?? '').toUpperCase().match(/[A-Z]/g) ?? []
  return new Set(letters).size > 1 ? '多选题' : '单选题'
}

/** 按逗号、空格、换行分割标签并去重 */
export function parseTags(input: string): string[] {
  return Array.from(
    new Set(
      input
        .split(/[,，\s\n]+/)
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  )
}

/**
 * 题干自动排版：清理 OCR／复制粘贴产生的多余空格，并把按图片宽度硬切的
 * 软换行合并为连续文本，由容器按自身宽度自动折行，避免右侧参差留白。
 * - 全角空格、制表符统一为普通空格
 * - 去除汉字之间、汉字与标点之间的多余空格（保留英文／数字内部空格）
 * - 类比推理的「对于／相当于／之于」两侧为语义空格，予以保留
 * - 单换行若非结构性分行（选项、序号、段落）则接到上一行；空行保留为段落
 *
 * 注意：选项文本请用 formatOptionText，本函数会清除汉字间空格（多空选项的分词空格会被吞）。
 */
export function formatQuestionText(input: string): string {
  if (!input) return ''
  // 类比推理结构助词两侧的空格是语义分隔（如「提纲挈领 对于 （ ） 相当于 德才兼备 对于 （ ）」），
  // 用零宽占位符锁住助词本身，使其后的空格不被 CJK 空格清理正则吞掉，末尾还原。
  const GUARD = '\u200b'
  // 收集所有受保护的空格片段，用「零宽字符 + 索引」占位，清理后按索引还原原空格
  const guarded: string[] = []
  const guard = (space: string) => {
    guarded.push(space)
    return GUARD + (guarded.length - 1) + GUARD
  }
  const guardAnalogy = (s: string) => s
    // 全角括号内的填空空格（ ）锁住
    .replace(/（(\s+)）/g, (_, sp: string) => `（${guard(sp)}）`)
    // 结构助词两侧的空格锁住
    .replace(/(\s+)(对于|相当于|之于)(\s+)/g, (_, a: string, word: string, b: string) => `${guard(a)}${word}${guard(b)}`)
    .replace(/(\s+)(对于|相当于|之于)/g, (_, sp: string, word: string) => `${guard(sp)}${word}`)
    .replace(/(对于|相当于|之于)(\s+)/g, (_, word: string, sp: string) => `${word}${guard(sp)}`)
  const restoreAnalogy = (s: string) => s
    .replace(new RegExp(`${GUARD}(\\d+)${GUARD}`, 'g'), (_, idx: string) => guarded[Number(idx)] ?? '')
  const withWideSpaces = guardAnalogy(input)
    .replace(/\r\n?/g, '\n')
    .replace(/[\u3000\t]+/g, ' ')

  // 汉字或中文标点（含全角引号、括号），这些字符之间的空格都属于冗余
  const cjkOrPunct = /([一-龥，。、；：？！）》」』】“”‘’…《「『（【()])\s+(?=[一-龥，。、；：？！）》」』】“”‘’…《「『（【()])/g

  const cleanedLines = withWideSpaces
    .split('\n')
    .map((line) => {
      let out = line.trim()
      // 汉字之间、汉字与中文标点之间、标点与标点之间的空格
      for (let i = 0; i < 3; i++) {
        const next = out.replace(cjkOrPunct, '$1')
        if (next === out) break
        out = next
      }
      // 数字/英文与全角括号之间的空格（如「9 (2019…）」）
      out = out.replace(/([A-Za-z0-9]) +([（(])/g, '$1$2')
      out = out.replace(/([）)]) +(?=[一-龥A-Za-z0-9])/g, '$1')
      // 中英文边界：多个空格收敛为一个，单个空格保留（如「分 2」）
      out = out.replace(/([一-龥])[ ]{2,}(?=[A-Za-z0-9])/g, '$1 ')
      out = out.replace(/([A-Za-z0-9])[ ]{2,}(?=[一-龥])/g, '$1 ')
      return out.replace(/[ ]{2,}/g, ' ')
    })

  // 结构性分行：下一行以选项/序号/段落标记开头时保留换行
  const isStructuralStart = (line: string) =>
    /^[A-Da-d][.．、：:）)]/.test(line) ||
    /^[①②③④⑤⑥⑦⑧⑨⑩]/.test(line) ||
    /^[（(][0-9一二三四五六七八九十]+[）)]/.test(line) ||
    /^[一二三四五六七八九十]+[、.]/.test(line) ||
    /^第[一二三四五六七八九十0-9]+[部分章节条]/.test(line) ||
    /^[0-9]+[.．、]/.test(line)

  const joinLine = (a: string, b: string) =>
    /[A-Za-z0-9]$/.test(a) && /^[A-Za-z0-9]/.test(b) ? `${a} ${b}` : a + b

  const merged: string[] = []
  for (const line of cleanedLines) {
    if (!line) {
      // 空行作为段落分隔，最多保留一个
      if (merged.length > 0 && merged[merged.length - 1] !== '') merged.push('')
      continue
    }
    const prev = merged[merged.length - 1]
    if (prev && !isStructuralStart(line)) {
      merged[merged.length - 1] = joinLine(prev, line)
    } else {
      merged.push(line)
    }
  }

  return restoreAnalogy(merged
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+|\n+$/g, '')
    .trim())
}

/**
 * 解析文本清洗：与题库/错题共用，保留用户分段换行（不套用题干的结构性并线规则），
 * 仅统一换行符、清理全角空格与行尾空白，保证两侧保存同一套解析、无格式损失。
 */
export function formatAnalysisText(input: string): string {
  return String(input ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u3000]+/g, ' ')
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * 选项文本专用排版。与 formatQuestionText 的关键区别：**保留汉字之间的单个空格**。
 *
 * 逻辑填空多空题的一个选项由多个空的答案组成，如「花拳绣腿 刻不容缓」「时刻 可移植性」，
 * 空格是「第一空答案 / 第二空答案」的语义分隔。formatQuestionText 会把这类空格当 OCR
 * 冗余清掉（导致「花拳绣腿刻不容缓」粘连），因此所有选项渲染点一律改用本函数。
 * 只做安全的归一：全角空格/制表符转半角、连续空格收敛为一个、去首尾空白、软换行转空格。
 */
export function formatOptionText(input: string): string {
  if (!input) return ''
  return input
    .replace(/\r\n?/g, ' ')
    .replace(/[\u3000\t]+/g, ' ')
    .replace(/[ ]{2,}/g, ' ')
    .trim()
}

/**
 * 资料分析材料自然段的起始标志。历史题库（2022/2023/2024 云南卷等）大量材料被 OCR
 * 写成一整行，但原文其实是多段；渲染时按这些成段标志自动断段，避免「一大坨文字」。
 * 只认段首句式，不会拆开同一段内的分句（如“其中山东…”不会误拆）。
 */
const MATERIAL_PARAGRAPH_START_RE = /^(?:分[^，。；]{1,8}看[，,]|(?:20|19)\d{2}年(?:\d{1,2}[-~～至]\d{1,2}月|\d{1,2}月份?|[，,])|(?:其中|另外|此外|同时|与此同时|其次|再次|最后|从[^，。；]{1,12}(?:看|来看|方面|情况)|截至|截止)[，,]|[一二三四五六七八九十]+[、.]|(?:图|表)\s*\d)/

/**
 * 把被 OCR 压成单行的超长材料按自然段标志断行；已有换行的材料原样保留（幂等）。
 * 仅对「整段材料只有一行」且足够长（>=140 字）且含句号的单行生效。
 *
 * 关键：已按原文分段的材料（如 2027 国考饲料工业材料，原文 4 段）逐行就是原文自然段，
 * 绝不能对其中每一行再次按「其中，/分品种看，/从…看，」断段——那会把原文 4 段
 * 拆成 8 段，破坏「排版与原文件一致（复刻）」。只有整则材料被压成单行时才需要断段。
 */
export function segmentMaterialParagraphs(input: string): string {
  const lines = String(input ?? '').replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean)
  // 多行材料 = 已按原文分段，逐行保留，绝不二次拆分
  if (lines.length > 1) return lines.join('\n')
  const out: string[] = []
  for (const line of lines) {
    if (line.length < 140 || !/[。！？]/.test(line)) {
      out.push(line)
      continue
    }
    const sentences = line.match(/[^。！？]+[。！？]+/g) || [line]
    let buffer = ''
    for (const raw of sentences) {
      const sentence = raw.trim()
      if (!sentence) continue
      if (buffer && MATERIAL_PARAGRAPH_START_RE.test(sentence)) {
        out.push(buffer)
        buffer = sentence
      } else {
        buffer += sentence
      }
    }
    if (buffer) out.push(buffer)
  }
  return out.join('\n')
}

/**
 * 资料分析「共用材料」专用排版：与 formatQuestionText 不同，
 * 材料的每一个换行都是真实段落（原文按自然段分行），必须保留分段，
 * 不能被当作 OCR 软换行合并掉。
 * v2：历史材料被 OCR 压成单行时，先按自然段标志自动断段，再逐段清理；
 * 已有换行的材料不会被再次拆分（幂等）。
 */
export function formatMaterialText(input: string): string {
  if (!input) return ''
  return segmentMaterialParagraphs(input)
    .replace(/[\u3000\t]+/g, ' ')
    .split('\n')
    .map((line) => line.trim().replace(/[ ]{2,}/g, ' '))
    .filter(Boolean)
    .join('\n')
}
