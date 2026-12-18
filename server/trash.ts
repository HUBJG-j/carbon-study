import fs from 'node:fs'
import path from 'node:path'
import { Lab, check, uid, hash, type Row } from './core.ts'

const uuid = /^[a-f0-9-]{36}$/
const digest = /^[a-f0-9]{64}$/
// The database is authoritative. Cleanup may only target content-addressed and
// generated files for this exact course. Never walk a user directory or a backup.
function unlinkGenerated(d: Lab, relative: string, sha?: string) {
  const file = path.resolve(d.cfg.home, relative)
  if (!fs.existsSync(file)) return true
  try {
    const rel = path.relative(d.cfg.home, file)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false
    let entry = d.cfg.home
    for (const part of rel.split(path.sep)) {
      entry = path.join(entry, part)
      if (fs.lstatSync(entry).isSymbolicLink()) return false
    }
    const final = fs.lstatSync(file)
    if (!final.isFile() || final.nlink !== 1) return false
    if (
      relative.startsWith('workspaces/') &&
      (!sha || final.size > 2000000 || hash(fs.readFileSync(file)) !== sha)
    )
      return false
    fs.unlinkSync(file)
    return true
  } catch {
    return false
  }
}
export function purgeCourse(d: Lab, a: Row) {
  const files = new Set<string>()
  const checked = new Map<string, string>()
  d.tx(() => {
    d.assertRev(a.revision)
    const c = d.course(a.course, true)
    check(
      uuid.test(c.id) && d.get('SELECT archived FROM courses WHERE id=?', c.id)?.archived === 2,
      '只能彻底删除回收站中的课程',
      409,
    )
    check(
      a.confirm === true && a.title === c.title && a.acknowledge === 'purge',
      '请完整输入课程名称并确认无法撤销',
    )
    check(
      d.timer()?.course !== c.id &&
        !d.get("SELECT 1 FROM jobs WHERE course=? AND status IN ('running','submitting')", c.id),
      '课程计时或教学还未结束',
      409,
    )
    check(
      !d.get("SELECT 1 FROM versions WHERE course=? AND status='processing'", c.id),
      '正在解析本课资料，请稍后再试',
      409,
    )
    const versions = d.all('SELECT id,hash FROM versions WHERE course=?', c.id)
    const images = new Set<string>()
    const collect = (body: string) => {
      const n = JSON.parse(body)
      if (typeof n.image === 'string' && digest.test(n.image)) images.add(n.image)
      for (const id of n.images || []) if (typeof id === 'string' && digest.test(id)) images.add(id)
    }
    for (const table of ['lesson_events', 'lesson_draft_history', 'memory'])
      for (const row of d.all('SELECT body FROM ' + table + ' WHERE course=?', c.id)) collect(row.body)
    for (const b of c.branches) {
      check(uuid.test(b.id), '无效的路线标识')
      d.run('DELETE FROM lesson_drafts WHERE branch=?', b.id)
      for (const k of d.all('SELECT k FROM kv WHERE k LIKE ?', 'lesson-photo:' + b.id + ':%')) {
        const sha = k.k.split(':').at(-1)
        if (digest.test(sha)) images.add(sha)
      }
      for (const prefix of ['lesson-photo:', 'position:', 'lesson-allow:', 'tool-grant:', 'tool-audit:'])
        d.run('DELETE FROM kv WHERE k LIKE ?', prefix + b.id + ':%')
    }
    for (const v of versions) {
      check(uuid.test(v.id) && digest.test(v.hash), '资料标识异常，未执行删除')
      for (const prefix of [
        'web:',
        'engine:',
        'cursor:',
        'vocab:',
        'parsed:',
        'units:',
        'corrected:',
        'restoredFrom:',
      ])
        d.run('DELETE FROM kv WHERE k=?', prefix + v.id)
      d.run('DELETE FROM kv WHERE k LIKE ?', 'hint:' + v.id + ':%')
      for (const ext of ['json', 'md']) files.add('extracted/' + v.id + '.' + ext)
      files.add('transcripts/' + v.id + '.vtt')
    }
    d.run(
      "DELETE FROM kv WHERE k IN (SELECT 'citations:'||id FROM memory WHERE course=?) OR k IN (SELECT 'assist-resources:'||id FROM memory WHERE course=?)",
      c.id,
      c.id,
    )
    for (const j of d.all('SELECT id FROM jobs WHERE course=?', c.id)) {
      const w = d.kv<Row>('turn:' + j.id, {}).workspace
      if (!w?.allowed?.files || !uuid.test(j.id) || typeof w.ref !== 'string') continue
      const [cid, bid, session, lane, ...extra] = w.ref.split('/')
      check(
        cid === c.id &&
          uuid.test(bid) &&
          (session === 'assist' || uuid.test(session)) &&
          (lane === 'main' || uuid.test(lane)) &&
          !extra.length,
        '工作区引用错误',
      )
      const prefix = 'workspaces/' + w.ref + '/' + j.id + '/'
      for (const t of ['INDEX.json', 'sources.json']) {
        files.add(prefix + t)
        const expected = d.kv<Row>('mirror-hash:' + j.id, {})[t]
        if (expected) checked.set(prefix + t, expected)
      }
      d.run('DELETE FROM kv WHERE k=?', 'mirror-hash:' + j.id)
      for (const doc of d.all('SELECT name,sha FROM work_docs WHERE course=? AND job=?', c.id, j.id))
        if (!/[\\/:]/.test(doc.name) && /\.(md|txt|json|csv|tex)$/i.test(doc.name)) {
          files.add(prefix + 'outputs/' + doc.name)
          checked.set(prefix + 'outputs/' + doc.name, doc.sha)
        }
    }
    for (const prefix of ['turn:', 'detached-turn:', 'tool-record:'])
      d.run('DELETE FROM kv WHERE k IN (SELECT ?||id FROM jobs WHERE course=?)', prefix, c.id)
    d.run('DELETE FROM parts WHERE version IN (SELECT id FROM versions WHERE course=?)', c.id)
    d.run('DELETE FROM invocations WHERE client IN (SELECT id FROM grants WHERE course=?)', c.id)
    d.run('DELETE FROM lesson_turns WHERE id IN (SELECT id FROM jobs WHERE course=?)', c.id)
    for (const table of [
      'grants',
      'changesets',
      'lesson_draft_history',
      'lesson_events',
      'work_docs',
      'memory',
      'jobs',
      'versions',
      'checkpoints',
      'branches',
    ])
      d.run('DELETE FROM ' + table + ' WHERE course=?', c.id)
    d.run('DELETE FROM courses WHERE id=?', c.id)
    d.run('DELETE FROM kv WHERE k=?', 'deleted:' + c.id)
    for (const sha of images) {
      if (d.get("SELECT 1 FROM kv WHERE k LIKE 'lesson-photo:%' AND k LIKE ? LIMIT 1", '%:' + sha)) continue
      if (
        ['lesson_events', 'lesson_drafts', 'lesson_draft_history', 'memory'].some((table) =>
          d.get(
            'SELECT 1 FROM ' +
              table +
              " t WHERE json_extract(t.body,'$.image')=? OR EXISTS(SELECT 1 FROM json_each(t.body,'$.images') WHERE value=?) LIMIT 1",
            sha,
            sha,
          ),
        )
      )
        continue
      d.run('DELETE FROM lesson_media WHERE hash=?', sha)
    }
    const previews = versions.length ? fs.readdirSync(d.where('previews')) : []
    for (const { hash } of versions) {
      if (d.get('SELECT 1 FROM versions WHERE hash=?', hash)) continue
      files.add('originals/' + hash.slice(0, 2) + '/' + hash)
      for (const preview of previews)
        if (preview.startsWith(hash + '-') && /^[a-f0-9]{64}-[0-9]+\.png$/.test(preview))
          files.add('previews/' + preview)
    }
    d.set('accessVersion', uid())
    d.cache.clear()
    d.bump(true)
  })
  // Synchronous and non-recursive: no other import can take ownership of a hash
  // between this commit and unlink. A locked file is reported, never force-deleted.
  const retained = [...files].filter((f) => !unlinkGenerated(d, f, checked.get(f)))
  return { purged: true, retained: retained.length }
}
