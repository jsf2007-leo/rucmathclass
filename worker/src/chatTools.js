import { getDailyContent } from './dailyStore.js'
import { readResources } from './resourceStore.js'
import { firstLectureDate, isLectureDate, lectureIndex } from './lectureStore.js'

const dateArg = '北京时间的 YYYY-MM-DD，留空表示今天。'
function tool(name, description, fields) {
  const properties = Object.fromEntries(Object.entries(fields).map(([key, hint]) =>
    [key, { type: ['string', 'null'], description: hint }]))
  return { type: 'function', name, description, strict: true, parameters: {
    type: 'object', properties, additionalProperties: false, required: Object.keys(fields),
  } }
}

export const siteTools = [
  tool('theorem', '查当天的定理、公式和讲解。', { date: dateArg }),
  tool('parole', '查指定日期首页展示的 Parole。', { date: dateArg }),
  tool('lecture', '查已发布的每日阅读。日期留空时列出最近的文章。', { date: '要读全文的日期，或 null。' }),
  tool('resources', '按关键词查班级书架，留空列出全部书目。', { query: '书名、学科或书架。' }),
  tool('my_answers', '查提问者的阅读作答，含原题、所选选项和正确答案。每次最多返回所选时段内最近 31 个作答日。', {
    from: '起始日期，含当天。', to: '结束日期，含当天。',
  }),
  tool('my_chats', '查提问者最近的对话，或按对话 ID 读取消息。', { conversation_id: '对话 ID，留空时列出最近的对话。' }),
]

function checkedDate(value) {
  if (!isLectureDate(value)) throw new Error('无效日期')
  return value
}

async function ownRows({ env, userId, authorization, signal }, table, filters) {
  const url = new URL('/rest/v1/' + table, env.SUPABASE_URL)
  url.search = new URLSearchParams({ ...filters, user_id: 'eq.' + userId })
  const response = await fetch(url.href, {
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: authorization },
    signal, redirect: 'manual',
  })
  if (!response.ok) throw new Error('读取记录失败')
  return response.json()
}

async function readDay({ today, env }, date) {
  if (date < firstLectureDate || date > today) return null
  return env.LECTURE.get('day:' + date, 'json')
}

async function answerDetails(context, { day, answers }) {
  const article = await readDay(context, day)
  const details = Object.entries(answers).map(([index, value]) => {
    const question = article?.questions?.[index]
    return {
      number: Number(index) + 1, picked: value.key ?? value,
      question: question?.stem, options: question?.options, correct: question?.answer,
    }
  })
  return { day, title: article?.title, answers: details }
}

export async function runSiteTool(call, context) {
  const { env, today } = context
  const args = JSON.parse(call.arguments)
  switch (call.name) {
    case 'theorem':
    case 'parole': {
      const day = await getDailyContent(env, args.date ?? today)
      if (!day) return null
      if (call.name === 'parole') return { date: day.date, ...day.parole }
      const { title, prelude, fallback, note } = day.theorem
      return { date: day.date, title, prelude, formula: fallback, note }
    }
    case 'resources': {
      const query = (args.query || '').trim().toLowerCase()
      return (await readResources(env)).filter(item =>
        [item.title, item.category, item.subject].join(' ').toLowerCase().includes(query))
        .map(({ title, category, url, subject, access }) => ({ title, category, url, subject, access }))
    }
    case 'lecture':
      return args.date ? readDay(context, checkedDate(args.date)) : (await lectureIndex(env.LECTURE, today)).slice(-31)
    case 'my_answers': {
      const from = checkedDate(args.from || firstLectureDate)
      const to = checkedDate(args.to || today)
      const rows = await ownRows(context, 'lecture_answers', {
        select: 'day,answers', and: '(day.gte.' + from + ',day.lte.' + to + ')',
        order: 'day.desc', limit: '31',
      })
      return Promise.all(rows.map(row => answerDetails(context, row)))
    }
    case 'my_chats': {
      if (!args.conversation_id) {
        return ownRows(context, 'ai_conversations', {
          select: 'id,title,updated_at', order: 'updated_at.desc', limit: '30',
        })
      }
      if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(args.conversation_id)) throw new Error('无效对话')
      const messages = await ownRows(context, 'ai_messages', {
        select: 'role,content,created_at', conversation_id: 'eq.' + args.conversation_id,
        order: 'created_at.desc,id.desc', limit: '20',
      })
      return messages.reverse()
    }
    default:
      throw new Error('工具不存在')
  }
}
