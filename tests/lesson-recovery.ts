// Actual Restic, isolated training database, disposable DPAPI-protected recovery secret.
// The formal source and repository are never opened or reconfigured.
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { createApp } from '../server/app.ts'
import { base, uid, Lab, hash, config, randomKey, type Row } from '../server/core.ts'
import { mockHost } from './lesson-fixture.ts'
import { graph } from '../server/flow.ts'
import { verifyRestore } from '../server/backup.ts'
import { photo, uploadPhoto } from '../server/photos.ts'
import { report, pageList } from '../lesson.ts'
import { pageSamples } from './page-samples.ts'
import { visibleDoc, writeMirror } from '../server/resources.ts'
const cfg = config()
assert(
  process.env.CML_TRIAL_RESTORE === 'confirm' &&
    cfg.backup &&
    fs.existsSync(cfg.backup) &&
    fs.existsSync(cfg.home),
  'Requires separate configured disks and explicit test opt-in',
)
const key = 'CML-验收-' + uid().slice(0, 12)
const home = path.join(cfg.home, 'checkpoints', key),
  backup = path.join(cfg.backup, key)
const local = path.join(base, 'verification', key, 'private')
assert(!fs.existsSync(home) && !fs.existsSync(backup) && path.parse(home).root !== path.parse(backup).root)
const { app, d, bk, teach, lib } = await createApp({
  home,
  backup,
  port: 0,
  test: true,
  workers: false,
  local,
  restic: cfg.restic,
  python: cfg.python,
})
await app.ready()
try {
  mockHost(teach, true)
  const respond = teach.mesh.call.bind(teach.mesh)
  teach.mesh.call = async (method, args) => {
    const r = await respond(method, args)
    if (method === 'ask_codex' && r.reply) {
      const reply = JSON.parse(r.reply)
      if (reply.grades?.length) {
        reply.outputs = [{ name: '复习记录.md', content: '试验用课堂笔记：按明日安排继续。' }]
        reply.tasks = [{ title: '次日复测', minutes: 10, day: 'tomorrow' }]
        return { ...r, reply: JSON.stringify(reply) }
      }
    }
    return r
  }
  const course = d.edit({
    op: 'course.create',
    revision: d.rev(),
    title: '隔离验证 · 课堂',
    tasks: [{ title: '一次函数', minutes: 30 }],
  }).id!
  const c = () => d.course(course),
    task = c().tasks[0].id,
    branch = c().branch
  const ref = await lib.importStream(
    { course, branch },
    '小卡片.txt',
    Readable.from(['仅用于独立恢复验证。']),
  )
  d.run("INSERT INTO parts(version,ord,loc,body) VALUES(?,1,'第 1 段','函数')", ref.version)
  d.run("UPDATE versions SET status='ready' WHERE id=?", ref.version)
  const room = teach.classroom
  const session = (
    (await room.action({
      course,
      branch,
      task,
      op: 'open',
      agent: 'codex',
      model: 'class-math',
      confirm: true,
      access: { files: true, network: true },
      goal: '检查课堂流程',
      head: c().head,
    })) as Row
  ).session
  const scope = { course, branch, session }
  const view = () => room.view(scope)
  const action = async (op: string, data: Row = {}) => {
    const live = view()
    const result = (await room.action({
      ...scope,
      op,
      teacher: session,
      last: live.nodes.findLast((n) => n.thread === (data.thread || 'main'))?.id,
      ...data,
    })) as Row
    if (op === 'send') {
      for (let i = 0; i < 100 && teach.job(result.id).status !== 'completed'; i++) await wait(30)
      assert.equal(teach.job(result.id).status, 'completed')
    }
    return result
  }
  await action('send', { text: '开始' })
  const book = report(view().nodes).book
  const data =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  const picture = (await uploadPhoto(d, { ...scope, data })).image
  const thread = (
    await action('branch', { anchor: { node: book[0].question.id, quote: '斜率' }, image: picture })
  ).thread
  await action('send', { thread, text: '图片追问' })
  const images: string[] = []
  for (const data of (await pageSamples()).pages)
    images.push((await uploadPhoto(d, { ...scope, data })).image)
  const draft = await action('draft', { question: book[0].question.id, text: 'B', images })
  const cp = d.edit({ op: 'checkpoint', revision: d.rev(), course, label: '批改前' }).head!
  await bk.initialize(randomKey())
  await bk.run()
  const initial = bk.state().snapshot
  assert(initial && bk.state().phase === '已验证恢复')
  await action('send', {
    answers: [
      { id: book[0].question.id, text: 'B', images, version: draft.version },
      { id: book[1].question.id, text: '6' },
    ],
  })
  d.edit({ op: 'fork', revision: d.rev(), course, checkpoint: cp, label: '旧题盲练' })
  const child = c().branch
  d.edit({ op: 'switch', revision: d.rev(), course, target: branch })
  const original = graph(d, c())
  await bk.run()
  const latest = bk.state().snapshot
  assert(latest && latest !== initial && bk.state().phase === '已验证恢复')
  const snapshots = await bk.snapshots()
  assert.equal(snapshots.length, 2)
  for (const snapshot of [initial, latest]) {
    const result = await bk.run('restore', snapshot)
    assert('dest' in result && result.dest)
    const reportBeforeOpening = await verifyRestore(result.dest)
    const restored = new Lab({ home: result.dest, port: 0, test: true, workers: false })
    try {
      const record = restored.course(course)
      const flow = graph(restored, record)
      const grade = report(flow.nodes)
      assert.equal(reportBeforeOpening.files, 1)
      assert.equal(hash(photo(restored, record, session, picture).bytes), picture)
      assert.equal(restored.kv('lesson-allow:' + branch + ':' + session, null), null)
      assert.equal(grade.earned, snapshot === initial ? 0 : 7)
      for (const id of images) assert.equal(hash(photo(restored, record, session, id).bytes), id)
      if (snapshot === initial)
        assert.deepEqual(
          pageList(
            JSON.parse(restored.get('SELECT body FROM lesson_drafts WHERE branch=?', record.branch)!.body),
          ),
          images,
        )
      else assert.deepEqual(pageList(flow.nodes.find((n) => n.kind === 'answer')), images)
      if (snapshot === latest) {
        const recordNode = flow.nodes.find((n) => n.workspace?.files.length)
        assert(recordNode?.workspace?.files[0])
        const file = recordNode.workspace.files[0]
        const doc = visibleDoc(restored, record, file.id)
        assert.equal(hash(doc.body), file.sha256)
        writeMirror(restored, recordNode.workspace.job)
        assert.equal(
          hash(
            fs.readFileSync(
              restored.where(
                'workspaces',
                recordNode.workspace.ref,
                recordNode.workspace.job,
                'outputs',
                file.name,
              ),
            ),
          ),
          file.sha256,
        )
        assert.equal(reportBeforeOpening.counts.work_docs, 1)
        assert(!restored.get("SELECT 1 FROM kv WHERE k LIKE 'tool-grant:%' OR k='research-roots'"))
        assert(record.slots.some((s) => record.tasks.find((t) => t.id === s.task)?.title === '次日复测'))
        assert.deepEqual(flow, original)
        assert.equal(record.branches.length, 2)
        restored.edit({ op: 'switch', course, revision: restored.rev(), target: child })
        const past = graph(restored, restored.course(course))
        assert.throws(() => visibleDoc(restored, restored.course(course), file.id), /当前学习路线/)
        assert.equal(report(past.nodes).graded, 0)
        assert(!past.nodes.some((n) => n.kind === 'grade'))
        assert.equal(restored.get('SELECT count(*) n FROM lesson_drafts WHERE branch=?', child)?.n, 1)
      }
      console.log(snapshot === initial ? 'INITIAL' : 'INCREMENTAL', {
        counts: reportBeforeOpening.counts,
        score: grade.earned,
        edges: flow.edges.length,
      })
    } finally {
      restored.close()
    }
  }
  console.log(
    'PASS: recovered two independently verified encrypted snapshots, original hash, ordered multi-page photo bytes, draft, branching, graph, grades and cleared authorizations.',
    key,
  )
} finally {
  await app.close()
}
