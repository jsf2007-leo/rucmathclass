import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let handleChat
const image = { mimeType: 'image/jpeg', data: 'aGVsbG8=' }
const answer = (text) => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] })
const request = (body = { messages: [{ role: 'user', content: 'question' }] }) => handleChat(
  new Request('https://rucmathclass.com/api/chat', { method: 'POST', body: JSON.stringify(body) }),
  { GEMINI_API_KEY: 'test-key' }, 'https://rucmathclass.com',
)
function upstream(generate, count = 3) {
  vi.stubGlobal('fetch', vi.fn((url, options) => {
    if (!url.includes(':generateContent')) return Promise.resolve(Response.json({ models: Array.from({ length: count }, (_, i) => ({
      name: `models/gemini-${99 - i}-flash`, supportedGenerationMethods: ['generateContent'],
    })) }))
    return generate(url, options)
  }))
}
beforeEach(async () => {
  vi.resetModules()
  handleChat = (await import('./chat.js')).handleChat
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

describe('chat handler contract after access verification', () => {
  it.each(['before', 'discovery', 'generation'])('cancels at %s without starting another model group', async (stage) => {
    const controller = new AbortController()
    const signals = []
    let generated = 0
    vi.stubGlobal('fetch', vi.fn((url, { signal }) => {
      signals.push(signal)
      if (!url.includes(':generateContent')) {
        if (stage === 'discovery') {
          controller.abort()
          return new Promise(() => {})
        }
        return Promise.resolve(Response.json({ models: Array.from({ length: 6 }, (_, i) => ({
          name: `models/gemini-${99 - i}-flash`, supportedGenerationMethods: ['generateContent'],
        })) }))
      }
      generated += 1
      queueMicrotask(() => controller.abort())
      return new Promise(() => {})
    }))
    if (stage === 'before') controller.abort()
    const response = await handleChat(new Request('https://rucmathclass.com/api/chat', {
      method: 'POST', signal: controller.signal, body: JSON.stringify({ messages: [{ content: '问题' }] }),
    }), { GEMINI_API_KEY: 'test-key' }, 'https://rucmathclass.com')
    expect(response.status).toBe(499)
    expect(generated).toBe(stage === 'generation' ? 3 : 0)
    expect(signals.every((signal) => signal.aborted)).toBe(true)
    if (stage === 'before') expect(fetch).not.toHaveBeenCalled()
  })
  it('returns the first valid answer and cancels slower requests', async () => {
    const aborted = []
    upstream((url, { signal }) => {
      if (url.includes('98-flash')) return Promise.resolve(answer('fast'))
      return new Promise((_, reject) => signal.addEventListener('abort', () => {
        aborted.push(url)
        reject(new Error('aborted'))
      }))
    })
    const response = await request()
    expect(await response.json()).toMatchObject({ text: 'fast', model: 'gemini-98-flash' })
    expect(aborted).toHaveLength(2)
  })
  it.each([
    [[503, 503, 503], 503], [[429, 429, 429], 429], [[429, 503, 429], 503],
  ])('classifies upstream failures %j as %i without promising a daily reset', async (statuses, expected) => {
    upstream(async () => new Response('', { status: statuses.shift() }))
    const response = await request()
    expect(response.status).toBe(expected)
    expect((await response.json()).error).not.toMatch(/今日|明天/)
  })
  it('treats empty answers as unavailable, not quota exhaustion', async () => {
    upstream(async () => answer(''))
    expect((await request()).status).toBe(503)
  })
  it('tries the second group only after all first-group models fail', async () => {
    const called = []
    upstream(async (url) => {
      called.push(url)
      return /9[789]-flash/.test(url) ? new Response('', { status: 503 }) : answer('fallback')
    }, 6)
    expect(await (await request()).json()).toMatchObject({ text: 'fallback' })
    expect(called).toHaveLength(6)
  })
  it('carries a historical image into a follow-up and preserves the legacy current-image contract', async () => {
    const contents = []
    upstream(async (_, options) => { contents.push(JSON.parse(options.body).contents); return answer('ok') })
    await request({ messages: [{ role: 'user', content: '题目', image }, { role: 'model', content: '第一问' }, { role: 'user', content: '第二问呢' }] })
    expect(contents[0][0].parts[1]).toEqual({ inlineData: image })
    contents.length = 0
    await request({ messages: [{ role: 'user', content: '题目', image }], image })
    expect(contents[0][0].parts).toHaveLength(2)
    contents.length = 0
    await request({ messages: [{ role: 'user', content: '旧客户端' }], image })
    expect(contents[0][0].parts[1]).toEqual({ inlineData: image })
  })
  it('accepts image-only messages', async () => {
    upstream(async () => answer('ok'))
    expect((await request({ messages: [{ role: 'user', content: '', image }] })).status).toBe(200)
  })
  it('rejects invalid or excessive images instead of silently discarding them', async () => {
    const generate = vi.fn(async () => answer('ok'))
    upstream(generate)
    expect((await request({ messages: [{ role: 'user', content: '题目', image: { ...image, mimeType: 'text/html' } }] })).status).toBe(400)
    const big = { ...image, data: 'a'.repeat(3500001) }
    expect((await request({ messages: [{ role: 'user', content: '1', image: big }, { role: 'user', content: '2', image: big }] })).status).toBe(400)
    expect(generate).not.toHaveBeenCalled()
  })
  it('rejects an oversized user question without silently truncating its conditions', async () => {
    expect((await request({ messages: [{ role: 'user', content: 'a'.repeat(4001) }] })).status).toBe(400)
  })
  it('allows continuing old long questions rather than permanently blocking the thread', async () => {
    upstream(async () => answer('ok'))
    expect((await request({ messages: [
      { role: 'user', content: 'a'.repeat(4100) }, { role: 'model', content: 'answer' }, { role: 'user', content: '继续' },
    ] })).status).toBe(200)
  })
  it('keeps the system prompt for Gemma when an older client starts the context with a model turn', async () => {
    let payload
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
      if (!url.includes(':generateContent')) return Response.json({ models: [{ name: 'models/gemma-3-27b-it', supportedGenerationMethods: ['generateContent'] }] })
      payload = JSON.parse(options.body)
      return answer('ok')
    }))
    await request({ messages: [{ role: 'model', content: 'previous' }, { role: 'user', content: '继续' }] })
    expect(payload.contents[1].parts[0].text).toContain('中法学院 2025 级数学班网站')
  })
})

it.each([null, 0, false, [], { text: '问题' }])('rejects non-string message content before calling a model (%j)', async content => {
  vi.stubGlobal('fetch', vi.fn())
  expect((await request({ messages: [{ role: 'user', content, image }] })).status).toBe(400)
  expect(fetch).not.toHaveBeenCalled()
})

it('still accepts an image-only message with an omitted caption', async () => {
  upstream(async () => answer('ok'))
  expect((await request({ messages: [{ role: 'user', image }] })).status).toBe(200)
})

it.each(['MAX_TOKENS', 'SAFETY', undefined])('falls back from an unfinished JSON candidate (%s) and omits thought parts', async finishReason => {
  const response = (reason, text) => Response.json({ candidates: [{ finishReason: reason,
    content: { parts: [{ thought: true, text: '思路' }, { text }] } }] })
  upstream(async url => /9[789]-flash/.test(url) ? response(finishReason, '半句') : response('STOP', '完整回答'), 6)
  expect(await (await request()).json()).toMatchObject({ text: '完整回答' })
})
