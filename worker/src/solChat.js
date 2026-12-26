import { model, requestSol } from './solResponse.js'
import { runSiteTool, siteTools } from './chatTools.js'
import { beijingDate } from './lectureStore.js'

function siteContext(today) {
  return '这里是中法学院 2025 级数学班网站。今天是北京时间 ' + today + '。' +
    '如果解题需要原图，但你看不到图片，请对方重新上传，不要猜测图片内容。'
}

function citationLink(source) {
  if (source.type !== 'url_citation' || !/^https?:\/\//i.test(source.url)) return
  let url
  try { url = new URL(source.url) } catch { return }
  if (url.username || url.password) return
  const name = typeof source.title === 'string' && source.title.trim() || url.hostname
  const title = name.replace(/\s+/g, ' ').replace(/[\\[\]*_~$<>\x60]/g, '\\$&')
  return { url: url.href, label: '[' + title + '](<' + url.href + '>)' }
}

function responseText(output) {
  const paragraphs = []
  const links = new Map()
  for (const item of output) {
    if (item.type !== 'message') continue
    for (const part of item.content) {
      if (part.type === 'refusal') paragraphs.push(part.refusal)
      if (part.type !== 'output_text') continue
      paragraphs.push(part.text)
      for (const source of part.annotations || []) {
        const link = citationLink(source)
        if (link) links.set(link.url, link.label)
      }
    }
  }
  // 公式、表格和代码块的结束行必须独占一行。历史记录也保存这份排版。
  const body = paragraphs.join('\n').trim()
  if (!body || !links.size) return body
  return body + '\n\n参考资料　' + [...links.values()].join('　')
}

function modelMessage({ role, parts }) {
  if (role === 'model') return { role: 'assistant', content: parts.map(p => p.text).join('') }
  const content = parts.map(part => part.inlineData
    ? { type: 'input_image', image_url: 'data:' + part.inlineData.mimeType + ';base64,' + part.inlineData.data }
    : { type: 'input_text', text: part.text })
  return { role: 'user', content }
}

export async function answerWithSol(contents, context, emit) {
  const { env, userId, signal } = context
  const input = contents.map(modelMessage)
  for (let round = 0; round < 6; round++) {
    signal.throwIfAborted()
    const today = beijingDate(Date.now())
    const tools = round < 5 ? [...siteTools] : []
    const instructions = siteContext(today) + (tools.length
      ? '可查定理、Parole、每日阅读、书目，以及提问者本人的答题记录和对话。推荐学习资料时先查班级书架。' : '')
    const output = await requestSol({ env, userId, signal, input, tools, instructions, wantSearch: round < 5, emit })
    if (!output) throw new Error('额度不足')
    const calls = output.filter(item => item.type === 'function_call')
    if (!calls.length) {
      const text = responseText(output)
      if (!text.trim()) throw new Error('回复为空')
      return { model, text }
    }
    context.usedSiteData = true
    if (calls.length > 8 || !tools.length) break
    emit({ reset: true })
    input.push(...output)
    for (const call of calls) {
      signal.throwIfAborted()
      let value
      try { value = await runSiteTool(call, { ...context, today }) }
      catch { value = { error: '这次没能读取资料。' } }
      const outputText = JSON.stringify(value)
      input.push({ type: 'function_call_output', call_id: call.call_id,
        output: outputText.length > 100000 ? JSON.stringify({ error: '记录太多，请缩小查询范围。' }) : outputText })
    }
  }
  throw new Error('工具调用次数已满')
}
