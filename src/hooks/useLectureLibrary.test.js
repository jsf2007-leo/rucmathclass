import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { useLectureLibrary } from './useLectureLibrary.js'

// 页面钩子实际交给 React 挂载。组件只采集状态，不创建可见节点。
function emptyContainer() {
  const document = Object.assign(new EventTarget(), { nodeType: 9 })
  const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {} })
  document.defaultView = window
  const container = Object.assign(new EventTarget(), {
    nodeType: 1, tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', ownerDocument: document,
  })
  vi.stubGlobal('window', window)
  vi.stubGlobal('document', document)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  return container
}
function Probe({ snapshot }) {
  snapshot.current = useLectureLibrary(undefined)
  return null
}

afterEach(() => vi.unstubAllGlobals())

it.each(['manual', 'online', 'visible'])('retries a failed index on %s and distinguishes an empty result', async trigger => {
  const root = createRoot(emptyContainer())
  const snapshot = {}
  const rows = trigger === 'manual' ? [] : [{ date: '2026-12-01', level: 'B2', title: '稿件' }]
  const get = vi.fn().mockResolvedValueOnce(new Response(null, { status: 503 })).mockResolvedValueOnce(Response.json(rows))
  vi.stubGlobal('fetch', get)
  try {
    await act(async () => root.render(createElement(Probe, { snapshot })))
    expect(snapshot.current.days).toBeNull()
    expect(snapshot.current.indexFailed).toBe(true)
    await act(async () => {
      document.visibilityState = 'hidden'
      document.dispatchEvent(new Event('visibilitychange'))
      expect(get).toHaveBeenCalledTimes(1)
      document.visibilityState = 'visible'
      if (trigger === 'manual') snapshot.current.retryIndex()
      else if (trigger === 'online') window.dispatchEvent(new Event('online'))
      else document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('online'))
    })
    expect(snapshot.current.indexFailed).toBe(false)
    expect(snapshot.current.days).toEqual(rows)
    expect(get).toHaveBeenCalledTimes(2)
    window.dispatchEvent(new Event('online'))
    expect(get).toHaveBeenCalledTimes(2)
  } finally { await act(async () => root.unmount()) }
})
