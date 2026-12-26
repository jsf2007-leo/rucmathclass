import { lectureProblems, lectureText } from '../../src/lib/lectureContent.js'
import { lectureAssignment, lectureRequest } from './lecturePrompt.js'
import { beijingDate, dayMs, lectureIndex, lectureSummary, listLectureKeys } from './lectureStore.js'

const api = 'https://api.openai.com/v1/responses'
const processing = new Set()
// 人工稿优先。缺稿才自动补写，前三次用 Sol，后两次用 Astra。
const modelAt = (index) => index < 3 ? 'gpt-6.2-sol' : 'gpt-6.2-astra'

async function openai(env, id, body) {
  const response = await fetch(id ? `${api}/${encodeURIComponent(id)}` : api, {
    method: id ? 'GET' : 'POST', redirect: 'manual', signal: AbortSignal.timeout(25_000),
    headers: { Authorization: `Bearer ${env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  if (!response.ok) throw Object.assign(new Error(`Responses HTTP ${response.status}`), { status: response.status })
  return response.json()
}

function extractDay(response, date, recentTitles) {
  const output = Array.isArray(response.output) ? response.output : []
  const text = output.filter((item) => item?.type === 'message')
    .flatMap((message) => message.content || []).filter((part) => part?.type === 'output_text')
    .map((part) => part.text).join('')
  let day
  try { day = JSON.parse(text) } catch { return { problems: ['未收到可解析的文章 JSON'] } }
  const problems = lectureProblems(day)
  const { level, exam } = lectureAssignment(date)
  if (day?.date !== date) problems.push('文章日期与任务不符')
  if (day?.level !== level || day?.exam !== exam) problems.push('难度或考试与当天安排不符')
  if (recentTitles.some(title => lectureText(title) === lectureText(day?.title))) {
    problems.push('标题与相邻日期的文章重复')
  }
  return { day, problems }
}

async function finish(kv, date, status, failures = [], reason) {
  if (failures.length || reason) await kv.put('result:' + date, JSON.stringify({ status, failures, reason }))
  await kv.delete(`pending:${date}`)
  await kv.delete(`pending:${date}:submission`)
}

async function recentTitles(kv, date) {
  const from = beijingDate(Date.parse(date) - 30 * dayMs)
  const through = beijingDate(Date.parse(date) + dayMs)
  return (await lectureIndex(kv, through, from)).filter(day => day.date !== date).map(day => day.title)
}

// 缺配置、限流和临时故障都没有交回稿件。保留任务编号，下次继续查询原任务。
async function defer(kv, date, pending, reason, now) {
  const key = 'pending:' + date
  const stillRunning = pending?.id && now - pending.started < dayMs
  if (date < beijingDate(now) && !stillRunning) {
    await finish(kv, date, 'missed', pending?.failures || [], reason)
    return
  }
  if (pending?.pollError === reason) return
  console.warn('每日阅读暂缓', date, reason)
  await kv.put(key, JSON.stringify({ failures: [], ...pending, pollError: reason }))
}

async function advance(env, date, now) {
  const kv = env.LECTURE
  const key = `pending:${date}`
  const pending = await kv.get(key, 'json')
  const reservationKey = key + ':submission'
  const reservation = await kv.get(reservationKey, 'json')
  if (await kv.get(`day:${date}`)) {
    // 上次可能已发布正文，但尚未收好诊断记录。
    if (pending) await finish(kv, date, 'published', pending.failures)
    else if (reservation) await kv.delete(reservationKey)
    return
  }
  if (await kv.get(`result:${date}`)) {
    if (pending) await kv.delete(key)
    if (reservation) await kv.delete(reservationKey)
    return
  }
  const failures = pending?.failures || []
  const model = modelAt(failures.length)
  const id = pending?.id
  if (!env.OPENAI_API_KEY) {
    return defer(kv, date, pending, '未配置 OPENAI_API_KEY', now)
  }
  const titles = pending?.titles ?? await recentTitles(kv, date)
  const started = id ? pending.started : now
  let response, problems
  // 先占用这次尝试。POST 成功后若写 id 时中断，下次也不会重发同一次 POST。
  if (!id && reservation?.attempt === failures.length + 1) {
    if (now - reservation.started < 120_000) return
    problems = ['上次提交未能确认 response id']
  } else if (!id) {
    const owner = crypto.randomUUID()
    await kv.put(reservationKey, JSON.stringify({ attempt: failures.length + 1, started, owner }))
    if ((await kv.get(reservationKey, 'json'))?.owner !== owner) return
  }
  try {
    if (!problems) response = await openai(env, id, id ? undefined : lectureRequest(date, model, titles))
  } catch (error) {
    const reason = error.status ? error.message : 'Responses 请求未取得有效响应'
    const temporary = !error.status || [401, 403, 408, 429].includes(error.status) || error.status >= 500
    if (id && temporary && now - started < dayMs) {
      return defer(kv, date, pending, reason, now)
    }
    if (!id && temporary) {
      // 明确拒绝后允许下次再提交。没有收到任何回执时保留占位，防止重复计费。
      if (error.status) await kv.delete(reservationKey)
      return defer(kv, date, pending, reason, now)
    }
    problems = [reason]
  }
  if (!problems && (response?.status === 'queued' || response?.status === 'in_progress')) {
    if (!id && response.id) {
      await kv.put(key, JSON.stringify({ failures, id: response.id, started, titles }))
      return
    }
    if (id && now - started < dayMs) return
    problems = [id ? '超过一天仍未完成' : '创建任务未返回 response id']
  }
  if (!problems && response?.status === 'completed') {
    // 两天一起补写时，另一篇可能在等待期间已经发布。
    const result = extractDay(response, date, await recentTitles(kv, date))
    if (!result.problems.length) {
      if (await kv.get(`day:${date}`) === null) {
        await kv.put(`day:${date}`, JSON.stringify(result.day), { metadata: lectureSummary(result.day) })
      }
      await finish(kv, date, 'published', failures)
      return
    }
    problems = result.problems
  }
  if (!problems) problems = [`Responses ${response?.status || '无状态'}：${response?.error?.code || response?.incomplete_details?.reason || '无错误码'}`]
  failures.push({ model, id: id || response?.id || null, at: new Date(now).toISOString(), problems })
  if (failures.length >= 5) await finish(kv, date, 'abandoned', failures)
  else await kv.put(key, JSON.stringify({ failures }))
}

export async function generateLectures(env, now) {
  const pending = await listLectureKeys(env.LECTURE, 'pending:')
  // 提前准备明天的阅读。今天仍然缺稿时也尝试补写。
  const dates = new Set([beijingDate(now), beijingDate(now + dayMs), ...pending.map(({ name }) => name.split(':')[1])])
  for (const date of dates) {
    if (processing.has(date)) continue
    processing.add(date)
    try { await advance(env, date, now) } finally { processing.delete(date) }
  }
}
