import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { createReleaseHttp } from './releaseHttp.mjs'

const bodies = { 'index.html': '<html><body>班级站</body></html>', 'health.json': '{"app":"MathClassWebsite","buildTime":"2026-10-05T04:00:00Z"}', 'assets/app.js': 'app', 'assets/page.js': 'lazy page', 'assets/app.css': 'style', 'portraits/photo.webp': 'photo', 'assets/serif.woff2': 'font' }
const files = Object.fromEntries(Object.entries(bodies).map(([path, body]) => [path, createHash('sha256').update(body).digest('hex')]))
const build = { files, health: JSON.parse(bodies['health.json']) }
const respond = (url) => new Response(bodies[new URL(url).pathname.slice(1) || 'index.html'])
const jsd = readFileSync(new URL('./fixtures/cloudflare-jsd.html', import.meta.url), 'utf8')
const jsdNovember = readFileSync(new URL('./fixtures/cloudflare-jsd-20261101.html', import.meta.url), 'utf8')
const cfHeaders = { server: 'cloudflare', 'cf-ray': '0123456789abcdef-LAX', 'content-type': 'text/html; charset=utf-8' }
const injected = (script = jsd) => bodies['index.html'].replace('</body>', script + '</body>')
const withHomepage = (body, headers = cfHeaders) => createReleaseHttp(async (url) => new URL(url).pathname === '/' ? new Response(body, { headers }) : respond(url))

describe('发布后的线上验收', () => {
  it('核对首页、health、入口及各页脚本和样式，限制目标并设置超时', async () => {
    const request = vi.fn(async (url) => respond(url))
    expect((await createReleaseHttp(request).verify(build)).files).toHaveLength(7)
    for (const [url, options] of request.mock.calls) {
      expect(url.origin).toBe('https://rucmathclass.com')
      expect(url.search).toBe('')
      expect(options.redirect).toBe('manual')
      expect(options.signal).toBeInstanceOf(AbortSignal)
    }
  })
  it('临时地址是新版，普通地址仍旧版时不能通过', async () => {
    const live = createReleaseHttp(async (url) => new URL(url).search ? respond(url) : new Response('old cached file'))
    await expect(live.verify(build)).rejects.toThrow('与本次构建不同')
  })
  it.each(['index.html', 'health.json', 'assets/page.js', 'assets/app.css', 'portraits/photo.webp', 'assets/serif.woff2'])('不能放过文件错误：%s', async (wrong) => {
    const live = createReleaseHttp(async (url) => (new URL(url).pathname.slice(1) || 'index.html') === wrong ? new Response('old file') : respond(url))
    await expect(live.verify(build)).rejects.toThrow('与本次构建不同')
  })
  it('只识别实测的 Cloudflare 脚本，并在记录中明确写出例外', async () => {
    const result = await withHomepage(injected()).verify(build)
    expect(result.files.find(({ path }) => path === 'index.html')).toMatchObject({
      check: 'known-cloudflare-jsd', originalHash: files['index.html'],
      receivedHash: createHash('sha256').update(injected()).digest('hex'),
    })
    expect(result.files.filter(({ check }) => check === 'exact')).toHaveLength(6)
  })
  it.each([
    ['正文改变', injected().replace('班级站', '别的网站')],
    ['任意语句', injected(jsd.replace('</script>', 'alert(1)</script>'))],
    ['其它脚本路径', injected(jsd.replace('/cdn-cgi/challenge-platform/', '/other/'))],
    ['重复注入', injected(jsd + jsd)],
    ['不在 body 末尾', '<html><body>' + jsd + '班级站</body></html>'],
    ['时间不是十位数字', injected(jsd.replace('MTc5MTE5NjgwOQ==', 'aW52YWxpZC10aW1l'))],
    ['Base64 包含垃圾字符', injected(jsd.replace('MTc5MTE5NjgwOQ==', 'MTc5MTE5NjgwOQ!!'))],
    ['时间字节带高位', injected(jsd.replace('MTc5MTE5NjgwOQ==', Buffer.from(Array(10).fill(0xb1)).toString('base64')))],
    ['ray 与响应不同', injected(jsd.replace('0123456789abcdef', 'fedcba9876543210'))],
  ])('Cloudflare 例外不能放过：%s', async (_, body) => {
    await expect(withHomepage(body).verify(build)).rejects.toThrow('与本次构建不同')
  })
  it.each(['server', 'cf-ray', 'content-type'])('缺少 %s 时不识别注入脚本', async (missing) => {
    const headers = { ...cfHeaders }; delete headers[missing]
    await expect(withHomepage(injected(), headers).verify(build)).rejects.toThrow('与本次构建不同')
  })
  it('识别新版脚本，并同时核对参数和脚本 URL 中的 ray', async () => {
    const script = jsdNovember.replaceAll('0123456789abcdef', 'fedcba9876543210')
    const headers = { ...cfHeaders, 'cf-ray': 'fedcba9876543210-SJC' }
    const result = await withHomepage(injected(script), headers).verify(build)
    expect(result.files.find(({ path }) => path === 'index.html')).toMatchObject({
      check: 'known-cloudflare-jsd', originalHash: files['index.html'],
    })
  })
  it('检测脚本的三个随机值必须与本次响应的脚本规则一致', async () => {
    const nonce = 'a1b2c3d4'.repeat(4)
    const headers = {
      ...cfHeaders,
      'content-security-policy': `default-src 'self'; script-src 'self' 'nonce-${nonce}';`,
    }
    const script = jsdNovember
      .replace('<script>', `<script nonce="${nonce}">`)
      .replace('d.innerHTML=', `d.nonce='${nonce}';d.innerHTML=`)
      .replace('a.src=', `a.nonce='${nonce}';a.src=`)
    const result = await withHomepage(injected(script), headers).verify(build)
    expect(result.files.find(file => file.path === 'index.html')?.originalHash).toBe(files['index.html'])
    const wrongNonce = script.replace(`a.nonce='${nonce}'`, "a.nonce='<nonce>'")
    await expect(withHomepage(injected(wrongNonce), headers).verify(build)).rejects.toThrow('与本次构建不同')
    await expect(withHomepage(injected(script), cfHeaders).verify(build)).rejects.toThrow('与本次构建不同')
    await expect(withHomepage(injected(jsdNovember), headers).verify(build)).rejects.toThrow('与本次构建不同')
  })
  it.each([
    ['URL 的 ray 不一致', jsdNovember.replace('main.js?ray=0123456789abcdef', 'main.js?ray=fedcba9876543210')],
    ['URL 多了参数', jsdNovember.replace('main.js?ray=0123456789abcdef', 'main.js?ray=0123456789abcdef&other=1')],
    ['参数的 ray 不一致', jsdNovember.replace("r:'0123456789abcdef'", "r:'fedcba9876543210'")],
    ['来源计算改变', jsdNovember.replace('l.origin', 'l.host')],
    ['加入额外语句', jsdNovember.replace('</script>', 'alert(1)</script>')],
    ['重复注入', jsdNovember + jsdNovember],
  ])('新版 Cloudflare 例外不能放过：%s', async (_, script) => {
    await expect(withHomepage(injected(script)).verify(build)).rejects.toThrow('与本次构建不同')
  })
  it('不跟随重定向到其他站点', async () => {
    const request = vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'https://other.invalid' } }))
    await expect(createReleaseHttp(request).before()).rejects.toThrow('302')
    expect(request).toHaveBeenCalledOnce()
  })
})
