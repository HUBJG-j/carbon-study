import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { createApp } from '../server/app.ts'
import { uid, hash, type Row } from '../server/core.ts'
import { context, invoke } from '../server/tools.ts'
import { events, graph } from '../server/flow.ts'
import { photo, uploadPhoto } from '../server/photos.ts'
import { exportRoute, teachingNotes } from '../server/export.ts'
import { makeStage, verifyRestore } from '../server/backup.ts'
import { selectedTeacher, report, pageList, type LessonNode } from '../lesson.ts'
import { mockHost, sample, feedback } from './lesson-fixture.ts'
import { listenFixture } from './listen.ts'
import { dayKey, dayAdd } from '../shared.ts'
import { pageSamples } from './page-samples.ts'

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
async function setup(t: TestContext) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cml-class-'))
  const { app, d, teach, lib } = await createApp({
    home: path.join(folder, 'lab'),
    port: 0,
    local: path.join(folder, 'private'),
    workers: false,
    test: true,
  })
  await app.ready()
  t.after(async () => {
    await app.close()
    assert.equal(path.dirname(fs.realpathSync(folder)), fs.realpathSync(os.tmpdir()))
    if (path.basename(folder).startsWith('cml-class-'))
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 4 })
  })
  const calls = mockHost(teach)
  const ref = d.edit({
    op: 'course.create',
    revision: d.rev(),
    title: '函数课',
    tasks: [{ title: '一次函数', minutes: 35 }],
  })
  const initial = d.course(ref.id!),
    course = initial.id,
    task = initial.tasks[0].id
  const c = () => d.course(course),
    room = teach.classroom
  let session = ''
  const base = () => ({ course, session, branch: c().branch })
  const view = () => room.view(base())
  const execute = async (op: string, a: Row = {}) => {
    const list = view().nodes
    const thread = a.thread || 'main'
    return (await room.action({
      ...base(),
      op,
      thread,
      last: list.findLast((n) => n.thread === thread)?.id,
      teacher: list.findLast((n) => ['open', 'teacher', 'resume'].includes(n.kind))?.id,
      ...a,
    })) as Row
  }
  const open = async (a: Row = {}) => {
    const r = await execute('open', {
      task,
      goal: '掌握一次函数',
      confirm: true,
      agent: 'codex',
      model: 'class-math',
      effort: 'high',
      head: c().head,
      ...a,
    })
    session = r.session
    return r
  }
  const complete = (id: string, reply: Row | string, native = uid()) => {
    const j = teach.job(id)
    teach.receive(j, {
      status: 'completed',
      jobId: j.jobId,
      sessionId: native,
      targetId: native,
      reply: typeof reply === 'string' ? reply : JSON.stringify(reply),
    })
    assert.equal(teach.job(id).status, 'completed', teach.job(id).detail)
    return native
  }
  const send = async (text: string, a: Row = {}) => {
    const r = await execute('send', { text, ...a })
    await wait(0)
    return r.id as string
  }
  const fork = (checkpoint: string) =>
    d.edit({ op: 'fork', revision: d.rev(), course, checkpoint, label: '另一条路线 ' + uid().slice(0, 6) })
  return {
    app,
    d,
    teach,
    lib,
    c,
    initial,
    folder,
    room,
    base,
    view,
    calls,
    open,
    execute,
    send,
    complete,
    fork,
    task,
  }
}
async function preparedPages(t: TestContext) {
  const ctx = await setup(t)
  const sample = await pageSamples()
  const images: string[] = []
  await ctx.open()
  const original = ctx.c().head
  for (const data of sample.pages) images.push((await uploadPhoto(ctx.d, { ...ctx.base(), data })).image)
  const delivery = (id: string) => ctx.d.kv<Row>('turn:' + id, {}).delivery
  const ready = async (id: string) => {
    for (let i = 0; i < 150 && ctx.teach.job(id).status === 'submitting'; i++) await wait(30)
    assert.equal(ctx.teach.job(id).status, 'running', ctx.teach.job(id).detail)
    return delivery(id)
  }
  return { ...ctx, images, ready, sample, original }
}
test('three pages remain ordered through draft edits, resource continuation, grading and route restore', async (t) => {
  const { images, ready, c, d, base, send, execute, complete, calls, view, original, fork } =
    await preparedPages(t)
  complete(await send('先出题'), {
    answer: '请拍下完整解题过程。',
    questions: [{ no: '3', kind: 'photo', text: '计算', points: 7 }],
  })
  const question = view().nodes.find((n) => n.kind === 'exercise')!
  fs.writeFileSync(d.where('workspaces', 'shared', '提示.txt'), '关注初值')
  await execute('access', { access: { files: true }, confirm: true })
  const before = await execute('draft', {
    question: question.id,
    text: '我算了三页',
    images: [images[1], images[0]],
  })
  const draft = await execute('draft', {
    question: question.id,
    text: '我算了三页',
    images,
    version: before.version,
  })
  assert.deepEqual(pageList(view().drafts[0]), images)
  const args = { answers: [{ id: question.id, text: draft.text, images, version: draft.version }] }
  const posted = await send('', args)
  await assert.rejects(send('', args), /等待|执行|进行|提交|更改/)
  const first = await ready(posted)
  const firstFiles = calls.at(-1)!.args.lessonImages
  assert.equal(firstFiles.length, 3)
  assert(firstFiles.every((name: string) => fs.existsSync(path.join(calls.at(-1)!.args.cwd, name))))
  complete(posted, {
    answer: '先核对讲义',
    seenPages: first.codes,
    requests: [{ op: 'read_file', path: '提示.txt' }],
  })
  assert(firstFiles.every((name: string) => !fs.existsSync(path.join(calls.at(-1)!.args.cwd, name))))
  const next = await send('', { researchJob: posted, confirmTools: true })
  const other = await ready(next)
  assert.deepEqual(other.ids, images)
  assert.equal(calls.at(-1)!.args.lessonImages.length, 3)
  complete(next, {
    answer: '已经检查完整三页。',
    seenPages: other.codes,
    grades: [{ no: '3', score: 6, feedback: '最后一页有笔误' }],
  })
  const postedNode = view().nodes.find((n) => n.kind === 'answer')!
  assert.deepEqual(pageList(postedNode), images)
  assert.equal(report(view().nodes).earned, 6)
  assert.equal(view().nodes.filter((n) => n.kind === 'answer').length, 1)
  assert.equal(view().nodes.filter((n) => n.kind === 'grade').length, 1)
  const scope = base()
  assert.equal(photo(d, c(), scope.session, images[2]).bytes.length > 0, true)
  fork(original)
  assert.throws(() => photo(d, c(), scope.session, images[2]), /没有/)
  assert(!JSON.stringify(graph(d, c())).includes(images[2]))
})
test('missing, reordered or unreadable image receipts withhold grades and task changes; malformed input cannot trigger dispatch', async (t) => {
  const { images, ready, send, complete, calls, view, teach, task, c, execute } = await preparedPages(t)
  await assert.rejects(send('图片', { images: Array(13).fill(images[0]) }), /12/)
  await assert.rejects(send('错图', { images, image: images[2] }), /顺序/)
  await assert.rejects(send('错图', { images: [images[0], '../x'] }), /图片/)
  assert.equal(calls.length, 0)
  complete(await send('先出题'), {
    answer: '提交照片',
    questions: [{ no: '1', kind: 'photo', text: '求值', points: 10 }],
  })
  const q = view().nodes.find((n) => n.kind === 'exercise')!
  const draft = await execute('draft', { question: q.id, images })
  const id = await send('', { answers: [{ id: q.id, images, version: draft.version }] })
  const delivery = await ready(id)
  teach.receive(teach.job(id), {
    status: 'completed',
    reply: JSON.stringify({
      answer: '已完成',
      grades: [{ no: '1', score: 10, feedback: '不应生效' }],
      seenPages: [delivery.codes[0], delivery.codes[2]],
      taskUpdates: [{ task, status: 'completed', reason: '漏页' }],
    }),
  })
  assert.equal(teach.job(id).status, 'review')
  assert.match(teach.job(id).detail, /核实/)
  assert.equal(c().tasks[0].done, 0)
  assert.equal(report(view().nodes).graded, 0)
  assert.deepEqual(pageList(view().nodes.find((n) => n.kind === 'answer')), images)
  const other = await send('看不清时不要给分', { images })
  const meta = await ready(other)
  teach.receive(teach.job(other), {
    status: 'completed',
    reply: JSON.stringify({ seenPages: meta.codes, unreadablePages: [2], answer: '模糊' }),
  })
  assert.match(teach.job(other).detail, /第 2 页/)
  assert.equal(report(view().nodes).graded, 0)
})
test('assist image proof binds all pages, selected teacher and branch; archives include the original ordered files', async (t) => {
  const { sample, d, base, c, original, fork, task, teach, ready, calls, complete } = await preparedPages(t)
  const images: string[] = []
  for (const data of sample.pages)
    images.push((await uploadPhoto(d, { ...base(), session: 'assist', data })).image)
  const question = '读出三页条件',
    agent = 'codex',
    model = 'class-math'
  const req = {
    course: c().id,
    head: c().head,
    branch: c().branch,
    agent,
    model,
    images,
    task,
    question,
    materials: [],
    confirm: true,
  }
  const preview = await teach.prepare(c(), task, question, [], undefined, req)
  await assert.rejects(teach.start({ ...req, images: [...images].reverse(), proof: preview.proof }), /预览/)
  const { id } = await teach.start({ ...req, proof: preview.proof })
  const meta = await ready(id)
  assert.equal(calls.at(-1)!.args.lessonImages.length, 3)
  complete(id, { answer: '已逐页核实。', seenPages: meta.codes })
  const node = graph(d, c()).nodes.find((n) => n.mode === 'assist' && n.kind === 'prompt')
  assert.deepEqual(pageList(node), images)
  fork(original)
  assert.throws(() => photo(d, c(), 'assist', images[2]), /没有/)
})
test('explicit course permission, real model flags, structural scoring, redo, retest, task credit and current-route timeline', async (t) => {
  const { room, open, execute, calls, view, c, send, complete, d, initial, task } = await setup(t)
  await assert.rejects(open({ confirm: false }), /确认/)
  await assert.rejects(open({ agent: 'dsh', model: 'unknown' }), /强度/)
  await assert.rejects(open({ agent: 'antigravity', model: 'pro', effort: '' }), /不可用/)
  assert.equal((await room.options())[0].models[1].image, true)
  assert.equal(calls.length, 0)
  await open()
  const first = await send('开始')
  await assert.rejects(send('不要派两遍'), /仍在进行/)
  const old = complete(first, { ...sample, plan: [{ task: '斜率专项', day: dayKey(), minutes: 25 }] })
  assert.equal(calls[0].args.model, 'class-math')
  assert.equal(calls[0].args.effort, 'high')
  assert.equal(calls[0].args.sandbox, 'read-only')
  assert.equal(c().tasks.length, 2)
  assert.equal(c().slots[0].minutes, 25)
  assert.equal(c().tasks[0].done, 0)
  assert.equal(report(view().nodes).metrics.length, 1)
  assert.equal(view().nodes.find((n) => n.kind === 'lecture')!.advance, 0)
  await assert.rejects(send('', { automatic: true }), /等待节点/)
  const q = report(view().nodes).book
  const draft = await execute('draft', { question: q[1].question.id, text: '6' })
  assert.equal(view().drafts[0].text, '6')
  await assert.rejects(execute('draft', { question: q[1].question.id, text: '7' }), /另一台设备/)
  const answers = [
    { id: q[0].question.id, text: '2' },
    { id: q[1].question.id, text: '6', version: draft.version },
  ]
  const second = await send('', { answers })
  assert.equal(calls[1].args.sessionId, old)
  assert.equal(calls[1].args.parentJobId, calls[0].id)
  assert.equal(view().drafts.length, 0)
  complete(second, feedback)
  let r = report(view().nodes)
  assert.deepEqual([r.earned, r.total, r.graded, r.passed, r.pending.length], [7, 10, 2, 1, 1])
  assert.equal(r.retest.total, 1)
  assert.equal(c().tasks[0].done, 5)
  assert.equal(c().logs[0].minutes, 0)
  assert(d.memories(c()).some((m) => m.text.includes('先乘后加') && !m.confirmed))
  const third = await send('', { answers: [{ id: q[1].question.id, text: '7' }] })
  complete(third, {
    answer: '这次对了',
    grades: [{ no: '2.2', score: 6, feedback: '已修正' }],
    metrics: [{ category: 'ability', label: '代入计算', percent: 85, evidence: '2.2 重做' }],
  })
  r = report(view().nodes)
  assert.equal(r.book[1].answers.length, 2)
  assert.equal(r.book[1].grades.length, 2)
  assert.equal(r.earned, 10)
  assert.equal(r.metrics.at(-1)?.change, 15)
  const after = c().head
  complete(third, feedback)
  assert.equal(c().head, after)
  assert.equal(graph(d, c()).sessions.length, 1)
  assert(graph(d, c()).edges.some((e) => e.type === 'assess'))
  assert.equal(graph(d, c()).nodes.filter((n) => n.kind === 'exercise').length, 3)
  assert.equal(d.body(initial.head, initial.id).lessonTail, null)
  assert.equal(view().nodes[0].task, task)
  await execute('pause')
  await assert.rejects(send('离开中'), /暂停/)
  await execute('resume')
  await execute('end')
  await assert.rejects(send('不能继续'), /暂停/)
})
test('main and arbitrarily nested questions remain separate across interleaved jobs, teacher handoff and assistance', async (t) => {
  const { open, send, execute, calls, c, view, complete, d, teach, task } = await setup(t)
  await open()
  const main = complete(await send('先讲课'), sample)
  const node = view().nodes.find((n) => n.kind === 'lecture')!
  const branch = await execute('branch', { anchor: { node: node.id, quote: '横坐标', start: 4, end: 7 } })
  const side = await send('旁支特有短语', { thread: branch.thread })
  assert.equal(calls.at(-1)!.args.sessionId, undefined)
  assert.equal(calls.at(-1)!.args.parentJobId, undefined)
  const parallel = await send('我有个想法')
  assert.equal(calls.at(-1)!.args.sessionId, main)
  assert(!calls.at(-1)!.args.prompt.includes('旁支特有短语'))
  const native = complete(side, {
    answer: '旁支答案只在这里',
    tasks: [{ title: '不应新增' }],
    conclusion: { blocker: '斜率的含义', resolved: false, next: '再做变化率题' },
  })
  complete(parallel, { answer: '先读题' }, main)
  const next = await send('再问一次', { thread: branch.thread })
  assert.equal(calls.at(-1)!.args.sessionId, native)
  assert(calls.at(-1)!.args.prompt.includes('旁支答案只在这里'))
  complete(next, { answer: '旁支第三段' })
  const fork = await execute('branch', { anchor: { node: view().nodes.at(-1)!.id, quote: '第三段' } })
  complete(await send('分叉', { thread: fork.thread }), { answer: '第二级旁支' })
  assert.equal(calls.at(-1)!.args.parentJobId, undefined)
  assert.equal(graph(d, c()).edges.filter((e) => e.type === 'fork').length, 2)
  const text = JSON.stringify(context(d, c()))
  assert(!text.includes('旁支特有短语') && !text.includes('旁支答案只在这里'))
  assert(text.includes('再做变化率题'))
  assert.equal(c().tasks.length, 2)
  await assert.rejects(execute('teacher', { agent: 'dsh', model: '' }), /确认/)
  await execute('teacher', { agent: 'dsh', model: '', confirm: true })
  assert.equal(selectedTeacher(view().nodes)?.agent, 'dsh')
  const j = await send('接力')
  assert.equal(calls.at(-1)!.name, 'ask_dsh')
  assert.equal(calls.at(-1)!.args.taskId, undefined)
  assert(!calls.at(-1)!.args.prompt.includes('旁支答案只在这里'))
  assert(calls.at(-1)!.args.prompt.includes('再做变化率题'))
  complete(j, { answer: '接力已完成' })
  assert(
    graph(d, c()).edges.some(
      (e) => e.type === 'return' && view().nodes.find((n) => n.id === e.to)?.job === j,
    ),
  )
  const assist = await teach.start({
    course: c().id,
    branch: c().branch,
    head: c().head,
    confirm: true,
    question: '普通辅助',
    task,
    agent: 'dsh',
    materials: [],
  })
  assert.equal(calls.at(-1)!.args.taskId, undefined)
  assert(!calls.at(-1)!.args.prompt.includes('第二级旁支'))
  complete(assist.id, '辅助聊天')
  assert(graph(d, c()).sessions.some((s) => s.mode === 'assist'))
})
test('history includes self-study and evidenced assist edges; no future answers, pending jobs, photos or grants on a fork', async (t) => {
  const { d, c, open, send, complete, execute, base, view, fork, lib, initial, folder, calls } =
    await setup(t)
  d.edit({
    op: 'task.log',
    task: c().tasks[0].id,
    course: c().id,
    minutes: 3,
    credit: 3,
    detail: '自己阅读一遍',
    revision: d.rev(),
  })
  await open()
  const before = c().head
  const picture = await uploadPhoto(d, { ...base(), data: png })
  const id = await send('看图', { image: picture.image })
  const args = calls.at(-1)!.args
  assert(fs.existsSync(path.join(args.cwd, args.lessonImage)))
  complete(id, { answer: '原路线可见的图像说明' })
  assert(!fs.existsSync(path.join(args.cwd, args.lessonImage)))
  const original = c().branch
  const after = c().head
  const draft = await execute('draft', { text: '待续', image: picture.image })
  assert(draft.version)
  const fresh = await send('再问', { version: draft.version })
  fork(before)
  complete(fresh, { answer: '晚到的答复', tasks: [{ title: '不应跨路线添加' }] })
  assert.equal(view().nodes.length, 1)
  assert.equal(view().drafts.length, 0)
  assert.equal(view().authorized.length, 0)
  assert.equal(view().jobs.length, 0)
  assert.throws(() => photo(d, c(), base().session, picture.image), /没有/)
  assert(!JSON.stringify(exportRoute(d, c())).includes('原路线可见'))
  assert(!teachingNotes(d, c()).includes('晚到'))
  await assert.rejects(send('继续'), /尚未授权/)
  await execute('resume', { confirm: true })
  const newId = await send('新路线')
  assert.equal(calls.at(-1)!.args.sessionId, undefined)
  assert(!calls.at(-1)!.args.prompt.includes('图像说明'))
  complete(newId, { answer: '新分支独立' })
  const g = {
    branch: c().branch,
    id: uid(),
    scope: 'read',
    course: c().id,
    label: '只读',
    expires: Date.now() + 100000,
  }
  const flow = await invoke(d, lib, g, 'get_learning_flow', { course: c().id, limit: 1 })
  assert.equal(flow.nextOffset, 1)
  assert.equal(flow.nodes[0].kind, 'study')
  await assert.rejects(
    invoke(d, lib, g, 'get_learning_flow', { course: c().id, checkpoint: after }),
    /不在当前路线/,
  )
  assert.equal(
    (await invoke(d, lib, g, 'get_learning_flow', { course: c().id, checkpoint: initial.head })).nodes.length,
    0,
  )
  d.edit({ op: 'switch', course: c().id, target: original, revision: d.rev() })
  assert(view().nodes.some((n) => n.text === '晚到的答复'))
  assert.equal(c().tasks.length, 1)
  const stage = path.join(folder, 'recovery')
  await makeStage(d, stage)
  const checked = await verifyRestore(stage)
  assert.equal(checked.counts.lesson_media, 1)
  assert.equal(checked.counts.lesson_turns, 3)
  assert(checked.counts.lesson_events >= 9)
})
test('waiting bounds, invalid structured output, model confirmation, stale or conflicting plans do not fabricate credit', async (t) => {
  const { d, c, open, execute, send, complete, view, calls, task } = await setup(t)
  const today = dayKey()
  const other = d.edit({
    op: 'course.create',
    revision: d.rev(),
    title: '其他课',
    tasks: [{ title: '不可访问的另一门课', minutes: 200 }],
  }).id!
  const reserved = {
    course: other,
    task: d.course(other).tasks[0].id,
    day: today,
    minutes: d.budget().weekday,
    locked: true,
  }
  d.edit({ op: 'plan.apply', revision: d.rev(), slots: [reserved] })
  await open()
  const one = await send('开始')
  complete(one, { answer: '讲解一', advance: true, plan: [{ task, day: today, minutes: 8 }] })
  assert.equal(c().slots.length, 0)
  assert.deepEqual(d.course(other).slots, [reserved])
  assert(!calls[0].args.prompt.includes('不可访问的另一门课'))
  complete(await send('', { automatic: true }), { answer: '讲解二', advance: true })
  complete(await send('', { automatic: true }), { answer: '讲解三', advance: true })
  await assert.rejects(send('', { automatic: true }), /上限/)
  const changed = await send('调课')
  d.edit({ op: 'task.add', course: c().id, title: '刚修改过', revision: d.rev() })
  complete(changed, {
    answer: '晚到',
    progress: { task, credit: 20, detail: '已完成' },
    plan: [{ task, minutes: 20, day: dayAdd(today, 1) }],
  })
  assert.equal(c().tasks[0].done, 0)
  assert.equal(c().slots.length, 0)
  complete(await send('换一种讲法'), '不是 JSON 的正文')
  assert.equal(view().nodes.at(-1)!.status, 'plain')
  await execute('teacher', { agent: 'codex', model: 'class-math', effort: 'low' })
  const fresh = await send('重建', { newThread: true })
  assert.equal(calls.at(-1)!.args.sessionId, undefined)
  assert(calls.at(-1)!.args.prompt.includes('讲解一'))
  assert.equal(calls.at(-1)!.args.effort, 'low')
  complete(fresh, { answer: '假分数', grades: [{ no: '1', score: 999, feedback: '不是本轮学生作答' }] })
  assert.equal(report(view().nodes).graded, 0)
})
test('compatible vision adapter actually transmits each distinct PNG in order in one HTTP request', async (t) => {
  const { sample, images, send, teach, d, execute, view } = await preparedPages(t)
  const calls: Row[] = []
  const fixture = createServer((req, res) => {
    let payload = ''
    req.on('data', (b) => (payload += b))
    req.on('end', () => {
      const content = JSON.parse(payload).messages[0].content
      calls.push(content)
      const current = d.get('SELECT id FROM jobs ORDER BY rowid DESC LIMIT 1')!.id
      const receipt = d.kv<Row>('turn:' + current, {}).delivery
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({
          choices: [
            {
              message: { content: JSON.stringify({ answer: '全部图片已提交。', seenPages: receipt.codes }) },
            },
          ],
        }),
      )
    })
  })
  const url = await listenFixture(fixture)
  t.after(() => {
    fixture.close()
  })
  const provider = await teach.configure({ label: '多图回环验证', model: 'local-photo', vision: true, url })
  await execute('teacher', { agent: provider.id, model: 'local-photo', confirm: true, effort: '' })
  const turn = await send('本次使用三张图片', { images })
  for (let i = 0; i < 200 && teach.job(turn).status === 'submitting'; i++) await wait(40)
  assert.equal(teach.job(turn).status, 'completed', teach.job(turn).detail)
  assert.equal(calls.length, 1)
  const data = calls[0]
  assert.equal(data.length, 4)
  assert.equal(data[0].type, 'text')
  const meta = d.kv<Row>('turn:' + turn, {}).delivery
  assert.deepEqual(meta.ids, images)
  assert.equal(sample.pages.length, 3)
  const received = data.slice(1).map((v: Row) => {
    assert.equal(v.type, 'image_url')
    assert(v.image_url.url.startsWith('data:image/png;base64,'))
    return hash(Buffer.from(v.image_url.url.split(',')[1], 'base64'))
  })
  assert.deepEqual(received, meta.digests)
  assert.equal(new Set(received).size, 3)
  assert.equal(view().nodes.at(-1)?.text, '全部图片已提交。')
})
test('custom model receives only opted-in image and reasoning settings; private endpoints require pairing', async (t) => {
  const { app, d, teach, open, base, send, view } = await setup(t)
  let request: Row = {}
  const mock = createServer((req, res) => {
    let buf = ''
    req.on('data', (b) => (buf += b))
    req.on('end', () => {
      request = JSON.parse(buf)
      res.setHeader('Content-Type', 'application/json')
      res.end(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: '自定义模型答复' }) } }] }),
      )
    })
  })
  const url = await listenFixture(mock)
  t.after(() => {
    mock.close()
  })
  const provider = await teach.configure({
    label: '图片模型',
    model: 'image-test',
    vision: true,
    efforts: 'medium,high',
    url,
  })
  await open({ agent: provider.id, model: 'image-test', effort: 'medium' })
  const picture = await uploadPhoto(d, { ...base(), data: png })
  const id = await send('图中是什么？', { image: picture.image })
  for (let i = 0; i < 100 && teach.job(id).status !== 'completed'; i++) await wait(20)
  assert.equal(teach.job(id).status, 'completed')
  assert.equal(request.reasoning_effort, 'medium')
  assert.equal(request.model, 'image-test')
  assert(request.messages[0].content[1].image_url.url.startsWith('data:image/png;base64,'))
  assert(view().nodes.some((n: LessonNode) => n.text === '自定义模型答复'))
  for (const route of [
    '/api/classroom/options',
    '/api/flow/' + base().course,
    '/api/classroom/photo/x/y/z/notfound',
  ]) {
    const r = await app.inject({ url: route })
    assert.equal(r.statusCode, 401)
  }
  assert.equal(events(d, d.course(base().course)).length, 3)
})

test('draft snapshots, including prior text and images, follow only the checkpoint selected for a new route', async (t) => {
  const { d, c, open, send, complete, execute, view, base, room, fork, folder } = await setup(t)
  await open()
  complete(await send('讲解'), sample)
  const q = report(view().nodes).book[0].question
  const key = 'answer:' + q.id
  const image = (await uploadPhoto(d, { ...base(), data: png })).image
  const first = await execute('draft', { question: q.id, text: '选择前的想法', image })
  const second = await execute('draft', { question: q.id, text: 'B', version: first.version })
  const checkpoint = d.edit({
    op: 'checkpoint',
    course: c().id,
    label: '未提交的作答',
    revision: d.rev(),
  }).head!
  const future = await execute('draft', {
    question: q.id,
    text: '未来路线才看到的草稿',
    version: second.version,
  })
  const id = await send('', { answers: [{ id: q.id, version: future.version, text: future.text }] })
  complete(id, { answer: '原线路批改', grades: [{ no: '2.1', score: 1, feedback: '未通过' }] })
  const answer = view().nodes.find((n) => n.kind === 'answer')!
  assert.equal(room.draftHistory({ ...base(), key, posted: answer.id }).length, 3)
  fork(checkpoint)
  assert.equal(view().drafts[0].text, 'B')
  assert.equal(room.draftHistory({ ...base(), key }).length, 2)
  assert.equal(room.draftHistory({ ...base(), key, posted: answer.id }).length, 0)
  assert(photo(d, c(), base().session, image).bytes.length)
  assert(!JSON.stringify(view()).includes('未来路线'))
  assert(!JSON.stringify(graph(d, c())).includes('选择前的想法'))
  assert(!JSON.stringify(context(d, c())).includes('选择前的想法'))
  const stage = path.join(folder, 'draft-restore')
  await makeStage(d, stage)
  const result = await verifyRestore(stage)
  assert.equal(result.counts.lesson_draft_history, 3)
  assert.equal(result.counts.lesson_drafts, 1)
})
test('student work, paper corrections and automatic estimates are kept apart; only evidence tied to a real grade updates ability', async (t) => {
  const { open, send, complete, view, execute, c, d } = await setup(t)
  await open()
  complete(await send('练习'), {
    answer: '第一组',
    questions: [
      { no: '1.1', text: '多选', kind: 'multiple', points: 5, choices: ['甲', '乙', '丙'] },
      { no: '1.2', text: '证明题', kind: 'text', points: 5 },
    ],
  })
  const q = report(view().nodes).book.map((x) => x.question)
  complete(await send('', { answers: [{ id: q[0].id, text: 'A\nB' }] }), {
    answer: '只批第一题',
    grades: [
      { no: '1.1', score: 5, feedback: '通过' },
      { no: '1.2', score: 5, feedback: '没提交' },
    ],
    questions: [{ no: '1.3', text: '不应出现' }],
    metrics: [{ label: '推理', percent: 80, category: 'ability', evidence: '题 1.1' }],
    progress: { credit: 35, detail: '不应提前完成全部' },
  })
  assert.equal(c().tasks[0].done, 0)
  assert.equal(report(view().nodes).book.length, 2)
  assert.equal(report(view().nodes).earned, 5)
  const key = q[1].id
  complete(await send('', { answers: [{ id: key, text: '证明' }] }), {
    answer: '超出范围不得计分',
    grades: [{ no: '1.2', score: 12, feedback: '过高' }],
  })
  assert.equal(report(view().nodes).earned, 5)
  assert.equal(report(view().nodes).pending.length, 1)
  await execute('end')
  await open()
  assert.equal(view().previousAbilities?.[0].percent, 80)
  complete(await send('下一节'), {
    answer: '尚无新证据',
    metrics: [{ label: '推理', percent: 99, category: 'ability', evidence: '没有新批改' }],
  })
  assert.equal(view().previousAbilities?.[0].percent, 80)
  assert.equal(graph(d, c()).sessions.length, 2)
})
test('classroom transfer is opt-in, a late reply after pause is archived without applying a plan or advancing', async (t) => {
  const { open, send, complete, execute, view, c, calls } = await setup(t)
  await open()
  const id = await send('先讨论')
  await execute('pause')
  complete(id, { answer: '晚到的记录', tasks: [{ title: '不应执行任务' }], advance: true })
  assert.equal(c().tasks.length, 1)
  assert.equal(view().nodes.at(-1)?.advance, 0)
  await execute('resume')
  const second = await send('回到课堂')
  complete(second, { answer: '返回' })
  await execute('teacher', { agent: 'codex', model: '', effort: '' })
  const third = await send('恢复默认配置')
  assert.equal(calls.at(-1)!.args.sessionId, undefined)
  assert.equal(calls.at(-1)!.args.model, undefined)
  assert.equal(calls.at(-1)!.args.effort, undefined)
  complete(third, { answer: '当前默认' })
})

test('restored backup preserves old receipts but detaches host sessions with potentially newer answers', async (t) => {
  const { d, open, send, complete, base, folder } = await setup(t)
  await open()
  const first = await send('第一次教学')
  complete(first, { answer: '只保留这一段。' })
  const prior = path.join(folder, 'restore-earlier')
  await makeStage(d, prior)
  complete(await send('只在未来'), { answer: '不能从新宿主带回来' })
  const restored = await createApp({
    home: prior,
    port: 0,
    workers: false,
    test: true,
    local: path.join(folder, 'reopened'),
  })
  await restored.app.ready()
  try {
    const host = restored.teach,
      room = host.classroom,
      calls = mockHost(host)
    const scope = base(),
      snap = room.view(scope)
    assert.equal(snap.authorized.length, 0)
    assert.equal(snap.jobs[0].jobId, d.get('SELECT jobId FROM jobs WHERE id=?', first)?.jobId)
    await assert.rejects(host.pollOne(host.job(first), true), /快照/)
    await room.action({ ...scope, op: 'resume', last: snap.nodes.at(-1)!.id, confirm: true })
    const last = room.view(scope).nodes.at(-1)!.id
    await room.action({ ...scope, op: 'send', text: '接着讲', teacher: last, last })
    assert.equal(calls.length, 1)
    assert.equal(calls[0].args.sessionId, undefined)
    assert.equal(calls[0].args.parentJobId, undefined)
    assert(!calls[0].args.prompt.includes('不能从新宿主带回来'))
    assert(calls[0].args.prompt.includes('只保留这一段'))
  } finally {
    await restored.app.close()
  }
})
test('AI course changes never consume protected slots or unearned credit; reads follow the cited fragment', async (t) => {
  const { d, open, send, complete, task, c, calls, lib, base, view } = await setup(t)
  const now = dayKey()
  const locked = { course: c().id, task, day: now, minutes: 25, locked: true }
  d.edit({ op: 'plan.apply', revision: d.rev(), slots: [locked] })
  const material = await lib.importStream(
    base(),
    'reading.txt',
    (await import('node:stream')).Readable.from(['reading']),
  )
  for (let i = 1; i <= 12; i++)
    d.run(
      'INSERT INTO parts(version,ord,loc,body) VALUES(?,?,?,?)',
      material.version,
      i,
      '第 ' + i + ' 段',
      '位置标记·' + i,
    )
  await open()
  complete(await send('开始'), {
    answer: '先看下一段',
    progress: { credit: 15, detail: '不能消耗锁定时段' },
    advance: true,
    read: { version: material.version, from: 9 },
  })
  assert.deepEqual(c().slots, [locked])
  assert.equal(c().tasks[0].done, 0)
  const follow = await send('', { automatic: true })
  assert(calls.at(-1)!.args.prompt.includes('位置标记·9'))
  complete(follow, { answer: '资料见 [M1]。', progress: { credit: 10, detail: '只用未安排的量' } })
  assert.equal(c().tasks[0].done, 10)
  assert.deepEqual(c().slots, [locked])
  const lecture = view().nodes.findLast((n) => n.kind === 'lecture')!
  assert.equal(lecture.refs?.[0].ord, 9)
  assert.deepEqual(lecture.used, ['M1'])
})
