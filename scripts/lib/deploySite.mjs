import { readFileSync } from 'node:fs'
import { isAbsolute } from 'node:path'

const REMOTE_DIR = '/var/www/MathClassWebsite/dist'
const retentionScript = readFileSync(new URL('./assetRetention.sh', import.meta.url), 'utf8')
const ORIGINS = new Set([
  'https://github.com/jsfjsf20070513-a11y/rucmathclass',
  'https://github.com/jsfjsf20070513-a11y/rucmathclass.git',
  'git@github.com:jsfjsf20070513-a11y/rucmathclass.git',
  'ssh://git@github.com/jsfjsf20070513-a11y/rucmathclass.git',
])
const shellQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`
const STAGES = { preflight: '发布前核对', checks: '本地检查', before: '读取线上版本', identity: '核对 SSH 目标', transfer: '上传文件', verify: '核对线上文件' }

// 发布顺序可以用假 Git、假传输和假 HTTP 完整检查，不需要服务器凭据。
export async function deploySite({ root, mode, env, run, isFile, getCheckedBuild, confirmBuild, beginRecord, live, log }) {
  if (!['--check', '--publish'].includes(mode)) throw new Error('只接受 --check（本地检查）或 --publish（发布）。')
  const git = async (...args) => (await run('git', args, { capture: true })).trim()
  if (await git('rev-parse', '--show-toplevel') !== root) throw new Error('脚本目录不是当前 Git 仓库根目录。')
  if (!ORIGINS.has(await git('remote', 'get-url', 'origin'))) throw new Error('origin 不是班级网站 rucmathclass 仓库。')
  const branch = await git('branch', '--show-current')
  const commit = await git('rev-parse', 'HEAD')
  const requireClean = async () => {
    if (await git('status', '--porcelain', '--untracked-files=all')) throw new Error('还有未提交的改动。请先处理这些改动，再重试。')
  }
  const requireRemote = async () => {
    const remote = await git('ls-remote', '--exit-code', 'origin', 'refs/heads/mathclass/main')
    if (remote.split(/\s+/)[0] !== commit) throw new Error('本地提交与远端 mathclass/main 不同，已停止发布。')
  }
  let stage = 'preflight', record
  if (mode === '--publish') record = await beginRecord({ sourceCommit: commit, phase: stage, target: 'https://rucmathclass.com' })
  const enter = async (next, details = {}) => { stage = next; await record?.update({ phase: next, ...details }) }
  try {
    await requireClean()
    const host = env.MATHCLASS_DEPLOY_HOST || '', user = env.MATHCLASS_DEPLOY_USER || '', key = env.MATHCLASS_DEPLOY_SSH_KEY || ''
    if (mode === '--publish') {
      if (branch !== 'mathclass/main') throw new Error('发布只允许 mathclass/main 分支。')
      if (!/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(host) || !/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(user)) throw new Error('请设置有效的 MATHCLASS_DEPLOY_HOST 和 MATHCLASS_DEPLOY_USER。')
      if (!isAbsolute(key) || /[\r\n\0]/.test(key) || !await isFile(key)) throw new Error('MATHCLASS_DEPLOY_SSH_KEY 必须是本地密钥文件的绝对路径。')
      if (env.MATHCLASS_DEPLOY_DIR && env.MATHCLASS_DEPLOY_DIR !== REMOTE_DIR) throw new Error(`班级站发布目录固定为 ${REMOTE_DIR}，拒绝覆盖其他目录。`)
      await requireRemote()
    }
    await enter('checks')
    const publish = mode === '--publish'
    const build = await getCheckedBuild({ publish })
    await requireClean()
    if (await git('rev-parse', 'HEAD') !== commit || await git('branch', '--show-current') !== branch) throw new Error('检查期间提交或分支发生变化，请重新检查。')
    await confirmBuild(build, { publish })
    if (mode === '--check') {
      log(`本地检查通过：${commit}\n构建时间：${build.health.buildTime}\n未连接服务器、未发布。`)
      return build
    }
    await requireRemote()
    await enter('before', { artifactDigest: build.receipt.artifactDigest, sourceDigest: build.receipt.identity.sourceDigest, checkedAt: build.receipt.checkedAt, builtFrom: build.receipt.builtFrom, buildTime: build.health.buildTime })
    const observed = await live.before()
    await requireClean()
    if (await git('rev-parse', 'HEAD') !== commit || await git('branch', '--show-current') !== branch) throw new Error('读取线上版本期间提交或分支发生变化，已停止发布。')
    await requireRemote()
    await confirmBuild(build, { publish })
    const ssh = ['ssh', '-i', key, '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=accept-new']
    const target = `${user}@${host}`
    const identity = { host, directory: REMOTE_DIR, verified: false }
    await enter('identity', { observed, sshTarget: identity })
    const marker = await run('ssh', [...ssh.slice(1), target, `cat '${REMOTE_DIR}/health.json'`], { capture: true })
    let app
    try { app = JSON.parse(marker)?.app } catch { /* 缺少有效标记时停止传输。 */ }
    if (app !== 'MathClassWebsite') throw new Error('SSH 目标目录缺少班级站标记，已停止发布。')
    await enter('transfer', { previous: observed, sshTarget: { ...identity, verified: true, app } })
    const destination = `${target}:${REMOTE_DIR}/`
    const transport = ['-e', ssh.map(shellQuote).join(' ')]
    const protectedAssets = ['--filter', 'P /assets/***', '--exclude=/.asset-retirement/']
    const assets = Object.keys(build.files).filter(path => path.startsWith('assets/'))
    const maintainAssets = (phase, paths = []) => run('ssh', [...ssh.slice(1), target,
      `cd '${REMOTE_DIR}' && sh -s -- ${phase} ${paths.map(shellQuote).join(' ')}`], { input: retentionScript, capture: phase === 'prepare' })
    const saved = await maintainAssets('prepare', assets)
    if (saved) {
      const { app, buildTime, sourceDigest } = JSON.parse(saved)
      if (app !== 'MathClassWebsite' || !Number.isFinite(Date.parse(buildTime))) {
        throw new Error('无法确认上次中断前的班级站版本，已停止发布。')
      }
      await record.update({ previous: { app, buildTime, sourceDigest: sourceDigest || null } })
    }
    // 先补齐新文件，切换首页后再更新版本说明、清除旧版独有的图片。
    await run('rsync', ['-av', '--checksum', ...protectedAssets, '--exclude=/index.html',
      '--exclude=/health.json', ...transport, `${build.directory}/`, destination])
    await run('rsync', ['-av', '--checksum', ...transport, `${build.directory}/index.html`, destination])
    await run('rsync', ['-av', '--checksum', '--delete', ...protectedAssets,
      ...transport, `${build.directory}/`, destination])
    await maintainAssets('retire')
    await enter('verify')
    const differences = await run('rsync', ['-rclni', '--delete', ...protectedAssets, ...transport,
      `${build.directory}/`, destination], { capture: true })
    if (differences.trim()) throw new Error('服务器文件与本次构建不同。')
    const verified = await live.verify(build)
    await maintainAssets('complete')
    await record.update({ phase: 'complete', result: 'success', finishedAt: new Date().toISOString(), verified })
    log(`班级站文件已发布，线上文件核对通过：${commit}\n记录：${record.path}`)
    return build
  } catch (error) {
    // 原始进程错误可能带密钥路径或环境值，只把阶段和退出码写入记录。
    await record?.update({ phase: stage, result: 'failed', finishedAt: new Date().toISOString(), exitCode: Number.isInteger(error.exitCode) ? error.exitCode : null })
    if (record) log(`发布未完成，停在“${STAGES[stage]}”。记录：${record.path}`)
    throw error
  }
}
