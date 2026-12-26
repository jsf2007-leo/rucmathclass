import { createAnimationTasks } from './animationTasks'

const PARKED = {
  right: 'translateX(105%) rotate(2.2deg)',
  left: 'translateX(-105%) rotate(-2.2deg)',
  top: 'translateY(-105%) rotate(1.2deg)',
  bottom: 'translateY(105%) rotate(-1.2deg)',
}
const SHADOW = {
  right: '-40px 0 80px rgba(23,16,12,0.10)',
  left: '40px 0 80px rgba(23,16,12,0.10)',
  top: '0 40px 80px rgba(23,16,12,0.10)',
  bottom: '0 -40px 80px rgba(23,16,12,0.10)',
  none: '-40px 0 80px rgba(23,16,12,0.10)',
}

export const FLIP_EASE = 'cubic-bezier(0.72, 0, 0.22, 1)'

function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function showItems(el, animate, tasks) {
  el.querySelectorAll('[data-animate]').forEach((item, index) => {
    item.style.animation = 'none'
    item.style.opacity = animate ? '0' : '1'
    // 轮到这一行淡入以前，链接不能响应点击或键盘焦点。
    item.style.visibility = animate ? 'hidden' : ''
    if (!animate) return
    tasks.frame(() => {
      const delay = 0.35 + index * 0.12
      item.style.animation = 'magFadeIn 0.7s ' + delay + 's cubic-bezier(0.22, 1, 0.36, 1) both'
    })
  })
}

export function createPageFlipRenderer({ clock, reducedMotion = prefersReducedMotion } = {}) {
  const tasks = createAnimationTasks(clock)
  let appliedPage = -1
  let appliedElement = null
  const apply = ({ pages, cur, sides, durationMs, instant, enabled }) => {
    const reduced = reducedMotion()
    // 书架调整后，同一页码可能已经对应另一个页面。
    const changed = appliedPage !== cur || appliedElement !== pages[cur]
    if (changed) tasks.cancel()
    appliedPage = cur
    appliedElement = pages[cur]
    pages.forEach((el, i) => {
      if (!el) return
      const side = sides[i] || 'right'
      el.style.zIndex = String(10 + i)
      el.style.pointerEvents = i === cur && enabled ? 'auto' : 'none'
      el.inert = i !== cur || !enabled
      el.style.transformOrigin = '50% 100%'
      // 翻页时保留底页，结束后隐藏其余页面，避免一直绘制封面肖像。
      if (i === cur) {
        el.style.visibility = 'visible'
      } else if (instant || reduced || !changed) {
        el.style.visibility = 'hidden'
      } else {
        el.style.visibility = 'visible'
        tasks.timeout(() => { el.style.visibility = 'hidden' }, durationMs + 60)
      }
      // 屏幕外的书页不留投影，免得多重阴影叠在页边。
      el.style.boxShadow = i <= cur ? (SHADOW[side] || SHADOW.none) : 'none'
      if (reduced) {
        el.style.transition = 'none'
        el.style.transform = 'none'
        el.style.opacity = i === cur ? '1' : i < cur ? '1' : '0'
      } else {
        el.style.transition = instant ? 'none' : `transform ${durationMs}ms ${FLIP_EASE}`
        el.style.opacity = ''
        el.style.transform = i <= cur || side === 'none'
          ? 'translate(0, 0) rotate(0deg)'
          : PARKED[side] || PARKED.right
      }
      if (i === cur) {
        if (changed) showItems(el, !instant && !reduced, tasks)
      } else {
        el.querySelectorAll('[data-animate]').forEach(item => {
          item.style.animation = 'none'
          item.style.visibility = ''
          item.style.opacity = i < cur ? '1' : '0'
        })
      }
    })
  }
  return { apply, dispose: tasks.cancel }
}
