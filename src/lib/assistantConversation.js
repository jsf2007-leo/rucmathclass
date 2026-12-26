import { userErrorMessage } from './userFacingError'

export function createAssistantConversation(options) {
  return new AssistantConversation(options)
}

// 读取、提问、保存和删除都针对同一段对话，前一步结束才能开始下一步。
class AssistantConversation {
  listeners = new Set()
  generation = 0
  initialized = false
  mode = 'official'
  total = 0
  wrote = false
  uncertainWrite = false

  constructor({ userId, history, request, onFirstQuestion, onAnswered }) {
    this.userId = userId
    this.history = history
    this.request = request
    this.onFirstQuestion = onFirstQuestion
    this.onAnswered = onAnswered
    this.state = {
      messages: [], ready: false, busy: !!userId, loading: false,
      partial: '', error: '', notice: '', input: '',
    }
  }

  getSnapshot = () => this.state
  subscribe = (listener) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit(patch) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((listener) => listener())
  }

  setInput(text) {
    if (!this.state.busy) this.emit({ input: text })
  }

  async initialize() {
    if (this.initialized) return
    this.initialized = true
    const token = ++this.generation
    if (!this.userId) return this.emit({ messages: [], ready: true, busy: false })
    this.emit({ messages: [], ready: false, busy: true, error: '', notice: '' })
    try {
      const result = await this.history.fetchMessages(this.userId)
      if (token !== this.generation) return
      this.mode = result.mode
      this.total = result.total ?? result.messages.length
      this.emit({
        messages: result.messages,
        notice: this.mode === 'official' ? '' : '历史记录暂时不可用，对话只保留在当前页面。',
        ready: true,
        busy: false,
      })
    } catch {
      // 没读到原来的对话时，不能当作空白页继续提问。
      if (token === this.generation) this.emit({ ready: true, error: '历史记录加载失败，请刷新后重试。' })
    }
  }

  async save(question, reply, token) {
    if (this.mode !== 'official') return
    try {
      const result = await this.history.saveTurn(this.userId, question, reply)
      if (token !== this.generation) return
      if (result.mode !== 'official') throw new Error('History unavailable')
      this.total += 2
      this.wrote = true
      if (result.truncated && !this.uncertainWrite) this.emit({ notice: '历史记录只保存了这条回答的一部分。' })
      return result
    } catch {
      if (token !== this.generation || this.uncertainWrite) return
      this.uncertainWrite = true
      const number = this.state.messages.filter((m) => m.role === 'model').length
      this.emit({ notice: '第 ' + number + ' 条回答未确认保存。请保留此页面，刷新后可能看不到这条回答。' })
    }
  }

  async send(content, image) {
    if (!this.userId || this.state.busy || (!content.trim() && !image)) return false
    const token = this.generation
    const previous = this.state.messages
    const question = {
      role: 'user',
      content: content.trim() || '请看图，用中文一步步解释这道题并给出答案。',
      ...(image && { image: image.preview, imageData: { mimeType: image.mimeType, data: image.data } }),
    }
    this.controller = new AbortController()
    this.emit({
      messages: [...previous, question], busy: true, loading: true, input: '', error: '',
      notice: this.uncertainWrite || this.mode !== 'official' ? this.state.notice : '',
    })
    try {
      if (!previous.length) this.onFirstQuestion?.(question)
      const reply = await this.request([...previous, question], {
        signal: this.controller.signal,
        onPartial: partial => { if (token === this.generation) this.emit({ partial }) },
      })
      if (token !== this.generation) return false
      this.emit({ messages: [...previous, question, reply], partial: '', loading: false })
      const saved = await this.save(question, reply, token)
      if (token === this.generation) this.onAnswered?.(question, saved)
      return token === this.generation
    } catch (error) {
      if (token === this.generation) {
        // 中途回到目录也能在原账号找回失败的问题。草稿不写入浏览器存储。
        if (!previous.length) this.onFirstQuestion?.(null)
        this.emit({
          messages: previous, input: content,
          error: userErrorMessage(error, '答疑请求未完成，请检查网络后重试。'),
        })
      }
      return false
    } finally {
      if (token === this.generation) this.emit({ busy: false, loading: false, partial: '' })
    }
  }

  async clear() {
    if (!this.userId || this.state.busy) return false
    if (this.uncertainWrite) {
      this.emit({ error: '上次保存结果尚未确认。请刷新页面，核对历史记录后再删除。' })
      return false
    }
    const token = this.generation
    this.emit({ busy: true, error: '' })
    try {
      if (this.mode === 'official') {
        const result = await this.history.clearMessages(this.userId, this.wrote ? this.total : undefined)
        if (result.mode !== 'official') throw new Error('History unavailable')
      }
      if (token !== this.generation) return false
      this.emit({ messages: [], input: '', busy: false, notice: '' })
      return true
    } catch (error) {
      // 删除结果不明，先阻止继续写入，刷新后以账号记录为准。
      if (token === this.generation) {
        this.emit({ error: userErrorMessage(error, '删除结果未确认。请刷新后核对这段对话。') })
      }
      return false
    }
  }

  dispose() {
    this.initialized = false
    this.generation += 1
    this.controller?.abort()
  }
}
