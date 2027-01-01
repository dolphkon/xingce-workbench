/**
 * 公考模块分类体系：模块（如言语理解）→ 题型（如片段阅读）→ 考点（如主旨概括）。
 * 模块支持自定义增删，题型/考点随模块维护；错题与母题通过「考点」自动关联。
 */
export interface QuestionCategory {
  id: string
  /** 数据归属：一期写本地常量，三期多用户时切为真实用户 id */
  owner?: string
  name: string
  types: string[]
  points: string[]
  /** 题型 → 该题型可用考点；未配置的题型沿用模块全部考点 */
  typePoints?: Record<string, string[]>
  /** 所属考试类别（模块按类别独立管理）；缺省视为「行测」，兼容历史数据 */
  examCategory?: string
  createdAt: number
  updatedAt: number
}

/** 错题库/专项刷题的考试类别，左侧竖排 tab 由此驱动 */
export const EXAM_CATEGORIES = ['行测', '模考行测', '职测A类', '职测C类', '模考职测A类', '模考职测C类'] as const
export type ExamCategory = (typeof EXAM_CATEGORIES)[number]
export const DEFAULT_EXAM_CATEGORY: ExamCategory = '行测'

/** 历史数据无 examCategory 时统一归到「行测」，保证老错题不丢失 */
export function examCategoryOf(value?: string): ExamCategory {
  return EXAM_CATEGORIES.find((c) => c === value) ?? DEFAULT_EXAM_CATEGORY
}

export interface SeedCategory {
  name: string
  types: string[]
  points: string[]
  typePoints?: Record<string, string[]>
}

/** 首次使用时预置的公考模块（可自由增删/修改） */
export const DEFAULT_CATEGORIES: SeedCategory[] = [
  {
    name: '言语理解',
    types: ['片段阅读', '逻辑填空', '语句表达', '篇章阅读'],
    points: ['主旨概括', '意图判断', '细节理解', '标题选择', '语句排序', '词语辨析', '语句填空'],
    typePoints: {
      片段阅读: ['主旨概括', '意图判断', '细节理解', '标题选择'],
      逻辑填空: ['词语辨析', '语句填空'],
      语句表达: ['语句排序', '语句填空'],
      篇章阅读: ['主旨概括', '细节理解', '标题选择'],
    },
  },
  {
    name: '数量关系',
    types: ['数学运算', '数字推理'],
    points: ['工程问题', '行程问题', '排列组合', '概率问题', '几何问题', '利润问题', '容斥问题'],
  },
  {
    name: '判断推理',
    types: ['图形推理', '定义判断', '类比推理', '逻辑判断'],
    points: ['削弱论证', '加强论证', '翻译推理', '真假推理', '图形规律', '空间重构', '集合关系'],
    typePoints: {
      图形推理: ['图形规律', '空间重构'],
      定义判断: ['集合关系'],
      类比推理: ['集合关系'],
      逻辑判断: ['削弱论证', '加强论证', '翻译推理', '真假推理'],
    },
  },
  {
    name: '资料分析',
    types: ['文字材料', '表格材料', '图形材料', '综合材料'],
    points: ['增长率', '增长量', '比重', '平均数', '倍数', '混合增长', '隔年增长'],
  },
  {
    name: '常识判断',
    types: ['政治', '法律', '经济', '人文', '科技', '地理'],
    points: ['宪法', '民法典', '科技常识', '党史', '宏观经济', '文学常识'],
    typePoints: {
      政治: ['党史'],
      法律: ['宪法', '民法典'],
      经济: ['宏观经济'],
      人文: ['文学常识'],
      科技: ['科技常识'],
      地理: ['文学常识', '科技常识'],
    },
  },
  {
    name: '其他',
    types: ['申论', '面试'],
    points: ['归纳概括', '综合分析', '提出对策', '文章写作'],
    typePoints: {
      申论: ['归纳概括', '综合分析', '提出对策', '文章写作'],
      面试: ['综合分析', '提出对策'],
    },
  },
]

/** 兼容旧代码：默认模块名列表。实际选项由 categories store 动态提供。 */
export const QUESTION_TYPES: readonly string[] = DEFAULT_CATEGORIES.map((item) => item.name)
/** 兼容旧类型：现在允许自定义模块名，故为字符串 */
export type QuestionType = string

/** 掌握度三态：未掌握 → 掌握中 → 已掌握（已掌握自动移入归档库） */
export type Mastery = 'unmastered' | 'learning' | 'mastered'

/** 兼容旧版类型名（历史备份导入用） */
export type ReviewStatus = Mastery

export const MASTERY_LEVELS: { value: Mastery; label: string }[] = [
  { value: 'unmastered', label: '未掌握' },
  { value: 'learning', label: '掌握中' },
  { value: 'mastered', label: '已掌握' },
]

/** 兼容旧版常量名 */
export const REVIEW_STATUSES = MASTERY_LEVELS

/**
 * 读取掌握度，兼容历史 4 态数据：
 * 新录入 → 未掌握；待复盘 / 已复盘 → 掌握中；已掌握 → 已掌握。
 * 存储字段沿用 reviewStatus 以免历史数据丢失，但语义为掌握度。
 */
export function masteryOf(item: { reviewStatus?: string }): Mastery {
  const value = item.reviewStatus
  if (value === 'mastered' || value === 'learning' || value === 'unmastered') return value
  if (value === 'pending' || value === 'reviewed') return 'learning'
  return 'unmastered'
}

/** 兼容旧版函数名 */
export const reviewStatusOf = masteryOf

export function masteryLabel(status: Mastery): string {
  return MASTERY_LEVELS.find((s) => s.value === status)?.label ?? '未掌握'
}

export const reviewStatusLabel = masteryLabel

/** 掌握度对应的 chip 颜色类 */
export function masteryChip(status: Mastery): string {
  return { unmastered: 'chip-warning', learning: 'chip-primary', mastered: 'chip-success' }[status]
}

export const reviewStatusChip = masteryChip

/* ---------- 艾宾浩斯档位（iPad 端复盘写入，web 端只读展示） ----------
 * iPad 把档位状态写入云端 payload 的独立字段（ebStage/ebArchived/...），
 * web 端整包同步后这些字段已在本地，这里声明类型并提供统一读取函数。
 * 档位索引与 ipad-app.html 的 EB_LABELS 完全一致：0=D0 … 5=D30，6=归档。
 * web 端不推进档位，只做错题重做与查看；归档由 iPad 复盘流程驱动。
 */
export const EB_STAGE_LABELS = ['D0', 'D1', 'D3', 'D7', 'D15', 'D30', '归档'] as const
export const EB_ARCHIVED_STAGE = 6

/**
 * 读取档位索引：优先用 iPad 写入的真实 ebStage；
 * 旧题/纯 web 题无该字段时，按掌握度推算（与 iPad xcMasteryToStage 一致）：
 * 已掌握→归档(6)、掌握中→D7(3)、未掌握→D0(0)。这样 web 与 iPad 展示口径一致。
 */
export function ebStageOf(item: { ebStage?: number; ebArchived?: boolean; reviewStatus?: string }): number {
  if (item.ebArchived || masteryOf(item) === 'mastered') return EB_ARCHIVED_STAGE
  if (typeof item.ebStage === 'number') return Math.max(0, Math.min(EB_ARCHIVED_STAGE, item.ebStage))
  return masteryOf(item) === 'learning' ? 3 : 0
}

/** 档位节点文案：D0/D1/D3/D7/D15/D30/归档 */
export function ebStageLabel(item: { ebStage?: number; ebArchived?: boolean; reviewStatus?: string }): string {
  return EB_STAGE_LABELS[ebStageOf(item)]
}

/** 档位 chip 颜色：D0 警示、D1-D3 主色、D7+ 成功色、归档成功色 */
export function ebStageChip(item: { ebStage?: number; ebArchived?: boolean; reviewStatus?: string }): string {
  const s = ebStageOf(item)
  if (s >= EB_ARCHIVED_STAGE) return 'chip-success'
  if (s === 0) return 'chip-warning'
  if (s >= 4) return 'chip-success'
  return 'chip-primary'
}

/** 是否已归档：档位到归档 / ebArchived / web 历史「已掌握」三种口径统一 */
export function isArchived(item: { ebStage?: number; ebArchived?: boolean; reviewStatus?: string }): boolean {
  return ebStageOf(item) >= EB_ARCHIVED_STAGE
}

export interface Mistake {
  id: string
  /** 数据归属：一期写本地常量，三期多用户时切为真实用户 id */
  owner?: string
  title: string
  type: QuestionType
  options: string[]
  answer: string
  userAnswer: string
  analysis: string
  /** 解析富文本 HTML（支持内嵌图片：公式截图等），analysis 保留纯文本用于搜索/兼容 */
  analysisHtml?: string
  /** 复盘笔记（富文本 HTML，支持加粗/斜体/下划线/列表），与解析独立 */
  notes?: string
  tags: string[]
  /** 共用材料图表（与 images 题干专属图分开，避免重复渲染） */
  materialImages?: string[]
  images: string[]
  createdAt: number
  updatedAt: number
  lastReviewedAt?: number
  reviewCount: number
  correctCount: number
  motherId?: string
  source?: string
  /** 用户手填的正确率（0–100），与刷题统计相互独立 */
  accuracy?: number
  /** 所属模块 id（对应 QuestionCategory.id） */
  categoryId?: string
  /** 题型（模块下的 types 之一） */
  subType?: string
  /** 考点（模块下的 points 之一），错题与母题据此关联 */
  point?: string
  /** 是否关联母题：关闭后即使有历史考点也不参与自动关联 */
  linkMother?: boolean
  /** 掌握度：未掌握 / 掌握中 / 已掌握；已掌握的题目进入归档库、不再显示在错题库 */
  reviewStatus?: Mastery
  /** 艾宾浩斯档位索引（iPad 端写入）：0=D0,1=D1,2=D3,3=D7,4=D15,5=D30,6=归档；web 端只读展示 */
  ebStage?: number
  /** 艾宾浩斯是否已归档（与 ebStage>=6 等价，双保险） */
  ebArchived?: boolean
  /** 归档日期 YYYY-MM-DD */
  ebArchivedDate?: string
  /** 距下次到期天数（<=0 今日到期） */
  ebDueIn?: number
  /** 连续通过档数 */
  ebStreak?: number
  /** 今日最后一次复盘操作 {d:日期,k:操作,t:时间戳}，跨设备统计用 */
  ebLastReview?: { d: string; k: string; t: number }
  /** 关联题库后台记录 ID：录入错题时自动同步题库，编辑时按此 ID 更新同一条题库记录 */
  bankId?: string
  /** 题库类别（单选题/多选题），与题库后台保持一致 */
  category?: BankCategory
  /** 题库模块（六大固定模块之一），与题库后台保持一致 */
  module?: string
  /** 材料纯文本，与题库后台共用 */
  material?: string
  /** 材料富文本 HTML，与题库后台共用 */
  materialHtml?: string
  /** 所属考试类别（行测/职测A类/职测C类/模考行测/模考职测A类/模考职测C类），缺省视为行测 */
  examCategory?: string
}

/* ---------- 答案来源与校验 ---------- */

/**
 * 拆题阶段产生的 AI 初步答案。
 *
 * 拆题时即推导并随题目持久化，答案管理上传图片后只做比对，不再临时调用模型。
 * confidence='low' 表示信息不足（如图形题只有文字、选项/材料不完整），
 * 后续一律按「AI 不确定」处理，暂用图片识别答案并标记人工校验。
 */
export interface AiDerivation {
  /** A-D 字母，多选连写如 AB；空串表示 AI 未给出答案 */
  answer: string
  /** high：依据充分、结论唯一；low：不确定 */
  confidence: 'high' | 'low'
  derivedAt: number
}

/**
 * 图片识别答案与「拆题时 AI 推导答案」的核对结果。
 * 不一致或 AI 不确定时持久化该字段（status='conflict'）；一致时不落库，避免题库膨胀。
 */
export interface AnswerReview {
  /** conflict：两者不一致、待人工校验；resolved：人工已确认 */
  status: 'conflict' | 'resolved'
  /** 图片识别得到的答案 */
  ocrAnswer: string
  /** AI 推导的答案（未推导出时为空串） */
  aiAnswer: string
  /** AI 推导置信度 */
  aiConfidence: 'high' | 'low' | 'unknown'
  /** 标记来源：conflict=两者不一致；ai-uncertain=拆题时未推导或置信度低 */
  kind?: 'conflict' | 'ai-uncertain'
  /** 当前写入的答案（冲突时为暂用图片识别答案，需人工确认） */
  finalAnswer: string
  /** 数据来源说明 / 冲突原因 */
  reason?: string
  createdAt: number
  resolvedAt?: number
}

/* ---------- 在线刷题（文档转试卷） ---------- */

/** 由文档解析出的通用题目：可在在线试卷中作答，答错时并入错题库 */
export interface QuizQuestion {
  id: string
  /** 题干（已格式化文本） */
  title: string
  /** 选项文本，A-D；空数组表示非选择题 */
  options: string[]
  /** 正确答案，如 'A' / 'AB' / 文本 */
  answer: string
  /** 解析 */
  analysis: string
  /** 模块 / 题型名称 */
  type: string
  subType?: string
  /** 二级题型（图形推理/定义判断/类比推理/逻辑判断等） */
  subModule?: string
  point?: string
  images?: string[]
  /** 是否依赖图形/表格（扫描件可用 imageNote 文字化描述） */
  hasImage?: boolean
  /** 图形/表格的文字说明 */
  imageNote?: string
  /** 原文题号，供批量答案导入与原件核对 */
  no?: number
  /** 拆题入库时的原始顺序；无题号题目据此维持拆题顺序 */
  order?: number
  /** 共用材料纯文本（资料分析等一 material 多题干） */
  material?: string
  /** 共用材料富文本 HTML（含内嵌图片） */
  materialHtml?: string
  /** 共用材料组 ID，同组题干在刷题页左右分栏展示 */
  materialGroupId?: string
  /** 套卷模板：所属部分（如「第一部分 言语理解与表达」） */
  section?: string
  /** 套卷模板：原始页码 */
  page?: number
  /** 是否在试卷管理中收藏（星标） */
  favorite?: boolean
  /** 拆题阶段 AI 推导的初步答案；答案管理据此与图片识别结果比对 */
  aiDerivation?: AiDerivation
  /** 答案冲突 / AI 不确定待人工校验（由图片识别 + AI 推导核对产生） */
  answerReview?: AnswerReview
}

/** 一份由文档解析生成的在线试卷；上传一次可无限次刷题 */
export interface Paper {
  id: string
  /** 数据归属：一期写本地常量，三期多用户时切为真实用户 id */
  owner?: string
  title: string
  fileName: string
  fileType: string
  /** 保留原文档 DataURL，便于回看与重新解析 */
  fileData?: string
  questions: QuizQuestion[]
  /** 识别方式说明，如「PDF 文本层 + 规则切题」 */
  parseMethod: string
  questionCount: number
  /** 若来自知识库文档，记录来源文档 ID */
  sourceDocId?: string
  createdAt: number
  updatedAt: number
}

/** 一次在线刷题的历史记录 */
export interface PracticeRecord {
  id: string
  /** 数据归属：一期写本地常量，三期多用户时切为真实用户 id */
  owner?: string
  paperId: string
  paperTitle: string
  startedAt: number
  finishedAt: number
  /** 用时（秒） */
  elapsed: number
  total: number
  correct: number
  wrong: number
  skipped: number
  details: Array<{
    questionId: string
    title: string
    chosen: string
    answer: string
    correct: boolean
  }>
  createdAt: number
  updatedAt: number
}

/* ---------- FlowUs 式块文档 ---------- */
export type BlockType =
  | 'text' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'todo' | 'bullet' | 'number' | 'quote'
  | 'code' | 'table' | 'divider' | 'image' | 'video' | 'link' | 'docref' | 'attachment'

/** 块内附件：本地文件存 Base64 DataURL；在线文档存 url，fileData 为空 */
export interface DocAttachment {
  id: string
  name: string
  fileType: string
  fileData: string
  size: number
  /** 在线文档链接（腾讯文档/在线表格等），点击时新标签打开 */
  url?: string
  /** 引用项目文件栏里的文档：点击时应用内跳转到该文档，不新开标签 */
  docId?: string
}

export interface DocBlock {
  id: string
  type: BlockType
  /** contentEditable 块的富文本 HTML */
  html: string
  /** 纯文本，便于快捷输入、搜索与字数统计 */
  text: string
  checked?: boolean
  language?: string
  rows?: string[][]
  src?: string
  href?: string
  docId?: string
  /** 图片块显示宽度百分比（10~300，默认 100），随文档保存 */
  imgWidth?: number
  /** 段落对齐方式（选中文字工具条设置，随文档保存） */
  align?: 'left' | 'center' | 'right' | 'justify'
  /** 有序列表自定义序号（number 块）：纯数字会成为后续自动编号的起点，其他字符只影响本项 */
  numberLabel?: string
  /** 无序列表缩进层级（bullet 块）：0 一级，1 二级；双击空格进二级、Tab 回一级 */
  indent?: number
  /** 引用块标题（quote 块）：卡片顶部加粗标题，与正文分开存储 */
  quoteTitle?: string
  /** 附件列表（attachment 块） */
  attachments?: DocAttachment[]
}

/** 知识库文件夹（独立于文档，支持空文件夹与无限层级子文件夹） */
export interface KnowledgeFolder {
  id: string
  /** 数据归属：一期写本地常量，三期多用户时切为真实用户 id */
  owner?: string
  name: string
  /** 父文件夹 id；空值表示根目录 */
  parentId?: string | null
  createdAt: number
  updatedAt: number
}

export interface KnowledgeDoc {
  id: string
  /** 数据归属：一期写本地常量，三期多用户时切为真实用户 id */
  owner?: string
  title: string
  /** Markdown 纯文本，由 blocks 派生，用于预览与兼容旧数据 */
  content: string
  /** FlowUs 式块结构；新建与编辑的文档均以此为准 */
  blocks?: DocBlock[]
  /** 兼容旧数据：所属文件夹名称（现以 folderId 为准） */
  category: string
  /** 所属文件夹 id；空值表示未分类 */
  folderId?: string
  tags: string[]
  createdAt: number
  updatedAt: number
  /** 文档类型：markdown 文本 / 上传文件（PDF、图片等） */
  kind?: 'md' | 'file'
  /** 上传文件的原始文件名 */
  fileName?: string
  /** 上传文件 MIME 类型 */
  fileType?: string
  /** 上传文件内容（DataURL），用于在线预览与下载 */
  fileData?: string
  /** 绑定的腾讯文档在线编辑链接 */
  tencentUrl?: string
}

export interface MotherQuestion {
  id: string
  /** 数据归属：一期写本地常量，三期多用户时切为真实用户 id */
  owner?: string
  title: string
  type: QuestionType
  point: string
  modelAnswer: string
  keyPoints: string[]
  tags: string[]
  source?: string
  /** 用户手填的正确率（0–100） */
  accuracy?: number
  createdAt: number
  updatedAt: number
  /** 所属模块 id */
  categoryId?: string
  /** 题型 */
  subType?: string
  /** 题目图片（OCR 识别后保存） */
  images?: string[]
  /** 选项（OCR 识别时填充，母题可选用） */
  options?: string[]
}

/* ---------- 学习计划 ---------- */
export const STUDY_MODULES = ['言语', '判断', '资料', '图推', '数量', '时政', '常识'] as const
export type StudyModule = (typeof STUDY_MODULES)[number]

export const PLAN_MODES = ['学习', '刷题'] as const
/** 兼容旧数据中「专注」模式 */
export type PlanMode = (typeof PLAN_MODES)[number] | '专注'

export const PLAN_PRIORITIES = ['重要且紧急', '重要不紧急', '紧急不重要', '不紧急不重要'] as const
export type PlanPriority = (typeof PLAN_PRIORITIES)[number]

export interface PlanSubTask {
  id: string
  /** 学习：章节/知识点名称；刷题：题型 */
  type: string
  /** 学习：预计分钟；刷题：题量 */
  count: number
  /** 刷题：做对题数 */
  correct?: number
  /** 该子任务单独累计秒数 */
  elapsedSeconds?: number
  done?: boolean
}

/** 一次计时/补录记录，用于按天统计 */
export interface PlanSession {
  id: string
  startedAt?: number
  endedAt?: number
  seconds: number
  /** 手动补录的时长 */
  manual?: boolean
  subTaskId?: string
}

export interface StudyPlan {
  id: string
  /** 数据归属：一期写本地常量，三期多用户时切为真实用户 id */
  owner?: string
  module: StudyModule
  mode: PlanMode
  title: string
  description: string
  subTasks: PlanSubTask[]
  date: string // YYYY-MM-DD
  startTime?: string
  endTime?: string
  priority: PlanPriority
  completed: boolean
  elapsedSeconds: number
  timerStartedAt?: number
  /** 专项学习：课程/资料来源（网课平台、教材、自学等） */
  source?: string
  /** 专项学习：预计投入分钟 */
  targetMinutes?: number
  /** 刷题：总题量 */
  questionCount?: number
  /** 刷题：做对题数 */
  correctCount?: number
  /** 计时历史（用于按天统计） */
  sessions?: PlanSession[]
  /** 当前正在专注的子任务 */
  activeSubTaskId?: string
  createdAt: number
  updatedAt: number
}

/* ---------- 题库后台管理 ---------- */

/** 题库题目的两种类别 */
export type BankCategory = '单选题' | '多选题'
export const BANK_CATEGORIES: readonly BankCategory[] = ['单选题', '多选题']

/** 题库固定六大模块 */
export const BANK_MODULES = ['政治理论', '常识', '言语理解', '数量关系', '判断推理', '资料分析'] as const
export type BankModule = (typeof BANK_MODULES)[number]

/**
 * 题库后台中的一道题：图片识别后以 JSON 结构入库，每题唯一 ID。
 * 与普通错题（Mistake）解耦，可推送到错题编辑页继续加工。
 */
export interface BankQuestion {
  /** 唯一 ID */
  id: string
  /** 数据归属：一期写本地常量，三期多用户时切为真实用户 id */
  owner?: string
  /** 类别：单选题 / 多选题 */
  category: BankCategory
  /** 模块：六大固定模块之一 */
  module: string
  /** 材料纯文本（供搜索/拆题/推送错题使用） */
  material: string
  /** 材料富文本 HTML（含排版与内嵌图片；老题目为空，由 material 生成） */
  materialHtml?: string
  /** 题干 */
  stem: string
  /** 选项，A-D */
  options: string[]
  /** 正确答案字母，如 A / AB */
  answer: string
  /** 解析（纯文本，供搜索/iPad 兼容） */
  analysis: string
  /** 解析富文本 HTML（支持内嵌图片：公式截图等） */
  analysisHtml?: string
  /** 题目原图 DataURL */
  images: string[]
  /** 来源说明 */
  source?: string
  /** 原文题号，供按题号批量导入答案与原题核对 */
  no?: number
  /** 拆题入库时的原始顺序；无题号题目据此维持拆题顺序，避免随机 ID 导致乱序 */
  order?: number
  /** 共用材料组 ID：资料分析等题型多道题干共用一段材料时，同组题打相同标记，列表合并显示为「材料区 + 多题干区」 */
  materialGroupId?: string
  /** 二级题型（图形推理/定义判断/类比推理/逻辑判断等） */
  subModule?: string
  /** 来源 PDF 页码 */
  sourcePage?: number
  /** 是否依赖图形/表格 */
  hasImage?: boolean
  /** 图形/表格的文字描述 */
  imageNote?: string
  /** 拆题阶段 AI 推导的初步答案；答案管理据此与图片识别结果比对 */
  aiDerivation?: AiDerivation
  /** 答案冲突 / AI 不确定待人工校验（由图片识别 + AI 推导核对产生） */
  answerReview?: AnswerReview
  /** localStorage 降级缓存标记：图片二进制已剥离，真源在 IndexedDB */
  cacheLite?: boolean
  createdAt: number
  updatedAt: number
}

export interface BackupData {
  version: number
  exportedAt: number
  mistakes: Mistake[]
  docs: KnowledgeDoc[]
  mothers: MotherQuestion[]
  plans?: StudyPlan[]
  categories?: QuestionCategory[]
  folders?: KnowledgeFolder[]
  papers?: Paper[]
  practiceRecords?: PracticeRecord[]
  bank?: BankQuestion[]
}
