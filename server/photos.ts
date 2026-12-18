import path from 'node:path'
import { spawn } from 'node:child_process'
import { Lab, base, check, defaultPython, hash, txt, Problem, type Row } from './core.ts'
import { events, courseGuard } from './flow.ts'
import type { Course } from '../shared.ts'
import { maxPages, pageList } from '../lesson.ts'

function decode(d: Lab, data: string, ocr: boolean) {
  return new Promise<{ data: string; text: string }>((resolve, reject) => {
    const p = spawn(
      d.cfg.python || defaultPython,
      ['-B', '-u', path.join(base, 'scripts', 'parse.py'), 'lesson-photo'],
      {
        stdio: 'pipe',
        windowsHide: true,
        timeout: 60000,
        env: { ...process.env, PYTHONUTF8: '1', HF_HUB_OFFLINE: '1' },
      },
    )
    let out = ''
    const fail = () => reject(new Problem('图片处理失败，请缩小选区、确认是有效图片或检查本机识别服务'))
    p.stdin.on('error', () => {})
    p.stderr.resume()
    p.stdout.setEncoding('utf8').on('data', (s) => {
      out += s
      if (out.length > 9_000_000) p.kill()
    })
    p.on('error', fail)
    p.on('close', (code) => {
      if (code !== 0) return fail()
      try {
        const result = JSON.parse(out.split('\n')[0])
        if (typeof result.data !== 'string' || typeof result.text !== 'string') return fail()
        resolve(result)
      } catch {
        fail()
      }
    })
    p.stdin.end(JSON.stringify({ data, ocr }) + '\n')
  })
}
const key = (branch: string, session: string, digest: string) =>
  'lesson-photo:' + branch + ':' + session + ':' + digest
export function photo(d: Lab, c: Course, session: string, digest: string) {
  check(/^[a-f0-9]{64}$/.test(digest), '课堂图片编号无效')
  const pending = d.kv<{ text: string; ocr: boolean } | null>(key(c.branch, session, digest), null)
  const visible = pending || session === 'assist' ? [] : events(d, c).filter((n) => n.session === session)
  check(
    pending ||
      (session === 'assist' && d.memories(c).some((m) => m.role === 'user' && m.images?.includes(digest))) ||
      visible.some((n) => pageList(n).includes(digest)) ||
      d.get(
        "WITH RECURSIVE allowed(version) AS (SELECT json_extract(body,'$.version') FROM lesson_drafts WHERE branch=? AND session=? UNION SELECT value FROM json_each(?) UNION SELECT h.prev FROM lesson_draft_history h JOIN allowed a ON h.version=a.version WHERE h.prev IS NOT NULL AND h.course=?) SELECT 1 FROM lesson_draft_history h JOIN allowed a ON a.version=h.version WHERE h.course=? AND h.session=? AND (json_extract(h.body,'$.image')=? OR EXISTS (SELECT 1 FROM json_each(h.body,'$.images') WHERE value=?)) LIMIT 1",
        c.branch,
        session,
        JSON.stringify(visible.flatMap((n) => (n.draftVersion ? [n.draftVersion] : []))),
        c.id,
        c.id,
        session,
        digest,
        digest,
      ),
    '本路线没有这张课堂图片',
    404,
  )
  const img = d.get('SELECT data FROM lesson_media WHERE hash=?', digest)
  check(img, '找不到这张课堂图片', 404)
  check(hash(img.data) === digest, '课堂图片校验失败，未读取')
  return { bytes: Buffer.from(img.data), text: pending?.text || '', ocr: pending?.ocr || false }
}
export async function uploadPhoto(d: Lab, a: Row) {
  const c = courseGuard(d, a),
    session = txt(a.session, 64, true)
  check(
    session === 'assist' || events(d, c).some((n) => n.id === session && n.kind === 'open'),
    '课堂不存在',
    404,
  )
  const data = txt(a.data, 7100000, true)
  check(data.startsWith('data:image/png;base64,'), '请提交课堂裁剪后的 PNG')
  const clean = await decode(d, data.slice(22), a.ocr === true)
  const bytes = Buffer.from(clean.data, 'base64'),
    digest = hash(bytes)
  check(bytes.length <= 5 * 1024 * 1024, '图片超过 5 MB，请缩小选区')
  d.tx(() => {
    courseGuard(d, a)
    d.run('INSERT OR IGNORE INTO lesson_media VALUES(?,?)', digest, bytes)
    d.set(key(c.branch, session, digest), { text: clean.text, ocr: a.ocr === true })
    d.contentChanged()
  })
  return { image: digest, text: clean.text }
}
export function pageIds(input: Row) {
  const value = input.images ?? (input.image ? [input.image] : [])
  check(
    Array.isArray(value) &&
      value.length <= maxPages &&
      value.every((v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)),
    '每次最多提交 12 张有效图片',
  )
  check(!input.image || input.image === value[0], '首页和照片顺序不一致，请重新预览')
  return value as string[]
}
export function checkPages(d: Lab, c: Course, session: string, images: string[]) {
  check(images.length <= maxPages, '本次合计最多 12 张，请减少附图后再提交')
  let total = 0
  for (const id of images) {
    total += photo(d, c, session, id).bytes.length
    check(total <= 40 * 1024 * 1024, '总图片不能超过 40 MB，请裁剪过大的照片')
  }
}
export async function readPhoto(d: Lab, c: Course, session: string, digest: string) {
  const data = photo(d, c, session, digest)
  if (data.ocr) return data.text
  const { text } = await decode(d, data.bytes.toString('base64'), true)
  courseGuard(d, { course: c.id, branch: c.branch })
  d.set(key(c.branch, session, digest), { text, ocr: true })
  return text
}
export function confirmPhotoText(d: Lab, a: Row) {
  const c = courseGuard(d, a),
    session = txt(a.session, 64, true),
    digest = txt(a.image, 64, true)
  const original = photo(d, c, session, digest)
  const text = txt(a.text, 12000, true)
  check(original.ocr && a.confirm === true, '请确认本机识别结果后再继续')
  const name = key(c.branch, session, digest)
  const previous = d.kv<Row>(name, {})
  d.set(name, { text, ocr: true, machine: previous.machine ?? original.text, reviewed: true })
  d.contentChanged()
  return { ok: true }
}
