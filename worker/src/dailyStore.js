import { beijingDate, isCalendarDate } from '../../src/lib/calendarDate.js'
import { hasDailyContent, staticDaily } from '../../src/lib/dailyContent.js'

// 同一运行实例只保留今天读到的稿件。偶发读取失败时不把定稿换成另一篇。
const recent = new WeakMap()

export async function getDailyContent(env, date, now = Date.now()) {
  const today = beijingDate(now)
  if (date === undefined) date = today
  if (!isCalendarDate(date) || date > today) return null
  try {
    const day = await env.LECTURE.get('daily:' + date, 'json')
    if (hasDailyContent(day, date)) {
      if (date === today) recent.set(env.LECTURE, day)
      return day
    }
    // 明确撤下或替换了稿件，之后再断线也不恢复旧稿。
    if (recent.get(env.LECTURE)?.date === date) recent.delete(env.LECTURE)
  } catch {
    const saved = recent.get(env.LECTURE)
    if (saved?.date === date) return saved
  }
  return staticDaily(date)
}
