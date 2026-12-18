import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { inflateRawSync } from 'node:zlib'
import { backup as sqlBackup, DatabaseSync } from 'node:sqlite'
import { Lab, check, dbName, now, runtime, uid, Problem, hash, type Row } from './core.ts'
import { Vault } from './vault.ts'
import { dayKey } from '../shared.ts'

function verifyPages(row: Row, images: Set<string>) {
  if (row.images == null) return
  check(
    Array.isArray(row.images) &&
      row.images.length <= 12 &&
      row.images.every((id: unknown) => typeof id === 'string' && images.has(id)) &&
      (!row.image || row.image === row.images[0]),
    '多页图片缺失或顺序不一致',
  )
}
type Phase = '待备份' | '已写入备份盘' | '已校验' | '已验证恢复'
type BackupState = {
  phase: Phase
  message: string
  snapshot?: string
  written?: string
  checked?: string
  verified?: string
  revision?: number
  contents?: number
  counts?: Record<string, number>
  lastError?: string
  files?: number
  lastAttempt?: number
}
const NOTE = '【备份说明-请勿直接修改】.txt'
const STATUS = '备份状态.txt'
const NOTICE =
  '碳基小模型训练台 · CML | 加密备份，仅用于恢复，请勿直接修改。\r\n密文目录 repository 使用 restic。恢复时请准备独立保存的恢复口令，在训练台「设置 / 加密备份」中校验并恢复到空目录。\r\n若电脑丢失：使用 restic -r repository snapshots 查看快照，然后 restic -r repository restore latest --target <空目录> --verify。口令通过交互输入，不要写在本盘。\r\n此处为本机独立加密备份，恢复前请核对快照日期。不要覆盖正在使用的正式主库。\r\n'
function rmOwned(root: string, target: string) {
  check(
    path.dirname(path.resolve(target)) === path.resolve(root) &&
      /^cml-(stage|verify)-[0-9a-f-]{36}$/.test(path.basename(target)),
    '临时目录超出范围',
  )
  if (fs.existsSync(target) && !fs.lstatSync(target).isSymbolicLink())
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 3 })
}
export async function fileHash(file: string) {
  const h = createHash('sha256')
  for await (const b of fs.createReadStream(file)) h.update(b)
  return h.digest('hex')
}
function counts(db: DatabaseSync) {
  const names = ['branches', 'checkpoints', 'courses', 'jobs', 'memory', 'versions', 'parts']
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lesson_events'").get())
    names.push('lesson_events', 'lesson_turns', 'lesson_drafts', 'lesson_media')
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lesson_draft_history'").get())
    names.push('lesson_draft_history')
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_docs'").get())
    names.push('work_docs')
  return Object.fromEntries(
    names.map((n) => [n, Number(db.prepare('SELECT COUNT(*) AS n FROM ' + n).get()!.n)]),
  )
}
export async function verifyRestore(folder: string) {
  const root = path.resolve(folder)
  const manifestPath = path.join(root, 'cml-manifest.json')
  check(fs.existsSync(manifestPath), '快照缺少清单，无法恢复')
  const m = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'))
  check(m.version === 1 && Array.isArray(m.files), '不识别的备份版本')
  const dbFile = path.join(root, 'database', dbName)
  check((await fileHash(dbFile)) === m.database, '还原数据库哈希不一致')
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    check(db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok', '还原数据库完整性检查失败')
    check(JSON.stringify(counts(db)) === JSON.stringify(m.counts), '记忆或分支记录数量不一致')
    check(!db.prepare('SELECT 1 FROM grants LIMIT 1').get(), '恢复副本含有未清理的设备授权')
    if (m.counts.work_docs != null) {
      check(
        !db.prepare("SELECT 1 FROM kv WHERE k='research-roots' OR k LIKE 'tool-grant:%' LIMIT 1").get(),
        '恢复副本含有未清理的文件夹授权',
      )
      for (const doc of db
        .prepare(
          'SELECT w.sha,w.body,w.course,j.course AS parent FROM work_docs w LEFT JOIN jobs j ON j.id=w.job',
        )
        .iterate()) {
        check(
          doc.parent === doc.course && hash(String(doc.body)) === doc.sha,
          '课堂工作文件哈希或所属任务校验失败',
        )
      }
    }
    check(
      db
        .prepare(
          'SELECT count(*) n FROM branches b LEFT JOIN checkpoints p ON p.id=b.head WHERE p.id IS NULL OR p.course<>b.course',
        )
        .get()?.n === 0,
      '还原的分支指针不完整',
    )
    check(
      db
        .prepare(
          'SELECT count(*) n FROM courses c LEFT JOIN branches b ON b.id=c.branch AND b.course=c.id WHERE b.id IS NULL',
        )
        .get()?.n === 0,
      '活动路线不存在',
    )
    check(
      db
        .prepare(
          'SELECT count(*) n FROM checkpoints c LEFT JOIN checkpoints p ON p.id=c.parent AND p.course=c.course WHERE c.parent IS NOT NULL AND p.id IS NULL',
        )
        .get()?.n === 0,
      '还原的历史节点关系不完整',
    )
    const memories = new Map(
      db
        .prepare('SELECT id,course FROM memory')
        .all()
        .map((e) => [e.id, e.course]),
    )
    const versions = new Map(
      db
        .prepare('SELECT id,course FROM versions')
        .all()
        .map((e) => [e.id, e.course]),
    )
    const classroom = new Map<string, string>()
    const draftHistory = new Map<string, string>()
    if (m.counts.lesson_events != null) {
      const images = new Set<string>()
      for (const item of db.prepare('SELECT hash,data FROM lesson_media').iterate()) {
        check(item.hash === hash(item.data as Uint8Array), '课堂图片哈希校验失败')
        images.add(String(item.hash))
      }
      for (const row of db
        .prepare('SELECT id,course,prev,body FROM lesson_events ORDER BY rowid')
        .iterate()) {
        const n = JSON.parse(String(row.body))
        check(
          n.id === row.id && (!row.prev || classroom.get(String(row.prev)) === row.course),
          '课堂事件链不完整',
        )
        check(n.kind === 'open' || classroom.get(n.session) === row.course, '课堂场次不完整')
        check(!n.parent || classroom.get(n.parent) === row.course, '课堂父节点不完整')
        check(!n.image || images.has(n.image), '课堂图片丢失')
        verifyPages(n, images)
        classroom.set(String(row.id), String(row.course))
      }
      for (const item of db
        .prepare("SELECT body FROM memory WHERE json_type(body,'$.images') IS NOT NULL")
        .iterate())
        verifyPages(JSON.parse(String(item.body)), images)
      if (m.counts.lesson_draft_history != null)
        for (const row of db.prepare('SELECT * FROM lesson_draft_history ORDER BY rowid').iterate()) {
          const draft = JSON.parse(String(row.body))
          check(
            draft.version === row.version && classroom.get(String(row.session)) === row.course,
            '草稿所属课堂不完整',
          )
          check(!row.prev || draftHistory.get(String(row.prev)) === row.course, '草稿版本链不完整')
          check(!draft.image || images.has(draft.image), '历史草稿缺少图片')
          verifyPages(draft, images)
          draftHistory.set(String(row.version), String(row.course))
        }
      for (const row of db.prepare('SELECT body FROM lesson_drafts').iterate()) {
        const draft = JSON.parse(String(row.body))
        check(!draft.image || images.has(draft.image), '作答草稿缺少图片')
        verifyPages(draft, images)
        check(m.counts.lesson_draft_history == null || draftHistory.has(draft.version), '草稿版本指针不完整')
      }
      check(
        !db
          .prepare(
            'SELECT 1 FROM lesson_turns l LEFT JOIN jobs j ON j.id=l.id LEFT JOIN lesson_events e ON e.id=l.session WHERE j.id IS NULL OR e.id IS NULL OR e.course<>j.course LIMIT 1',
          )
          .get(),
        '课堂轮次与任务不对应',
      )
    }
    for (const cp of db.prepare('SELECT course,body FROM checkpoints').iterate()) {
      const body = JSON.parse(inflateRawSync(cp.body as Uint8Array).toString('utf8'))
      check(!body.lessonTail || classroom.get(body.lessonTail) === cp.course, '存档指向缺失的课堂记录')
      check(
        (body.lessonDrafts || []).every((version: string) => draftHistory.get(version) === cp.course),
        '存档指向缺失的草稿',
      )
      check(
        Array.isArray(body.entries) && body.entries.every((id: string) => memories.get(id) === cp.course),
        '存档指向缺失的学习记忆',
      )
      check(
        Array.isArray(body.materials) &&
          body.materials.every((f: Row) => f.versions.every((v: string) => versions.get(v) === cp.course)),
        '存档引用的资料版本缺失',
      )
      check(
        (body.pinned || []).every((id: string) => body.entries.includes(id)),
        '置顶记忆与存档不一致',
      )
    }
    const hashes = db
      .prepare('SELECT DISTINCT hash FROM versions ORDER BY hash')
      .all()
      .map((r) => String(r.hash))
    check(JSON.stringify(hashes) === JSON.stringify(m.files), '资料清单与数据库不一致')
    for (const sha of hashes) {
      check(/^[0-9a-f]{64}$/.test(sha), '资料清单不合法')
      check(
        (await fileHash(path.join(root, 'originals', sha.slice(0, 2), sha))) === sha,
        '还原原件的哈希校验失败',
      )
    }
    return { files: hashes.length, counts: m.counts as Record<string, number>, revision: m.revision }
  } finally {
    db.close()
  }
}
export async function makeStage(d: Lab, stage: string) {
  const where = (...parts: string[]) => path.join(stage, ...parts)
  fs.mkdirSync(where('database'), { recursive: true })
  const target = where('database', dbName)
  await sqlBackup(d.db, target)
  const snapshot = new DatabaseSync(target)
  let contents = 0,
    files: string[] = [],
    tables: Record<string, number>,
    revision = 0
  try {
    snapshot.exec(
      "PRAGMA journal_mode=DELETE; DELETE FROM grants; DELETE FROM invocations; DELETE FROM kv WHERE k LIKE 'lesson-allow:%' OR k LIKE 'tool-grant:%' OR k IN ('research-roots','providers','pair','backupState','backupEnabled','lastRecovery','recoveryReport','lastDevicePair','accessVersion'); UPDATE jobs SET status='review',detail='备份时尚未完成，请核对原端；不会重派' WHERE status IN ('running','submitting'); VACUUM;",
    )
    // A host session can grow beyond this encrypted snapshot. Keep its receipt
    // for auditing, but never resume it (or retrieve a later reply) after restore.
    snapshot.exec("INSERT OR REPLACE INTO kv(k,v) SELECT 'detached-turn:'||id,'true' FROM jobs")
    const timerRow = snapshot.prepare("SELECT v FROM kv WHERE k='studyTimer'").get()
    if (timerRow) {
      const timer = JSON.parse(String(timerRow.v))
      if (timer?.since) {
        timer.elapsed = Math.min(86400000, timer.elapsed + Math.max(0, Date.now() - timer.since))
        timer.since = null
        snapshot.prepare("UPDATE kv SET v=? WHERE k='studyTimer'").run(JSON.stringify(timer))
      }
    }
    tables = counts(snapshot)
    files = snapshot
      .prepare('SELECT DISTINCT hash FROM versions ORDER BY hash')
      .all()
      .map((r) => String(r.hash))
    revision = Number(snapshot.prepare("SELECT v FROM kv WHERE k='revision'").get()?.v || 0)
    contents = Number(snapshot.prepare("SELECT v FROM kv WHERE k='contentRevision'").get()?.v || 0)
    for (const v of snapshot.prepare('SELECT id FROM versions').all()) {
      check(/^[a-f0-9-]{36}$/.test(String(v.id)), '资料版本标识异常')
      for (const [folder, extension] of [
        ['extracted', '.json'],
        ['extracted', '.md'],
        ['transcripts', '.vtt'],
      ]) {
        const name = String(v.id) + extension,
          src = d.where(folder, name)
        if (fs.existsSync(src)) {
          fs.mkdirSync(where(folder), { recursive: true })
          fs.copyFileSync(src, where(folder, name))
        }
      }
    }
  } finally {
    snapshot.close()
  }
  for (const sha of files) {
    check(/^[0-9a-f]{64}$/.test(sha), '无效的资料指纹')
    const rel = path.join('originals', sha.slice(0, 2), sha),
      src = d.where(rel)
    check(fs.existsSync(src) && fs.lstatSync(src).isFile(), '原件缺失，保留原有备份，等待修复')
    fs.mkdirSync(path.dirname(where(rel)), { recursive: true })
    try {
      fs.linkSync(src, where(rel))
    } catch {
      fs.copyFileSync(src, where(rel), fs.constants.COPYFILE_EXCL)
    }
  }
  const manifest = { version: 1, database: await fileHash(target), files, counts: tables, revision, contents }
  fs.writeFileSync(where('cml-manifest.json'), JSON.stringify(manifest))
  return manifest
}
export class Backups {
  d: Lab
  vault: Vault
  folder: string
  exe: string
  busy = ''
  timer?: NodeJS.Timeout
  memory?: BackupState
  closed = false
  constructor(d: Lab, vault: Vault) {
    this.d = d
    this.vault = vault
    this.folder = d.cfg.backup || ''
    this.exe =
      d.cfg.restic || path.join(runtime, 'bin', process.platform === 'win32' ? 'restic.exe' : 'restic')
    this.timer = setInterval(() => this.tick(), 60000)
    this.timer.unref()
  }
  stop() {
    this.closed = true
    clearInterval(this.timer)
  }
  state() {
    return this.d.kv<BackupState>('backupState', {
      phase: '待备份',
      message: this.vault.has('backup') ? '等待首次备份' : '在本机设置并独立保存恢复口令后启用',
    })
  }
  available() {
    if (!this.folder || !path.isAbsolute(this.folder)) return false
    return fs.existsSync(path.parse(this.folder).root) && fs.existsSync(path.dirname(this.folder))
  }
  info() {
    const state = this.state()
    const pending =
      state.revision !== this.d.rev() ||
      (state.contents ?? 0) !== this.d.kv('contentRevision', 0) ||
      this.d.kv('urgent', false)
    return {
      ...state,
      busy: this.busy,
      pending,
      configured: this.vault.has('backup'),
      folder: this.folder,
      ready: fs.existsSync(this.exe),
    }
  }
  async mark(data: Partial<BackupState>, publish = false) {
    const updated = { ...this.state(), ...data }
    this.d.set('backupState', updated)
    if (publish) {
      const content = [
        'CML 加密备份 · ' + updated.phase,
        '备份盘写入：' + (updated.written || '—'),
        '内容校验：' + (updated.checked || '—'),
        '隔离恢复验证：' + (updated.verified || '—'),
        '本机加密备份。请勿将恢复口令保存在此目录。',
      ].join('\r\n')
      await fs.promises.writeFile(path.join(this.folder, STATUS), content)
    }
  }
  async command(pass: string, args: string[], cwd?: string) {
    const repo = path.join(this.folder, 'repository')
    check(fs.existsSync(this.exe), '请先安装 Restic')
    const env = { ...process.env, RESTIC_PASSWORD: pass, RESTIC_REPOSITORY: repo }
    for (const k of ['RESTIC_PASSWORD_FILE', 'RESTIC_PASSWORD_COMMAND', 'RESTIC_REPOSITORY_FILE'])
      delete (env as Row)[k]
    return new Promise<string>((resolve, reject) => {
      const p = spawn(this.exe, ['--no-cache', '--retry-lock', '20s', ...args], {
        env,
        cwd: cwd || runtime,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let out = '',
        err = ''
      p.stdout.on('data', (b) => {
        out = (out + b.toString()).slice(-160000)
      })
      p.stderr.on('data', (b) => {
        err = (err + b.toString()).slice(-10000)
      })
      p.once('error', () => reject(Error('Restic 无法运行')))
      p.once('close', (code) => {
        if (code === 0) resolve(out)
        else
          reject(
            new Problem(
              /wrong password|no key found|no key/i.test(err)
                ? '仓库口令不匹配，未修改原备份'
                : /already locked|unable to create lock/i.test(err)
                  ? '备份仓库正忙，稍后重试'
                  : 'Restic ' + args[0] + ' 未完成（退出码 ' + code + '），请检查磁盘、可用空间及仓库权限',
            ),
          )
      })
    })
  }
  async initialize(pass: string) {
    check(
      typeof pass === 'string' &&
        pass.length >= 12 &&
        pass.length <= 500 &&
        !/[\r\n]/.test(pass) &&
        pass.trim() === pass,
      '请使用 12–500 位且首尾无空白的恢复口令',
    )
    check(!this.busy, '已有备份任务')
    check(this.available(), '备份盘未连接，尚未写入')
    this.busy = '初始化加密仓库'
    try {
      const root = path.resolve(this.folder),
        home = path.resolve(this.d.cfg.home)
      check(
        !home.startsWith(root + path.sep) &&
          !root.startsWith(home + path.sep) &&
          home !== root &&
          root !== path.parse(root).root,
        '请使用独立备份目录',
      )
      await fs.promises.mkdir(root, { recursive: true })
      const names = await fs.promises.readdir(root)
      check(
        !names.length ||
          names.includes(NOTE) ||
          names.includes('repository') ||
          names.every((n) => n.startsWith('CML-验收')),
        '目标不是空的 CML 备份目录',
      )
      if (!names.includes(NOTE)) await fs.promises.writeFile(path.join(root, NOTE), NOTICE, { flag: 'wx' })
      if (!fs.existsSync(path.join(root, 'repository', 'config')))
        await this.command(pass, ['init', '--repository-version', '2'])
      await this.command(pass, ['snapshots', '--json'])
      await this.vault.put('backup', pass)
      this.d.set('urgent', true)
      await this.mark({ phase: '待备份', message: '恢复口令已由当前 Windows 用户保护，等待首次写入' }, true)
    } finally {
      this.busy = ''
    }
  }
  async run(mode: 'backup' | 'check' | 'verify' | 'restore' = 'backup', snapshot?: string) {
    check(!this.busy, '已有备份任务正在执行')
    check(this.vault.has('backup'), '请先在电脑设置恢复口令')
    const d = this.d,
      root = d.where('checkpoints')
    const stage = path.join(root, 'cml-stage-' + uid()),
      scratch = path.join(root, 'cml-verify-' + uid())
    this.busy = '检查备份目标'
    try {
      await this.mark({ lastAttempt: Date.now(), lastError: undefined })
      check(
        this.available() && fs.existsSync(path.join(this.folder, 'repository', 'config')),
        '备份目标不可用，任务已保留，未切换位置',
      )
      const pass = await this.vault.read('backup')
      if (mode === 'backup') {
        this.busy = '生成一致性副本'
        const m = await makeStage(d, stage)
        this.busy = '加密增量写入'
        const out = await this.command(
          pass,
          ['backup', '--json', '--host', 'carbon-model-lab', '--group-by', 'host', '--tag', 'cml-v1', '.'],
          stage,
        )
        const row = out
          .split('\n')
          .filter(Boolean)
          .map((s) => {
            try {
              return JSON.parse(s)
            } catch {
              return {}
            }
          })
          .find((x) => x.message_type === 'summary')
        check(/^[0-9a-f]{8,64}$/.test(String(row?.snapshot_id)), '未取得快照编号，等待重新核查')
        if (d.rev() === m.revision && d.kv('contentRevision', 0) === m.contents) d.set('urgent', false)
        d.set('backupDay', dayKey())
        await this.mark(
          {
            phase: '已写入备份盘',
            message: '增量写入完成，正在校验',
            snapshot: row.snapshot_id,
            written: now(),
            revision: m.revision,
            contents: m.contents,
            counts: undefined,
            files: m.files.length,
            checked: undefined,
            verified: undefined,
          },
          true,
        )
      }
      const id = snapshot || this.state().snapshot || 'latest'
      check(id === 'latest' || /^[0-9a-f]{8,64}$/.test(id), '快照标识无效')
      this.busy = '读取并校验加密数据'
      await this.command(pass, ['check', '--read-data'])
      if (!snapshot || snapshot === this.state().snapshot)
        await this.mark({ phase: '已校验', message: '已读取并校验加密仓库数据', checked: now() }, true)
      if (mode === 'check') return this.info()
      this.busy = '隔离目录恢复演练'
      const stat = fs.statfsSync(root)
      const bytes = Number(
        d.get('SELECT SUM(size) bytes FROM (SELECT DISTINCT size,hash FROM versions)')?.bytes || 0,
      )
      check(
        bytes + fs.statSync(d.where('database', dbName)).size + 268435456 < stat.bavail * stat.bsize,
        '剩余空间不足以隔离还原；备份仍可使用',
      )
      await this.command(pass, ['restore', id, '--target', scratch, '--verify'])
      const restored = await verifyRestore(scratch)
      if (!snapshot || snapshot === this.state().snapshot) {
        await this.mark(
          {
            phase: '已验证恢复',
            verified: now(),
            counts: restored.counts,
            files: restored.files,
            message: '已隔离恢复并核对原件、数据库、历史及分支',
          },
          true,
        )
        d.set('verifyDay', dayKey())
      }
      if (mode === 'restore') {
        const dest = d.where('checkpoints', '独立恢复-' + dayKey() + '-' + uid().slice(0, 8))
        fs.renameSync(scratch, dest)
        d.set('lastRecovery', dest)
        d.set('recoveryReport', { ...restored, at: now(), snapshot: id.slice(0, 8) })
        return { restored, dest }
      }
      return { restored, ...this.info() }
    } catch (e) {
      const msg = e instanceof Problem ? e.message : '备份或校验未完成，请检查磁盘与目录权限'
      if (mode === 'backup') d.set('urgent', true)
      await this.mark({
        message: msg,
        lastError: msg,
        ...(!this.available() ? { phase: '待备份' as const } : {}),
      })
      throw new Problem(msg)
    } finally {
      try {
        rmOwned(root, stage)
        rmOwned(root, scratch)
      } finally {
        this.busy = ''
      }
    }
  }
  async snapshots() {
    check(!this.busy && this.vault.has('backup') && this.available(), '仓库不可用或正在备份')
    const rows = JSON.parse(await this.command(await this.vault.read('backup'), ['snapshots', '--json']))
    return rows.map((s: Row) => ({ id: s.id, time: s.time })).reverse()
  }
  tick() {
    if (this.closed || this.busy || !this.vault.has('backup')) return
    const s = this.state(),
      dirty = s.revision !== this.d.rev() || (s.contents ?? 0) !== this.d.kv('contentRevision', 0)
    if (s.lastAttempt && Date.now() - s.lastAttempt < 10 * 60000) return
    const urgent = this.d.kv('urgent', false),
      last = this.d.kv('backupDay', '')
    if (urgent || !last || (dirty && last !== dayKey())) void this.run().catch(() => {})
    else if (this.d.kv('verifyDay', '') < dayKey(new Date(Date.now() - 7 * 86400000)))
      void this.run('verify').catch(() => {})
  }
}
