import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { Lab, uid } from '../server/core.ts'
import { Library } from '../server/library.ts'
import { context, currentMemory, visible } from '../server/tools.ts'
import { makeStage, verifyRestore } from '../server/backup.ts'
import {
  dayAdd,
  dayKey,
  plan,
  validateSlots,
  total,
  progress,
  type Course,
  type Schedule,
} from '../shared.ts'
function setup(t: any) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cml-fixture-'))
  const cfg = { home: folder, test: true, port: 0, workers: false }
  const d = new Lab(cfg)
  t.after(() => {
    if (d.db.isOpen) d.close()
    if (path.dirname(folder) === os.tmpdir() && path.basename(folder).startsWith('cml-fixture-'))
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
  })
  return d
}
function create(d: Lab, title = '课程', minutes = 90, exam = dayAdd(dayKey(), 4)) {
  const r = d.edit({
    revision: d.rev(),
    op: 'course.create',
    title,
    exam,
    tasks: [{ chapter: '第一章', title: '矩阵', minutes }],
  })
  return d.course(r.id!)
}
const budget: Schedule = { weekday: 120, weekend: 180, exceptions: {} }

test('three exam dates, no work on exam day, exceptions and study hours are honored', (t) => {
  const d = setup(t),
    today = dayKey()
  const a = create(d, '甲', 120, dayAdd(today, 2)),
    b = create(d, '乙', 100, dayAdd(today, 4)),
    c = create(d, '丙', 100, dayAdd(today, 6))
  const s = { ...budget, exceptions: { [today]: 90, [dayAdd(today, 1)]: 30, [dayAdd(today, 2)]: 0 } }
  const r = plan([a, b, c], s, today)
  assert.equal(r.gaps.length, 0)
  assert.equal(total(r.slots.map((x) => x.minutes)), 320)
  validateSlots([a, b, c], s, today, r.slots)
  assert.equal(r.slots.filter((x) => x.day === dayAdd(today, 2)).length, 0)
  assert(r.slots.every((x) => x.day < [a, b, c].find((c) => c.id === x.course)!.exam))
})
test('locks are stable; reducing availability never silently unlocks them', (t) => {
  const d = setup(t),
    c = create(d),
    today = dayKey()
  const fixed = { task: c.tasks[0].id, course: c.id, day: dayAdd(today, 1), locked: true, minutes: 30 }
  c.slots.push(fixed)
  const r = plan([c], budget, today)
  assert(r.slots.some((s) => s.day === fixed.day && s.locked && s.minutes === 30))
  assert.equal(total(r.slots.map((s) => s.minutes)), 90)
  assert.throws(() => plan([c], { ...budget, exceptions: { [fixed.day]: 10 } }, today), /锁定/)
})
test('unavailable time, past deadlines, and oversized estimates show exact deficits', (t) => {
  const d = setup(t),
    today = dayKey(),
    c = create(d, '过期', 80, today),
    a = create(d, '明天', 150, dayAdd(today, 1))
  const r = plan([c, a], { weekday: 90, weekend: 90, exceptions: {} }, today)
  assert.equal(r.slots.length, 1)
  assert.equal(r.slots[0].minutes, 90)
  assert.deepEqual(
    r.gaps.map((s) => s.minutes),
    [80, 60],
  )
  const none = plan([c, a], { weekday: 0, weekend: 0, exceptions: {} }, today)
  assert.equal(total(none.gaps.map((i) => i.minutes)), 230)
})
test('randomized daily plans conserve every minute across exam cohorts', (t) => {
  const d = setup(t),
    cs = [create(d, '一'), create(d, '二'), create(d, '三')],
    today = dayKey()
  let x = 82739
  const n = (limit: number) => {
    x = (x * 48271) % 2147483647
    return x % limit
  }
  for (let run = 0; run < 120; run++) {
    const s = { weekday: n(360), weekend: n(360), exceptions: { [dayAdd(today, n(10))]: n(80) } }
    for (const c of cs) {
      c.exam = dayAdd(today, n(18))
      c.tasks = Array.from({ length: 1 + n(6) }, (_, i) => ({
        ...c.tasks[0],
        id: uid(),
        minutes: 30 + n(500),
        done: n(24),
        date: i === 3 ? dayAdd(today, 3) : '',
      }))
    }
    const r = plan(cs, s, today)
    validateSlots(cs, s, today, r.slots)
    for (const c of cs)
      for (const t of c.tasks) {
        const got =
          total(r.slots.filter((i) => i.task === t.id).map((i) => i.minutes)) +
          total(r.gaps.filter((i) => i.task === t.id).map((i) => i.minutes))
        assert.equal(got, t.minutes - t.done)
      }
  }
})
test('partial learning, replanning and persisted course progress survive reopening', (t) => {
  const d = setup(t),
    c = create(d),
    task = c.tasks[0].id
  d.edit({ op: 'plan.apply', revision: d.rev(), slots: d.preview().slots })
  d.edit({
    op: 'task.log',
    revision: d.rev(),
    course: c.id,
    task,
    minutes: 40,
    credit: 30,
    detail: '学到矩阵的秩',
    mastery: 75,
  })
  const saved = d.course(c.id)
  assert.equal(saved.tasks[0].done, 30)
  assert.equal(progress(saved.tasks), 33)
  assert.equal(saved.logs[0].minutes, 40)
  assert.equal(total(d.preview().slots.map((x) => x.minutes)), 60)
  const branch = saved.branch,
    rev = d.rev()
  d.close()
  const reopened = new Lab(d.cfg)
  try {
    const restored = reopened.course(c.id)
    assert.equal(restored.branch, branch)
    assert.equal(restored.head, saved.head)
    assert.equal(reopened.rev(), rev)
    assert.equal(reopened.memories(restored)[0].text, '学到矩阵的秩')
    reopened.edit({ op: 'task.log', revision: rev, course: c.id, task, minutes: 52, credit: 60 })
    assert.equal(reopened.preview().slots.length, 0)
  } finally {
    reopened.close()
  }
})
test('concurrent edits conflict and invalid batch is fully rolled back', (t) => {
  const d = setup(t),
    c = create(d),
    revision = d.rev()
  assert.throws(() =>
    d.edit({
      op: 'task.batch',
      course: c.id,
      revision,
      tasks: [{ title: '1' }, { title: '2', minutes: -1 }],
    }),
  )
  assert.equal(d.rev(), revision)
  assert.equal(d.course(c.id).tasks.length, 1)
  d.edit({ op: 'task.add', course: c.id, revision, title: '可见' })
  assert.throws(() => d.edit({ op: 'task.add', course: c.id, revision, title: '冲突' }), /其他页面/)
  assert.equal(d.course(c.id).tasks.length, 2)
})
test('shared memory is course-scoped; correction keeps the original, fork excludes the future', (t) => {
  const d = setup(t),
    c = create(d),
    other = create(d, '另一门课')
  const task = d.edit({ op: 'task.add', course: c.id, revision: d.rev(), title: '第二个任务' }).id
  const first = d.edit({
    op: 'memory.add',
    course: c.id,
    revision: d.rev(),
    layer: '知识',
    text: '初次记录',
    task: c.tasks[0].id,
  })
  const second = d.edit({
    op: 'memory.add',
    course: c.id,
    revision: d.rev(),
    layer: '知识',
    text: '校订内容',
    supersedes: first.id,
    source: [first.id],
  })
  const current = d.course(c.id)
  assert.equal(d.memories(current).length, 2)
  assert.equal(currentMemory(d.memories(current))[0].text, '校订内容')
  assert.equal(context(d, current, task).memory[0].text, '校订内容')
  assert.equal(context(d, other).memory.length, 0)
  assert.throws(() => d.body(first.head!, other.id))
  d.edit({ op: 'fork', course: c.id, revision: d.rev(), label: '重学', checkpoint: first.head })
  const fork = d.course(c.id)
  assert.notEqual(fork.branch, c.branch)
  assert.equal(d.memories(fork)[0].text, '初次记录')
  assert(!visible(d, fork).some((cp) => cp.id === second.head))
  d.edit({ op: 'switch', course: c.id, revision: d.rev(), target: c.branch })
  assert.equal(d.course(c.id).head, second.head)
})
test('originals are independent of the source; hashes deduplicate, version and visibility follow branches', async (t) => {
  const d = setup(t),
    c = create(d),
    l = new Library(d)
  t.after(() => l.stop())
  const a = { course: c.id, branch: c.branch }
  const src = d.where('incoming', 'fixture.txt')
  fs.writeFileSync(src, '原始')
  const x = await l.importStream(a, '老师讲义.txt', fs.createReadStream(src))
  fs.unlinkSync(src)
  assert.equal(fs.readFileSync(l.path(x.hash), 'utf8'), '原始')
  const b = await l.importStream(a, '另一份.txt', Readable.from(['原始']))
  assert.equal(x.hash, b.hash)
  assert.equal(fs.readdirSync(path.dirname(l.path(b.hash))).length, 1)
  const old = d.course(c.id).head
  const next = await l.importStream(
    { ...a, id: x.id, previous: x.version },
    '更新.txt',
    Readable.from(['新版答案']),
  )
  assert.notEqual(x.hash, next.hash)
  assert.deepEqual(d.course(c.id).materials[0].versions, [x.version, next.version])
  await assert.rejects(
    l.importStream({ ...a, id: x.id, previous: x.version }, '冲突.txt', Readable.from(['第三版'])),
    /更新/,
  )
  d.edit({ op: 'fork', course: c.id, revision: d.rev(), label: '从旧资料开始', checkpoint: old })
  assert.throws(() => d.resolve(d.course(c.id), next.version))
  const stage = d.where('checkpoints', 'roundtrip')
  const m = await makeStage(d, stage)
  assert.equal(m.files.length, 2)
  const result = await verifyRestore(stage)
  assert.equal(result.files, 2)
  assert.equal(result.counts.branches, 2)
})
test('short CJK phrases, version-specific manual OCR correction and immutable source', async (t) => {
  const d = setup(t),
    c = create(d),
    lib = new Library(d)
  t.after(() => lib.stop())
  const o = await lib.importStream(
    { course: c.id, branch: c.branch },
    'lecture.md',
    Readable.from(['矩阵的至']),
  )
  d.run("UPDATE versions SET status='partial' WHERE id=?", o.version)
  d.run("INSERT INTO parts(version,ord,loc,body) VALUES(?,1,'第 2 页','矩阵的至')", o.version)
  const next = lib.correct({ revision: d.rev(), body: '矩阵的秩', ord: 1, course: c.id, version: o.version })
  for (const q of ['秩', '矩阵', '矩阵的秩']) {
    const r = await lib.search(d.course(c.id), q, 6, false)
    assert.equal(r.hits[0].version, next.version)
    assert.equal(r.hits[0].loc, '第 2 页')
  }
  assert.equal(lib.parts(o.version)[0].body, '矩阵的至')
  assert.equal(d.version(next.version).hash, d.version(o.version).hash)
  assert.equal((await lib.search(d.course(c.id), '至', 6, false)).hits.length, 0)
})
test('partial transfer and user-paused job retain no bogus completion state', async (t) => {
  const d = setup(t),
    c = create(d),
    l = new Library(d)
  t.after(() => l.stop())
  await assert.rejects(l.importStream(cAsInput(c), 'cut.pdf', Readable.from(['abc']), 2000), /未完整/)
  assert.equal(d.course(c.id).materials.length, 0)
  const v = await l.importStream(cAsInput(c), 'photo.jpg', Readable.from(['fixture']))
  l.action(c.id, v.version, 'pause')
  assert.equal(d.version(v.version).status, 'paused')
  l.action(c.id, v.version, 'resume')
  assert.equal(d.version(v.version).status, 'queued')
  assert.equal(fs.readdirSync(d.where('incoming')).length, 0)
  function cAsInput(c: Course) {
    return { course: c.id, branch: c.branch }
  }
})
test('integrity verification rejects damaged content without modifying the valid primary file', async (t) => {
  const d = setup(t),
    c = create(d),
    lib = new Library(d)
  t.after(() => lib.stop())
  const saved = await lib.importStream(
    { course: c.id, branch: c.branch },
    '示例.txt',
    Readable.from(['演练副本']),
  )
  const stage = d.where('checkpoints', 'isolated')
  await makeStage(d, stage)
  const file = path.join(stage, 'originals', saved.hash.slice(0, 2), saved.hash)
  // Staging may use hard links; break only the test link before injecting damage.
  fs.unlinkSync(file)
  fs.writeFileSync(file, '已损坏的演练副本')
  await assert.rejects(verifyRestore(stage), /原件/)
  assert.equal(fs.readFileSync(lib.path(saved.hash), 'utf8'), '演练副本')
})
test('archiving hides a course but preserves its original identity, history and task list', (t) => {
  const d = setup(t),
    c = create(d)
  d.edit({ op: 'course.archive', revision: d.rev(), course: c.id, confirm: true })
  assert.equal(d.courses().length, 0)
  assert.equal(d.snapshot().archived[0].id, c.id)
  d.edit({ op: 'course.unarchive', revision: d.rev(), course: c.id, confirm: true })
  assert.equal(d.courses()[0].tasks[0].id, c.tasks[0].id)
  assert.equal(d.courses()[0].head, c.head)
})
