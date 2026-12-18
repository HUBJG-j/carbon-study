import fs from 'node:fs'
import path from 'node:path'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { deflateRawSync, inflateRawSync } from 'node:zlib'
import {
  colors,
  dayKey,
  validDay,
  layers,
  plan,
  validateSlots,
  elapsedSeconds,
  type StudyTimer,
  type Position,
} from '../shared.ts'
import type {
  Course,
  State,
  Memory,
  Layer,
  Schedule,
  Slot,
  Task,
  Version,
  Checkpoint,
  Branch,
} from '../shared.ts'

export const uid = () => randomUUID()
export const now = () => new Date().toISOString()
export const hash = (s: string | Uint8Array) => createHash('sha256').update(s).digest('hex')
export const randomKey = () => randomBytes(32).toString('base64url')
export const base = path.resolve(import.meta.dirname, '..')
export const runtime = path.join(base, '.runtime')
export const defaultPython = path.join(
  base,
  '.venv',
  process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python',
)
export type Config = {
  home: string
  backup?: string
  port: number
  mesh?: string
  python?: string
  restic?: string
  models?: string
  tailURL?: string
  tailscale?: string
  test?: boolean
  workers?: boolean
  local?: string
  noEvents?: boolean
}
export function config(): Config {
  const file = process.env.CML_CONFIG || path.join(runtime, 'config.json')
  const c = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : {}
  const home = process.env.CML_HOME || c.home
  if (!home || !path.isAbsolute(home)) throw Error('先运行安装脚本指定主库，程序不会回退到其他目录。')
  return {
    ...c,
    port: Number(process.env.CML_PORT || c.port || 4178),
    home,
    backup: process.env.CML_BACKUP || c.backup,
  }
}
export class Problem extends Error {
  statusCode: number
  constructor(s: string, status = 400) {
    super(s)
    this.statusCode = status
  }
}
export function check(v: unknown, msg: string, code = 400): asserts v {
  if (!v) throw new Problem(msg, code)
}
export type Row = Record<string, any>
export function txt(v: unknown, max = 160, required = false): string {
  check(v == null || typeof v === 'string', '需要文本')
  const s = String(v ?? '').trim()
  check(!required || s, '请填写必填项')
  check(s.length <= max, '文本过长，最多 ' + max + ' 个字符')
  return s
}
export function int(v: any, min: number, max: number) {
  check(Number.isSafeInteger(v) && v >= min && v <= max, '请输入 ' + min + ' 到 ' + max + ' 的整数')
  return v as number
}
const date = (d: any) => {
  const s = txt(d, 10)
  check(!s || validDay(s), '日期无效')
  return s
}
export function link(v: any) {
  const s = txt(v, 4096)
  if (s) {
    let u: URL
    try {
      u = new URL(s)
    } catch {
      throw new Problem('请填写完整网址')
    }
    check(['https:', 'http:'].includes(u.protocol) && !u.username && !u.password, '仅支持 HTTP(S) 网页地址')
  }
  return s
}
const color = (v: any) => {
  check(colors.includes(v), '请选择课程色')
  return String(v)
}
const schedule = (v: Row): Schedule => {
  check(
    v && typeof v.exceptions === 'object' && v.exceptions && !Array.isArray(v.exceptions),
    '请填写每日预算',
  )
  const exceptions: Record<string, number> = {}
  for (const [k, n] of Object.entries(v.exceptions)) {
    check(validDay(k), '特殊日期无效')
    exceptions[k] = int(n, 0, 1440)
  }
  return { weekday: int(v.weekday, 0, 1440), weekend: int(v.weekend, 0, 1440), exceptions }
}
export const folders = [
  'database',
  'originals',
  'extracted',
  'transcripts',
  'memory',
  'checkpoints',
  'indexes',
  'previews',
  'incoming',
  'workspaces',
  'workspaces/shared',
]
export const dbName = 'carbon.sqlite'

const ddl = [
  'CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS courses(id TEXT PRIMARY KEY, branch TEXT NOT NULL, created TEXT NOT NULL, archived INTEGER DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS branches(id TEXT PRIMARY KEY,course TEXT NOT NULL,label TEXT NOT NULL,head TEXT,fork TEXT)',
  'CREATE TABLE IF NOT EXISTS checkpoints(id TEXT PRIMARY KEY, course TEXT NOT NULL, branch TEXT NOT NULL, parent TEXT, label TEXT NOT NULL, at TEXT NOT NULL, manual INTEGER, body BLOB NOT NULL)',
  'CREATE INDEX IF NOT EXISTS cp_course ON checkpoints(course,at)',
  'CREATE TABLE IF NOT EXISTS memory(id TEXT PRIMARY KEY,course TEXT NOT NULL,body TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS lesson_events(id TEXT PRIMARY KEY, course TEXT NOT NULL, prev TEXT, body TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS lesson_turns(id TEXT PRIMARY KEY, session TEXT NOT NULL, thread TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS lesson_lane ON lesson_turns(session,thread)',
  'CREATE TABLE IF NOT EXISTS lesson_media(hash TEXT PRIMARY KEY, data BLOB NOT NULL)',
  'CREATE TABLE IF NOT EXISTS work_docs(id TEXT PRIMARY KEY,job TEXT NOT NULL,course TEXT NOT NULL,branch TEXT NOT NULL,session TEXT NOT NULL,thread TEXT NOT NULL,name TEXT NOT NULL,sha TEXT NOT NULL,body TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(job,name))',
  'CREATE INDEX IF NOT EXISTS docs_course ON work_docs(course,job)',
  'CREATE TABLE IF NOT EXISTS lesson_drafts(branch TEXT,session TEXT,key TEXT,body TEXT NOT NULL,PRIMARY KEY(branch,session,key))',
  'CREATE TABLE IF NOT EXISTS lesson_draft_history(version TEXT PRIMARY KEY,course TEXT NOT NULL,session TEXT NOT NULL,prev TEXT,body TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY, course TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, hash TEXT NOT NULL, kind TEXT NOT NULL, at TEXT NOT NULL, status TEXT NOT NULL, message TEXT NOT NULL, progress INTEGER DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS ver_hash ON versions(hash)',
  'CREATE TABLE IF NOT EXISTS parts(id INTEGER PRIMARY KEY, version TEXT NOT NULL, ord INTEGER NOT NULL, loc TEXT NOT NULL, body TEXT NOT NULL, start REAL, end REAL, vector BLOB, UNIQUE(version,ord))',
  "CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(body,content='parts',content_rowid='id',tokenize='trigram')",
  'CREATE TRIGGER IF NOT EXISTS part_add AFTER INSERT ON parts BEGIN INSERT INTO search_index(rowid,body) VALUES(new.id,new.body); END',
  "CREATE TRIGGER IF NOT EXISTS part_drop AFTER DELETE ON parts BEGIN INSERT INTO search_index(search_index,rowid,body) VALUES('delete',old.id,old.body); END",
  'CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,course TEXT NOT NULL,branch TEXT NOT NULL,task TEXT NOT NULL,agent TEXT NOT NULL, status TEXT NOT NULL, started TEXT NOT NULL, detail TEXT NOT NULL, jobId TEXT, native TEXT, parentJobId TEXT, question TEXT, reply TEXT, newThread INTEGER DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS grants(digest TEXT PRIMARY KEY,id TEXT NOT NULL,label TEXT NOT NULL,course TEXT,branch TEXT,scope TEXT,expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS changesets(id TEXT PRIMARY KEY,course TEXT,branch TEXT,kind TEXT,body TEXT,at TEXT,head TEXT)',
  'CREATE TABLE IF NOT EXISTS invocations(client TEXT, request TEXT, body TEXT, answer TEXT, PRIMARY KEY(client,request))',
].join(';\n')

export class Lab {
  db: DatabaseSync
  cfg: Config
  cache = new Map<string, State>()
  private legacyOwners = new Map<string, Set<string>>()
  onCommit?: (important: boolean) => void
  constructor(cfg: Config) {
    this.cfg = cfg
    check(path.isAbsolute(cfg.home), '主库必须使用绝对路径')
    check(fs.existsSync(path.parse(cfg.home).root), '主库盘未连接，未创建其他主库')
    for (const dir of folders) fs.mkdirSync(this.where(dir), { recursive: true })
    const note = this.where('【主库说明-请勿删除】.txt')
    if (!fs.existsSync(note))
      fs.writeFileSync(
        note,
        '碳基小模型训练台 · CML | 正式主库，日常使用，请勿删除。\r\n数据库保存学习历史与存档，originals 是去重后的原件，请从训练台管理。禁止将此目录提交至代码仓库。恢复时先在独立目录核验。',
      )
    this.db = new DatabaseSync(this.where('database', dbName))
    this.db.exec(
      'PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;' +
        ddl,
    )
    this.run("UPDATE versions SET status='queued' WHERE status='processing'")
    this.run(
      "UPDATE jobs SET status='review',detail='上次提交未收到任务编号，请核对原端，未重发' WHERE status='submitting' AND jobId IS NULL",
    )
    this.run("UPDATE jobs SET status='running' WHERE status='submitting' AND jobId IS NOT NULL")
    this.run('DELETE FROM grants WHERE expires<?', Date.now())
  }
  where(...p: string[]) {
    return path.join(this.cfg.home, ...p)
  }
  get<T = Row>(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).get(...args) as T | undefined
  }
  all<T = Row>(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).all(...args) as T[]
  }
  run(sql: string, ...args: SQLInputValue[]) {
    return this.db.prepare(sql).run(...args)
  }
  kv<T>(k: string, fallback: T) {
    const r = this.get('SELECT v FROM kv WHERE k=?', k)
    return r ? (JSON.parse(r.v) as T) : fallback
  }
  set(k: string, value: unknown) {
    this.run('INSERT OR REPLACE INTO kv(k,v) VALUES(?,?)', k, JSON.stringify(value))
  }
  tx<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      this.cache.clear()
      throw e
    }
  }
  rev() {
    return this.kv('revision', 0)
  }
  assertRev(revision: any) {
    check(revision === this.rev(), '其他页面已更新，已保留你的输入，请刷新后核对再提交', 409)
  }
  bump(important = false) {
    this.set('revision', this.rev() + 1)
    this.set('dirtyAt', now())
    if (important) this.set('urgent', true)
    this.onCommit?.(important)
  }
  contentChanged() {
    // Derived content and reading position get backed up without invalidating an open task editor.
    this.set('contentRevision', this.kv('contentRevision', 0) + 1)
  }
  budget() {
    return this.kv<Schedule>('schedule', { weekday: 120, weekend: 240, exceptions: {} })
  }
  body(cp: string, course: string): State {
    const key = course + ':' + cp
    const cached = this.cache.get(key)
    if (cached) return structuredClone(cached)
    const row = this.get('SELECT body FROM checkpoints WHERE id=? AND course=?', cp, course)
    check(row, '未找到该课程的存档', 404)
    // Defaults must come from the selected checkpoint, never the route we are leaving.
    const value: State = {
      lessonTail: null,
      lessonDrafts: [],
      pinned: [],
      bookmarks: [],
      positions: {},
      ...JSON.parse(inflateRawSync(row.body).toString('utf-8')),
    }
    if (value.tasks.some((t) => !t.scheduling && !t.date && t.done < t.minutes)) {
      // Derive old AI origins from an immutable before/after pair. This is a view
      // upgrade: never rewrite the user's checkpoints or move a manually created task.
      const open = new Set(
        value.tasks
          .filter(
            (t) =>
              !t.scheduling && !t.date && t.done < t.minutes && !value.slots.some((s) => s.task === t.id),
          )
          .map((t) => t.id),
      )
      if (open.size) {
        const ancestry = this.all(
          'WITH RECURSIVE links(id,parent,label) AS (SELECT id,parent,label FROM checkpoints WHERE id=? AND course=? UNION ALL SELECT p.id,p.parent,p.label FROM checkpoints p JOIN links l ON l.parent=p.id WHERE p.course=?) SELECT id,parent,label FROM links WHERE label IN (?,?,?,?)',
          cp,
          course,
          course,
          '主讲 · 批改与下一步',
          '主讲 · 讲解与出题',
          '主讲 · 本轮已存档',
          '采用教学建议',
        )
        for (const pair of ancestry) {
          let introduced = this.legacyOwners.get(pair.id)
          if (!introduced) {
            const rows = this.get(
              'SELECT p.body AS newer,o.body AS older FROM checkpoints p JOIN checkpoints o ON p.parent=o.id AND p.course=o.course WHERE p.id=? AND p.course=?',
              pair.id,
              course,
            )
            if (!rows) continue
            const newer = JSON.parse(inflateRawSync(rows.newer).toString('utf8')) as State,
              older = JSON.parse(inflateRawSync(rows.older).toString('utf8')) as State
            const old = new Set(older.tasks.map((v) => v.id))
            const createdByAI =
              pair.label === '采用教学建议' || (newer.lessonTail && newer.lessonTail !== older.lessonTail)
            introduced = new Set(
              createdByAI ? newer.tasks.filter((v) => !old.has(v.id) && !v.scheduling).map((v) => v.id) : [],
            )
            if (this.legacyOwners.size > 2400) this.legacyOwners.clear()
            this.legacyOwners.set(pair.id, introduced)
          }
          for (const t of value.tasks)
            if (open.has(t.id) && introduced.has(t.id)) {
              t.scheduling = 'backlog'
              t.assignedBy = 'teacher'
              t.scheduleNote =
                pair.label === '采用教学建议'
                  ? '旧版助手建议，尚未指定训练日'
                  : '旧版课堂创建，尚未指定训练日'
              open.delete(t.id)
            }
          if (!open.size) break
        }
      }
    }
    if (this.cache.size > 30) this.cache.clear()
    this.cache.set(key, value)
    return structuredClone(value)
  }
  course(id: string, includeTrash = false): Course {
    const c = this.get('SELECT * FROM courses WHERE id=?', txt(id, 64, true))
    check(c && (includeTrash || c.archived !== 2), '课程不存在或已移到回收站', 404)
    const branches = this.all<Branch>(
      'SELECT id,label,head,fork FROM branches WHERE course=? ORDER BY rowid',
      id,
    )
    const active = branches.find((b) => b.id === c.branch)!
    return { ...this.body(active.head, id), id, branch: c.branch, head: active.head, branches }
  }
  courses() {
    return this.all('SELECT id FROM courses WHERE archived=0 ORDER BY rowid').map(({ id }) => this.course(id))
  }
  save(c: Course, label: string, manual = false) {
    const id = uid()
    if (c.lessonTail)
      c.lessonDrafts = this.all(
        "SELECT json_extract(body,'$.version') AS version FROM lesson_drafts WHERE branch=? ORDER BY rowid",
        c.branch,
      ).map((x) => x.version)
    c.positions = this.positions(c)
    const { branch, head, branches, id: cid, ...state } = c
    const encoded = deflateRawSync(Buffer.from(JSON.stringify(state)))
    this.run(
      'INSERT INTO checkpoints(id,course,branch,parent,label,at,manual,body) VALUES(?,?,?,?,?,?,?,?)',
      id,
      cid,
      branch,
      head || null,
      txt(label, 260, true),
      now(),
      manual ? 1 : 0,
      encoded,
    )
    this.run('UPDATE branches SET head=? WHERE id=? AND course=?', id, branch, cid)
    c.head = id
    this.bump(manual)
    return id
  }
  checkpoints(course: string) {
    return this.all<Checkpoint>(
      'SELECT id,branch,parent,label,at,manual FROM checkpoints WHERE course=? ORDER BY rowid DESC',
      course,
    )
  }
  version(id: string) {
    const v = this.get<Version>(
      'SELECT v.id,v.name,v.size,v.kind,v.hash,v.at,v.status,v.progress,v.message,(SELECT count(*) FROM parts p WHERE p.version=v.id) AS parts,(SELECT count(*) FROM parts p WHERE p.version=v.id AND vector IS NOT NULL) AS embedded FROM versions v WHERE v.id=?',
      id,
    )
    check(v, '找不到该资料版本', 404)
    return v
  }
  versions(courses: Course[]) {
    const items = new Set(courses.flatMap((c) => c.materials.flatMap((m) => m.versions)))
    return Object.fromEntries([...items].map((id) => [id, this.version(id)]))
  }
  resolve(c: Course, id: string) {
    const file = c.materials.find((m) => m.versions.includes(id))
    check(file, '当前分支没有该资料', 404)
    return file
  }
  positions(c: Course) {
    const current: Record<string, Position> = {}
    const ids = new Set(c.materials.flatMap((m) => m.versions))
    for (const [v, p] of Object.entries(c.positions || {})) if (ids.has(v)) current[v] = p
    const prefix = 'position:' + c.branch + ':'
    for (const row of this.all('SELECT k,v FROM kv WHERE k LIKE ?', prefix + '%')) {
      const version = row.k.slice(prefix.length)
      if (ids.has(version)) current[version] = JSON.parse(row.v)
    }
    for (const [id, p] of Object.entries(current)) {
      if (p.task && !c.tasks.some((t) => t.id === p.task)) current[id] = { ...p, task: '' }
    }
    return current
  }
  position(c: Course, id: string) {
    return this.kv<Position | null>('position:' + c.branch + ':' + id, c.positions?.[id] || null)
  }
  recordPosition(c: Course, v: string, p: Row) {
    const m = this.resolve(c, v)
    const task = txt(p.task, 64) || m.task
    if (task) this.task(c, task)
    const cursor: Position = {
      ord: int(p.ord, 1, 50000000),
      page: int(p.page, 1, 20000),
      second: int(p.second, 0, 8640000),
      task,
    }
    const prev = this.position(c, v)
    if (
      prev &&
      prev.ord === cursor.ord &&
      prev.page === cursor.page &&
      prev.second === cursor.second &&
      prev.task === cursor.task
    )
      return prev
    const next = { ...cursor, at: now() }
    this.set('position:' + c.branch + ':' + v, next)
    this.contentChanged()
    return next
  }
  timer() {
    return this.kv<StudyTimer | null>('studyTimer', null)
  }
  updateTimer(c: Course, a: Row) {
    const current = this.timer()
    const stamp = Date.now()
    const task = this.task(c, a.task)
    if (a.op === 'timer.start') {
      check(!current, '已有一项学习计时，请先结束或取消它', 409)
      const t: StudyTimer = {
        id: uid(),
        course: c.id,
        branch: c.branch,
        task: task.id,
        since: stamp,
        elapsed: 0,
        updated: stamp,
      }
      this.set('studyTimer', t)
      this.bump()
      return { timer: t }
    }
    check(
      current &&
        current.id === a.timerId &&
        current.course === c.id &&
        current.branch === c.branch &&
        current.task === task.id,
      '计时已改变，请刷新查看',
      409,
    )
    if (a.op === 'timer.discard') {
      check(a.confirm === true, '请确认放弃这次计时')
      this.set('studyTimer', null)
      this.bump()
      return {}
    }
    if (a.op === 'timer.pause') {
      check(current.since !== null, '这次计时已暂停', 409)
      current.elapsed = Math.min(86400000, current.elapsed + Math.max(0, stamp - current.since))
      current.since = null
    } else if (a.op === 'timer.resume') {
      check(current.since === null, '这次计时已经开始', 409)
      current.since = stamp
    } else throw new Problem('不支持的计时操作')
    current.updated = stamp
    this.set('studyTimer', current)
    this.bump()
    return { timer: current }
  }
  memories(c: State) {
    if (!c.entries.length) return []
    return this.all(
      'SELECT m.body FROM json_each(?) j JOIN memory m ON j.value=m.id ORDER BY CAST(j.key AS INTEGER)',
      JSON.stringify(c.entries),
    ).map((x) => JSON.parse(x.body) as Memory)
  }
  remember(c: Course, args: Partial<Memory> & { text: string; layer: Layer }) {
    check(layers.includes(args.layer), '记忆层无效')
    const task = txt(args.task, 64)
    if (task) this.task(c, task)
    const source = args.source ?? []
    check(
      Array.isArray(source) &&
        source.length <= 60 &&
        source.every((s) => typeof s === 'string' && s.length <= 256),
      '引用格式有误',
    )
    if (args.supersedes) check(c.entries.includes(args.supersedes), '原记忆不在该分支')
    const m: Memory = {
      id: uid(),
      task,
      layer: args.layer,
      role: args.role || 'user',
      text: txt(args.text, 160000, true),
      at: now(),
      confirmed: args.confirmed === true,
      source,
      agent: args.agent,
      ...(args.images?.length ? { images: args.images } : {}),
      supersedes: args.supersedes,
    }
    this.run('INSERT INTO memory VALUES(?,?,?)', m.id, c.id, JSON.stringify(m))
    c.entries.push(m.id)
    return m
  }
  task(c: Course, id: string) {
    const t = c.tasks.find((t) => t.id === id)
    check(t, '任务不在该分支', 404)
    return t
  }
  addTask(c: Course, input: Row, old?: Task) {
    const minutes = int(input.minutes ?? old?.minutes ?? 30, 1, 60000)
    check(!old || old.done <= minutes, '预计用时不得少于已完成量')
    const task: Task = {
      ...(old?.scheduling
        ? { scheduling: old.scheduling, assignedBy: old.assignedBy, scheduleNote: old.scheduleNote }
        : {}),
      id: old?.id || uid(),
      title: txt(input.title ?? old?.title, 140, true),
      minutes,
      chapter: txt(input.chapter ?? old?.chapter, 80),
      date: date(input.date ?? old?.date),
      done: old?.done || 0,
      mastery: old?.mastery ?? 0,
      created: old?.created || dayKey(),
      note: txt(input.note ?? old?.note, 60000),
      link: link(input.link ?? old?.link),
    }
    if (old) {
      Object.assign(old, task)
      let rest = minutes - task.done
      const existing = c.slots.filter((s) => s.task === task.id)
      const fixed = existing.filter((s) => s.locked).reduce((sum, s) => sum + s.minutes, 0)
      check(fixed <= rest, '已锁定的安排超过新的剩余量，请先在训练计划解除对应锁定')
      rest -= fixed
      for (const s of existing.filter((s) => !s.locked).sort((a, b) => a.day.localeCompare(b.day))) {
        s.minutes = Math.min(s.minutes, rest)
        rest -= s.minutes
      }
      c.slots = c.slots.filter((s) => s.minutes > 0)
    } else c.tasks.push(task)
    return task
  }
  progress(c: Course, a: Row, lesson?: string) {
    const t = this.task(c, a.task)
    const credit = int(a.credit ?? 0, 0, t.minutes - t.done),
      minutes = int(a.minutes ?? credit, 0, 1440)
    const detail = txt(a.detail, 20000)
    check(credit || minutes || detail || a.mastery != null, '请填写本次学习内容')
    if (a.mastery != null) t.mastery = int(a.mastery, 0, 100)
    t.done += credit
    const from = this.timer()
    if (a.timerId) {
      check(
        from &&
          from.id === a.timerId &&
          from.task === t.id &&
          from.course === c.id &&
          from.branch === c.branch,
        '计时已结束或切换，请勿重复记录',
        409,
      )
      this.set('studyTimer', null)
    }
    c.logs.push({
      lesson,
      id: uid(),
      task: t.id,
      day: dayKey(),
      at: now(),
      minutes,
      credit,
      detail,
      mastery: t.mastery,
      ...(lesson ? { adjustment: { before: t.done - credit, after: t.done, by: 'teacher' as const } } : {}),
      elapsedSeconds: a.timerId && from ? elapsedSeconds(from) : undefined,
    })
    let left = credit
    c.slots.sort((x, y) => x.day.localeCompare(y.day))
    for (const slot of c.slots.filter((s) => s.task === t.id && (!lesson || !s.locked))) {
      const take = Math.min(slot.minutes, left)
      slot.minutes -= take
      left -= take
    }
    c.slots = c.slots.filter((s) => s.minutes > 0)
    if (detail && !lesson)
      this.remember(c, {
        layer: '过程',
        task: t.id,
        text: detail,
        confirmed: true,
        source: ['log:' + c.logs.at(-1)!.id],
      })
    return t
  }
  createCourse(input: Row) {
    const id = uid(),
      branch = uid()
    const c: Course = {
      id,
      title: txt(input.title, 60, true),
      exam: date(input.exam),
      color: color(input.color || colors[0]),
      branch,
      head: '',
      branches: [],
      tasks: [],
      entries: [],
      logs: [],
      materials: [],
      slots: [],
      pinned: [],
      bookmarks: [],
      positions: {},
    }
    this.run('INSERT INTO courses(id,branch,created) VALUES(?,?,?)', id, branch, now())
    this.run('INSERT INTO branches(id,course,label) VALUES(?,?,?)', branch, id, '主线')
    if (input.tasks) {
      check(Array.isArray(input.tasks) && input.tasks.length <= 500, '一次最多导入 500 项')
      for (const t of input.tasks) this.addTask(c, t)
    }
    this.save(c, '建立课程', true)
    return { id, branch, head: c.head }
  }
  edit(a: Row): { id?: string; head?: string; branch?: string; timer?: StudyTimer } {
    return this.tx(() => {
      this.assertRev(a.revision)
      const op = txt(a.op, 40, true)
      if (op === 'course.create') return this.createCourse(a)
      if (op === 'schedule') {
        this.set('schedule', schedule(a.schedule))
        this.bump(true)
        return {}
      }
      if (op === 'plan.apply') {
        const courses = this.courses()
        check(Array.isArray(a.slots) && a.slots.length <= 50000, '请先生成计划')
        const slots: Slot[] = a.slots.map((s: Slot) => ({
          day: s.day,
          minutes: s.minutes,
          locked: s.locked,
          course: s.course,
          task: s.task,
        }))
        validateSlots(courses, this.budget(), dayKey(), slots)
        const locks = courses.flatMap((c) => c.slots.filter((s) => s.locked && s.day >= dayKey()))
        if (!a.confirmUnlock)
          check(
            locks.every((l) =>
              slots.some((s) => s.day === l.day && s.task === l.task && s.minutes === l.minutes && s.locked),
            ),
            '锁定安排发生变化，请确认',
          )
        for (const c of courses) {
          c.slots = slots.filter((s) => s.course === c.id)
          for (const t of c.tasks)
            if (t.scheduling) {
              const scheduled = c.slots.filter((s) => s.task === t.id)
              t.scheduling = scheduled.length ? 'calendar' : 'backlog'
              t.scheduleNote = ''
            }
          this.save(c, '应用复习计划', true)
        }
        return {}
      }
      const c = this.course(a.course, op === 'course.restore')
      if (a.branch) check(c.branch === a.branch, '学习分支已切换，请刷新', 409)
      if (op.startsWith('timer.')) return this.updateTimer(c, a)
      const timer = this.timer()
      if (
        timer?.course === c.id &&
        (['course.archive', 'course.delete', 'switch', 'fork'].includes(op) ||
          (op === 'task.remove' && a.task === timer.task))
      )
        throw new Problem('这门课有未结束的计时，请先保存或取消这次学习')
      let label = '',
        id = ''
      const scheduleNew = (added: Task[]) => {
        if (!a.assignDay) return
        const day = date(a.assignDay)
        const newSlots = added.map((t) => ({
          course: c.id,
          task: t.id,
          minutes: t.minutes,
          locked: true,
          day,
        }))
        const eligible = this.courses().map((row) => (row.id === c.id ? c : row))
        const assigned = eligible.flatMap((row) => row.slots.filter((s) => s.day === day))
        try {
          validateSlots(eligible, this.budget(), dayKey(), [...assigned, ...newSlots])
        } catch (e) {
          throw new Problem((e as Error).message + '。可取消「安排在当天」后先保存任务。')
        }
        c.slots.push(...newSlots)
      }
      switch (op) {
        case 'course.update':
          c.title = txt(a.title, 60, true)
          c.exam = date(a.exam)
          c.color = color(a.color)
          label = '修改课程'
          break
        case 'course.delete': {
          check(a.confirm === true, '请确认删除课程')
          check(
            !this.get("SELECT 1 FROM jobs WHERE course=? AND status IN ('running','submitting')", c.id),
            '仍有教学正在进行，请等本轮结束。',
            409,
          )
          const row = this.get('SELECT archived FROM courses WHERE id=?', c.id)!
          this.set('deleted:' + c.id, { at: now(), wasArchived: row.archived === 1 })
          this.run('UPDATE courses SET archived=2 WHERE id=?', c.id)
          this.run('DELETE FROM invocations WHERE client IN (SELECT id FROM grants WHERE course=?)', c.id)
          this.run('DELETE FROM grants WHERE course=?', c.id)
          this.run('DELETE FROM changesets WHERE course=?', c.id)
          for (const b of c.branches)
            this.run(
              'DELETE FROM kv WHERE k LIKE ? OR k LIKE ?',
              'lesson-allow:' + b.id + ':%',
              'tool-grant:' + b.id + ':%',
            )
          // Removing a course also ends other classrooms' live grants to it.
          // Restoration must not silently authorize use of its material again.
          for (const { k, v } of this.all(
            "SELECT k,v FROM kv WHERE k LIKE 'tool-grant:%' AND instr(v,?)>0",
            c.id,
          )) {
            const grant = JSON.parse(v)
            if (!grant.courses?.includes(c.id)) continue
            grant.courses = grant.courses.filter((id: string) => id !== c.id)
            if (grant.branches) delete grant.branches[c.id]
            this.set(k, grant)
          }
          this.set('accessVersion', uid())
          this.bump(true)
          return {}
        }
        case 'course.restore': {
          const prior = this.kv<Row | null>('deleted:' + c.id, null)
          check(
            a.confirm === true &&
              prior &&
              this.get('SELECT archived FROM courses WHERE id=?', c.id)?.archived === 2,
            '请在回收站确认恢复课程',
          )
          this.run('UPDATE courses SET archived=? WHERE id=?', prior.wasArchived ? 1 : 0, c.id)
          this.run('DELETE FROM kv WHERE k=?', 'deleted:' + c.id)
          this.bump(true)
          return {}
        }
        case 'course.archive':
        case 'course.unarchive': {
          check(a.confirm === true, '请先确认')
          this.run('UPDATE courses SET archived=? WHERE id=?', op.endsWith('.archive') ? 1 : 0, c.id)
          this.bump(true)
          return {}
        }
        case 'task.add':
        case 'task.update': {
          const old = op === 'task.update' ? this.task(c, a.task) : undefined
          const t = this.addTask(c, a, old)
          if (!old) scheduleNew([t])
          id = t.id
          label = (old ? '编辑 · ' : '新增 · ') + t.title
          break
        }
        case 'task.batch': {
          check(Array.isArray(a.tasks) && a.tasks.length && a.tasks.length <= 500, '请输入 1 至 500 项任务')
          const added = a.tasks.map((t: Row) => this.addTask(c, t))
          scheduleNew(added)
          label = '批量添加 ' + a.tasks.length + ' 项任务'
          break
        }
        case 'task.remove': {
          const t = this.task(c, a.task)
          check(a.confirm === true, '移除需要确认')
          c.tasks = c.tasks.filter((x) => x.id !== t.id)
          c.slots = c.slots.filter((x) => x.task !== t.id)
          c.materials.forEach((m) => {
            if (m.task === t.id) m.task = ''
          })
          for (const b of c.bookmarks || []) if (b.task === t.id) b.task = ''
          for (const [version, p] of Object.entries(this.positions(c)))
            if (p.task === t.id) this.set('position:' + c.branch + ':' + version, { ...p, task: '' })
          label = '移除任务 · ' + t.title
          break
        }
        case 'task.log': {
          if (timer && timer.task === a.task)
            check(timer.id === a.timerId, '此任务正在计时，先从计时栏结束并保存。')
          const t = this.progress(c, a)
          label = (t.done === t.minutes ? '完成 · ' : '学习 · ') + t.title
          break
        }
        case 'memory.add': {
          const citations: Row[] = []
          const refs: string[] = Array.isArray(a.source) ? [...a.source] : []
          if (a.version) {
            const file = this.resolve(c, a.version),
              ord = int(a.ord, 1, 50000000)
            const p = this.get('SELECT ord,loc,start FROM parts WHERE version=? AND ord=?', a.version, ord)
            check(p, '未找到引用的原文')
            refs.push('part:' + a.version + ':' + ord)
            citations.push({
              cite: '原文',
              name: file.name,
              version: a.version,
              ord,
              loc: p.loc,
              start: p.start,
            })
          }
          const m = this.remember(c, {
            task: a.task,
            text: a.text,
            layer: a.layer,
            source: refs,
            confirmed: true,
            supersedes: a.supersedes,
          })
          if (citations.length) this.set('citations:' + m.id, citations)
          else if (m.source.length) {
            const inherited = m.source.flatMap((ref) =>
              c.entries.includes(ref) ? this.kv<Row[]>('citations:' + ref, []) : [],
            )
            if (inherited.length) this.set('citations:' + m.id, inherited)
          }
          const pins = c.pinned || []
          if (a.supersedes && pins.includes(a.supersedes))
            c.pinned = pins.map((p) => (p === a.supersedes ? m.id : p))
          if (a.pin === true && !c.pinned?.includes(m.id)) {
            check((c.pinned?.length || 0) < 8, '一条学习路线最多置顶 8 条记忆')
            c.pinned = [...(c.pinned || []), m.id]
          }
          id = m.id
          label = (m.supersedes ? '纠正' : '记录') + m.layer + '记忆'
          break
        }
        case 'memory.pin': {
          check(c.entries.includes(a.id), '该记忆不在当前路线')
          const pins = (c.pinned || []).filter((p) => p !== a.id)
          if (a.pin === true) {
            check(!this.memories(c).some((m) => m.supersedes === a.id), '请置顶已纠正的新记录')
            check(pins.length < 8, '一条学习路线最多置顶 8 条记忆')
            pins.push(a.id)
          }
          c.pinned = pins
          label = a.pin ? '置顶学习记忆' : '取消记忆置顶'
          break
        }
        case 'bookmark.add': {
          const version = txt(a.version, 64, true),
            p = this.recordPosition(c, version, a)
          const marker = {
            ...p,
            id: uid(),
            version,
            label: txt(a.label, 180, true),
            task: p.task || '',
            at: now(),
          }
          c.bookmarks = [...(c.bookmarks || []), marker]
          id = marker.id
          label = '阅读书签 · ' + marker.label
          break
        }
        case 'bookmark.remove': {
          check(a.confirm === true && c.bookmarks?.some((m) => m.id === a.id), '未确认或找不到书签')
          c.bookmarks = (c.bookmarks || []).filter((m) => m.id !== a.id)
          label = '移除书签'
          break
        }
        case 'material.update': {
          const m = c.materials.find((x) => x.id === a.id)
          check(m, '资料不存在')
          if (a.task) this.task(c, a.task)
          Object.assign(m, {
            name: txt(a.name, 240, true),
            note: txt(a.note, 6000),
            tags: txt(a.tags, 300),
            task: txt(a.task, 64),
          })
          label = '调整资料信息'
          break
        }
        case 'material.unlink': {
          check(a.confirm === true, '移除需要确认')
          check(
            c.materials.some((x) => x.id === a.id),
            '资料不存在',
          )
          const removed = c.materials.find((x) => x.id === a.id)!
          c.materials = c.materials.filter((x) => x.id !== a.id)
          c.bookmarks = (c.bookmarks || []).filter((x) => !removed.versions.includes(x.version))
          label = '从当前路线移除资料'
          break
        }
        case 'checkpoint':
          label = txt(a.label, 140, true)
          break
        case 'fork': {
          const state = this.body(txt(a.checkpoint, 64, true), c.id),
            bid = uid(),
            name = txt(a.label, 60, true)
          check(!c.branches.some((b) => b.label === name), '已有同名路线')
          this.run(
            'INSERT INTO branches(id,course,label,head,fork) VALUES(?,?,?,?,?)',
            bid,
            c.id,
            name,
            a.checkpoint,
            a.checkpoint,
          )
          this.run('UPDATE courses SET branch=? WHERE id=?', bid, c.id)
          Object.assign(c, state, { branch: bid, head: a.checkpoint })
          for (const version of state.lessonDrafts || []) {
            const row = this.get(
              'SELECT session,body FROM lesson_draft_history WHERE version=? AND course=?',
              version,
              c.id,
            )
            check(row, '该节点缺少课堂草稿记录，未切换路线')
            this.run(
              'INSERT INTO lesson_drafts VALUES(?,?,?,?)',
              bid,
              row.session,
              JSON.parse(row.body).key,
              row.body,
            )
          }
          id = bid
          label = '从存档新建 · ' + name
          break
        }
        case 'switch': {
          check(
            c.branches.some((b) => b.id === a.target),
            '找不到该路线',
          )
          this.run('UPDATE courses SET branch=? WHERE id=?', a.target, c.id)
          this.bump(true)
          return { id: a.target }
        }
        default:
          throw new Problem('未知的学习操作')
      }
      return { id, head: this.save(c, label, ['checkpoint', 'fork', 'material.unlink'].includes(op)) }
    })
  }
  preview(locks?: Slot[]) {
    try {
      return plan(this.courses(), this.budget(), dayKey(), locks)
    } catch (e) {
      throw new Problem((e as Error).message)
    }
  }
  snapshot() {
    const courses = this.courses()
    for (const c of courses) c.positions = this.positions(c)
    const free = fs.statfsSync(this.cfg.home)
    return {
      today: dayKey(),
      timer: this.timer(),
      serverTime: Date.now(),
      courses,
      versions: this.versions(courses),
      revision: this.rev(),
      budget: this.budget(),
      free: free.bavail * free.bsize,
      archived: this.all('SELECT id FROM courses WHERE archived=1').map(({ id }) => ({
        id,
        title: this.course(id).title,
      })),
      trash: this.all('SELECT id FROM courses WHERE archived=2').map(({ id }) => {
        const info = this.kv<Row>('deleted:' + id, {})
        return { id, title: this.course(id, true).title, at: info.at, wasArchived: !!info.wasArchived }
      }),
      proposals: this.all('SELECT id,course,branch,kind,at,body,head FROM changesets ORDER BY rowid DESC')
        .filter((p) => courses.some((c) => c.id === p.course && c.branch === p.branch))
        .map((p): Row => ({ ...p, body: JSON.parse(p.body) })),
      jobs: this.all(
        'SELECT j.id,course,branch,task,agent,status,started,detail,l.session,l.thread FROM jobs j LEFT JOIN lesson_turns l ON l.id=j.id ORDER BY j.rowid DESC LIMIT 120',
      ).filter((j) => courses.some((c) => c.id === j.course && c.branch === j.branch)),
    }
  }
  close() {
    this.db.close()
  }
}
