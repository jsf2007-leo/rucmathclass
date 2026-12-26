import { createAssistantConversation } from './assistantConversation'
import { LEGACY_ID, questionTitle } from './aiAssistantBackend'
import { UserFacingError, userErrorMessage } from './userFacingError'

const readError = '对话列表加载失败。请刷新后重试。'
const deleteError = '删除结果未确认。请刷新后核对这段对话。'

export function createAssistantArchive(options) {
  return new AssistantArchive(options)
}

// 目录、草稿和未确认的写入只属于当前账号。
class AssistantArchive {
  state = { mode: null, entries: [], deletions: {}, error: '' }
  generation = 0
  threads = new Map()
  listeners = new Set()
  failedDraft = null

  constructor({ userId, history, request }) {
    this.userId = userId
    this.history = history
    this.request = request
  }

  getSnapshot = () => this.state
  subscribe = (notify) => {
    this.listeners.add(notify)
    return () => this.listeners.delete(notify)
  }

  emit(patch) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((notify) => notify())
  }

  async initialize() {
    const token = ++this.generation
    try {
      const result = await this.history.fetchConversations(this.userId)
      if (token === this.generation) this.emit(result)
    } catch {
      if (token === this.generation) this.emit({ error: readError })
    }
  }

  entryFor(id) {
    return this.state.entries.find((entry) => entry.id === id)
  }

  updateEntry(id, title, saved) {
    const entry = {
      id, title,
      updated_at: saved?.updated_at || new Date().toISOString(),
      ...(saved?.lastMessageId != null && { lastMessageId: saved.lastMessageId }),
    }
    const entries = this.state.entries.filter((other) => other.id !== id)
    entries.unshift(entry)
    entries.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    this.emit({ entries })
  }

  startQuestion(id, message) {
    if (message) {
      if (id === this.failedDraft) this.failedDraft = null
      this.updateEntry(id, questionTitle(message.content))
    } else {
      this.failedDraft = id
      this.emit({ entries: this.state.entries.filter((entry) => entry.id !== id) })
    }
  }

  newThreadId() {
    return this.failedDraft || crypto.randomUUID()
  }

  cachedThread(id) {
    return this.threads.get(id)
  }

  thread(id) {
    if (this.threads.has(id)) return this.threads.get(id)
    const stored = this.entryFor(id)
    const mode = this.state.mode === 'legacy' ? 'official' : this.state.mode
    let title = stored?.title
    const conversation = createAssistantConversation({
      userId: this.userId,
      request: this.request,
      history: {
        fetchMessages: () => stored
          ? this.history.fetchMessages(this.userId, undefined, id)
          : Promise.resolve({ mode, messages: [] }),
        saveTurn: (_, message, reply) => this.history.saveTurn(
          this.userId, message, reply, id, title ? null : questionTitle(message.content),
        ),
        clearMessages: (_, expected) => this.clearThread(id, expected),
      },
      onFirstQuestion: stored ? null : (message) => this.startQuestion(id, message),
      onAnswered: (message, saved) => {
        if (!title && saved?.mode === 'official') title = questionTitle(message.content)
        this.updateEntry(id, title || this.entryFor(id)?.title || questionTitle(message.content), saved)
      },
    })
    this.threads.set(id, conversation)
    return conversation
  }

  async clearThread(id, expected) {
    const entry = this.entryFor(id)
    if (id === LEGACY_ID) return this.history.deleteConversation(this.userId, entry, expected)
    // 别的设备先提问，本机再追问时，最新时间会变成本机的。还得核对消息总数。
    if (expected != null) {
      const token = this.generation
      const latest = await this.history.fetchMessages(this.userId, 1, id)
      if (token !== this.generation || latest.mode !== 'official') throw new Error(deleteError)
      if (latest.total !== expected) {
        throw new UserFacingError('这段对话有新消息。请刷新后核对，再决定是否删除。')
      }
    }
    return this.history.deleteConversation(this.userId, entry)
  }

  clearDeletion(id) {
    const deletions = { ...this.state.deletions }
    delete deletions[id]
    return deletions
  }

  async remove(id, collapseRow) {
    const entry = this.entryFor(id)
    const conversation = this.threads.get(id)
    if (!entry || this.state.deletions[id] || conversation?.getSnapshot().busy) return
    const token = this.generation
    this.emit({ deletions: { ...this.state.deletions, [id]: 'deleting' }, error: '' })
    try {
      if (conversation) {
        if (!await conversation.clear()) throw new Error(deleteError)
      } else {
        await this.history.deleteConversation(this.userId, entry)
      }
    } catch (error) {
      if (token === this.generation) {
        this.emit({
          deletions: this.clearDeletion(id),
          error: conversation?.getSnapshot().error || userErrorMessage(error, deleteError),
        })
      }
      return
    }
    if (token !== this.generation) return
    conversation?.dispose()
    this.threads.delete(id)
    this.emit({ deletions: { ...this.state.deletions, [id]: 'deleted' } })
    try {
      await collapseRow?.()
    } finally {
      if (token === this.generation) {
        const entries = this.state.entries.filter((other) => other.id !== id)
        this.emit({ entries, deletions: this.clearDeletion(id) })
      }
    }
  }

  dispose() {
    this.generation += 1
    for (const conversation of this.threads.values()) conversation.dispose()
    this.threads.clear()
    this.failedDraft = null
  }
}
