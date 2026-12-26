import { corsHeaders, json } from './http.js'
import { readChatBody } from './requestBody.js'
import { createRequestScope } from './requestScope.js'
import { answerWithSol } from './solChat.js'
import { geminiChat } from './geminiChat.js'

const MAX_MESSAGES = 20
const MAX_CHARS = 4000
const MAX_ANSWER = 20000
const MAX_CONTEXT = MAX_MESSAGES * MAX_CHARS
const ALLOWED_IMAGE = new Set(['image/jpeg', 'image/png', 'image/webp'])
const MAX_IMAGE_B64 = 7000000 // 所有图片合计约 5 MB

function imagePart(image) {
  if (typeof image.data !== 'string' || !ALLOWED_IMAGE.has(image.mimeType)
    || !image.data.length || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) {
    throw new Error('图片格式无效，请重新选择图片。')
  }
  return { inlineData: { mimeType: image.mimeType, data: image.data } }
}

function fromModel(message) {
  return message?.role === 'model' || message?.role === 'assistant'
}

function chatContents(body) {
  const raw = Array.isArray(body?.messages) ? body.messages.slice(-MAX_MESSAGES) : []
  const lastQuestion = raw.findLastIndex(message => !fromModel(message))
  const contents = []
  let imageBytes = 0
  let remaining = MAX_CONTEXT
  // 先保留刚才的推导。总量不变，太长时优先舍去最早的整轮对话。
  for (let i = raw.length - 1; i >= 0; i--) {
    const message = raw[i]
    const role = fromModel(message) ? 'model' : 'user'
    // 旧版客户端把最后一张图单独放在请求里。
    const image = role === 'user' && (message?.image || (i === lastQuestion && body.image))
    if (typeof message?.content !== 'string' && !(message?.content === undefined && image)) {
      throw new Error('发送的内容无法读取，请检查文字和图片后重试。')
    }
    const content = message?.content ?? ''
    if (i === lastQuestion && content.length > MAX_CHARS) {
      throw new Error('每条消息最多 4000 字，请分段发送。')
    }
    const limit = role === 'model' ? MAX_ANSWER : MAX_CHARS
    const text = content.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '')
    if (text.length > remaining) {
      if (contents[0]?.role === 'model') contents.shift()
      break
    }
    remaining -= text.length
    const parts = text.trim() ? [{ text }] : []
    if (image) {
      parts.push(imagePart(image))
      imageBytes += image.data.length
      if (imageBytes > MAX_IMAGE_B64) {
        throw new Error('本次发送的图片总量过大。请先保留需要的内容，刷新页面后再上传本次需要的图片。')
      }
    }
    if (parts.length) contents.unshift({ role, parts })
  }
  return contents
}

async function answer({ contents, env, scope, origin, userId, authorization }, emit) {
  if (env.OPENAI_API_KEY && userId) {
    const primary = createRequestScope(scope.signal, 75000)
    const context = { env, userId, signal: primary.signal, authorization }
    try {
      const reply = await primary.run(() => answerWithSol(contents, context, event => {
        if (!primary.signal.aborted) emit?.(event)
      }))
      return json(reply, 200, origin)
    } catch {
      emit?.({ reset: true })
      // 备用模型无法核实站内材料，也不应收到为本次查阅取出的个人记录。
      if (context.usedSiteData && !scope.signal.aborted) {
        return json({ error: '暂时无法核对班级网站上的资料，请稍后再试。' }, 424, origin)
      }
    } finally {
      primary.close()
    }
  }
  if (scope.signal.aborted) return json({ error: '请求已取消。' }, 499, origin)
  if (!env.GEMINI_API_KEY) return json({ error: '答疑暂时不可用，请稍后再试。' }, 503, origin)
  return geminiChat(contents, env, scope.signal, origin, emit)
}

function streamAnswer(context) {
  const { scope, origin } = context
  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const emit = event => {
        if (!scope.signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + '\n'))
      }
      try {
        const response = await answer(context, emit)
        const result = await response.json()
        emit(response.ok ? { done: true, text: result.text } : { error: response.status })
      } catch {
        emit({ error: 503 })
      } finally {
        try { controller.close() } catch { /* 客户端已关闭 */ }
        scope.close()
      }
    },
    cancel() { scope.close() },
  })
  return new Response(stream, {
    headers: { ...corsHeaders(origin), 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' },
  })
}

export async function handleChat(request, env, origin, userId) {
  if (request.method !== 'POST') return json({ error: '暂不支持这种发送方式，请刷新页面后重试。' }, 405, origin)
  if (!env.GEMINI_API_KEY && !env.OPENAI_API_KEY) return json({ error: '答疑暂时不可用，请稍后再试。' }, 500, origin)
  let body
  try {
    body = await readChatBody(request)
  } catch (error) {
    const message = error.status ? error.message : '发送的内容无法读取，请检查文字和图片后重试。'
    return json({ error: message }, error.status || 400, origin)
  }
  let contents
  try {
    contents = chatContents(body)
  } catch (error) {
    return json({ error: error.message }, 400, origin)
  }
  if (!contents.length) return json({ error: '请先填写问题或选择图片。' }, 400, origin)
  const scope = createRequestScope(request.signal, 120000)
  const authorization = request.headers.get('Authorization')
  const context = { contents, env, origin, userId, scope, authorization }
  if (request.headers.get('Accept')?.includes('application/x-ndjson')) return streamAnswer(context)
  try { return await answer(context) } finally { scope.close() }
}
