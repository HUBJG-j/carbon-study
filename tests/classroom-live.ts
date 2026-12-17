import { createApp } from '../server/app.ts'
import { base, type Row } from '../server/core.ts'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { dayKey, dayAdd } from '../shared.ts'
if (process.env.CML_CLASSROOM !== 'confirm')
  throw Error('Requires explicit permission to use synthetic materials in the local teaching agents.')
const root = path.join(base, 'verification', 'verified-classroom')
const { app, d, teach } = await createApp({
  home: path.join(root, 'isolated'),
  port: 0,
  local: path.join(root, 'private'),
  test: true,
})
await app.ready()
const auth = await app.inject({ url: '/api/session', method: 'POST', headers: { 'x-cml': '1' }, payload: {} })
const headers = { cookie: String(auth.headers['set-cookie']).split(';')[0], 'x-cml': '1' }
async function post(name: string, body: Row) {
  const r = await app.inject({ url: '/api/' + name, method: 'POST', headers, payload: body })
  if (r.statusCode !== 200) throw Error(name + ' ' + r.statusCode + ' ' + r.body.slice(0, 300))
  return r.json() as Row
}
try {
  let id = d.courses().at(0)?.id
  if (!id)
    id = (
      await post('action', {
        revision: d.rev(),
        op: 'course.create',
        title: '课堂演练 · 概率基础',
        exam: dayAdd(dayKey(), 8),
        tasks: [{ title: '有放回抽样', minutes: 45, chapter: '独立事件' }],
      })
    ).id
  assert(id)
  const course = id
  const task = d.course(course).tasks[0].id
  const act = (a: Row) => post('action', { course, task, revision: d.rev(), ...a })
  let version = d.course(course).materials[0]?.versions[0]
  if (!version)
    version = (
      await post('text', {
        course,
        task,
        branch: d.course(course).branch,
        name: '概率例题',
        content:
          '## 例题一\n先区分互斥和独立，再讨论概率相乘。\n## 例题二 · 锚点测试\n课堂标记：望月十三。盒里 3 个蓝球，2 个白球。每次抽一个，放回后再抽。求抽到两次白球的概率。',
      })
    ).version
  assert(version)
  for (let i = 0; i < 80 && ['queued', 'processing'].includes(d.version(version).status); i++) await wait(500)
  assert.equal(d.version(version).status, 'ready')
  if (!d.course(course).pinned?.length)
    await act({
      op: 'memory.add',
      layer: '偏好',
      pin: true,
      text: '希望先按树形图解释，然后给一道同类练习，不直接跳到答案。',
      version,
      ord: 2,
    })
  const firstNode = d.course(course).head
  const health = await teach.health()
  const steps = [
    [
      'codex',
      '请根据当前提供的例题二，用 [M1] 标出来源并指出单次抽到白球概率，引用课堂标记；只提示下一步，不给最终数值。在接力记忆里保留课堂标记。',
    ],
    [
      'dsh',
      '请从上一轮继续，说出例题二的课堂标记和我自学时写出的连乘式。然后给我布置一项十分钟同类练习，把练习放在约定 JSON 的 tasks 数组中；请标出依据 [M1]。',
    ],
  ]
  for (const [i, [agent, question]] of steps.entries()) {
    if (!health[agent]?.ready) {
      console.log(agent, 'not ready — no request dispatched')
      process.exitCode = 2
      break
    }
    const prev = d.get(
      'SELECT id FROM jobs WHERE course=? AND agent=? ORDER BY rowid DESC LIMIT 1',
      course,
      agent,
    )
    if (i === 1 && !d.course(course).logs.length)
      await act({
        op: 'task.log',
        minutes: 8,
        credit: 10,
        mastery: 50,
        detail: '我自己写下的连乘式是 2/5 × 2/5。还想知道不放回该怎么变。',
      })
    const c = d.course(course)
    const args = {
      course,
      branch: c.branch,
      head: c.head,
      task,
      agent,
      question,
      materials: [version],
      anchor: { course, branch: c.branch, id: version, ord: 2, page: 1, second: 0 },
    }
    const preview = await post('teach/preview', args)
    assert.equal(preview.refs[0].ord, 2)
    assert.equal(preview.info.priorityMemory.length, 1)
    const turn = prev?.id || (await post('teach', { ...args, proof: preview.proof, confirm: true })).id
    const started = Date.now()
    while (Date.now() - started < 300000 && ['running', 'submitting'].includes(teach.job(turn).status))
      await wait(1600)
    const job = teach.job(turn),
      origin = d.kv<Row>('turn:' + turn, {})
    const message = d
      .memories(d.course(course))
      .find((m) => m.role === 'assistant' && m.layer === '原始' && m.source.includes(origin.message))
    const reply = message?.text || ''
    const sources = message ? d.kv<Row[]>('citations:' + message.id, []) : []
    const proposals = d.snapshot().proposals.filter((p) => p.kind === 'add_tasks')
    const summary = {
      agent,
      job: job.jobId,
      native: job.native,
      parent: job.parentJobId,
      status: job.status,
      anchor: sources[0]?.ord,
      marked: reply.includes('望月十三'),
      cite: reply.includes('[M1]'),
      continued: i === 1 ? /2\\?\/5|frac\{?2\}?\{?5|五分之二/.test(reply) : undefined,
      exercises: proposals.length,
      reply: reply.slice(0, 260),
    }
    console.log(JSON.stringify(summary))
    assert.equal(job.status, 'completed')
    assert(summary.marked)
    assert(summary.cite)
    assert.equal(summary.anchor, 2)
    if (i === 1) {
      assert(summary.continued)
      assert(summary.parent)
      assert(proposals.length || d.course(course).tasks.length > 1)
    }
  }
  if (!process.exitCode) {
    const pending = d.snapshot().proposals.find((p) => p.kind === 'add_tasks')
    if (pending) {
      const old = d.course(course).tasks.length
      await act({ op: 'proposal', id: pending.id, accept: true, reconfirmed: true })
      assert(d.course(course).tasks.length > old)
      const { slots } = await post('plan', {})
      await act({ op: 'plan.apply', slots })
      const original = d.course(course).branch
      await act({ op: 'fork', checkpoint: firstNode, label: '盲练路线' })
      const child = d.course(course)
      assert.equal(child.tasks.length, 1)
      assert.equal(child.logs.length, 0)
      assert(!d.memories(child).some((m) => m.role === 'assistant'))
      await act({ op: 'switch', target: original })
      assert(d.course(course).slots.length && d.course(course).tasks.length > 1)
    }
    console.log(
      'VERIFIED: real receipt, source pointer, independent study, approved exercises and branch restore.',
    )
  }
  console.log('Antigravity readiness (no automatic changes):', health.antigravity?.label)
} finally {
  await app.close()
}
