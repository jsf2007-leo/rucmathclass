import { isDeepStrictEqual } from 'node:util'
import { lectureText } from '../../src/lib/lectureContent.js'

// 已有答案按日期、题号和选项字母保存。重新发布时不能让这些位置改指别的题。
function choices(question) {
  return question.options.map(({ key, text }) => [key, lectureText(text)])
}

export function changedQuestions(before, day) {
  const problems = []
  if (before.date !== day.date || before.questions.length !== day.questions.length) {
    return ['日期或题目数量变了']
  }
  day.questions.forEach((question, i) => {
    const old = before.questions[i]
    const where = '第 ' + (i + 1) + ' 题'
    if (lectureText(old.stem) !== lectureText(question.stem)) problems.push(where + '的题干或顺序变了')
    if (!isDeepStrictEqual(choices(old), choices(question))) problems.push(where + '的选项变了')
    if (old.answer !== question.answer) problems.push(where + '的正确答案变了')
  })
  return problems
}

export async function planLectures(kv, days) {
  const stored = await kv.list('day:')
  const keys = new Set(stored.map(entry => entry.name))
  const titles = new Map()
  const warnings = []
  const changes = []
  const problems = []
  const dates = new Set(days.map(day => day.date))
  if (dates.size !== days.length) throw new Error('同一天有多份稿件。')
  for (const { metadata } of stored) {
    if (metadata?.title && !dates.has(metadata.date)) titles.set(lectureText(metadata.title), metadata.date)
  }
  for (const day of days) {
    const title = lectureText(day.title)
    const other = titles.get(title)
    if (other) warnings.push(day.date + ' 与 ' + other + ' 的标题相同，请核对内容。')
    titles.set(title, day.date)
    const key = 'day:' + day.date
    if (keys.has(key)) {
      const old = await kv.get(key, 'json')
      if (!old) throw new Error(day.date + ' 的原稿无法读取，暂不发布。')
      if (isDeepStrictEqual(old, day)) continue
      for (const reason of changedQuestions(old, day)) problems.push(day.date + ' ' + reason)
    }
    changes.push(day)
  }
  if (problems.length) throw new Error('为保留同学原来的答案，本批尚未写入。\n' + problems.join('\n'))
  return { changes, warnings }
}
