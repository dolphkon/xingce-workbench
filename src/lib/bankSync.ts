/**
 * 题库后台 ↔ 在线试卷 的题目转换工具。
 *
 * 错题库、母题库与题库模块互相独立：错题录入/编辑只写 mistakes store，
 * 不会回写 bank，也不会出现在任何套卷里。题库数据以实际拆题入库为准。
 */
import { put, readCachedAll } from './db'
import { formatOptionText, formatQuestionText, questionCategory, splitQuizTitle, uid } from './utils'
import { BANK_MODULES, type BankQuestion, type Paper, type QuizQuestion } from '../types'

/** 把试卷题转成题库题目，供「编辑题库」弹窗预填；existing 用于保留题库原 ID 与创建时间 */
export function quizToBankQuestion(q: QuizQuestion, existing?: BankQuestion): BankQuestion {
  const { material: encodedMaterial, stem } = splitQuizTitle(q.title)
  const material = q.material ?? encodedMaterial
  const cleanAnswer = q.answer.trim().toUpperCase().replace(/[^A-D]/g, '')
  const isModule = (value?: string) => Boolean(value && BANK_MODULES.includes(value as (typeof BANK_MODULES)[number]))
  const now = Date.now()
  return {
    id: existing?.id ?? uid(),
    category: questionCategory(cleanAnswer),
    module: isModule(q.type) ? q.type : (isModule(existing?.module) ? existing!.module : BANK_MODULES[0]),
    material,
    stem: formatQuestionText(stem),
    options: q.options.map((o) => formatOptionText(o)),
    answer: cleanAnswer,
    analysis: formatQuestionText(q.analysis || ''),
    source: existing?.source || '在线试卷拆题',
    // 题号与原始顺序以题库为准（拆题入库时的顺序），避免旧 Paper 的过期快照覆盖回来
    no: existing?.no ?? q.no,
    order: existing?.order ?? q.order,
    materialGroupId: q.materialGroupId ?? existing?.materialGroupId,
    materialHtml: q.materialHtml ?? existing?.materialHtml,
    subModule: q.subModule ?? existing?.subModule,
    sourcePage: q.page ?? existing?.sourcePage,
    hasImage: (q.images?.length ?? 0) > 0,
    imageNote: q.imageNote ?? existing?.imageNote,
    aiDerivation: q.aiDerivation ?? existing?.aiDerivation,
    answerReview: q.answerReview ?? existing?.answerReview,
    images: q.images ?? [],
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  }
}

/** 把题库编辑结果回写为试卷题，保留试卷题 ID 与套卷模板上下文 */
export function bankQuestionToQuiz(b: BankQuestion, base?: QuizQuestion): QuizQuestion {
  return {
    id: base?.id ?? b.id,
    title: b.material ? `【共用材料】${b.material}【题目】${b.stem}` : b.stem,
    options: b.options,
    answer: b.answer,
    analysis: b.analysis,
    type: b.module,
    subType: base?.subType,
    subModule: b.subModule ?? base?.subModule,
    point: base?.point,
    hasImage: b.hasImage ?? b.images.length > 0,
    imageNote: b.imageNote ?? base?.imageNote,
    // 题库是唯一真源：题号/顺序/材料字段一律以题库为准，旧 Paper 快照不得回退覆盖。
    // 校对清空某字段时必须能真正清除，否则前台仍显示旧内容（编辑不生效）。
    no: b.no,
    order: b.order,
    material: b.material || undefined,
    materialHtml: b.materialHtml || undefined,
    materialGroupId: b.materialGroupId || undefined,
    images: b.images,
    section: base?.section,
    page: base?.page,
    favorite: base?.favorite,
    aiDerivation: b.aiDerivation ?? base?.aiDerivation,
    answerReview: b.answerReview ?? base?.answerReview,
  }
}

/**
 * 把整份套卷的题目同步到在线题库，供按模块组卷与批量答案管理复用。
 * 以试卷题 ID 作为题库 ID：重复推送同一份卷只更新记录，不会生成重复题。
 */
export async function syncPaperToBank(paper: Paper): Promise<{ synced: number; skipped: number }> {
  const existing = new Map(readCachedAll('bank').map((item) => [item.id, item]))
  let synced = 0
  let skipped = 0
  for (const question of paper.questions) {
    if (!question.title.trim()) { skipped += 1; continue }
    const previous = existing.get(question.id)
    await put('bank', quizToBankQuestion(question, previous))
    synced += 1
  }
  return { synced, skipped }
}
