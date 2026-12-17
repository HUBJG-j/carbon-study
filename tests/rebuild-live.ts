import { setTimeout as wait } from 'node:timers/promises'
import path from 'node:path'
import assert from 'node:assert/strict'
import { base, Lab } from '../server/core.ts'
import { Library } from '../server/library.ts'
import { Teaching } from '../server/teaching.ts'
import { Vault } from '../server/vault.ts'
if (process.env.CML_LIVE_REBUILD !== 'confirm')
  throw Error(
    'Opt-in required: issue a new teaching question from synthetic history without reusing a native chat',
  )
const root = path.join(base, 'verification', 'continuity')
const d = new Lab({
  port: 0,
  home: path.join(root, 'library'),
  local: path.join(root, 'private'),
  test: true,
  workers: false,
})
const lib = new Library(d),
  t = new Teaching(d, lib, new Vault(d))
try {
  const c = d.courses().find((c) => c.title.startsWith('codex ·'))!
  const previous = d.get(
    "SELECT native FROM jobs WHERE course=? AND status='completed' AND newThread=0 ORDER BY rowid DESC LIMIT 1",
    c.id,
  )
  assert(previous?.native)
  const question =
    '这是一次不沿用聊天窗口的接续练习。请只依据本轮提供的学习档案，说出练习代号、我算出的公差，以及上次留给我的追问。不要访问本地文件。'
  let id = d.get('SELECT id FROM jobs WHERE course=? AND newThread=1 AND question=?', c.id, question)?.id
  if (!id)
    id = (
      await t.start({
        course: c.id,
        head: c.head,
        task: c.tasks[0].id,
        branch: c.branch,
        newThread: true,
        agent: 'codex',
        question,
        confirm: true,
      })
    ).id
  const start = Date.now()
  while (Date.now() - start < 240000 && ['running', 'submitting'].includes(t.job(id).status)) await wait(1500)
  const job = t.job(id)
  const source = d.kv<{ message: string }>('turn:' + id, { message: '' })
  const answer =
    d
      .memories(d.course(c.id))
      .find((m) => m.role === 'assistant' && m.layer === '原始' && m.source.includes(source.message))?.text ||
    ''
  console.log(
    JSON.stringify({
      status: job.status,
      job: job.jobId,
      oldNative: previous.native,
      newNative: job.native,
      parent: job.parentJobId,
      answer: answer.slice(0, 240),
    }),
  )
  assert.equal(job.status, 'completed')
  assert(
    job.native &&
      job.native !== previous.native &&
      !job.parentJobId &&
      /蓝莓十二/.test(answer) &&
      /[4四]/.test(answer) &&
      /几次|多少次|加.*公差|第.*项/.test(answer),
  )
} finally {
  t.stop()
  lib.stop()
  d.close()
}
