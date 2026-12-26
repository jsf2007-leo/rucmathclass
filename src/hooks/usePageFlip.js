import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPageFlipRenderer } from '../lib/pageFlipRenderer'

// 长公式自己处理横向滚动。手指即使划出公式，也要等抬起后再识别翻页。
function scrollsHorizontally(target) {
  const area = target?.closest?.('[data-horizontal-scroll]')
  if (!area) return false
  // KaTeX 把长公式的滚动条放在内层，外框宽度始终不变。
  const formula = area.querySelector('.katex-display')
  return area.scrollWidth > area.clientWidth + 1 ||
    Boolean(formula && formula.scrollWidth > formula.clientWidth + 1)
}

export function usePageFlip({ count, sides = [], durationMs = 900, enabled = true, initialPage = 0, wheel = true, onPageChange }) {
  const [page, setPage] = useState(initialPage)
  const pagesRef = useRef([])
  const pageStateRef = useRef(initialPage)
  const instantRef = useRef(true)
  const wheelLockRef = useRef(0)
  const wheelAccRef = useRef(0)
  const wheelAtRef = useRef(0)
  const rendererRef = useRef(null)
  if (!rendererRef.current) rendererRef.current = createPageFlipRenderer()
  const touchRef = useRef(null)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const wheelRef = useRef(wheel)
  wheelRef.current = wheel

  const setPageEl = useCallback((index) => (el) => {
    pagesRef.current[index] = el
  }, [])

  const goTo = useCallback((idx) => {
    if (!enabledRef.current) return
    const max = count - 1
    const next = Math.max(0, Math.min(max, idx))
    if (next === pageStateRef.current) return
    pageStateRef.current = next
    setPage(next)
    onPageChange?.(next)
  }, [count, onPageChange])

  useLayoutEffect(() => {
    rendererRef.current.apply({ pages: pagesRef.current, cur: page, sides, durationMs, instant: instantRef.current, enabled })
    instantRef.current = false
  }, [page, sides, durationMs, enabled])

  useEffect(() => {
    const inField = (target) => {
      const tag = target?.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable
    }
    const onKey = (e) => {
      // 单选组里的方向键留给选项；带修饰键的是浏览器快捷键。
      if (!enabledRef.current || inField(e.target) || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
      if (e.target?.closest?.('[role="radiogroup"]')) return
      if (e.key === 'ArrowRight') goTo(pageStateRef.current + 1)
      else if (e.key === 'ArrowLeft') goTo(pageStateRef.current - 1)
    }
    const onWheel = (e) => {
      if (!enabledRef.current || !wheelRef.current) return
      const now = Date.now()
      // 忽略翻页后触控板的惯性，避免松手后又翻一页。
      if (now < wheelLockRef.current) { wheelAccRef.current = 0; return }
      // 触控板斜着滑动时，按移动距离更长的方向处理。
      const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY)
      if (horizontal && scrollsHorizontally(e.target)) {
        wheelAccRef.current = 0
        return
      }
      const raw = horizontal ? e.deltaX : e.deltaY
      // 上下滚动先读完本页，到了边缘再翻页。
      if (!horizontal) {
        const el = pagesRef.current[pageStateRef.current]
        const scroller = el?.querySelector('[data-flip-scroll]')
        if (scroller && scroller.scrollHeight > scroller.clientHeight + 1) {
          const atTop = scroller.scrollTop <= 0
          const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1
          if ((raw > 0 && !atBottom) || (raw < 0 && !atTop)) return
        }
      }
      // 短时间内的小幅滚动合起来判断，忽略轻微抖动。
      if (now - wheelAtRef.current > 200) wheelAccRef.current = 0
      wheelAtRef.current = now
      wheelAccRef.current += raw
      if (Math.abs(wheelAccRef.current) < 50) return
      const dir = wheelAccRef.current > 0 ? 1 : -1
      wheelAccRef.current = 0
      wheelLockRef.current = now + 900
      goTo(pageStateRef.current + dir)
    }
    const onTouchStart = (e) => {
      touchRef.current = enabledRef.current && e.touches.length === 1 && !scrollsHorizontally(e.target)
        ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null
    }
    const onTouchEnd = (e) => {
      const start = touchRef.current
      touchRef.current = null
      if (!enabledRef.current || !start || !e.changedTouches.length) return
      const dx = e.changedTouches[0].clientX - start.x
      const dy = e.changedTouches[0].clientY - start.y
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy)) {
        goTo(pageStateRef.current + (dx < 0 ? 1 : -1))
      }
    }
    const onTouchCancel = () => { touchRef.current = null }
    window.addEventListener('keydown', onKey)
    window.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    window.addEventListener('touchcancel', onTouchCancel, { passive: true })
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchCancel)
    }
  }, [goTo])

  useEffect(() => {
    const renderer = rendererRef.current
    return renderer.dispose
  }, [])

  const next = useCallback(() => goTo(pageStateRef.current + 1), [goTo])
  const prev = useCallback(() => goTo(pageStateRef.current - 1), [goTo])

  // 登录后页数会变，直接校正当前位置，避免多翻一页。
  const jumpTo = useCallback((idx) => {
    const max = count - 1
    const target = Math.max(0, Math.min(max, idx))
    if (target === pageStateRef.current) return
    instantRef.current = true
    pageStateRef.current = target
    setPage(target)
  }, [count])

  return { page, goTo, next, prev, jumpTo, setPageEl }
}
