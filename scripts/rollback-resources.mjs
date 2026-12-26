import { parseArgs } from 'node:util'
import { lectureKV } from './batch/seed.mjs'
import {
  backupPrefix, beforeRollbackKey, catalogKey, resourceState, rollbackKey, rollbackResources,
} from '../worker/src/resourceStore.js'

const { values } = parseArgs({ options: {
  remote: { type: 'boolean' }, local: { type: 'boolean' }, list: { type: 'boolean' }, to: { type: 'string' },
} })
if (Boolean(values.local) === Boolean(values.remote) || (values.list && values.to) || values.to === '') {
  throw new Error('用法：node scripts/rollback-resources.mjs (--local | --remote) [--list | --to 留底编号]')
}
const kv = lectureKV(values.remote ? '--remote' : '--local')
const list = kv.list('resources:')
const available = new Set(list.map(entry => entry.name))
if (values.list) {
  if (available.has(catalogKey)) {
    try {
      const current = await resourceState(kv)
      console.log('当前版本', current.revision, '上一版', current.previous || '无')
      if (current.rolledBackTo) console.log('恢复自', current.rolledBackTo)
    } catch {
      console.log('当前书目无法核实，请检查书目原文和连接。')
    }
  } else {
    console.log('没有找到当前书目。')
  }
  if (available.has(rollbackKey)) {
    const plan = kv.get(rollbackKey, 'json')
    console.log('上次恢复记录尚在，指定的留底', plan.target, '恢复后的版本号', plan.revision)
  }
  for (const name of available) {
    if (name !== beforeRollbackKey && !name.startsWith(backupPrefix)) continue
    try {
      const book = kv.get(name, 'json')
      const note = name === beforeRollbackKey ? '恢复前的版本' : '留底'
      console.log(note, book.revision, book.items.length + ' 条', book.items[0].title, '上一版', book.previous || '无')
    } catch {
      console.log(name, '未能读取这份留底。')
    }
  }
} else {
  if (!available.has(catalogKey) && !values.to) throw new Error('没有找到当前书目，请先查看留底。')
  const state = await rollbackResources({
    get: (key, type) => available.has(key) ? kv.get(key, type) : null,
    async put(key, value) {
      await kv.put(key, value)
      available.add(key)
    },
    async delete(key) {
      try {
        kv.delete(key)
        available.delete(key)
      } catch (error) {
        if (kv.list(key).some(row => row.name === key)) throw error
        available.delete(key)
      }
    },
  }, values.to)
  console.log('已恢复并读回书目，共 ' + state.items.length + ' 条。版本 ' + state.revision)
  if (state.cleanupPending) console.warn('书目已恢复，清理结果未确认。请先用 --list 核对当前版本和恢复记录，避免再次回退。')
}
