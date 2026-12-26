import { Component, createRef } from 'react'
import { connexionHalves } from '../lib/connexionTransition'
import { pageMotion } from '../lib/pageMotion'
import { paperSnapshot } from '../lib/paperSnapshot'
import { PaperFonts } from '../lib/paperFonts'

const detailBody = '.lec-stack, .cor-body'

// 在 React 替换页面前留住当前画面。副本只作显示，不能接收点击或键盘焦点。
export default class PageTransition extends Component {
  current = createRef()
  sheet = createRef()

  componentDidMount() { this.fonts = new PaperFonts(this.current.current) }

  getSnapshotBeforeUpdate(previous) {
    const motion = pageMotion(previous, this.props)
    if (!motion) return null
    if (previous.userId && previous.userId !== this.props.userId && motion !== 'connexion-close') return null
    if (this.current.current.parentElement.classList.contains('paper-wait')) {
      // 慢页还没有出现就再次跳转时，保留眼前的画面，直到新目的页就绪。
      return { motion: 'hold', place: paperSnapshot(this.sheet.current.firstElementChild), top: this.sheet.current.getBoundingClientRect().top }
    }
    if (this.current.current.dataset.paperVisible !== 'true') return null
    const page = this.current.current.firstElementChild
    if (!page || (motion === 'lec-retract' && !page.querySelector(detailBody))) return null
    const rising = motion === 'lec-retract' && page.querySelector(detailBody)?.getAnimations()
      .find((animation) => animation.animationName === 'lecRise')
    return { motion, place: paperSnapshot(page), top: page.getBoundingClientRect().top,
      reverseAt: rising ? rising.effect.getTiming().duration - rising.currentTime : 0 }
  }

  componentDidUpdate(previous, _, snapshot) {
    if (previous.visit === this.props.visit && previous.userId === this.props.userId && !snapshot) return
    this.turn?.stop()
    this.fonts.refresh()
    if (!snapshot) return
    this.turn = new PaperTurn(this.current.current, this.sheet.current, snapshot)
  }

  componentWillUnmount() {
    this.turn?.stop()
    this.fonts.disconnect()
  }

  render() {
    return <div className="paper-stage">
      <div ref={this.current} className="paper-current">{this.props.children}</div>
      <div ref={this.sheet} className="paper-copy" aria-hidden="true" inert="" />
    </div>
  }
}

// 一次翻页只保留一份快照。内容就绪才开始动画，切换路由或用户中途关闭动画时立即清理。
class PaperTurn {
  constructor(current, sheet, snapshot) {
    this.media = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (this.media.matches && current.dataset.paperVisible === 'true') return
    this.current = current
    this.sheet = sheet
    this.snapshot = snapshot
    this.stage = current.parentElement
    this.copy = snapshot.place(sheet)
    sheet.style.top = Math.min(0, snapshot.top) + 'px'
    this.stage.dataset.motion = snapshot.motion
    this.stage.classList.add('paper-wait')
    this.media.addEventListener('change', this.stop)
    this.observer = new MutationObserver(this.start)
    this.observer.observe(current, { attributes: true, attributeFilter: ['data-paper-visible'] })
    this.start()
  }

  stop = () => {
    if (!this.observer) return
    this.observer.disconnect()
    this.observer = null
    this.media.removeEventListener('change', this.stop)
    this.animated?.removeEventListener('animationend', this.ended)
    this.animated?.removeEventListener('animationcancel', this.ended)
    this.animated?.classList.remove(this.snapshot.motion)
    this.stage.classList.remove('paper-wait')
    delete this.stage.dataset.motion
    this.sheet.replaceChildren()
    this.copy = null
    this.animated = null
    this.snapshot = null
  }

  ended = event => {
    if (event.target === this.animated) this.stop()
  }

  start = () => {
    if (!this.observer || this.current.dataset.paperVisible !== 'true') return
    const { motion, reverseAt } = this.snapshot
    if (this.media.matches || motion === 'hold' || this.current.querySelector('.page-status[role="alert"]')) {
      this.stop()
      return
    }
    this.observer.disconnect()
    this.stage.classList.remove('paper-wait')
    const animated = this.animationTarget(motion)
    if (!animated) return this.stop()
    this.animated = animated
    animated.addEventListener('animationend', this.ended)
    animated.addEventListener('animationcancel', this.ended)
    animated.classList.add(motion)
    if (reverseAt) {
      const retract = animated.getAnimations().find(animation => animation.animationName === 'lecRise')
      if (retract) retract.currentTime = reverseAt
    }
  }

  animationTarget(motion) {
    if (motion === 'lec-retract') return this.copy.querySelector(detailBody)
    if (motion === 'lec-rise') return this.current.querySelector(detailBody)
    if (motion !== 'connexion-open' && motion !== 'connexion-close') return this.current.firstElementChild
    const opening = motion === 'connexion-open'
    const source = opening ? this.copy : this.current.firstElementChild
    const halves = [opening ? this.copy : paperSnapshot(source)(this.sheet), paperSnapshot(source)(this.sheet)]
    halves.forEach((half, index) => {
      half.style.clipPath = connexionHalves[index].clipPath
      half.style.setProperty('--half-open', connexionHalves[index].transform)
      half.classList.add(motion)
    })
    return halves[1]
  }
}
