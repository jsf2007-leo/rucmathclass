import { mergePicks } from './lectureAnswerStorage'

export function createLectureAnswers(options) {
  return new LectureAnswers(options)
}

// 每个账号有自己的读写队列。正在保存的选择与已经确认的答案分开记录。
class LectureAnswers {
  listeners = new Set()
  queues = new Map()
  answers = {}
  feedback = {}
  lastPick = 0

  constructor({ userId, local, sync, now = Date.now }) {
    this.userId = userId
    this.owner = userId || 'guest'
    this.local = local
    this.sync = sync
    this.now = now
  }

  getSnapshot = () => this.answers
  getFeedback = () => this.feedback
  subscribe = (fn) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  notify() {
    this.listeners.forEach((fn) => fn())
  }

  read() {
    try { return this.local.read(this.owner) } catch { return {} }
  }

  refresh() {
    if (!this.run || this.userId === undefined) return
    const rows = this.read()
    this.answers = Object.fromEntries(Object.entries(rows).map(([day, row]) => [day, mergePicks(row?.answers)]))
    this.notify()
  }

  async claim(signal) {
    if (this.userId) {
      try { await this.local.claim(this.owner, () => !signal.aborted) } catch { /* 仍可从账号读取。 */ }
    }
    if (!signal.aborted) this.refresh()
  }

  start() {
    this.run = new AbortController()
    this.ready = this.claim(this.run.signal)
    return this.retryPending()
  }

  stop() {
    this.run?.abort()
    this.run = null
    this.queues.clear()
  }

  view(day) {
    this.visible = day
    if (day && this.userId && this.run) return this.enqueue(day)
  }

  retryPending = async () => {
    const signal = this.run?.signal
    if (!signal || !this.userId) return
    await this.ready
    const dates = new Set([this.visible])
    for (const [day, row] of Object.entries(this.read())) {
      if (row?.pending) dates.add(day)
    }
    for (const day of dates) {
      if (signal.aborted) return
      if (day) await this.enqueue(day)
    }
  }

  mark(day, index, pick, status) {
    const items = { ...this.feedback[day] }
    if (status) items[index] = { ...pick, status }
    else delete items[index]
    this.feedback = { ...this.feedback, [day]: items }
    this.notify()
  }

  choose = async (day, index, key) => {
    const signal = this.run?.signal
    if (!signal || this.userId === undefined) return false
    // 只用点击时已经看到的版本。慢请求回来时，别把更早的点击改成更晚。
    const known = this.answers[day]?.[index]?.at || 0
    this.lastPick = Math.max(this.now(), this.lastPick + 1, known + 1)
    const pick = { key, at: this.lastPick }
    this.mark(day, index, pick, 'saving')

    // 先写本机，不排在首次联网读取之后。刷新时可从未同步的记录继续。
    const stored = await this.persist(day, { [index]: pick }, false, signal)
    if (signal.aborted) return false
    const remote = this.userId && await this.enqueue(day, { [index]: pick })
    if (signal.aborted) return false
    const saved = Boolean(remote || stored)
    if (this.feedback[day]?.[index]?.at === pick.at) {
      this.mark(day, index, pick, saved ? null : 'failed')
    }
    return saved
  }

  async persist(day, picks, online, signal) {
    let row
    try {
      const rows = await this.local.save(this.owner, day, picks, online, () => !signal.aborted)
      row = rows[day]
    } catch { /* 本机存不下时，仍尝试保存到账号。 */ }
    if (signal.aborted || (!online && !row)) return false
    const answers = mergePicks(online ? picks : {}, row?.answers, this.answers[day])
    this.answers = { ...this.answers, [day]: answers }
    this.notify()
    return true
  }

  enqueue(day, change) {
    const signal = this.run.signal
    const previous = this.queues.get(day)
    if (!change && previous) return previous
    const work = (previous || this.ready).then(() => this.upload(day, change, signal)).finally(() => {
      if (this.queues.get(day) === work) this.queues.delete(day)
    })
    this.queues.set(day, work)
    return work
  }

  async upload(day, change, signal) {
    if (signal.aborted) return false
    const choices = mergePicks(this.answers[day], this.read()[day]?.answers, change)
    let remote
    try {
      remote = await this.sync(this.userId, day, choices, signal)
    } catch {
      return false
    }
    if (signal.aborted) return false
    await this.persist(day, remote, true, signal)
    if (signal.aborted) return false
    return true
  }
}
