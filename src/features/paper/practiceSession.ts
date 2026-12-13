/**
 * 交卷落库逻辑：题库首页与独立真题页共用。
 * 答错的题按题 ID 去重进错题库，同时写入一条 practiceRecords 供统计与难度计算。
 */
import { put, readCachedAll } from '../../lib/db'
import { uid } from '../../lib/utils'
import type { Mistake, Paper, PracticeRecord } from '../../types'

/** PaperExamRunner 的 ExamResult 结构子集，避免循环依赖 */
export interface PracticeResultInput {
  id: string
  title: string
  chosen: string
  answer: string
  correct: boolean
}

export async function savePracticeSession(
  paper: Paper,
  results: PracticeResultInput[],
  elapsed: number,
  refreshRecords?: () => void,
): Promise<PracticeRecord> {
  const now = Date.now()
  const wrongResults = results.filter((result) => result.chosen && !result.correct)
  const cachedMistakes = new Map(readCachedAll('mistakes').map((item) => [item.id, item]))

  await Promise.all(wrongResults.map(async (result) => {
    const index = results.indexOf(result)
    const question = paper.questions[index]
    const found = cachedMistakes.get(question.id)
    // 资料分析的图片是共用材料（图表），单独落到 materialImages；
    // 其他模块的图才是题干专属图，避免错题库把图表重复挂到题干上。
    const isMaterialQuestion = question.type === '资料分析'
    const questionImages = isMaterialQuestion ? [] : (question.images ?? [])
    const record: Mistake = found
      ? {
        ...found,
        userAnswer: result.chosen,
        reviewCount: found.reviewCount + 1,
        lastReviewedAt: now,
        updatedAt: now,
        source: found.source || `${paper.title}（在线试卷）`,
        material: found.material || question.material || '',
        materialHtml: found.materialHtml || question.materialHtml || '',
        materialImages: found.materialImages?.length
          ? found.materialImages
          : (isMaterialQuestion ? (question.images ?? []) : []),
        images: found.images?.length ? found.images : questionImages,
      }
      : {
        id: question.id,
        title: question.title,
        type: question.type || '其他',
        options: question.options,
        answer: question.answer,
        userAnswer: result.chosen,
        analysis: question.analysis || '',
        tags: ['在线试卷'],
        material: question.material || '',
        materialHtml: question.materialHtml || '',
        materialImages: isMaterialQuestion ? (question.images ?? []) : [],
        images: questionImages,
        createdAt: now,
        updatedAt: now,
        lastReviewedAt: now,
        reviewCount: 1,
        correctCount: 0,
        source: `${paper.title}（在线试卷）`,
        subType: question.subType,
        point: question.point,
        reviewStatus: 'unmastered',
      }
    await put('mistakes', record)
  }))

  const correctCount = results.filter((result) => result.correct).length
  const wrongCount = wrongResults.length
  const skippedCount = results.length - correctCount - wrongCount
  const history: PracticeRecord = {
    id: uid(),
    paperId: paper.id,
    paperTitle: paper.title,
    startedAt: now - elapsed * 1000,
    finishedAt: now,
    elapsed,
    total: results.length,
    correct: correctCount,
    wrong: wrongCount,
    skipped: skippedCount,
    details: results.map((result) => ({
      questionId: result.id,
      title: result.title,
      chosen: result.chosen,
      answer: result.answer,
      correct: result.correct,
    })),
    createdAt: now,
    updatedAt: now,
  }
  await put('practiceRecords', history)
  refreshRecords?.()
  return history
}
