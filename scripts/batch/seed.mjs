import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../..', import.meta.url))
const wrangler = join(root, 'node_modules/.bin/wrangler')

function run(mode, args, stdio = 'pipe') {
  if (mode !== '--local' && mode !== '--remote') throw new Error('请选择本机或线上。')
  return execFileSync(wrangler, [
    'kv', ...args, '--binding', 'LECTURE', '--config', 'worker/wrangler.toml', mode,
  ], { cwd: root, encoding: 'utf8', stdio, maxBuffer: 32 * 1024 * 1024 })
}

export function lectureKV(mode) {
  return {
    list: prefix => JSON.parse(run(mode, ['key', 'list', '--prefix', prefix])),
    get(key, type) {
      // Wrangler 会在原文后补一个换行。其余空白属于原件，不能一起删掉。
      const value = run(mode, ['key', 'get', key, '--text']).replace(/\n$/, '')
      return type === 'json' ? JSON.parse(value) : value
    },
    put: (key, value) => writeLectureKV([{ key, value }], mode),
    delete: key => run(mode, ['key', 'delete', key]),
  }
}

export async function writeLectureKV(entries, mode) {
  if (!entries.length) return
  const dir = await mkdtemp(join(tmpdir(), 'batch-seed-'))
  try {
    const path = join(dir, 'days.json')
    await writeFile(path, JSON.stringify(entries))
    run(mode, ['bulk', 'put', path], 'inherit')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// 阅读和定理都先核对、再写入。收到上传回执后，仍要逐日读回正文。
export async function publishBatch(kv, mode, days, entries, publish) {
  console.log('共 ' + days.length + ' 天，需要写入 ' + entries.length + ' 天。')
  for (const { value } of entries) console.log(value.date + '　' + (value.title || value.theorem.title))
  if (!publish) {
    console.log('仅核对，未写入。确认后加 --publish 再运行。')
    return
  }
  if (!entries.length) return
  await writeLectureKV(entries.map(entry => ({ ...entry, value: JSON.stringify(entry.value) })), mode)
  for (const { key, value } of entries) {
    if (!isDeepStrictEqual(kv.get(key, 'json'), value)) {
      throw new Error(value.date + ' 的写入结果尚未确认。请先重新核对。')
    }
  }
  console.log('已核对本次写入的全部正文。')
}
