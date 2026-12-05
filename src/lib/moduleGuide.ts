/**
 * 行测六大模块作答说明（粉笔风格）。
 * 题库管理套卷列表与前台在线刷题套卷共用同一份配置，推送后天然同步。
 * 顺序与标准行测套卷一致；展示名比数据模块名更完整（如「常识」→「常识判断」）。
 */
export interface ModuleGuide {
  /** 数据中的模块名（BankQuestion.module / QuizQuestion.type） */
  key: string
  /** 展示名 */
  label: string
  /** 作答说明文案 */
  description: string
}

export const MODULE_GUIDES: ModuleGuide[] = [
  { key: '政治理论', label: '政治理论', description: '根据题目要求，在四个选项中选出一个最恰当的答案。' },
  { key: '常识', label: '常识判断', description: '根据题目要求，在四个选项中选出一个最恰当的答案。' },
  { key: '言语理解', label: '言语理解与表达', description: '本部分包括表达与理解两方面的内容。请根据题目要求，在四个选项中选出一个最恰当的答案。' },
  { key: '数量关系', label: '数量关系', description: '在这部分试题中，每道题呈现一段表述数字关系的文字，要求你迅速、准确地计算出答案。' },
  { key: '判断推理', label: '判断推理', description: '本部分包括图形推理、定义判断、类比推理与逻辑判断四种类型的试题，在四个选项中选出一个最恰当的答案。' },
  { key: '资料分析', label: '资料分析', description: '所给出的图、表、文字或综合性资料均有若干个问题要你回答。你应根据资料提供的信息进行分析、比较、计算和判断处理。' },
]

const GUIDE_MAP = new Map(MODULE_GUIDES.map((g) => [g.key, g]))

/** 取模块作答说明；非行测模块返回 null（调用方不渲染横幅） */
export function getModuleGuide(module: string | undefined | null): ModuleGuide | null {
  if (!module) return null
  return GUIDE_MAP.get(module) ?? null
}
