import { staticResourceCatalog } from '../../src/data/resourceCatalog.js'
import { readCatalog } from '../../src/lib/resourcePolicy.js'

export const catalogKey = 'resources:current'
export const rollbackKey = 'resources:rollback'
const backupPrefix = 'resources:backup:'
const seed = { revision: 'seed', previous: null, week: null, backups: [], items: staticResourceCatalog }

export async function resourceState(kv) {
  const state = await kv.get(catalogKey, 'json')
  if (state === null) return seed
  readCatalog(state.items)
  if (typeof state.revision !== 'string' || !Array.isArray(state.backups)) throw new Error('书目版本无效')
  return state
}

export async function readResources(env) {
  try { return readCatalog((await resourceState(env.LECTURE)).items) }
  catch { return staticResourceCatalog }
}

// 若切换版本后清理请求中断，下次周更或回滚可从当前版本取回待删编号。
export async function pruneBackups(kv, state) {
  for (const id of state.expired || []) await kv.delete(backupPrefix + id)
}

// 留底先成功，再一次写入当前书目和八份留底的索引。出版失败时仍能读取旧版。
// 版本号也是备份键，重试同一次出版不会多留一份。
export async function publishResources(kv, old, items, week, previous = old.revision, revision = crypto.randomUUID()) {
  const nextItems = readCatalog(items)
  const latest = await resourceState(kv)
  if (latest.revision !== old.revision) throw new Error('更新期间书目已变化')
  await pruneBackups(kv, old)
  const backups = [old.revision, ...old.backups].slice(0, 8)
  const state = { revision, previous, backups, expired: old.backups.slice(7), week, items: nextItems }
  await kv.put(backupPrefix + old.revision, JSON.stringify({
    revision: old.revision, previous: old.previous, items: old.items,
  }))
  await kv.put(catalogKey, JSON.stringify(state))
  await pruneBackups(kv, state)
  return state
}

export async function rollbackResources(kv) {
  const old = await resourceState(kv)
  let plan = await kv.get(rollbackKey, 'json')
  if (!plan) {
    if (!old.previous || !old.backups.includes(old.previous)) throw new Error('没有更早的留底')
    plan = { from: old.revision, target: old.previous, revision: crypto.randomUUID() }
    await kv.put(rollbackKey, JSON.stringify(plan))
  }
  let restored = old
  if (old.revision === plan.revision) {
    await pruneBackups(kv, old)
  } else {
    if (old.revision !== plan.from) {
      await kv.delete(rollbackKey)
      throw new Error('书目已变化，请核对当前版本后再回滚')
    }
    const previous = await kv.get(backupPrefix + plan.target, 'json')
    if (previous?.revision !== plan.target) throw new Error('未能读取上一份留底')
    restored = await publishResources(kv, old, previous.items, old.week, previous.previous, plan.revision)
  }
  try { await kv.delete(rollbackKey) } catch (error) {
    // 若只是清理回执丢失，确认记录已经消失即可结束，避免要求用户再回滚一次。
    if (await kv.get(rollbackKey, 'json') !== null) throw error
  }
  return restored
}
