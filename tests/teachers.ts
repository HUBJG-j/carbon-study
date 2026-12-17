import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Lab, base } from '../server/core.ts'
import { Library } from '../server/library.ts'
import { Teaching } from '../server/teaching.ts'
import { Vault } from '../server/vault.ts'

if (process.env.CML_LIVE_TEST !== 'confirm')
  throw Error('This opt-in smoke test sends a fictional math lesson to each named agent.')
const dir = path.resolve(base, 'verification', 'teacher-roundtrip')
fs.mkdirSync(dir, { recursive: true })
const d = new Lab({
  home: path.join(dir, 'library'),
  local: path.join(dir, 'local'),
  test: true,
  port: 0,
  workers: false,
})
const lib = new Library(d),
  t = new Teaching(d, lib, new Vault(d))
const course =
  d.courses()[0]?.id ||
  d.edit({
    revision: 0,
    op: 'course.create',
    title: '合成教学样例 · 消元',
    tasks: [{ title: '矩阵的秩', minutes: 45 }],
  }).id!
let c = d.course(course)
const task = c.tasks[0].id
if (!c.entries.length)
  d.edit({
    op: 'memory.add',
    revision: d.rev(),
    course,
    task,
    layer: '偏好',
    text: '我的自测标记是松果七号。请用一个问题引导我，暂时别给最终数值。',
  })
const rounds = [
  ['codex', '矩阵两行分别是 (1,2)、(2,4)。请只提示消元第一步，保留我的自测标记到接力笔记。'],
  ['dsh', '请告诉我自测标记，指出我自学时做的行变换是否正确，然后接着上节的矩阵练习给下一步提示。'],
  ['antigravity', '请复述我的自测标记和自学记录的行变换，并说明什么条件下应按非零行判断秩。'],
]
let ok = true
try {
  for (const [agent, question] of rounds) {
    c = d.course(course)
    if (agent === 'dsh' && !c.logs.length) {
      d.edit({
        op: 'task.log',
        course,
        task,
        revision: d.rev(),
        credit: 10,
        minutes: 13,
        detail: '我自己完成了 R2 减去 2 倍 R1，得到零行；还不清楚零行是否计入。',
      })
      c = d.course(course)
    }
    let id = d.get(
      'SELECT id FROM jobs WHERE course=? AND agent=? ORDER BY rowid DESC LIMIT 1',
      course,
      agent,
    )?.id
    if (!id)
      id = (await t.start({ course, branch: c.branch, task, head: c.head, question, agent, confirm: true }))
        .id
    const start = Date.now()
    for (;;) {
      const j = t.job(id)
      if (j.status === 'completed' || j.status === 'review' || Date.now() - start > 500000) {
        const mem = d
          .memories(d.course(course))
          .findLast((m) => m.agent === agent && m.role === 'assistant' && m.layer === '原始')
        const result = {
          agent,
          id,
          status: j.status,
          jobId: j.jobId,
          native: j.native,
          parent: j.parentJobId,
          detail: j.detail,
          matched:
            agent === 'codex'
              ? /R|行|减|倍/.test(mem?.text || '')
              : /松果七号/.test(mem?.text || '') && /2|两|二/.test(mem?.text || ''),
          answer: mem?.text.slice(0, 470),
        }
        console.log(JSON.stringify(result))
        fs.writeFileSync(path.join(dir, agent + '.json'), JSON.stringify(result, null, 2))
        if (!result.matched || j.status !== 'completed') ok = false
        break
      }
      await wait(1500)
    }
  }
} finally {
  t.stop()
  lib.stop()
  d.close()
}
if (!ok) process.exitCode = 1
