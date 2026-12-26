import { staticResourceCatalog } from '../../src/data/resourceCatalog.js'
import { readCatalog } from '../../src/lib/resourcePolicy.js'

export const catalogKey = 'resources:current'
export const rollbackKey = 'resources:rollback'
export const beforeRollbackKey = 'resources:before-rollback'
export const backupPrefix = 'resources:backup:'
const seed = { revision: 'seed', previous: null, week: null, backups: [], items: staticResourceCatalog }

function validRevision(revision) {
  return typeof revision === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(revision)
}

function checkedState(value) {
  if (value === null) return seed
  const state = typeof value === 'string' ? JSON.parse(value) : value
  readCatalog(state.items)
  if (!validRevision(state.revision) || !Array.isArray(state.backups) ||
      !state.backups.every(validRevision) || (state.expired && !state.expired.every(validRevision))) {
    throw new Error('书目版本无效')
  }
  return state
}

export async function resourceState(kv) {
  return checkedState(await kv.get(catalogKey, 'text'))
}

export async function readResources(env) {
  try { return readCatalog((await resourceState(env.LECTURE)).items) }
  catch { return staticResourceCatalog }
}

// 先读回实际版本。即使写入回执在途中丢失，也不要把已经生效的版本再发一次。
async function activate(kv, state) {
  const value = JSON.stringify(state)
  let failure
  try { await kv.put(catalogKey, value) } catch (error) { failure = error }
  const current = await resourceState(kv)
  if (JSON.stringify(current) !== value) {
    throw failure || new Error('尚未读到刚写入的书目，请核对当前版本后再操作。')
  }
  return current
}

export async function pruneBackups(kv, state) {
  for (const id of state.expired || []) await kv.delete(backupPrefix + id)
}

// 只有发布新版才轮换八份留底。清理出错时保留待删编号，下次周更继续处理。
export async function publishResources(kv, old, items, week) {
  const nextItems = readCatalog(items)
  const latest = await resourceState(kv)
  if (latest.revision !== old.revision) throw new Error('更新期间书目已变化')
  await pruneBackups(kv, old)
  const backups = [old.revision, ...old.backups]
  const state = {
    revision: crypto.randomUUID(), previous: old.revision, backups: backups.slice(0, 8),
    expired: backups.slice(8), week, items: nextItems,
  }
  await kv.put(backupPrefix + old.revision, JSON.stringify({
    revision: old.revision, previous: old.previous, items: old.items,
  }))
  const current = await activate(kv, state)
  try {
    await pruneBackups(kv, current)
    return current
  } catch {
    return { ...current, cleanupPending: true }
  }
}

async function completeRollback(kv, state) {
  try {
    await kv.delete(rollbackKey)
  } catch {
    // 只清理本次操作的进度记录。下一次重试不能再往前退一版。
    try {
      if (await kv.get(rollbackKey, 'json') === null) return state
    } catch { /* 清理结果不明，重试时先核对进度。 */ }
    return { ...state, cleanupPending: true }
  }
  return state
}

async function savedEdition(kv, target) {
  if (!validRevision(target)) throw new Error('请指定有效的留底编号。')
  const edition = await kv.get(backupPrefix + target, 'json') ?? await kv.get(beforeRollbackKey, 'json')
  if (edition?.revision !== target) throw new Error('未能读取指定的留底')
  if (edition.previous && !validRevision(edition.previous)) throw new Error('留底的上一版编号无效')
  return { ...edition, items: readCatalog(edition.items) }
}

export async function rollbackResources(kv, requested) {
  const raw = await kv.get(catalogKey, 'text')
  let current
  try {
    current = checkedState(raw)
  } catch {
    if (!requested) throw new Error('当前书目损坏，请用 --list 查看留底，再用 --to 指定要恢复的版本。')
  }

  let plan = await kv.get(rollbackKey, 'json')
  if (plan && current?.revision === plan.revision) {
    if (requested && requested !== plan.target) {
      throw new Error('上次已恢复另一版，请先用 --list 核对，再清理上次的恢复记录。')
    }
    return completeRollback(kv, current)
  }
  const from = current?.revision ?? null
  if (plan && (from !== plan.from || (requested && requested !== plan.target))) {
    if (from !== plan.from) await kv.delete(rollbackKey)
    throw new Error('上次恢复尚未核对，请先确认当前版本和留底编号。')
  }
  const target = plan?.target ?? requested ?? current?.previous
  if (!requested && !plan && (!target || !current.backups.includes(target))) throw new Error('没有更早的留底')
  const edition = await savedEdition(kv, target)
  if (!plan) {
    plan = { from, target, revision: crypto.randomUUID() }
    // 损坏的原文也要留存。正常回退不占用原来八个版本的名额。
    if (raw !== null && !current?.rolledBackTo) {
      const key = current ? beforeRollbackKey : 'resources:damaged'
      await kv.put(key, typeof raw === 'string' ? raw : JSON.stringify(raw))
    }
    await kv.put(rollbackKey, JSON.stringify(plan))
  }
  if (JSON.stringify(await kv.get(catalogKey, 'text')) !== JSON.stringify(raw)) {
    throw new Error('恢复期间书目已变化，尚未替换。')
  }
  const backups = current?.backups ?? await previousEditions(kv, edition)
  const state = await activate(kv, {
    revision: plan.revision, rolledBackTo: target,
    previous: edition.previous ?? null, week: current?.week ?? null,
    backups, expired: current?.expired ?? [], items: edition.items,
  })
  return completeRollback(kv, state)
}

// 当前版本连索引也无法读取时，从选中的留底向前找，最多读取八版。
async function previousEditions(kv, edition) {
  const ids = [edition.revision]
  while (ids.length < 8 && validRevision(edition.previous) && !ids.includes(edition.previous)) {
    const entry = await kv.get(backupPrefix + edition.previous, 'json')
    if (!entry || entry.revision !== edition.previous) break
    ids.push(entry.revision)
    edition = entry
  }
  return ids
}
