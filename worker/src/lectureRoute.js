import { corsHeaders, json } from './http.js'
import { beijingDate, dayMs, firstLectureDate, isLectureDate, lectureIndex } from './lectureStore.js'

export async function readLecture(request, env, ctx, now = Date.now()) {
  const url = new URL(request.url)
  const origin = request.headers.get('Origin') || ''
  const index = url.pathname === '/api/lecture'
  const date = url.pathname.slice('/api/lecture/'.length)
  const today = beijingDate(now)
  if (!index && (!isLectureDate(date) || date < firstLectureDate || date > today)) return json(null, 404, origin)
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(origin) })
  if (request.method !== 'GET') return json(null, 405, origin)

  // 每篇文章都很小。重发勘误后，不能继续用昨天缓存的正文解释今天的题目。
  try {
    if (!index) {
      const value = await env.LECTURE.get('day:' + date)
      if (value === null) return json(null, 404, origin)
      return new Response(value, { headers: {
        ...corsHeaders(origin), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      } })
    }
    return await readIndex(env.LECTURE, ctx, url, origin, today, now)
  } catch {
    return json(null, 503, origin)
  }
}

async function readIndex(kv, ctx, url, origin, today, now) {
  url.search = '?day=' + today
  const cache = globalThis.caches?.default
  let content = await cache?.match(url.href)
  if (!content) {
    const value = JSON.stringify(await lectureIndex(kv, today))
    const midnight = Date.parse(today + 'T00:00:00+08:00') + dayMs
    const ttl = Math.min(300, Math.floor((midnight - now) / 1000))
    content = new Response(value, {
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=' + ttl },
    })
    if (cache && ttl > 0) ctx.waitUntil(cache.put(url.href, content.clone()))
  }
  const headers = new Headers(content.headers)
  for (const [name, value] of Object.entries(corsHeaders(origin))) headers.set(name, value)
  return new Response(content.body, { headers })
}
