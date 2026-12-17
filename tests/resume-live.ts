import assert from 'node:assert/strict'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { base, Lab } from '../server/core.ts'
import { Library } from '../server/library.ts'
import { Teaching } from '../server/teaching.ts'
import { Vault } from '../server/vault.ts'
if (process.env.CML_LIVE_RESUME !== 'confirm')
  throw Error('Explicit opt-in required; tests only native session continuity with fictional learning data.')
const root = path.resolve(base, 'verification', 'continuity')
const d = new Lab({
  port: 0,
  test: true,
  home: path.join(root, 'library'),
  workers: false,
  local: path.join(root, 'private'),
})
const lib = new Library(d),
  t = new Teaching(d, lib, new Vault(d))
let passed = true
try {
  for (const agent of ['codex', 'dsh']) {
    const title = agent + ' · 独立会话复用校验'
    const course =
      d.courses().find((c) => c.title === title)?.id ||
      d.edit({ op: 'course.create', title, tasks: [{ title: '数列差分', minutes: 20 }], revision: d.rev() })
        .id!
    const original = d.course(course)
    const prompts = [
      '只用一句话提示怎么判断数列 3，7，11，15 是否等差，记住练习代号蓝莓十二。',
      '请说出本次练习代号和我自己算出的公差，不要重复题目。',
    ]
    if (agent === 'codex' && process.env.CML_RESUME_CHECK === 'after-project-init') {
      // Distinct follow-up only after the failed host receipt and the project root have been verified.
      prompts[1] = '继续这次练习：复述练习代号和我得到的公差，接着给一个不含答案的追问。'
    }
    let native = ''
    for (const [i, q] of prompts.entries()) {
      if (i === 1 && !d.course(course).logs.length)
        d.edit({
          op: 'task.log',
          task: original.tasks[0].id,
          course,
          credit: 8,
          minutes: 6,
          detail: '我自己算出公差为 4，还想学求通项。',
          revision: d.rev(),
        })
      const c = d.course(course)
      let id = d.get(
        'SELECT id FROM jobs WHERE course=? AND question=? ORDER BY rowid DESC LIMIT 1',
        course,
        q,
      )?.id
      if (!id)
        id = (
          await t.start({
            course,
            task: c.tasks[0].id,
            head: c.head,
            branch: c.branch,
            agent,
            question: q,
            confirm: true,
          })
        ).id
      const start = Date.now()
      while (Date.now() - start < 300000 && ['running', 'submitting'].includes(t.job(id).status))
        await wait(1500)
      const j = t.job(id)
      const message = d.kv<{ message: string }>('turn:' + id, { message: '' }).message
      const text =
        d
          .memories(d.course(course))
          .filter((m) => m.role === 'assistant' && m.layer === '原始' && m.source.includes(message))
          .at(-1)?.text || ''
      const ok =
        !!j.native &&
        j.status === 'completed' &&
        (i === 0 || (j.native === native && /蓝莓十二/.test(text) && /[4四]/.test(text)))
      console.log(
        JSON.stringify({
          agent,
          round: i + 1,
          status: j.status,
          job: j.jobId,
          native: j.native,
          sameSession: i ? j.native === native : null,
          ok,
          summary: j.detail,
          answer: text.slice(0, 150),
        }),
      )
      if (!ok) {
        passed = false
        break
      }
      native = j.native!
    }
  }
} finally {
  t.stop()
  lib.stop()
  d.close()
}
assert(passed, 'native conversation could not be verified')
