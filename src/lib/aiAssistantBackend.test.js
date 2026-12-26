import { describe, expect, it, vi } from 'vitest'
import { createAssistantArchive } from './assistantArchive'
import { fakeSupabase } from '../test/fakeSupabase'
import { clearMessages, deleteConversation, fetchConversations, fetchMessages, saveTurn } from './aiAssistantBackend'

const harness = vi.hoisted(() => ({ client: null }))
vi.mock('./supabase', () => ({ isSupabaseConfigured: true, supabase: { from: (...args) => harness.client.from(...args), rpc: (...args) => harness.client.rpc(...args) } }))
function legacyDatabase(messages, migrated = () => false) {
  return { ...messages, from(table) {
    if (table !== 'ai_conversations') return messages.from(table)
    if (migrated()) return fakeSupabase().from(table)
    const missing = { select: () => missing, eq: () => missing, order: () => missing, limit: () => missing,
      abortSignal: async () => ({ error: { code: 'PGRST205' } }) }
    return missing
  } }
}

describe('assistant history repository', () => {
  it('bounds clearing to the observed rows and preserves a concurrently inserted message and other users', async () => {
    harness.client = fakeSupabase([{ id: 1, user_id: 'u1' }, { id: 2, user_id: 'u1' }, { id: 3, user_id: 'u2' }])
    harness.client.beforeWrite = () => harness.client.rows.push({ id: 4, user_id: 'u1' })
    harness.client = legacyDatabase(harness.client)
    await clearMessages('u1')
    expect(harness.client.rows).toEqual([{ id: 3, user_id: 'u2' }, { id: 4, user_id: 'u1' }])
  })
  it('returns the latest 200 in chronological order, scoped to the current user, with deterministic ties', async () => {
    harness.client = fakeSupabase(Array.from({ length: 250 }, (_, id) => ({
      id, user_id: 'u1', role: id % 2 ? 'model' : 'user', content: `${id}`, created_at: '2026-09-26T10:00:00Z',
    })).concat([{ id: 999, user_id: 'u2', role: 'user', content: 'private', created_at: '2026-09-27T10:00:00Z' }]))
    const { messages, total } = await fetchMessages('u1')
    expect(total).toBe(250)
    expect(messages).toHaveLength(200)
    expect(messages[0].content).toBe('50')
    expect(messages.at(-1).content).toBe('249')
    expect(messages.some((m) => m.content === 'private')).toBe(false)
  })
  it('分页读全本账号的目录，消息查询限定到所选段', async () => {
    const entries = Array.from({ length: 205 }, (_, i) => ({
      id: String(i).padStart(4, '0'), user_id: 'alice', title: String(i), updated_at: new Date(1000 * i).toISOString(),
    }))
    harness.client = fakeSupabase([...entries, { ...entries[0], user_id: 'bob' }])
    const result = await fetchConversations('alice')
    expect(result.entries.map((entry) => entry.title)).toEqual(entries.reverse().map((entry) => entry.title))
    harness.client = fakeSupabase(['a', 'b'].flatMap((conversation_id) => ['alice', 'bob'].map((user_id) => ({
      user_id, conversation_id, role: 'user', content: user_id + conversation_id, id: 1,
    }))))
    expect((await fetchMessages('alice', 200, 'a')).messages).toEqual([{ role: 'user', content: 'alicea' }])
  })
  it('旧库收到列表加载后的新消息时，保留两条记录', async () => {
    harness.client = fakeSupabase([{ user_id: 'u1', id: 1 }, { user_id: 'u1', id: 2 }])
    harness.client = legacyDatabase(harness.client)
    await expect(deleteConversation('u1', { id: 'legacy', lastMessageId: 1 })).rejects.toThrow()
    expect(harness.client.rows).toHaveLength(2)
  })
  it('另一设备在提交删除前续写时，按列表中的版本删除会被拒绝', async () => {
    const entry = { id: 'math', user_id: 'alice', updated_at: '2026-11-20T08:00:00Z' }
    harness.client = fakeSupabase([entry])
    harness.client.beforeWrite = () => { harness.client.rows[0].updated_at = '2026-11-21T08:00:00Z' }
    await expect(deleteConversation('alice', entry)).rejects.toThrow('Conversation changed')
    expect(harness.client.rows).toEqual([{ ...entry, updated_at: '2026-11-21T08:00:00Z' }])
  })
  it('saves both sides in a single insert and never stores image bytes', async () => {
    harness.client = fakeSupabase()
    await saveTurn('u1', { role: 'user', content: '题目', imageData: { data: 'PRIVATE_IMAGE' } }, { role: 'model', content: '答案' })
    expect(harness.client.calls).toHaveLength(1)
    expect(harness.client.rows.map((r) => r.role)).toEqual(['user', 'model'])
    expect(harness.client.rows[0].content).toContain('重新上传')
    expect(JSON.stringify(harness.client.rows)).not.toContain('PRIVATE_IMAGE')
  })
})

it('rechecks migration before deleting from an open legacy archive even after a fresh turn', async () => {
  const uid = 'reader'
  const messages = fakeSupabase([{ id: 1, user_id: uid, role: 'user', content: '旧问题', created_at: new Date(1).toISOString() }])
  let migrated = false, nextId = 2
  const from = messages.from
  messages.from = table => {
    const query = from(table)
    const insert = query.insert
    query.insert = rows => insert(rows.map(row => ({ ...row, id: nextId++, conversation_id: 'legacy-day' })))
    return query
  }
  harness.client = legacyDatabase(messages, () => migrated)
  const history = { fetchConversations, fetchMessages, saveTurn, deleteConversation }
  const archive = createAssistantArchive({ userId: uid, history, request: async () => ({ role: 'model', content: '本地回答' }) })
  await archive.initialize()
  expect(archive.getSnapshot().mode).toBe('legacy')
  const thread = archive.thread('legacy')
  await thread.initialize()
  migrated = true
  messages.rows[0].conversation_id = 'legacy-day'
  for (const role of ['user', 'model']) messages.rows.push({ id: nextId++, user_id: uid, role, conversation_id: 'new-thread' })
  await thread.send('回到旧页面继续问')
  expect(archive.getSnapshot().entries[0].lastMessageId).toBe(5)
  const before = structuredClone(messages.rows)
  await archive.remove('legacy')
  expect(messages.rows).toEqual(before)
  expect(messages.calls.filter(call => call.action === 'delete')).toEqual([])
  expect(archive.getSnapshot().error).toBe('对话列表已更新，请刷新页面。')
  archive.dispose()
})

it('only deletes the named conversation at the observed version for this account', async () => {
  const entry = { id: 'one', updated_at: 'v1', user_id: 'alice' }
  const others = [{ ...entry, id: 'two' }, { ...entry, user_id: 'bob' }]
  harness.client = fakeSupabase([entry, ...others])
  await deleteConversation('alice', entry)
  expect(harness.client.rows).toEqual(others)
})

it.each(['legacy', 'thread'])('flags partial history and keeps the full answer on the page (%s)', async id => {
  const db = fakeSupabase()
  db.rpc = (_name, args) => ({ abortSignal: async () => {
    db.rows.push({ id: 1, role: 'model', user_id: 'reader', conversation_id: id, content: args.p_reply })
    return { data: new Date(1).toISOString() }
  } })
  harness.client = db
  const reply = '文'.repeat(19999) + '📖结论'
  const history = { fetchConversations: async () => ({ mode: id === 'legacy' ? 'legacy' : 'official', entries: [] }),
    fetchMessages, saveTurn, deleteConversation }
  const archive = createAssistantArchive({ userId: 'reader', history, request: async () => ({ role: 'model', content: reply }) })
  await archive.initialize()
  const thread = archive.thread(id)
  await thread.initialize()
  await thread.send('请解释')
  expect(thread.getSnapshot().messages.at(-1).content).toBe(reply)
  expect(thread.getSnapshot().notice).toBe('历史记录只保存了这条回答的一部分。')
  const reopened = await fetchMessages('reader', 200, id)
  const partial = reopened.messages.find(message => message.role === 'model').content
  expect(partial).toContain('只保存了这条回答的一部分')
  expect(partial).not.toContain('�')
  expect(partial.length).toBeLessThanOrEqual(20000)
  archive.dispose()
})

it('saves exactly 20,000 text units and reports whether any of the answer was lost', async () => {
  for (const suffix of ['', '结论']) {
    harness.client = fakeSupabase()
    const prefix = '文'.repeat(20000)
    const saved = await saveTurn('reader', { content: '问题' }, { content: prefix + suffix })
    expect(saved.truncated).toBe(Boolean(suffix))
    expect(harness.client.rows[1].content).toHaveLength(20000)
    if (!suffix) expect(harness.client.rows[1].content).toBe(prefix)
  }
})
