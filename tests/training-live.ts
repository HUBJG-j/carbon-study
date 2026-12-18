// Explicit, bounded end-to-end acceptance only. Never load the user's learning library or sign-in data.
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { base, hash, type Row } from '../server/core.ts'
import { createApp } from '../server/app.ts'
import { dayKey, dayAdd } from '../shared.ts'
import { events, graph } from '../server/flow.ts'
import { makeStage, verifyRestore } from '../server/backup.ts'
import { visibleDoc } from '../server/resources.ts'
const run = process.env.CML_RESEARCH_RUN || ''
assert(
  process.env.CML_CLASSROOM === 'confirm' && /^[a-z0-9-]{3,34}$/.test(run),
  'Requires explicit synthetic testing opt-in',
)
const root = path.join(base, 'verification', 'tools-live-' + run)
const { app, d, teach } = await createApp({
  home: path.join(root, 'lab'),
  local: path.join(root, 'local'),
  test: true,
  port: 0,
  workers: false,
})
await app.ready()
try {
  const room = teach.classroom
  const endpoints = await room.options()
  const agent = process.env.CML_AGENCY,
    model = process.env.CML_TEACH_MODEL || ''
  const endpoint = endpoints.find((p) => p.id === agent && !p.disabled)
  const support = endpoint?.models.find((m) => m.model === model)
  assert(
    support && agent && ['codex', 'dsh'].includes(agent),
    'Requested test endpoint unavailable; no reroute',
  )
  const course =
    d.courses()[0]?.id ||
    d.edit({
      op: 'course.create',
      revision: d.rev(),
      title: '学术资料实践 · 独立验证',
      tasks: [{ title: '演示资料的用途', chapter: '第一讲', minutes: 15 }],
    }).id!
  const c = () => d.course(course),
    task = c().tasks[0].id
  const file = d.where('workspaces', 'shared', '索引练习.md')
  if (!fs.existsSync(file))
    fs.writeFileSync(file, '课堂校验标志：松柏四三。阅读原则：把网址出处和本地笔记分开。', { flag: 'wx' })
  const scope = { course, branch: c().branch }
  let session = events(d, c()).find((n) => n.kind === 'open')?.id
  if (!session) {
    const result = (await room.action({
      ...scope,
      op: 'open',
      task,
      head: c().head,
      agent,
      model,
      effort: support.efforts.includes('low') ? 'low' : '',
      confirm: true,
      access: { files: true, network: true },
      goal: '辨别演示域名的用途，先核对本地与线上资料，再排复习计划。',
    })) as Row
    session = result.session
  }
  const args = { ...scope, session },
    view = () => room.view(args)
  async function turn(index: number, input: Row) {
    const existing = view().jobs.slice().reverse()
    let id = existing[index]?.id
    if (!id) {
      assert.equal(existing.length, index)
      const latest = view().nodes.at(-1)!
      if (input.researchJob) {
        const request = latest.workspace?.requests || []
        assert.equal(request.length, 2, 'Only this test’s two exact read operations may be approved')
        assert(
          request.some(
            (r) => r.op === 'read_file' && r.path === '索引练习.md' && (!r.root || r.root === 'shared'),
          ),
        )
        assert(
          request.some((r) => r.op === 'web_open' && r.url === 'https://www.iana.org/help/example-domains'),
        )
      }
      const sent = (await room.action({
        ...args,
        ...input,
        op: 'send',
        last: latest.id,
        teacher: session,
      })) as Row
      id = sent.id
    }
    let logged = false
    for (let i = 0; i < 300; i++) {
      const j = teach.job(id)
      if (j.jobId && !logged) {
        console.log('Persisted turn', index + 1, j.id, j.jobId)
        logged = true
      }
      if (!['submitting', 'running'].includes(j.status)) break
      await wait(1200)
    }
    const j = teach.job(id)
    const item = view().nodes.find((n) => n.kind === 'lecture' && n.job === id)
    console.log(
      JSON.stringify({
        index,
        status: j.status,
        detail: j.detail,
        jobId: j.jobId,
        native: j.native,
        prior: j.parentJobId,
        structured: item?.status,
        requests: item?.workspace?.requests?.map((r) => r.op),
        files: item?.workspace?.files.length,
      }),
    )
    assert.equal(j.status, 'completed')
    assert(item && j.jobId && j.native)
    return { j, item }
  }
  const q =
    '本次合成课堂我已学完并确认「演示资料的用途」。请先用平台 requests 申请读取 shared 下的「索引练习.md」，同时 web_open https://www.iana.org/help/example-domains 。本轮只发这两项请求，不直接用宿主工具。取得回执后，在 answer 写出文件中的完整课堂校验标志和网页说明的用途，标明两处来源。把两处依据简写进 outputs 文件「核对笔记.md」。taskUpdates 将已有任务标 completed；再创建两个训练任务「今日核对」10 分钟排今天，「明日练习」20 分钟排明天，两项需明确指定 day，不改实际用时，不出其他题。'
  const first = await turn(0, { text: q })
  const second = await turn(1, { researchJob: first.j.id, confirmTools: true })
  assert.equal(first.j.native, second.j.native)
  assert.equal(second.j.parentJobId, first.j.jobId)
  assert(second.item.workspace?.sources.length === 2 && second.item.workspace.sources.every((s) => !s.error))
  assert(second.item.text.includes('松柏四三') && /示例|示范|演示|文档|举例/.test(second.item.text))
  assert.equal(c().tasks.find((t) => t.id === task)!.done, 15)
  assert.equal(
    c().logs.reduce((n, l) => n + l.minutes, 0),
    0,
  )
  for (const [name, seconds, offset] of [
    ['今日核对', 10, 0],
    ['明日练习', 20, 1],
  ] as const) {
    const assignment = c().tasks.find((t) => t.title === name)
    assert(
      assignment &&
        c().slots.some(
          (s) => s.task === assignment.id && s.day === dayAdd(dayKey(), offset) && s.minutes === seconds,
        ),
    )
  }
  const output = second.item.workspace!.files.find((f) => f.name === '核对笔记.md')
  assert(output)
  const doc = visibleDoc(d, c(), output.id)
  assert(doc.body.includes('松柏四三'))
  const location = d.where('workspaces', second.item.workspace!.ref, second.j.id)
  assert.equal(hash(fs.readFileSync(path.join(location, 'outputs', doc.name))), doc.sha)
  const stage = path.join(root, 'recovery-' + Date.now())
  await makeStage(d, stage)
  const backup = await verifyRestore(stage)
  assert.equal(backup.counts.work_docs, 1)
  assert.equal(graph(d, c()).sessions.length, 1)
  console.log(
    'PASS: real teacher requested two verified sources, used a local file and public HTTPS page, saved a traceable note, completed the previous task, scheduled today and tomorrow, no simulated learning minutes; isolated restore passed.',
  )
} finally {
  await app.close()
}
