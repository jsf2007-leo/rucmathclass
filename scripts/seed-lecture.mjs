import { parseArgs } from 'node:util'
import { lectureKV, publishBatch } from './batch/seed.mjs'
import { lectureSummary } from '../worker/src/lectureStore.js'
import { readBatch, readSeeds } from './lecture-batch/files.mjs'
import { planLectures } from './lecture-batch/preflight.mjs'

const { values } = parseArgs({ options: {
  local: { type: 'boolean' }, remote: { type: 'boolean' }, batch: { type: 'string' },
  samples: { type: 'boolean' }, publish: { type: 'boolean' },
} })
if (Boolean(values.local) === Boolean(values.remote) ||
    Boolean(values.samples) === Boolean(values.batch) || (values.samples && values.remote)) {
  throw new Error('用法：node scripts/seed-lecture.mjs (--local | --remote) --batch 批次目录 [--publish]。仅在本机可用 --samples 代替 --batch。')
}

const mode = values.remote ? '--remote' : '--local'
const days = values.samples ? readSeeds() : readBatch(values.batch)
const kv = lectureKV(mode)
const { changes, warnings } = await planLectures(kv, days)
for (const warning of warnings) console.warn(warning)
const entries = changes.map(day => ({
  key: 'day:' + day.date, value: day, metadata: lectureSummary(day),
}))
await publishBatch(kv, mode, days, entries, values.publish)
