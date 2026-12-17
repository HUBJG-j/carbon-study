import path from 'node:path'
import { Readable } from 'node:stream'
import { Lab, base, check, randomKey, uid } from '../server/core.ts'
import { Library } from '../server/library.ts'
import { Vault } from '../server/vault.ts'
import { Backups, verifyRestore } from '../server/backup.ts'

const dest = process.env.CML_QA_DEST
check(
  dest && path.isAbsolute(dest) && path.basename(dest).startsWith('CML-验收'),
  '请明确指定独立的加密验收目录',
)
const run = process.env.CML_QA_NAME || 'rehearsal'
check(/^[A-Za-z0-9-]+$/.test(run), 'invalid run')
const root = path.resolve(base, 'verification', run)
const lab = new Lab({
  home: process.env.CML_QA_SOURCE || path.join(root, 'library'),
  backup: dest,
  port: 0,
  workers: false,
  local: path.join(root, 'private'),
  test: true,
})
const vault = new Vault(lab),
  bk = new Backups(lab, vault),
  lib = new Library(lab)
try {
  let cid = lab.courses()[0]?.id
  if (!cid) {
    cid = lab.edit({
      op: 'course.create',
      title: '合成测试课',
      tasks: [{ title: '校验课程进度', minutes: 30 }],
      revision: 0,
    }).id!
    const c = lab.course(cid)
    await lib.importStream(
      { course: c.id, branch: c.branch },
      '测试资料.txt',
      Readable.from(['验收内容 ' + uid()]),
    )
    const head = lab.course(cid).head
    lab.edit({ op: 'memory.add', course: cid, revision: lab.rev(), text: '合成测试记忆', layer: '知识' })
    lab.edit({ op: 'fork', course: cid, revision: lab.rev(), checkpoint: head, label: '隔离分支' })
  }
  if (!vault.has('rehearsal')) await vault.put('rehearsal', randomKey())
  console.log('DPAPI, isolated source and named branch ready.')
  await bk.initialize(await vault.read('rehearsal'))
  console.log('Repository authenticated.')
  const first = await bk.run()
  check('restored' in first, '首次恢复缺少验证结果')
  console.log('Initial:', JSON.stringify(first.restored))
  lab.edit({ op: 'memory.add', course: cid, revision: lab.rev(), text: '第二个快照 · 增量', layer: '接力' })
  const second = await bk.run()
  check('restored' in second, '增量恢复缺少验证结果')
  console.log('Incremental:', JSON.stringify(second.restored))
  const list = await bk.snapshots()
  check(list.length >= 2, '增量快照计数不匹配')
  const r = await bk.run('restore', list[0].id)
  check('dest' in r && r.dest, '未产生隔离还原')
  const report = await verifyRestore(r.dest)
  check(
    report.files === 1 &&
      report.counts.branches === 2 &&
      report.counts.memory >= 2 &&
      report.revision === lab.rev(),
    '恢复内容不符',
  )
  console.log(
    'VERIFIED',
    JSON.stringify(report),
    list.length,
    'snapshots. Independently restored and checked.',
  )
} finally {
  bk.stop()
  lib.stop()
  lab.close()
}
