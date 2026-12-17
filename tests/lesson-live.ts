// Optional end-to-end exercise: an isolated library, synthetic examples only.
// Explicit opt-in and a run id are required. Re-running a run never dispatches an existing turn again.
import path from 'node:path'
import fs from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { base, type Row } from '../server/core.ts'
import { createApp } from '../server/app.ts'
import { events, graph } from '../server/flow.ts'
import { report } from '../lesson.ts'
import { Readable } from 'node:stream'
import { uploadPhoto } from '../server/photos.ts'
import { makeStage, verifyRestore } from '../server/backup.ts'
import { spawnSync } from 'node:child_process'
import { defaultPython } from '../server/core.ts'

const run = process.env.CML_LEAD_RUN || ''
assert(
  process.env.CML_CLASSROOM === 'confirm' && /^[a-z0-9-]{4,32}$/.test(run),
  'Requires explicit synthetic classroom authorization and a run name.',
)
const folder = path.join(base, 'verification', 'lead-' + run)
const { app, d, teach, lib } = await createApp({
  home: path.join(folder, 'lab'),
  local: path.join(folder, 'private'),
  test: true,
  port: 0,
  workers: false,
})
await app.ready()
const room = teach.classroom
try {
  const options = await room.options(),
    models = options.find((p) => p.id === 'codex')!
  console.log(
    'Checked (without dispatch)',
    options.map((p) => [p.id, p.status, p.models.length]),
  )
  const requested = process.env.CML_TEACH_MODEL
  const chosen = models.models.find((m) => m.model === requested && m.image && m.efforts.includes('low'))
  assert(chosen && models && !models.disabled, 'Choose a real supported local model; no automatic selection.')
  const course =
    d.courses()[0]?.id ||
    d.edit({
      op: 'course.create',
      revision: d.rev(),
      title: '合成课堂 · 匀速行进',
      tasks: [{ title: '路程与时间', minutes: 20 }],
    }).id!
  const c = () => d.course(course)
  const task = c().tasks[0].id
  if (!c().materials.length) {
    const material = await lib.importStream(
      { course, branch: c().branch },
      '课堂小卡片.txt',
      Readable.from(['小卡片编号：青枫九。甲车匀速每秒移动 3 米，2 秒行进 6 米。题目要求写出单位。']),
    )
    d.run(
      "INSERT INTO parts(version,ord,loc,body) VALUES(?,1,'课堂小卡片 · 第一段',?)",
      material.version,
      '小卡片编号：青枫九。甲车匀速每秒移动 3 米，2 秒行进 6 米。题目要求写出单位。',
    )
    d.run("UPDATE versions SET status='ready',progress=100 WHERE id=?", material.version)
  }
  const scope = () => ({ course, branch: c().branch })
  let session = events(d, c())[0]?.session || ''
  if (!session) {
    const created = (await room.action({
      ...scope(),
      op: 'open',
      agent: 'codex',
      model: chosen.model,
      effort: 'low',
      confirm: true,
      task,
      head: c().head,
      goal: '从课堂小卡片出发，先解释速度和路程，出一道填空题，交卷后按题号批改。只返回简短、有效的课堂 JSON。',
    })) as Row
    session = created.session
  }
  const query = () => room.view({ ...scope(), session })
  const all = () => query().nodes
  const act = async (op: string, a: Row = {}) => {
    const thread = a.thread || 'main'
    return (await room.action({
      ...scope(),
      session,
      op,
      thread,
      last: all().findLast((n) => n.thread === thread)?.id,
      teacher: all().findLast((n) => ['open', 'teacher', 'resume'].includes(n.kind))?.id,
      ...a,
    })) as Row
  }
  const turn = async (label: string, a: Row) => {
    let job: string = d.kv('probe:' + label, '')
    if (!job) {
      const unlinked = query().jobs.find(
        (j) => !d.get("SELECT 1 FROM kv WHERE k LIKE 'probe:%' AND json_extract(v,'$')=?", j.id),
      )
      assert(!unlinked, 'An unexpected existing job needs review; never re-dispatch.')
      job = (await act('send', a)).id
      d.set('probe:' + label, job)
    }
    const until = Date.now() + 360000
    let printed = ''
    while (Date.now() < until) {
      const j = teach.job(job)
      if (j.jobId && printed !== j.jobId) {
        console.log('Receipt', label, j.jobId, j.native || 'native pending')
        printed = j.jobId
      }
      if (!['submitting', 'running'].includes(j.status)) break
      await wait(1200)
    }
    const j = teach.job(job),
      list = all().filter((n) => n.job === job),
      message = list.find((n) => n.kind === 'lecture')
    console.log(
      JSON.stringify({
        label,
        status: j.status,
        detail: j.detail,
        jobId: j.jobId,
        native: j.native,
        parent: j.parentJobId,
        kinds: list.map((n) => n.kind),
        model: message?.teacher?.model,
        effort: message?.teacher?.effort,
        structured: message?.status === 'archived',
        sample: message?.text.slice(0, 300),
      }),
    )
    assert.equal(j.status, 'completed', j.detail)
    assert(j.native && j.jobId && message)
    assert.equal(message.status, 'archived')
    return { message, j, list }
  }
  const first = await turn('teach', {
    text: '引用 [M1] 小卡片的编号，讲一句匀速运动原理。只出一道新题，问甲车 5 秒移动多少米，编号为 1，kind 为 fill，满分 10 分。不给答案，不提前批改。',
  })
  const q = first.list.find((n) => n.kind === 'exercise')
  assert(q && q.exercise?.points === 10 && q.exercise.kind === 'fill')
  assert(first.message.text.includes('青枫九') && first.message.text.includes('[M1]'))
  assert(first.message.refs?.[0]?.ord === 1)
  let branch = all().find((n) => n.kind === 'branch')?.id
  if (!branch) {
    const picture = spawnSync(
      defaultPython,
      [
        '-B',
        '-c',
        'from PIL import Image,ImageDraw; import sys; im=Image.new("RGB",(530,135),"white"); ImageDraw.Draw(im).text((28,23),"Q = 731",fill="black",font_size=70); im.save(sys.stdout.buffer,"PNG")',
      ],
      { windowsHide: true },
    )
    assert.equal(picture.status, 0)
    const { image } = await uploadPhoto(d, {
      ...scope(),
      session,
      data: 'data:image/png;base64,' + picture.stdout.toString('base64'),
    })
    branch = (
      await act('branch', {
        anchor: { node: first.message.id, quote: '匀速', region: { x: 0, y: 0, w: 1, h: 1 } },
        image,
      })
    ).thread
  }
  const side = await turn('aside', {
    thread: branch,
    text: '请先读出这张小图中 Q 的数字，再用一句话解释匀速，不给原题答案。请在 conclusion 里仅写教学卡点与建议，不要写图片数字。',
  })
  assert.notEqual(side.j.native, first.j.native)
  assert(!side.j.parentJobId && side.message.text.includes('731'))
  assert(side.list.some((n) => n.kind === 'conclusion'))
  const second = await turn('mark', {
    answers: [{ id: q.id, text: '因为 3 × 5 = 15，故 15 米。请只批改，不再出题。' }],
  })
  assert.equal(second.j.native, first.j.native)
  assert.equal(second.j.parentJobId, first.j.jobId)
  assert.equal(report(all()).earned, 10)
  if (!d.memories(c()).some((m) => m.text === '自学标记：雨燕。'))
    d.edit({ op: 'memory.add', course, task, revision: d.rev(), layer: '过程', text: '自学标记：雨燕。' })
  assert(
    !options.find((p) => p.id === 'dsh')?.disabled,
    'Second host not ready; do not substitute another client.',
  )
  if (!all().some((n) => n.kind === 'teacher')) await act('teacher', { agent: 'dsh', confirm: true })
  const third = await turn('handoff', {
    text: '请在 answer 里只复述小卡片编号、自学标记、我上一题的答案与得分，再建议下一步。不要出题，不要修改计划。',
  })
  assert.equal(third.j.parentJobId, second.j.jobId)
  assert(
    third.message.text.includes('青枫九') &&
      third.message.text.includes('雨燕') &&
      third.message.text.includes('15') &&
      third.message.text.includes('10') &&
      !third.message.text.includes('731'),
  )
  const flow = graph(d, c())
  assert(flow.nodes.some((n) => n.kind === 'grade') && flow.edges.some((e) => e.type === 'fork'))
  const stage = path.join(folder, 'verified-' + Date.now())
  await makeStage(d, stage)
  const restored = await verifyRestore(stage)
  console.log(
    'PASS real model selection, picture, separate native threads, resume, exercise and grade, self-study and DSH continuation.',
    restored,
  )
  fs.writeFileSync(
    path.join(folder, 'result.json'),
    JSON.stringify(
      { success: true, restored, nodes: flow.nodes.length, edges: flow.edges.length, checks: query().jobs },
      null,
      2,
    ),
  )
} finally {
  await app.close()
}
