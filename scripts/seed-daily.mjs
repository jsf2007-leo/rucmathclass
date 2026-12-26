import { parseArgs, isDeepStrictEqual } from 'node:util'
import { lectureKV, publishBatch } from './batch/seed.mjs'
import { readBatch } from './daily-batch/content.mjs'

const { values } = parseArgs({ options: {
  local: { type: 'boolean' }, remote: { type: 'boolean' }, batch: { type: 'string' }, publish: { type: 'boolean' },
} })
if (Boolean(values.local) === Boolean(values.remote) || !values.batch) {
  throw new Error('用法：node scripts/seed-daily.mjs (--local | --remote) --batch 批次目录 [--publish]')
}
const mode = values.remote ? '--remote' : '--local'
const days = readBatch(values.batch)
const kv = lectureKV(mode)
const stored = new Set(kv.list('daily:').map(row => row.name))
const entries = []
for (const value of days) {
  const key = 'daily:' + value.date
  if (stored.has(key) && isDeepStrictEqual(kv.get(key, 'json'), value)) continue
  entries.push({ key, value })
}
await publishBatch(kv, mode, days, entries, values.publish)
