import { afterEach, expect, it, vi } from 'vitest'
import { staticResourceCatalog } from '../src/data/resourceCatalog.js'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('checks every displayed book link and reports its textbook separately', async () => {
  const book = staticResourceCatalog.find(item => item.textbookUrl)
  const get = vi.fn(async url => new Response(null, { status: url === book.textbookUrl ? 404 : 200 }))
  vi.stubGlobal('fetch', get)
  const log = vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(fn => { queueMicrotask(fn); return 0 })
  await import('./check-resource-links.mjs')
  const urls = staticResourceCatalog.flatMap(item => [item.url, item.textbookUrl].filter(Boolean))
  expect(get.mock.calls.map(([url]) => url).sort()).toEqual(urls.sort())
  expect(log).toHaveBeenCalledWith('存活 ' + (urls.length - 1))
  expect(log).toHaveBeenCalledWith(expect.stringContaining(book.title + '（免费教材） · ' + book.textbookUrl))
})
