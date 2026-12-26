import { modelEvents } from './modelStream.js'
import { json } from './http.js'
import { createRequestScope } from './requestScope.js'
import { beijingDate } from './lectureStore.js'

// 动态查询聊天模型，失败时使用下面的候选列表。
// 每小时更新候选列表。优先试用 Flash，再依次考虑 Pro、Flash Lite 和 Gemma。
const CHAIN_TTL_MS = 3600 * 1000
const CHAIN_MAX = 10
const FALLBACK_CHAIN = [
  'gemini-3.7-flash',
  'gemini-3.6-flash',
  'gemini-3-flash',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemma-3-27b-it',
  'gemma-3-12b-it',
]
// 排除重复别名、专用模型和实验版本。
const CHAIN_EXCLUDE = /latest|tts|image|imagen|veo|embed|audio|live|dialog|native|computer|research|robotic|banana|antigravity|thinking|-exp|preview-\d|aqa|learnlm/i

let chainCache = null
let chainCacheAt = 0

function rankModel(name) {
  const m = /gemini-(\d+(?:\.\d+)?)/.exec(name)
  const ver = m ? parseFloat(m[1]) : 0
  let family = 0 // gemma
  if (/flash-lite/.test(name)) family = 1
  else if (/pro/.test(name)) family = 2
  else if (/flash/.test(name)) family = 3
  return family * 100 + ver
}

async function getChatModels(env, signal) {
  signal.throwIfAborted()
  const now = Date.now()
  if (chainCache && now - chainCacheAt < CHAIN_TTL_MS) return chainCache
  const scope = createRequestScope(signal, 3000)
  try {
    const r = await scope.run(() => fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', {
      headers: { 'X-goog-api-key': env.GEMINI_API_KEY },
      signal: scope.signal,
    }))
    if (r.ok) {
      const data = await scope.run(() => r.json())
      const names = (data.models || [])
        .filter((m2) => Array.isArray(m2.supportedGenerationMethods)
          && m2.supportedGenerationMethods.includes('generateContent'))
        .map((m2) => `${m2.name || ''}`.replace(/^models\//, ''))
        .filter((n) => (n.startsWith('gemini-') || n.startsWith('gemma-')) && !CHAIN_EXCLUDE.test(n))
      if (names.length) {
        names.sort((a, b) => rankModel(b) - rankModel(a))
        chainCache = names.slice(0, CHAIN_MAX)
        chainCacheAt = now
        return chainCache
      }
    }
  } catch { /* 只在请求仍有效时使用静态列表 */ } finally { scope.close() }
  signal.throwIfAborted()
  return FALLBACK_CHAIN
}

function candidateReply(event) {
  const candidate = event.candidates?.[0]
  const reason = candidate?.finishReason
  if (reason && reason !== 'STOP') throw new Error('Gemini 回复未完成')
  const text = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text || '').join('') || ''
  return { text, finished: reason === 'STOP' }
}

async function* geminiChunks(body) {
  let finished = false
  let started = false
  for await (const event of modelEvents(body)) {
    const reply = candidateReply(event)
    // 空白不能抢在有效回答前面胜出。正文开始后的换行和空格要保留。
    if (reply.text.trim()) started = true
    if (started && reply.text) yield reply.text
    if (reply.finished) finished = true
  }
  if (!finished) throw new Error('Gemini 回复未完成')
}

function buildBody(model, contents) {
  const prompt = '这里是中法学院 2025 级数学班网站。今天是北京时间 ' + beijingDate(Date.now()) + '。\n你不能查看网站当天的内容或个人学习记录。需要这些材料时，请说明无法核对，并请同学提供题目。' +
    '如果解题需要原图，但你看不到图片，请对方重新上传，不要猜测图片内容。'
  if (model.startsWith('gemma')) {
    // Gemma 需要把系统提示放在第一个问题前面。
    const firstUser = contents.findIndex((c) => c.role === 'user')
    const folded = contents.map((c, k) => (k === firstUser
      ? { ...c, parts: [{ text: `${prompt}\n\n---\n\n` }, ...c.parts] }
      : c))
    return JSON.stringify({ contents: folded, generationConfig: { temperature: 0.5, maxOutputTokens: 8192 } })
  }
  return JSON.stringify({
    systemInstruction: { parts: [{ text: prompt }] },
    contents,
    generationConfig: { temperature: 0.5, maxOutputTokens: 8192 },
  })
}

async function tryModel(model, signal, { emit, env, contents }) {
  const method = emit ? 'streamGenerateContent?alt=sse' : 'generateContent'
  const upstream = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:${method}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-goog-api-key': env.GEMINI_API_KEY },
      body: buildBody(model, contents),
      signal,
    },
  )
  if (!upstream.ok) throw Object.assign(new Error(`status ${upstream.status}`), { status: upstream.status })
  if (emit) {
    const chunks = geminiChunks(upstream.body)
    const first = await chunks.next()
    if (first.done) throw new Error('empty')
    return { text: first.value, model, chunks }
  }
  const { text, finished } = candidateReply(await upstream.json())
  if (!finished || !text.trim()) throw new Error('Gemini 回复未完成')
  return { text, model }
}

// 一次最多试三个候选。第一个给出正文的继续，其余立即取消。
async function race(context, models, timeoutMs) {
  const { signal, emit, failures } = context
  const scope = createRequestScope(signal, timeoutMs)
  const attempts = models.map(() => createRequestScope(scope.signal, timeoutMs))
  try {
    const win = await scope.run(() => Promise.any(models.map((model, i) => tryModel(model, attempts[i].signal, context))))
    attempts.forEach((attempt, i) => { if (models[i] !== win.model) attempt.close() })
    if (win.chunks) {
      emit({ delta: win.text })
      await scope.run(async () => {
        for await (const delta of win.chunks) { win.text += delta; emit({ delta }) }
      })
    }
    return { text: win.text, model: win.model }
  } catch (error) {
    emit?.({ reset: true })
    failures.push(...(error.errors || [error]))
    return null
  } finally {
    attempts.forEach(attempt => attempt.close())
    scope.close()
  }
}

export async function geminiChat(contents, env, signal, origin, emit) {
  let chatModels
  try { chatModels = await getChatModels(env, signal) } catch {
    return json({ error: '请求已取消。' }, 499, origin)
  }

  const failures = []
  const context = { env, signal, emit, contents, failures }
  let win = await race(context, chatModels.slice(0, 3), 18000)
  if (signal.aborted) return json({ error: '请求已取消。' }, 499, origin)
  if (!win && chatModels.length > 3) win = await race(context, chatModels.slice(3, 6), 15000)
  if (signal.aborted) return json({ error: '请求已取消。' }, 499, origin)
  if (win) return json(win, 200, origin)

  const limited = failures.length > 0 && failures.every((error) => error.status === 429)
  return json(
    { error: limited ? '请求太频繁，请稍后再试。' : '答疑暂时不可用，请稍后再试。' },
    limited ? 429 : 503,
    origin,
  )
}
