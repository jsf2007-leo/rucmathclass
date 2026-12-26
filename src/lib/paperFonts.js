// 翻页前相邻文章和书架已经放进页面，只等当前这一页用到的字体。
const sheets = '.mag-page, .bib-page, .lec-page'
const ready = '[data-page-ready="true"], [data-page-ready="error"], .cor-body[aria-busy="false"], .page-status[role="alert"]'
const chineseFont = '"Noto Serif SC"'
const coverage = new Map()
const loadedText = new Map()

// 按页面的字体顺序逐字判断。纯法文页面无须等中文字体。
function covers(family, char) {
  if (!coverage.has(family)) {
    const faces = [...document.fonts].filter(face => face.family.replaceAll('"', '') === family)
    const ranges = [...new Set(faces.flatMap(face => face.unicodeRange.split(',')))].map(range => {
      const [from, to = from] = range.trim().slice(2).split('-')
      return [parseInt(from.replaceAll('?', '0'), 16), parseInt(to.replaceAll('?', 'f'), 16)]
    })
    coverage.set(family, ranges)
  }
  const point = char.codePointAt(0)
  return coverage.get(family).some(([start, end]) => point >= start && point <= end)
}

function collectText(element, runs) {
  if (element.matches('[hidden], svg, math, .katex-mathml, [aria-hidden="true"]:not(.katex-html)')) return
  if (element.matches(sheets) && (element.inert || getComputedStyle(element).visibility === 'hidden')) return
  const text = element.matches('input, textarea') ? element.placeholder
    : [...element.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.data).join('')
  if (text.trim()) {
    const style = getComputedStyle(element)
    const descriptor = style.fontStyle + ' ' + style.fontWeight + ' 16px '
    const families = style.fontFamily.split(',').map(name => name.trim().replaceAll('"', ''))
    for (const char of new Set(text)) {
      const family = families.find(name => name === 'Noto Serif SC' || covers(name, char))
      if (!family) continue
      const font = descriptor + '"' + family + '"'
      if (!runs.has(font)) runs.set(font, new Set())
      runs.get(font).add(char)
    }
  }
  for (const child of element.children) collectText(child, runs)
}

function paperRequests(root) {
  const runs = new Map()
  collectText(root, runs)
  return [...runs].map(([font, chars]) => [font, [...chars].join('')])
}

export function prefetchReadingFonts() {
  return Promise.all([
    document.fonts.load('italic 500 16px "Cormorant Garamond"', 'Lecture'),
    document.fonts.load('400 16px "EB Garamond"', 'Archives'),
    document.fonts.load('600 16px "EB Garamond"', 'Verso'),
    document.fonts.load('16px ' + chineseFont, '书架分析登录密码'),
  ])
}

export function focusOnPaper(element, options) {
  const paper = element?.closest('.paper-current')
  const focus = () => { if (element?.isConnected) element.focus(options) }
  if (!paper || paper.dataset.paperVisible === 'true') { focus(); return }
  paper.addEventListener('paper-visible', focus, { once: true })
  return () => paper.removeEventListener('paper-visible', focus)
}

function changesText(record, current) {
  const { type, target, attributeName } = record
  // 答疑逐字出现时继续使用已有字体，不必每次都隐藏整页。
  const element = target.nodeType === Node.TEXT_NODE ? target.parentElement : target
  if (element?.closest('[data-streaming-reply]')) return false
  if (type === 'childList') return true
  if (target === current) return false
  return attributeName !== 'style' || target.parentElement === current || target.matches?.('.mag-connexion')
}

async function loadText([font, text]) {
  await document.fonts.load(font, text)
  if (!loadedText.has(font)) loadedText.set(font, new Set())
  for (const char of text) loadedText.get(font).add(char)
}

export class PaperFonts {
  generation = 0

  constructor(current) {
    this.current = current
    this.observer = new MutationObserver(records => {
      if (records.some(record => changesText(record, current))) this.refresh()
    })
    this.observer.observe(current, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['inert', 'data-page-ready', 'aria-busy', 'placeholder', 'hidden', 'style'],
    })
    this.refresh()
  }

  disconnect() {
    this.generation++
    clearTimeout(this.timer)
    this.observer.disconnect()
  }

  show(visible) {
    const current = this.current
    if (current.dataset.paperVisible === String(visible)) return
    if (!visible && current.contains(document.activeElement)) this.previousFocus = document.activeElement
    current.dataset.paperVisible = String(visible)
    current.toggleAttribute('inert', !visible)
    if (!visible) {
      current.setAttribute('aria-hidden', 'true')
      return
    }
    current.removeAttribute('aria-hidden')
    if (current.contains(this.previousFocus) && document.activeElement === document.body) {
      this.previousFocus.focus({ preventScroll: true })
    }
    this.previousFocus = null
    current.dispatchEvent(new Event('paper-visible'))
  }

  reveal(root, mode) {
    clearTimeout(this.timer)
    this.timer = undefined
    this.current.dataset.paperFonts = mode
    this.show(Boolean(root.matches(ready) || root.querySelector(ready)))
  }

  refresh() {
    // 新页面尚未载入时，React 可能暂时隐藏旧页，但仍保留它的内容。
    const current = this.current
    const root = [...current.children].find(child => getComputedStyle(child).display !== 'none')
    const active = root?.querySelector(
      '.mag-connexion[style*="visible"], .mag-page:not([inert]), .bib-page:not([inert]), .lec-page:not([inert])'
    ) || root
    // 已经显示的登录页换表单时，由浏览器按需补字，纸面保持可见。
    if (active === this.sheet && root?.matches('.lgn-modes') &&
      current.dataset.paperVisible === 'true' && root.matches(ready)) return
    const attempt = ++this.generation
    if (active !== this.sheet) {
      this.sheet = active
      clearTimeout(this.timer)
      this.timer = undefined
      delete current.dataset.paperFonts
    }
    if (!root) return this.show(false)
    if (current.dataset.paperFonts === 'fallback') return this.reveal(root, 'fallback')
    // WebKit 预加载中也可能报告字体可用。只跳过已经实际载入的文字。
    const pending = paperRequests(root).filter(([font, text]) => {
      const known = loadedText.get(font)
      return !known || [...text].some(char => !known.has(char))
    })
    if (!pending.length) return this.reveal(root, 'web')
    this.show(false)
    current.dataset.paperFonts = 'waiting'
    // 同一页面的内容陆续到达时，仍从第一次请求字体开始计时。
    this.timer ??= setTimeout(() => {
      this.generation++
      this.reveal(root, 'fallback')
    }, 8000)
    Promise.all(pending.map(loadText)).then(
      () => { if (attempt === this.generation) this.reveal(root, 'web') },
      () => { if (attempt === this.generation) this.reveal(root, 'fallback') },
    )
  }
}
