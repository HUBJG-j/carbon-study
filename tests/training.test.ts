import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { createApp } from '../server/app.ts'
import { base, hash, uid, Lab, type Row } from '../server/core.ts'
import { parseLesson } from '../server/lesson-protocol.ts'
import { changeCourse, studentTask, addBacklog } from '../server/scheduling.ts'
import {
  authorize,
  configureRoot,
  manifest,
  networkRead,
  outputName,
  runRequests,
  visibleDoc,
  writeMirror,
} from '../server/resources.ts'
import { purgeCourse } from '../server/trash.ts'
import { graph, append, readFlow } from '../server/flow.ts'
import { context, invoke, decide, proposal } from '../server/tools.ts'
import { makeStage, verifyRestore } from '../server/backup.ts'
import { dayAdd, dayKey, taskStatus, trainingDay, backlogPlan } from '../shared.ts'
import { mockHost } from './lesson-fixture.ts'
import { noAccess } from '../ai-access.ts'

async function fixture(t: TestContext) {
  const tests = path.join(base, 'verification')
  fs.mkdirSync(tests, { recursive: true })
  const folder = fs.mkdtempSync(path.join(tests, 'cml-research-'))
  const home = path.join(folder, 'lab'),
    local = path.join(folder, 'private')
  const services = await createApp({
    home,
    local,
    test: true,
    workers: false,
    port: 0,
    tailURL: 'https://study.example.ts.net:8443',
  })
  const { app, d, teach } = services
  await app.ready()
  t.after(async () => {
    await app.close()
    if (
      path.dirname(fs.realpathSync.native(folder)) === fs.realpathSync.native(tests) &&
      path.basename(folder).startsWith('cml-research-')
    )
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
  })
  const calls = mockHost(teach)
  const today = dayKey(),
    tomorrow = dayAdd(today, 1),
    exam = dayAdd(today, 9)
  const course = d.edit({
    op: 'course.create',
    revision: d.rev(),
    title: '时间管理',
    exam,
    tasks: [
      { title: '已有训练', minutes: 40 },
      { title: '旧计划', minutes: 20 },
    ],
  }).id!
  const c = () => d.course(course),
    task = c().tasks[0].id
  const edit = (op: string, b: Row = {}) => d.edit({ op, course, revision: d.rev(), ...b })
  const api = async (url: string, payload?: Row, headers: Row = {}) =>
    app.inject({
      method: payload ? 'POST' : 'GET',
      url: '/api/' + url,
      headers: { 'x-cml': '1', ...headers },
      payload,
    })
  const owner = { cookie: String((await api('session', {})).headers['set-cookie']).split(';')[0] }
  const post = (url: string, body: Row) => api(url, body, owner)
  let session = ''
  const scope = () => ({ course, branch: c().branch, session })
  const view = () => teach.classroom.view(scope())
  const action = async (op: string, a: Row = {}) => {
    const thread = a.thread || 'main',
      nodes = view().nodes
    return (await teach.classroom.action({
      ...scope(),
      op,
      thread,
      last: nodes.findLast((n) => n.thread === thread)?.id,
      teacher: nodes.findLast((n) => ['open', 'teacher', 'resume'].includes(n.kind))?.id,
      ...a,
    })) as Row
  }
  const open = async (access: Row = noAccess()) => {
    session = (
      await action('open', {
        head: c().head,
        goal: '跨学科排程教学',
        agent: 'codex',
        model: 'class-math',
        effort: 'low',
        confirm: true,
        task,
        access,
      })
    ).session
  }
  const send = async (text: string, options: Row = {}) => {
    const turn = await action('send', { text, ...options })
    await wait(5)
    const job = teach.job(turn.id)
    assert.equal(job.status, 'running', job.detail)
    return job.id
  }
  const finish = (job: string, result: Row) => {
    const j = teach.job(job)
    teach.receive(j, {
      jobId: j.jobId,
      sessionId: j.native || uid(),
      targetId: j.native || uid(),
      status: 'completed',
      reply: JSON.stringify(result),
    })
    assert.equal(teach.job(job).status, 'completed', teach.job(job).detail)
    return view().nodes.find((n) => n.job === job && n.kind === 'lecture')
  }
  const apply = (o: Row, can = true) => {
    return d.tx(() => {
      const current = c(),
        result = changeCourse(
          d,
          current,
          parseLesson(JSON.stringify({ answer: '训练调整', ...o })),
          task,
          uid(),
          can,
        )
      d.save(current, '调整验证', true)
      return result
    })
  }
  return {
    ...services,
    folder,
    home,
    c,
    course,
    task,
    today,
    tomorrow,
    exam,
    edit,
    api,
    owner,
    post,
    calls,
    scope,
    view,
    action,
    open,
    send,
    finish,
    apply,
  }
}
test('calendar: explicit days and backlog stay distinct, missing dates fill remaining capacity, deadlines and locked rows are protected', async (t) => {
  const { d, c, course, task, today, tomorrow, exam, apply, edit } = await fixture(t)
  const other = edit('course.create', {
    title: '其他课不外发',
    tasks: [{ title: '占用预算', minutes: 50 }],
  }).id!
  const fixed = { course, task: c().tasks[1].id, day: tomorrow, minutes: 20, locked: true }
  const external = { course: other, task: d.course(other).tasks[0].id, day: today, minutes: 50, locked: true }
  edit('schedule', { schedule: { weekday: 60, weekend: 60, exceptions: { [today]: 65 } } })
  edit('plan.apply', { slots: [external, fixed] })
  const result = apply({
    tasks: [
      { title: '今日讲练', key: 'a', minutes: 10, day: 'today' },
      { title: '明日训练', key: 'b', minutes: 25, day: 'tomorrow' },
      { title: '后天测验', minutes: 20, day: dayAdd(today, 2) },
      { title: '准备补充', day: 'backlog', minutes: 15 },
      { title: '自主分配', minutes: 45 },
      { title: '考试当天拒绝', minutes: 20, day: exam },
      { title: '无效日期', minutes: 20, day: '2031-02-30' },
    ],
  })
  const courseNow = c()
  const named = (title: string) => courseNow.tasks.find((t) => t.title === title)!
  assert.equal(trainingDay(courseNow, named('今日讲练'), today).kind, 'today')
  assert.equal(trainingDay(courseNow, named('明日训练'), today).day, tomorrow)
  assert.equal(trainingDay(courseNow, named('后天测验'), today).kind, 'future')
  for (const name of ['准备补充', '考试当天拒绝', '无效日期'])
    assert.equal(trainingDay(courseNow, named(name), today).kind, 'backlog')
  const auto = trainingDay(courseNow, named('自主分配'), today)
  assert.deepEqual(
    auto.slots.map((s) => [s.day, s.minutes]),
    [
      [today, 5],
      [tomorrow, 15],
      [dayAdd(today, 2), 25],
    ],
  )
  assert.equal(result.errors.length, 2)
  assert.deepEqual(d.course(other).slots, [external])
  assert.deepEqual(
    courseNow.slots.find((s) => s.locked),
    fixed,
  )
  const info = context(d, courseNow, task)
  assert.equal(info.schedule.calendar[0].free, 0)
  assert(!JSON.stringify(info).includes('其他课不外发'))
  assert.equal(info.tasks.find((t) => t.title === '明日训练')!.training.day, tomorrow)
  const prev = c().slots
  apply({ plan: [{ task: named('后天测验').id, day: today, minutes: 20 }] })
  assert.deepEqual(c().slots, prev)
  apply({ plan: [{ task: named('明日训练').id, day: dayAdd(today, 3), minutes: 25 }] })
  assert.deepEqual(
    c().slots.filter((s) => s.task !== named('明日训练').id),
    prev.filter((s) => s.task !== named('明日训练').id),
  )
  assert.equal(c().tasks.find((t) => t.title === '明日训练')!.date, '')
})
test('status changes support partial, complete, reopen and manual correction without inflating actual learning time, double credit or mastery', async (t) => {
  const { d, c, task, course, edit, apply, today, tomorrow } = await fixture(t)
  edit('task.log', { task, credit: 10, minutes: 7, mastery: 50, detail: '我学了 7 分钟' })
  const basis = c().head
  const first = apply({
    taskUpdates: [{ task, status: 'in_progress', percent: 50, reason: '已经过半', day: tomorrow }],
    progress: { task, credit: 20, detail: '不重复' },
  })
  assert.equal(c().tasks[0].done, 20)
  assert.equal(c().slots[0].minutes, 20)
  assert.equal(first.changes[0].before, 10)
  apply({ taskUpdates: [{ task, status: 'completed', reason: '无证据' }] }, false)
  assert.equal(c().tasks[0].done, 20)
  apply({ taskUpdates: [{ task, status: 'completed', reason: '学生确认全做完' }] })
  assert.equal(taskStatus(c().tasks[0]), 'completed')
  assert.equal(c().slots.length, 0)
  const size = c().logs.length
  apply({ taskUpdates: [{ task, status: 'completed', reason: '幂等' }] })
  assert.equal(c().logs.length, size)
  apply({ taskUpdates: [{ task, status: 'reopen', reason: '需要复习', day: 'tomorrow' }] })
  assert.equal(c().tasks[0].done, 20)
  assert.equal(c().slots[0].day, tomorrow)
  studentTask(d, { course, branch: c().branch, task, status: 'pending', day: today, revision: d.rev() })
  assert.equal(c().tasks[0].done, 0)
  assert.equal(c().tasks[0].mastery, 50)
  assert.equal(
    c().logs.reduce((s, l) => s + l.minutes, 0),
    7,
  )
  assert.equal(
    c().logs.reduce((s, l) => s + l.credit, 0),
    0,
  )
  assert.equal(c().logs.at(-1)?.adjustment?.by, 'student')
  const original = c().branch
  edit('fork', { label: '回到初始进度', checkpoint: basis })
  assert.equal(c().tasks[0].done, 10)
  assert.equal(c().logs.length, 1)
  edit('switch', { target: original })
  edit('timer.start', { task })
  assert.match(apply({ taskUpdates: [{ task, status: 'completed', reason: '正在计时' }] }).errors[0], /计时/)
  assert.equal(c().tasks[0].done, 0)
})
test('main teacher applies an evidence-based status and dated plan in the same transaction; side threads have no such authority', async (t) => {
  const { c, task, open, send, finish, tomorrow, view, calls, action } = await fixture(t)
  await open()
  const job = await send('请把已自学的这节标为完成，明天复习')
  assert(calls[0].args.prompt.includes('taskUpdates') && calls[0].args.prompt.includes(tomorrow))
  const lecture = finish(job, {
    answer: '根据你的自述记录。',
    tasks: [{ title: '复习', minutes: 15, day: tomorrow }],
    taskUpdates: [{ task, status: 'completed', reason: '本人已经学完' }],
  })!
  const record = view().nodes.find((n) => n.kind === 'adjust')!
  assert(record.training?.some((t) => t.status === 'completed' && t.before === 0 && t.after === 40))
  assert(record.training?.some((t) => t.days[0]?.day === tomorrow))
  assert.equal(c().tasks[0].done, 40)
  assert.equal(c().logs[0].minutes, 0)
  const side = await action('branch', { anchor: { node: lecture.id, quote: '本人' } })
  finish(await send('追问', { thread: side.thread }), {
    answer: '旁支建议',
    taskUpdates: [{ task, status: 'reopen', reason: '未获权限' }],
  })
  assert.equal(c().tasks[0].done, 40)
})
test('external REST/MCP and assistant submit training proposals; accepting them merges calendar entries without erasing another day', async (t) => {
  const { post, c, d, lib, course, task, edit, today, tomorrow, teach, finish } = await fixture(t)
  const fixed = { day: today, task: c().tasks[1].id, course, minutes: 20, locked: true }
  edit('plan.apply', { slots: [fixed] })
  const grant = {
    course,
    branch: c().branch,
    id: uid(),
    expires: Date.now() + 60000,
    label: '课程工具',
    scope: 'write',
  }
  const body = {
    course,
    tasks: [{ key: 'q1', title: '周练', minutes: 25, day: tomorrow }],
    taskUpdates: [{ task, done: 12, status: 'in_progress', reason: '十二分钟进度' }],
  }
  await assert.rejects(
    invoke(d, lib, { ...grant, scope: 'read' }, 'manage_training', body, uid()),
    /读取权限/,
  )
  const p = await invoke(d, lib, grant, 'manage_training', body, uid())
  assert.equal(c().tasks.length, 2)
  decide(d, { revision: d.rev(), id: p.id, accept: true })
  assert.equal(c().tasks[0].done, 12)
  assert.deepEqual(c().slots[0], fixed)
  const args = {
    course,
    branch: c().branch,
    head: c().head,
    task,
    agent: 'codex',
    question: '调整训练建议',
    materials: [],
  }
  const preview = await post('teach/preview', args)
  const id = (await post('teach', { ...args, confirm: true, proof: preview.json().proof })).json().id
  await wait(5)
  assert(teach.job(id).jobId)
  finish(id, {
    answer: '建议重开补练',
    taskUpdates: [{ task, status: 'pending', reason: '补做' }],
    tasks: [{ title: '明日专项', day: 'tomorrow', minutes: 20 }],
  })
  assert.equal(c().tasks[0].done, 12)
  const proposed = d.snapshot().proposals[0]
  assert.equal(proposed.kind, 'manage_training')
  decide(d, { revision: d.rev(), id: proposed.id, accept: true })
  assert.equal(c().tasks[0].done, 0)
  assert(c().slots.some((s) => s.task === c().tasks.at(-1)!.id && s.day === tomorrow))
  assert.deepEqual(c().slots[0], fixed)
})
test('archive, reversible deletion, explicit local purge, shared file retention, access revocation and isolated restore', async (t) => {
  const { c, d, course, edit, task, post, api, owner, lib, folder } = await fixture(t)
  const other = edit('course.create', { title: '保留的另一门课程' }).id!
  const duplicate = '同一份共用材料'
  const importFile = async (id: string, text: string) =>
    lib.importStream({ course: id, branch: d.course(id).branch }, '读书卡.md', Readable.from([text]))
  const shared = await importFile(course, duplicate),
    distinct = await importFile(course, '不共用')
  await importFile(other, duplicate)
  d.run("INSERT INTO parts(version,ord,loc,body) VALUES(?,1,'来源','应删除')", distinct.version)
  const grant = (
    await post('settings/grant', { course, label: '仅此课程', scope: 'read', days: 1, confirm: true })
  ).json()
  assert(!!grant.token)
  edit('timer.start', { task })
  assert.throws(() => edit('course.delete', { confirm: true }), /计时/)
  edit('timer.discard', { task, timerId: d.timer()!.id, confirm: true })
  edit('course.archive', { confirm: true })
  assert.equal(d.snapshot().archived.length, 1)
  assert.equal(d.snapshot().trash.length, 0)
  assert.throws(() => edit('course.delete'), /确认/)
  edit('course.delete', { confirm: true })
  assert.throws(() => c(), /回收站/)
  assert(!d.get('SELECT 1 FROM grants WHERE course=?', course))
  assert.equal(d.snapshot().archived.length, 0)
  assert.equal(d.snapshot().trash[0].wasArchived, true)
  assert.equal((await api('history/' + course, undefined, owner)).statusCode, 404)
  edit('course.restore', { confirm: true })
  assert.equal(d.snapshot().archived.length, 1)
  edit('course.unarchive', { confirm: true })
  assert.equal(c().materials.length, 2)
  const title = c().title
  edit('course.delete', { confirm: true })
  const params = { course, op: 'course.purge', revision: d.rev(), title, confirm: true, acknowledge: 'purge' }
  assert.throws(() => purgeCourse(d, { ...params, title: 'wrong' }), /完整输入/)
  const remote = {
    host: 'study.example.ts.net:8443',
    'x-forwarded-proto': 'https',
    origin: 'https://study.example.ts.net:8443',
  }
  const code = (await post('settings/pair', {})).json().code
  const session = await api('session', { code }, remote)
  assert.equal(session.statusCode, 200)
  const cookie = String(session.headers['set-cookie']).split(';')[0]
  assert.equal((await api('action', params, { ...remote, cookie })).statusCode, 403)
  assert.equal((await post('action', params)).json().purged, true)
  assert.equal(d.snapshot().trash.length, 0)
  assert(!d.get('SELECT 1 FROM courses WHERE id=?', course))
  assert.equal(d.course(other).materials.length, 1)
  assert.equal(fs.readFileSync(lib.path(shared.hash), 'utf8'), duplicate)
  assert(!fs.existsSync(lib.path(distinct.hash)))
  assert.equal(d.get('SELECT count(*) n FROM parts WHERE version=?', distinct.version)!.n, 0)
  const backup = path.join(folder, 'restored')
  await makeStage(d, backup)
  assert.equal((await verifyRestore(backup)).files, 1)
})
test('tools can read a local document and another active course; requests need confirmation, replies write to versioned workspaces and survive recovery', async (t) => {
  const { d, folder, c, course, open, send, finish, view, scope, lib, edit, calls, api, owner, post, teach } =
    await fixture(t)
  const shared = d.where('workspaces', 'shared')
  fs.writeFileSync(path.join(shared, '例题.md'), '本地课堂标记 · 云岭三')
  const additional = path.join(folder, 'sources')
  fs.mkdirSync(additional)
  fs.writeFileSync(path.join(additional, '课外资料.txt'), '跨学科卡片 · 森林')
  const registration = configureRoot(d, { directory: additional, label: '已核对目录', confirm: true })
  const id = registration.roots[0].id
  const other = edit('course.create', { title: '计算机基础' }).id!
  const material = await lib.importStream(
    { course: other, branch: d.course(other).branch },
    '逻辑.txt',
    Readable.from(['真值表']),
  )
  d.run("INSERT INTO parts(version,ord,loc,body) VALUES(?,1,'第 1 段','真值表 · 海岸七')", material.version)
  const ref = c().head
  await open({ files: true, folders: [id], courses: [other] })
  const initial = await send('请对照例题与逻辑资料整理成笔记')
  const prompt = calls.at(-1)!.args.prompt
  assert(
    prompt.includes('INDEX.json') &&
      prompt.includes('outputs/') &&
      prompt.includes('例题.md') &&
      prompt.includes('计算机基础'),
  )
  assert(!prompt.includes('云岭三') && !prompt.includes('森林'))
  finish(initial, {
    answer: '先查阅材料',
    requests: [
      { op: 'read_file', path: '例题.md' },
      { op: 'read_file', root: id, path: '课外资料.txt' },
      { op: 'read_course', course: other, version: material.version },
    ],
    tasks: [{ title: '尚未核实' }],
  })
  assert.equal(c().tasks.length, 2)
  assert.equal(view().nodes.at(-1)!.workspace?.requests?.length, 3)
  await assert.rejects(send('', { researchJob: initial }), /核对具体/)
  assert.equal(calls.length, 1)
  const reply = await send('', { researchJob: initial, confirmTools: true })
  assert(
    calls.at(-1)!.args.prompt.includes('云岭三') &&
      calls.at(-1)!.args.prompt.includes('森林') &&
      calls.at(-1)!.args.prompt.includes('海岸七'),
  )
  const n = finish(reply, {
    answer: '三处都核对完成 [S1] [S2] [S3]',
    outputs: [
      { name: '笔记.md', content: '跨学科成果' },
      { name: '../越界.md', content: '不应写入' },
    ],
  })!
  assert.equal(n.workspace?.files.length, 1)
  assert.equal(n.workspace?.sources.length, 3)
  const file = n.workspace!.files[0]
  const result = (await post('research/location', { ...scope(), job: reply })).json()
  const where = result.directory
  assert(where.startsWith(d.where('workspaces')) && where.endsWith(reply))
  assert.equal(fs.readFileSync(path.join(where, 'outputs', '笔记.md'), 'utf8'), '跨学科成果')
  assert.equal(JSON.parse(fs.readFileSync(path.join(where, 'INDEX.json'), 'utf8')).files.length, 1)
  assert.equal(JSON.parse(fs.readFileSync(path.join(where, 'sources.json'), 'utf8')).external[0].cite, 'S1')
  assert(!fs.existsSync(path.join(where, '越界.md')))
  const url = 'file/' + course + '/output/' + file.id + '?branch=' + c().branch
  assert.equal((await api(url, undefined, owner)).body, '跨学科成果')
  assert.equal(hash(visibleDoc(d, c(), file.id).body), file.sha256)
  assert.equal(graph(d, c()).nodes.find((v) => v.id === n.id)?.workspace?.files[0].name, '笔记.md')
  const exported = readFlow(d, c(), { node: n.id, limit: 1 })
  assert.equal(exported.nodes[0].workspace?.sources[0].sha256, n.workspace!.sources[0].sha256)
  assert(!JSON.stringify(exported).includes('云岭三') && !JSON.stringify(exported).includes('海岸七'))
  assert.equal(
    graph(d, c())
      .nodes.find((v) => v.id === n.id)
      ?.workspace?.sources[0].body.includes('云岭三'),
    true,
  )
  const original = c().branch
  edit('fork', { checkpoint: ref, label: '不看未来笔记' })
  assert.throws(() => visibleDoc(d, c(), file.id), /当前学习路线/)
  assert.equal((await api(url, undefined, owner)).statusCode, 409)
  edit('switch', { target: original })
  const backup = path.join(folder, 'recovered')
  await makeStage(d, backup)
  assert.equal((await verifyRestore(backup)).counts.work_docs, 1)
  const restored = new Lab({ home: backup, port: 0, test: true })
  try {
    assert(!restored.get("SELECT 1 FROM kv WHERE k LIKE 'tool-grant:%' OR k='research-roots'"))
    assert.equal(visibleDoc(restored, restored.course(course), file.id).body, '跨学科成果')
    writeMirror(restored, reply)
    assert(fs.existsSync(restored.where('workspaces', n.workspace!.ref, reply, 'outputs', '笔记.md')))
  } finally {
    restored.close()
  }
  assert.equal(teach.job(reply).status, 'completed')
  fs.writeFileSync(path.join(where, 'outputs', '笔记.md'), '使用者手改内容')
  assert.throws(() => writeMirror(d, reply), /未覆盖/)
  const title = c().title
  edit('course.delete', { confirm: true })
  const purged = purgeCourse(d, { course, title, confirm: true, acknowledge: 'purge', revision: d.rev() })
  assert(purged.retained >= 1)
  assert.equal(fs.readFileSync(path.join(where, 'outputs', '笔记.md'), 'utf8'), '使用者手改内容')
  assert(!fs.existsSync(path.join(where, 'sources.json')))
  assert(!d.get('SELECT 1 FROM work_docs WHERE course=?', course))
})
test('only approved safe files and public HTTPS websites are available; no credentials, private addresses, writes outside the workspace or cross-branch files', async (t) => {
  const { folder, d, c, edit, open, send, finish, view, action, calls } = await fixture(t)
  const reads = path.join(folder, 'readings')
  fs.mkdirSync(reads)
  for (const denied of [path.parse(reads).root, d.cfg.home, folder, os.homedir()])
    assert.throws(() => configureRoot(d, { directory: denied, label: '无效目录', confirm: true }))
  const root = configureRoot(d, { label: '授权文件夹', directory: reads, confirm: true }).roots[0].id
  fs.writeFileSync(path.join(reads, 'input.txt'), '例题')
  fs.writeFileSync(path.join(reads, '.env'), 'hidden')
  fs.writeFileSync(path.join(reads, '含凭据.txt'), 'do not read')
  fs.writeFileSync(path.join(reads, '敏感内容.txt'), 'password = "not-a-real-secret"')
  fs.linkSync(path.join(reads, 'input.txt'), path.join(reads, 'linked.txt'))
  const a = authorize(d, c(), { files: true, folders: [root] })
  const list = manifest(d, c(), 'assist', 'main', uid(), a, 'custom-demo', [], [], '')
  assert(
    !JSON.stringify(list).includes(reads) &&
      !JSON.stringify(list).includes('.env') &&
      !JSON.stringify(list).includes('含凭据'),
  )
  const result = await runRequests(
    d,
    c(),
    a,
    ['../readings/input.txt', '.env', 'linked.txt', '敏感内容.txt'].map((p) => ({
      op: 'read_file',
      root,
      path: p,
    })),
    'assist',
    'main',
  )
  assert(result.every((r) => r.error))
  for (const name of ['bad.exe', 'notes/../拷贝.md', 'A:notes.md', 'secret.txt', 'CON.md', 'x.html'])
    assert.throws(() => outputName(name))
  await assert.rejects(
    runRequests(d, c(), noAccess(), [{ op: 'web_open', url: 'https://example.org' }], 'assist', 'main'),
    /未授权/,
  )
  for (const url of [
    'https://127.0.0.1/',
    'http://example.com',
    'https://localhost/',
    'https://[::1]/',
    'https://example.org:8443',
    'https://desk.example.ts.net/',
    'https://u:p@example.org/path',
    'https://example.org/?session=none',
    'https://example.org/?api_key=none',
  ])
    await assert.rejects(networkRead({ op: 'web_open', url }, AbortSignal.timeout(2500)))
  const other = edit('course.create', { title: '跨课许可' }).id!
  await open({ files: true, folders: [root], courses: [other] })
  const first = await send('查看扩展内容')
  finish(first, { answer: '下一步查阅', requests: [{ op: 'read_file', root, path: 'input.txt' }] })
  configureRoot(d, { remove: root, confirm: true })
  await assert.rejects(send('', { researchJob: first, confirmTools: true }), /授权已变化/)
  assert.equal(calls.length, 1)
  await action('access', { access: noAccess(), confirm: true })
  const second = await send('只用本课')
  assert.equal(calls.at(-1)!.args.sessionId, undefined)
  assert(!calls.at(-1)!.args.prompt.includes('跨课许可'))
  finish(second, { answer: '只用本课', outputs: [{ name: '不应保存.txt', content: '未授权' }] })
  assert.equal(view().nodes.at(-1)?.workspace?.files.length, 0)
})
test('normal assistance can request a file and offer a downloadable result without ever changing the course automatically', async (t) => {
  const { post, d, c, course, task, finish, api, owner, calls } = await fixture(t)
  fs.writeFileSync(d.where('workspaces', 'shared', '小卡片.md'), '辅助会话摘录 · 青山')
  const ask = async (extra: Row = {}) => {
    const options = {
      course,
      branch: c().branch,
      head: c().head,
      task,
      agent: 'codex',
      materials: [],
      question: '看这张小卡片',
      access: { files: true },
      ...extra,
    }
    const preview = (await post('teach/preview', options)).json()
    const r = await post('teach', { ...options, confirm: true, proof: preview.proof })
    assert.equal(r.statusCode, 200, r.body)
    await wait(5)
    return r.json().id
  }
  const first = await ask()
  finish(first, { answer: '我需要读取文件', requests: [{ op: 'read_file', path: '小卡片.md' }] })
  const second = await ask({ researchJob: first, confirmTools: true })
  assert(calls.at(-1)!.args.prompt.includes('青山'))
  finish(second, {
    answer: '已对照',
    outputs: [{ name: '辅助笔记.txt', content: '手卡' }],
    tasks: [{ title: '稍后安排', day: 'tomorrow' }],
  })
  const m = d.kv<Row>('turn:' + second, {}).answerId
  const history = (await api('history/' + course, undefined, owner)).json()
  const file = history.workspaces[m].files[0]
  assert.equal(visibleDoc(d, c(), file.id).body, '手卡')
  assert.equal(c().tasks.length, 2)
  assert.equal(d.snapshot().proposals.length, 1)
})
test('legacy AI tasks without dates are classified by the creating checkpoint, never by title; preview and apply preserve unrelated allocations', async (t) => {
  const { c, d, edit, course, task, open, today, tomorrow } = await fixture(t)
  const manual = edit('task.add', { title: '不误判手工记录', minutes: 20 }).id!
  const fixed = { day: today, task, course, minutes: 15, locked: true }
  edit('plan.apply', { slots: [fixed] })
  await open()
  const before = c().head
  const old = c()
  const oldTask = d.addTask(old, { title: '旧版自动练习', minutes: 25 })
  d.addTask(old, { title: '旧版第二项', minutes: 25 })
  append(d, old, { session: old.lessonTail!, kind: 'lecture', text: '模拟更新前创建的练习' })
  d.save(old, '主讲 · 本轮已存档', true)
  const head = old.head
  const rev = d.rev()
  const current = c()
  assert.equal(trainingDay(current, d.task(current, manual), today).kind, 'today')
  assert.equal(trainingDay(current, d.task(current, oldTask.id), today).kind, 'backlog')
  const slots = backlogPlan([current], d.budget(), today, course).slots
  assert.deepEqual(
    slots.map((s) => s.day),
    [today, tomorrow],
  )
  assert.equal(d.rev(), rev)
  assert.equal(c().head, head)
  assert.equal(d.body(before, course).tasks.length, 3)
  assert.throws(
    () => addBacklog(d, { course, revision: rev, today, slots: slots.slice(0, 1), confirm: true }),
    /重新预览/,
  )
  assert.deepEqual(c().slots, [fixed])
  addBacklog(d, { course, revision: rev, today, slots, confirm: true })
  assert.equal(c().slots.length, 3)
  assert.deepEqual(c().slots[0], fixed)
  assert.equal(d.task(c(), oldTask.id).scheduling, 'calendar')
  assert.equal(d.body(head, course).tasks.find((t) => t.id === oldTask.id)?.scheduling, 'backlog')
  assert.throws(() => addBacklog(d, { course, revision: rev, today, slots, confirm: true }), /已更新/)
})
test('bulk automatic scheduling spreads new items over days and moves far-future dates without treating them as deadlines', async (t) => {
  const { c, apply, today, edit, task } = await fixture(t)
  edit('course.update', { title: c().title, color: c().color, exam: '' })
  const date = dayAdd(today, 31)
  apply({
    tasks: [
      { title: 'A课', minutes: 10 },
      { title: 'B课', minutes: 20 },
      { title: 'C课', minutes: 20 },
    ],
    taskUpdates: [{ task, day: date, reason: '下个月再学' }],
  })
  const record = c()
  assert.equal(record.tasks[0].date, '')
  assert.equal(trainingDay(record, record.tasks[0], today).day, date)
  assert.deepEqual(
    record.tasks.slice(-3).map((t) => trainingDay(record, t, today).day),
    [today, dayAdd(today, 1), dayAdd(today, 2)],
  )
})
test('relative dates use the dispatched local day, not a later answer or approval date', async (t) => {
  const { d, c, open, send, finish, today, tomorrow, task } = await fixture(t)
  const yesterday = dayAdd(today, -1)
  await open()
  const job = await send('今晚安排明天的训练')
  const info = d.kv<Row>('turn:' + job, {})
  assert.equal(info.scheduleDay, today)
  d.set('turn:' + job, { ...info, scheduleDay: yesterday })
  finish(job, {
    answer: '已整理',
    tasks: [
      { title: '昨晚的今天', day: 'today' },
      { title: '昨晚的明天', day: 'tomorrow', due: 'tomorrow' },
    ],
  })
  const added = c().tasks.slice(-2)
  assert.equal(trainingDay(c(), added[0], today).kind, 'backlog')
  assert.equal(trainingDay(c(), added[1], today).day, today)
  assert.equal(added[1].date, today)
  const pending = proposal(
    d,
    c(),
    'manage_training',
    {
      tasks: [{ key: 'w', title: '午夜后核对', minutes: 10, scheduledDay: 'tomorrow' }],
      taskUpdates: [{ task, day: '后天', reason: '周练' }],
      plan: [{ task: 'w', day: '明天', minutes: 10 }],
    },
    yesterday,
  )
  const draft = d.snapshot().proposals.find((p) => p.id === pending.id)!.body
  assert.equal(draft.tasks[0].day, today)
  assert.equal(draft.plan[0].day, today)
  assert.equal(draft.taskUpdates[0].day, tomorrow)
  decide(d, { id: pending.id, revision: d.rev(), accept: true })
  assert.equal(trainingDay(c(), c().tasks.at(-1)!, today).day, today)
  assert.equal(trainingDay(c(), d.task(c(), task), today).day, tomorrow)
})
test('legacy accepted assistant tasks are not mistaken for hand-entered tasks in a course without lectures', async (t) => {
  const { d, c, course, today } = await fixture(t)
  const prev = c()
  const added = d.addTask(prev, { title: '旧练习', minutes: 15 })
  d.save(prev, '采用教学建议', true)
  const current = d.course(course)
  assert(!current.lessonTail)
  assert.equal(trainingDay(current, d.task(current, added.id), today).kind, 'backlog')
  assert.equal(trainingDay(current, current.tasks[0], today).kind, 'today')
})
test('deleting a course revokes inbound classroom access even after restore; archiving only pauses it', async (t) => {
  const { d, open, edit, view, send, finish, post, teach, calls } = await fixture(t)
  const other = edit('course.create', { title: '参考课程' }).id!
  const change = (op: string) => edit('course.' + op, { course: other, confirm: true })
  await open({ courses: [other] })
  assert.deepEqual(view().access?.courses, [other])
  const job = await send('参考课')
  finish(job, { answer: '请求目录', requests: [{ op: 'list_course', course: other }] })
  teach.classroom.pendingResearch.add(job)
  try {
    assert.equal(
      (await post('action', { course: other, revision: d.rev(), op: 'course.delete', confirm: true }))
        .statusCode,
      409,
    )
  } finally {
    teach.classroom.pendingResearch.delete(job)
  }
  change('archive')
  assert.deepEqual(view().access?.courses, [])
  change('unarchive')
  assert.deepEqual(view().access?.courses, [other])
  change('delete')
  change('restore')
  assert.deepEqual(view().access?.courses, [])
  await assert.rejects(send('', { researchJob: job, confirmTools: true }), /授权已变化/)
  const next = await send('继续本课')
  assert.equal(calls.at(-1)!.args.sessionId, undefined)
  assert(!calls.at(-1)!.args.prompt.includes('参考课程'))
  finish(next, { answer: '继续' })
})
test('retrieval before grading preserves original answer and draft, and never retries a duplicate transfer', async (t) => {
  const { d, open, send, finish, view, action, c, calls } = await fixture(t)
  fs.writeFileSync(d.where('workspaces', 'shared', '例题.txt'), '校验依据')
  await open({ files: true })
  finish(await send('出题'), { answer: '下面作答', questions: [{ no: 'A.1', text: '计算 3+5', points: 5 }] })
  const q = view().nodes.find((n) => n.kind === 'exercise')!
  const submitted = await send('', { answers: [{ id: q.id, text: '8' }] })
  finish(submitted, { answer: '需要查阅', requests: [{ op: 'read_file', path: '例题.txt' }] })
  await action('draft', { text: '不应提交的主课草稿' })
  const job = send('', { researchJob: submitted, confirmTools: true })
  await assert.rejects(send('', { researchJob: submitted, confirmTools: true }), /正在读取/)
  const id = await job
  assert(!calls.at(-1)!.args.prompt.includes('不应提交的主课草稿'))
  finish(id, { answer: '已核对', grades: [{ no: 'A.1', score: 5, feedback: '通过' }] })
  assert.equal(view().drafts[0].text, '不应提交的主课草稿')
  assert.equal(view().nodes.find((n) => n.kind === 'grade')?.grade?.score, 5)
  assert.equal(view().nodes.filter((n) => n.kind === 'answer').length, 1)
  assert.equal(c().tasks[0].done, 0)
})
