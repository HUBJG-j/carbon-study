import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { Lab, uid, type Row } from '../server/core.ts'
import { Library } from '../server/library.ts'
import { Teaching } from '../server/teaching.ts'
import { Vault } from '../server/vault.ts'
import { context, decide } from '../server/tools.ts'
import { exportRoute } from '../server/export.ts'
import { makeStage, verifyRestore } from '../server/backup.ts'
import { DatabaseSync } from 'node:sqlite'
import { dayKey, dayAdd } from '../shared.ts'
import { elapsedSeconds } from '../shared.ts'

function init(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cml-platform-'))
  const d = new Lab({ port: 0, test: true, home: root, workers: false, local: path.join(root, 'private') })
  const l = new Library(d),
    teacher = new Teaching(d, l, new Vault(d))
  const course = d.edit({
    op: 'course.create',
    title: '合成课程',
    tasks: [
      { title: '甲', minutes: 60 },
      { title: '乙', minutes: 40 },
    ],
    revision: 0,
  }).id!
  const c = d.course(course),
    task = c.tasks[0].id
  const edit = (op: string, body: Row = {}) => d.edit({ op, course, task, revision: d.rev(), ...body })
  t.after(() => {
    teacher.stop()
    l.stop()
    if (d.db.isOpen) d.close()
    if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith('cml-platform-'))
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 })
  })
  return { d, l, teacher, course, c, task, edit, root }
}
test('one durable timer, one actual log even after restart, and no in-flight fork or double booking', (t) => {
  const { d, edit, c, course, task } = init(t)
  const start = edit('timer.start').timer!
  assert.equal(elapsedSeconds(start, start.since! + 413200), 413)
  assert.throws(() => edit('timer.start', { task: c.tasks[1].id }), /已有/)
  assert.throws(() => edit('fork', { label: '隔离', checkpoint: c.head }), /计时/)
  assert.throws(() => edit('task.remove', { confirm: true }), /计时/)
  assert.throws(() => edit('timer.discard', { timerId: start.id, confirm: false }), /确认/)
  const pause = edit('timer.pause', { timerId: start.id }).timer!
  assert.equal(pause.since, null)
  assert.equal(elapsedSeconds(pause), elapsedSeconds(pause, Date.now() + 500000))
  const restarted = edit('timer.resume', { timerId: start.id }).timer!
  assert(restarted.since)
  const cfg = d.cfg
  d.close()
  const other = new Lab(cfg)
  try {
    assert.equal(other.timer()!.id, start.id)
    const done = {
      op: 'task.log',
      task,
      course,
      minutes: 10,
      credit: 20,
      mastery: 50,
      detail: '进度测试',
      timerId: start.id,
    }
    other.edit({ ...done, revision: other.rev() })
    assert.equal(other.snapshot().timer, null)
    assert.equal(other.course(course).tasks[0].done, 20)
    assert.equal(other.course(course).logs[0].mastery, 50)
    assert.throws(() => other.edit({ ...done, revision: other.rev() }), /计时/)
    assert.equal(other.course(course).logs.length, 1)
  } finally {
    other.close()
  }
})
test('calendar additions respect the exact day, budget and original lock; failed batch has no side effects', (t) => {
  const { course, d, edit } = init(t)
  const day = dayAdd(dayKey(), 1)
  edit('schedule', { schedule: { weekday: 60, weekend: 60, exceptions: { [day]: 35 } } })
  const x = edit('task.add', { title: '锁定任务', minutes: 25, assignDay: day })
  const slot = d.course(course).slots[0]
  assert.deepEqual(slot, { day, task: x.id, course, locked: true, minutes: 25 })
  const rev = d.rev()
  assert.throws(
    () =>
      edit('task.batch', {
        assignDay: day,
        tasks: [
          { title: '第一个', minutes: 5 },
          { title: '超限', minutes: 20 },
        ],
      }),
    /预算|可用时间/,
  )
  assert.equal(d.rev(), rev)
  assert.equal(d.course(course).tasks.length, 3)
  assert.throws(() => edit('task.update', { task: x.id, minutes: 10 }), /锁定/)
  assert.equal(d.course(course).slots[0].minutes, 25)
  assert(d.preview().slots.some((s) => s.task === x.id && s.locked && s.day === day))
})
test('multi-course library search scopes the type, task, route and archived courses before ranking', async (t) => {
  const { d, l, c, task, edit } = init(t)
  const other = d.edit({ op: 'course.create', title: '其他', revision: d.rev() }).id!
  const course = d.course(other)
  for (const [owner, name] of [
    [c, '课堂.md'],
    [course, '另一份资料.pdf'],
  ] as const) {
    const f = await l.importStream(
      { course: owner.id, task: owner === c ? task : '', branch: owner.branch },
      name,
      Readable.from([name]),
    )
    d.run("INSERT INTO parts(version,ord,loc,body) VALUES(?,1,'第 1 页','两次独立抽样')", f.version)
  }
  const args = { q: '抽样', semantic: false }
  assert.equal((await l.searchActive(args)).hits.length, 2)
  assert.equal((await l.searchActive({ ...args, task })).hits.length, 1)
  assert.equal((await l.searchActive({ ...args, kind: '图片' })).hits.length, 0)
  edit('course.archive', { course: other, confirm: true })
  assert.equal((await l.searchActive(args)).hits.length, 1)
  edit('fork', { checkpoint: c.head, label: '无资料' })
  assert.equal((await l.searchActive(args)).hits.length, 0)
})
test('backup drops grants, pauses the timer, and restores pinned source-linked notes and bookmarks', async (t) => {
  const { c, d, l, task, course, edit, root } = init(t)
  const file = await l.importStream({ course, branch: c.branch, task }, '例题.md', Readable.from(['蓝白球']))
  d.run("INSERT INTO parts(version,ord,loc,body) VALUES(?,1,'第二节','蓝白球')", file.version)
  edit('memory.add', { text: '先画树状图', layer: '知识', pin: true, version: file.version, ord: 1 })
  edit('bookmark.add', { label: '重看题目', ord: 1, version: file.version, page: 1, second: 0 })
  edit('timer.start')
  d.run(
    'INSERT INTO grants VALUES (?,?,?,?,?,?,?)',
    uid(),
    uid(),
    '测试授权',
    c.id,
    c.branch,
    'read',
    Date.now() + 50000,
  )
  const dest = path.join(root, 'isolated')
  const manifest = await makeStage(d, dest)
  const checked = await verifyRestore(dest)
  assert.equal(checked.counts.memory, 1)
  assert.equal(checked.files, 1)
  assert(d.timer()?.since)
  const snapshot = new DatabaseSync(path.join(dest, 'database', 'carbon.sqlite'), { readOnly: true })
  try {
    assert.equal(snapshot.prepare('SELECT COUNT(*) n FROM grants').get()?.n, 0)
    const timer = JSON.parse(String(snapshot.prepare("SELECT v FROM kv WHERE k='studyTimer'").get()?.v))
    assert.equal(timer.since, null)
  } finally {
    snapshot.close()
  }
  assert.equal(manifest.revision, d.rev())
  const restored = new Lab({ port: 0, home: dest, workers: false, test: true })
  try {
    const snap = restored.course(c.id)
    assert.equal(snap.pinned?.length, 1)
    assert.equal(snap.bookmarks?.[0].label, '重看题目')
    assert.equal(restored.memories(snap)[0].source[0], 'part:' + file.version + ':1')
  } finally {
    restored.close()
  }
})
test('pinned teaching memories survive context pressure, and correction replaces the original even in recent study', (t) => {
  const { d, c, course, task, edit } = init(t)
  const original = edit('memory.add', { layer: '偏好', text: '独一无二的旧称呼', pin: true }).id!
  const next = edit('memory.add', {
    supersedes: original,
    layer: '偏好',
    source: [original],
    text: '我希望先看图示',
  }).id!
  const oldTopic = edit('memory.add', {
    layer: '原始',
    task: c.tasks[1].id,
    text: '甲乙丙'.repeat(1300) + '施密特正交化在第三行需要先做投影。' + '丁戊己'.repeat(1100),
  }).id!
  edit('task.log', { detail: '旧的结论错误', credit: 20, minutes: 15 })
  const log = d.memories(d.course(course)).at(-1)!
  edit('memory.add', { supersedes: log.id, layer: '过程', source: [log.id], text: '我订正了第一步' })
  for (let i = 0; i < 33; i++)
    edit('memory.add', {
      task: c.tasks[1].id,
      layer: '原始',
      text: '连续课堂代号' + i + '甲乙丙丁'.repeat(1100),
    })
  const view = context(d, d.course(course), task)
  const found = context(d, d.course(course), task, '请接着讲一下施密特正交化为什么会算错？')
  assert(found.memory.some((m) => m.id === oldTopic && m.text.includes('先做投影')))
  assert(found.recalledMemory.includes(oldTopic))
  assert(view.memory.some((m) => m.id === next && m.text === '我希望先看图示'))
  assert(!JSON.stringify(view).includes('独一无二的旧称呼'))
  assert(!JSON.stringify(view).includes('旧的结论错误'))
  assert.equal(view.recentStudy[0].detail, '我订正了第一步')
  assert(view.memory.reduce((n, m) => n + m.text.length, 0) <= 20000)
  assert.throws(() => edit('memory.pin', { pin: true, id: original }), /纠正/)
  for (let i = 0; i < 7; i++) edit('memory.add', { text: '固定 ' + i, layer: '课程', pin: true })
  const current = d.rev()
  assert.throws(() => edit('memory.add', { layer: '知识', text: '超额', pin: true }), /最多/)
  assert.equal(d.rev(), current)
})
test('reading history, source, book and old version survive branching without future teaching or bookmarks', async (t) => {
  const { d, l, c, course, task, edit, teacher } = init(t)
  const v1 = await l.importStream({ course, branch: c.branch, task }, '讲义.md', Readable.from(['初版']))
  const old = v1.version
  d.run("INSERT INTO parts(version,ord,loc,body) VALUES(?,1,'第一章','初版')", old)
  d.run("INSERT INTO parts(version,ord,loc,body) VALUES(?,2,'第二章','唯一原文标记')", old)
  d.run("UPDATE versions SET status='ready' WHERE id=?", old)
  const mark = { version: old, page: 2, ord: 2, second: 33, label: '这里继续' }
  edit('bookmark.add', mark)
  edit('memory.add', { layer: '知识', text: '验证第二章结论', ord: 2, version: old })
  const mem = d.memories(d.course(course)).at(-1)!
  assert.equal(d.kv<Row[]>('citations:' + mem.id, [])[0].loc, '第二章')
  const oldNode = edit('checkpoint', { label: '未看答案' }).head!
  const source = await teacher.prepare(d.course(course), task, '初版', [old], {
    id: old,
    branch: c.branch,
    course,
    ord: 2,
    page: 2,
    second: 33,
  })
  assert.equal(source.refs[0].ord, 2)
  assert.equal(source.info.milestones.length, 1)
  assert.equal((await teacher.prepare(d.course(course), task, '问题', [])).info.milestones.length, 0)
  edit('bookmark.add', { ...mark, ord: 1, page: 7, second: 52, label: '后续答案' })
  const v2 = l.correct({ course, version: old, ord: 2, revision: d.rev(), body: '新答案' }).version
  assert.equal(l.compare(d.course(course), old, v2).differences[0].ord, 2)
  const restored = l.restore({
    course,
    branch: c.branch,
    version: old,
    revision: d.rev(),
    confirm: true,
  }).version
  assert.deepEqual(d.course(course).materials[0].versions, [old, v2, restored])
  assert.equal(l.parts(restored)[1].body, '唯一原文标记')
  assert.equal(l.parts(v2)[1].body, '新答案')
  assert.equal(d.version(restored).hash, d.version(old).hash)
  edit('fork', { label: '旧节点', checkpoint: oldNode })
  const fork = d.course(course)
  assert.equal(d.position(fork, old)?.page, 2)
  assert.equal(fork.bookmarks?.length, 1)
  assert(!JSON.stringify(exportRoute(d, fork)).includes('后续答案'))
  assert.throws(() => l.compare(fork, old, v2))
  assert.throws(() =>
    l.restore({ course, branch: fork.branch, version: v2, revision: d.rev(), confirm: true }),
  )
  edit('switch', { target: c.branch })
  assert.equal(d.position(d.course(course), old)?.page, 7)
})
test('proposed exercises and progress require explicit adoption, preserving complete source and manual state', async (t) => {
  const { d, c, course, task, teacher } = init(t)
  teacher.mesh.call = async () => ({ status: 'running', jobId: uid() })
  const id = (
    await teacher.start({
      course,
      task,
      head: c.head,
      branch: c.branch,
      confirm: true,
      agent: 'codex',
      question: '给我两道题',
    })
  ).id
  await new Promise<void>((ok) => setImmediate(ok))
  const job = teacher.job(id)
  const response = {
    answer: '请先做第一题。',
    memories: [{ layer: '接力', text: '比较两个方法' }],
    progress: { credit: 10, minutes: 9, mastery: 50 },
    tasks: [
      { title: '练习一', minutes: 12 },
      { title: '练习二', minutes: 18 },
      { title: '非法时间', minutes: -2 },
    ],
  }
  teacher.complete(job, JSON.stringify(response))
  const q = d.snapshot().proposals
  assert.equal(q.length, 2)
  assert.equal(d.course(course).tasks.length, 2)
  assert.equal(d.course(course).logs.length, 0)
  const additions = q.find((p) => p.kind === 'add_tasks')!,
    log = q.find((p) => p.kind === 'update_progress')!
  decide(d, { id: additions.id, revision: d.rev(), accept: true })
  assert.equal(d.course(course).tasks.length, 4)
  assert.throws(() => decide(d, { id: log.id, revision: d.rev(), accept: true }), /进度已改变/)
  decide(d, { id: log.id, revision: d.rev(), accept: true, reconfirmed: true })
  assert.equal(d.course(course).tasks[0].mastery, 50)
  assert.equal(d.course(course).logs.length, 1)
  assert.throws(() => decide(d, { id: log.id, revision: d.rev(), accept: true }), /未找到/)
})
