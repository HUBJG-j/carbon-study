// Opt-in isolated, one real image grading turn. Reusing a run ID never resubmits.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { base, type Row } from '../server/core.ts'
import { createApp } from '../server/app.ts'
import { append, events } from '../server/flow.ts'
import { uploadPhoto } from '../server/photos.ts'
import { pageSamples } from './page-samples.ts'
import { pageList } from '../lesson.ts'
const run = process.env.CML_PAGE_RUN || '',
  agent = process.env.CML_AGENCY || ''
const model = process.env.CML_TEACH_MODEL || ''
assert(
  process.env.CML_CLASSROOM === 'confirm' &&
    /^[a-z0-9-]{3,36}$/.test(run) &&
    ['codex', 'dsh', 'antigravity'].includes(agent),
)
const root = path.join(base, 'verification', 'mobile3', 'sample-' + agent + '-' + run)
const { d, app, teach } = await createApp({
  home: path.join(root, 'lab'),
  local: path.join(root, 'local'),
  test: true,
  workers: false,
  port: 0,
})
await app.ready()
try {
  const room = teach.classroom
  let j = d.get('SELECT id FROM jobs ORDER BY rowid LIMIT 1')
  if (!j) {
    const endpoint = (await room.options()).find((o) => o.id === agent)
    assert(endpoint && !endpoint.disabled, 'Host unavailable; did not send or reroute.')
    const option = endpoint.models.find((o) => o.model === model)
    assert(option?.image, 'An explicit compatible model is required')
    assert.equal(d.courses().length, 0, 'Incomplete earlier preparation must be verified first')
    const sample = await pageSamples()
    const course = d.edit({
      op: 'course.create',
      title: '三页识别 · 独立验收',
      revision: d.rev(),
      tasks: [{ title: '有序计算', minutes: 12 }],
    }).id!
    const before = d.course(course),
      task = before.tasks[0].id,
      branch = before.branch
    const first = (await room.action({
      op: 'open',
      course,
      branch,
      head: before.head,
      task,
      agent,
      model,
      effort: option.efforts.includes('low') ? 'low' : '',
      confirm: true,
      goal: '从三张图片逐页核算一次。不需要访问外部资料。',
    })) as Row
    const scope = { course, branch, session: first.session },
      current = d.course(course)
    const q = append(d, current, {
      session: first.session,
      task,
      kind: 'exercise',
      text: '核对三页手写解法：读出初值、乘数和加数，求最终的 z。若三页齐全且给出了正确步骤就给满分。反馈必须写出代入数字的等式，以及最后的 z 值。',
      exercise: {
        no: '1.1',
        points: 10,
        concepts: ['顺序推导'],
        choices: [],
        kind: 'photo',
        stage: 'practice',
      },
    })
    d.save(current, '合成验证题', true)
    const images = []
    for (const data of sample.pages) images.push((await uploadPhoto(d, { ...scope, data })).image)
    d.set('sample-result', { answer: sample.answer, order: images, task, course, run })
    const draft = (await room.action({
      ...scope,
      op: 'draft',
      question: q.id,
      text: '请批改。仅返回一份课堂 JSON，按协议核实所有页面。',
      images,
    })) as Row
    j = (await room.action({
      ...scope,
      op: 'send',
      last: q.id,
      teacher: first.session,
      answers: [{ id: q.id, images, version: draft.version, text: draft.text }],
    })) as Row
  }
  assert(j?.id)
  let logged = false
  for (let n = 0; n < 360; n++) {
    const row = teach.job(j.id)
    if (row.jobId && !logged) {
      console.log('job', row.jobId, 'native', row.native || 'pending', 'teacher', agent)
      logged = true
    }
    if (!['submitting', 'running'].includes(row.status)) break
    await wait(1000)
  }
  const job = teach.job(j.id),
    sample = d.kv<Row>('sample-result', {})
  const nodes = events(d, d.course(sample.course)),
    graded = nodes.filter((n) => n.kind === 'grade')
  const meta = d.kv<Row>('turn:' + j.id, {})
  const combined = [
    ...graded.map((n) => n.text + ' ' + n.grade?.expected),
    ...nodes.filter((n) => n.kind === 'lecture').map((n) => n.text),
  ].join(' ')
  const verified =
    graded.length === 1 &&
    graded[0].grade?.score === 10 &&
    new RegExp('(?:^|[^0-9])' + sample.answer + '(?:$|[^0-9])').test(combined)
  const details = {
    agent,
    status: job.status,
    job: job.jobId,
    native: job.native,
    detail: job.detail,
    checks: meta.delivery?.codes.length,
    graded: graded.length,
    correct: verified,
    submitted: nodes.filter((n) => n.kind === 'answer').length,
  }
  fs.writeFileSync(path.join(root, 'receipt.json'), JSON.stringify(details, null, 2))
  console.log(details)
  assert.deepEqual(pageList(nodes.find((n) => n.kind === 'answer')), sample.order)
  assert(job.status === 'completed' && verified && details.checks === 3 && details.submitted === 1)
  assert(
    meta.delivery.files.every(
      (f: string) => !fs.existsSync(path.join(teach.turnDirectory(job, meta.lesson), f)),
    ),
  )
  console.log(
    'PASS: three distinct visual pages received in order, cross-page result, single submission and grade, temporary files removed.',
  )
} finally {
  await app.close()
}
