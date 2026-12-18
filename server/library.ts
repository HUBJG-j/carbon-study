import { createHash } from 'node:crypto'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import fs from 'node:fs'
import path from 'node:path'
import dns from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import ipaddr from 'ipaddr.js'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  Lab,
  check,
  Problem,
  defaultPython,
  base,
  runtime,
  uid,
  now,
  txt,
  int,
  link,
  type Row,
} from './core.ts'
import type { Course, Version } from '../shared.ts'

export const kindOf = (filename: string) => {
  const ext = path.extname(filename).slice(1).toLowerCase()
  if (['pdf', 'ppt', 'doc', 'docx', 'xlsx', 'xls', 'pptx'].includes(ext)) return ext
  const kinds: Record<string, string> = {
    image: 'png jpg jpeg webp bmp gif tif tiff heic heif',
    audio: 'wav ogg m4a mp3 flac oga aac opus wma aiff',
    video: 'mp4 m4v mov webm mkv avi mpeg mpg flv wmv 3gp',
    text: 'txt text md markdown log tsv csv tex rst org',
    web: 'html htm',
    subtitle: 'srt vtt',
    code: 'py pyw js cjs mjs ts tsx tsx jsx java c cpp h hpp cs r rb rs sh ps1 php go lua css scss sql json yaml yml toml xml dart swift kt scala vue asm m ipynb',
  }
  return Object.entries(kinds).find(([, exts]) => exts.split(' ').includes(ext))?.[0] || 'file'
}
export const mimeFor = (n: string) =>
  (
    ({
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      heic: 'image/heic',
      heif: 'image/heif',
      gif: 'image/gif',
      webp: 'image/webp',
      png: 'image/png',
      bmp: 'image/bmp',
      pdf: 'application/pdf',
      mp4: 'video/mp4',
      webm: 'video/webm',
      mov: 'video/quicktime',
      m4v: 'video/mp4',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      flac: 'audio/flac',
      ogg: 'audio/ogg',
      m4a: 'audio/mp4',
      aac: 'audio/aac',
    }) as Record<string, string>
  )[path.extname(n).slice(1).toLowerCase()] || 'application/octet-stream'
const safeName = (s: any) => txt(s, 240, true).replace(/[\u0000-\u001f\\/:*?"<>|]/g, '_')
const publicIP = (ip: string) => ipaddr.process(ip).range() === 'unicast'
export async function page(
  url: string,
  hops = 0,
  tool?: {
    json?: boolean
    pdf?: boolean
    contentType?: string
    final?: string
    limit?: number
    signal: AbortSignal
  },
): Promise<Buffer> {
  const u = new URL(link(url))
  if (tool) {
    check(u.protocol === 'https:' && !u.port && !u.hash, '仅允许标准 HTTPS 公开网页')
    check(
      !/^(?:localhost|.*\.(?:ts\.net|localhost|local|internal|home|lan|onion))\.?$/i.test(u.hostname),
      '不抓取私人及本地网络页面',
    )
    check(
      ![...u.searchParams.keys()].some((k) =>
        /token|auth|pass(word)?|key|secret|session|signature|cookie|code_verifier/i.test(k),
      ),
      '不要传递带授权参数的网页链接',
    )
    if (hops && tool.final)
      check(new URL(tool.final).origin === u.origin, '跨站重定向未跟随，请核对后直接提供目标网址')
    tool.final = u.href
  }
  check(hops <= 4 && (!u.port || ['80', '443'].includes(u.port)), '网页地址不适合归档')
  const ips = await dns.lookup(u.hostname.replace(/^\[|\]$/g, ''), { all: true })
  check(ips.length > 0 && ips.every((i) => publicIP(i.address)), '不抓取本地及专用网络页面')
  const ip = ips.find((a) => a.family === 4) || ips[0]
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).get(
      u,
      {
        agent: false,
        headers: {
          'user-agent': 'CarbonModelLab/2.2 (personal learning; public references)',
          accept: tool?.json
            ? 'application/json'
            : tool?.pdf
              ? 'text/html,text/plain,application/pdf'
              : 'text/html,text/plain',
          'accept-encoding': 'identity',
        },
        family: ip.family,
        lookup: (_host, _opts, cb) => cb(null, ip.address, ip.family),
        signal: tool?.signal || AbortSignal.timeout(20000),
      },
      resolve,
    )
    req.on('error', reject)
  })
  if (res.statusCode && [301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
    res.destroy()
    return page(new URL(res.headers.location, u).href, hops + 1, tool)
  }
  const mime = (res.headers['content-type'] || '').toLowerCase().split(';')[0].trim()
  if (tool) tool.contentType = mime
  if (
    res.statusCode !== 200 ||
    !(tool?.json
      ? mime === 'application/json'
      : ['text/html', 'text/plain'].includes(mime) || (tool?.pdf && mime === 'application/pdf'))
  ) {
    res.destroy()
    throw new Problem('未获取到公开网页正文，请检查链接或改用资料导入')
  }
  const chunks: Buffer[] = []
  let length = 0
  for await (const b of res) {
    length += b.length
    check(length < (tool?.limit || 12 * 1024 ** 2), '网页过大，请上传文件')
    chunks.push(b)
  }
  return Buffer.concat(chunks)
}
function python(lab: Lab, mode: string, extra: string[] = []) {
  return spawn(
    lab.cfg.python || defaultPython,
    ['-B', '-u', path.join(base, 'scripts', 'parse.py'), mode, ...extra],
    {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONUTF8: '1', HF_HUB_OFFLINE: '1' },
    },
  )
}
function exit(p: ChildProcessWithoutNullStreams) {
  let tail = ''
  p.stderr.on('data', (d) => {
    tail = (tail + d.toString()).slice(-400)
  })
  p.stdin.on('error', () => {})
  return new Promise<{ code: number | null; error: string }>((resolve) => {
    p.once('error', (e) => resolve({ code: -1, error: e.message }))
    p.once('close', (code) => resolve({ code, error: tail }))
  })
}
class Encoder {
  lab: Lab
  dir: string
  proc?: ChildProcessWithoutNullStreams
  queue: { resolve: (b: Buffer[]) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }[] = []
  constructor(lab: Lab, modelDir: string) {
    this.lab = lab
    this.dir = path.join(modelDir, 'embed')
  }
  ready() {
    return (
      fs.existsSync(path.join(this.dir, 'model_quantized.onnx')) &&
      fs.existsSync(path.join(this.dir, 'tokenizer.json'))
    )
  }
  start() {
    const p = python(this.lab, 'embed', [this.dir])
    this.proc = p
    void exit(p).then(() => {
      if (this.proc !== p) return
      this.proc = undefined
      for (const q of this.queue.splice(0)) {
        clearTimeout(q.timer)
        q.reject(Error('向量模型进程已退出'))
      }
    })
    createInterface({ input: p.stdout }).on('line', (line) => {
      if (this.proc !== p || !line.startsWith('{')) return
      const q = this.queue.shift()
      if (!q) return
      clearTimeout(q.timer)
      try {
        const data = JSON.parse(line)
        if (data.error) throw Error(data.error)
        q.resolve(data.vectors.map((s: string) => Buffer.from(s, 'base64')))
      } catch (e) {
        q.reject(e as Error)
      }
    })
  }
  encode(texts: string[]) {
    if (!this.ready()) throw Error('本地语义索引模型尚未安装')
    if (!this.proc) this.start()
    return new Promise<Buffer[]>((resolve, reject) => {
      const timer = setTimeout(() => this.proc?.kill(), 120000)
      this.queue.push({ resolve, reject, timer })
      this.proc!.stdin.write(JSON.stringify({ texts }) + '\n')
    })
  }
}
type Part = { ord: number; loc: string; body: string; start: number | null; end: number | null }
export type SearchHit = Part & { version: string; name: string; score: number }
export function cosine(a: Buffer, b: Uint8Array) {
  if (a.length !== b.length || a.length % 4) return 0
  const view = Buffer.from(b.buffer, b.byteOffset, b.byteLength)
  let score = 0
  for (let i = 0; i < a.length; i += 4) score += a.readFloatLE(i) * view.readFloatLE(i)
  return score
}
export class Library {
  lab: Lab
  encoder: Encoder
  models: string
  current?: { id: string; p?: ChildProcessWithoutNullStreams }
  closed = false
  constructor(lab: Lab) {
    this.lab = lab
    this.models = lab.cfg.models || path.join(runtime, 'models')
    this.encoder = new Encoder(lab, this.models)
    if (lab.cfg.workers !== false) setImmediate(() => this.pump())
  }
  stop() {
    this.closed = true
    this.current?.p?.kill()
    this.encoder.proc?.kill()
  }
  path(hash: string) {
    check(/^[0-9a-f]{64}$/.test(hash), '无效的资料指纹')
    return this.lab.where('originals', hash.slice(0, 2), hash)
  }
  room(n: number) {
    const stat = fs.statfsSync(this.lab.cfg.home)
    check(
      n >= 0 && Number.isSafeInteger(n) && n + 256 * 1024 ** 2 <= stat.bavail * stat.bsize,
      '主库剩余空间不足，请先释放空间',
      413,
    )
  }
  async importPage(a: Row) {
    const url = link(a.url)
    check(url, '请填写网址')
    const body = a.content
      ? Buffer.from(
          '<html><body><article>' +
            txt(a.content, 1000000, true)
              .replaceAll('&', '&amp;')
              .replaceAll('<', '&lt;')
              .replaceAll('\n', '<br>') +
            '</article></body></html>',
        )
      : await page(url)
    const title =
      txt(a.title, 200) ||
      body
        .toString('utf8')
        .match(/<title[^>]*>([^<]{1,190})<\/title>/i)?.[1]
        ?.trim() ||
      new URL(url).hostname
    return this.importStream({ ...a, url }, title + '.html', Readable.from([body]), body.length)
  }
  async importStream(a: Row, name: string, stream: Readable, expected?: number) {
    const d = this.lab
    const before = d.course(a.course)
    check(a.branch === before.branch, '学习路线已切换，请重试', 409)
    if (a.task) d.task(before, a.task)
    if (a.id)
      check(
        before.materials.some((m) => m.id === a.id),
        '资料不在该路线',
      )
    if (expected != null) this.room(expected)
    name = safeName(name)
    const kind = kindOf(name)
    const temp = d.where('incoming', uid() + '.part')
    let size = 0,
      next = 0
    const digest = createHash('sha256')
    try {
      await pipeline(
        stream,
        new Transform({
          transform: (chunk, _, cb) => {
            size += chunk.length
            digest.update(chunk)
            if (size >= next) {
              try {
                this.room(0)
              } catch (e) {
                cb(e as Error)
                return
              }
              next = size + 16777216
            }
            cb(null, chunk)
          },
        }),
        fs.createWriteStream(temp, { flags: 'wx' }),
      )
      check(size > 0, '不能保存空文件')
      check(
        !(stream as any).truncated && (expected == null || size === expected),
        '文件未完整传输，请重试',
        413,
      )
      const sum = digest.digest('hex'),
        dest = this.path(sum)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      const result = d.tx(() => {
        const c = d.course(before.id)
        check(c.branch === before.branch, '上传过程中切换了分支，未关联文件', 409)
        if (a.task) d.task(c, a.task)
        let m = c.materials.find((m) => m.id === a.id)
        if (a.id) {
          check(m, '资料不在此路线')
          check(
            (a.previous || before.materials.find((j) => j.id === a.id)?.versions.at(-1)) ===
              m.versions.at(-1),
            '资料已更新，请重新确认所选版本',
            409,
          )
        }
        if (!m) {
          m = {
            id: uid(),
            name,
            task: txt(a.task, 64),
            tags: txt(a.tags, 300),
            note: txt(a.note, 6000),
            versions: [],
            url: a.url ? link(a.url) : undefined,
          }
          c.materials.push(m)
        }
        const prev = m.versions.at(-1)
        if (!fs.existsSync(dest)) fs.renameSync(temp, dest)
        else check(fs.statSync(dest).size === size, '原件存储校验失败，请检查磁盘')
        if (prev && d.version(prev).hash === sum && !a.force && !d.kv('corrected:' + prev, false))
          return { id: m.id, version: prev, duplicate: true, hash: sum }
        const id = uid()
        if (a.url) d.set('web:' + id, link(a.url))
        if (prev) m.url = a.url ? link(a.url) : undefined
        if (['audio', 'video'].includes(kind)) {
          d.set('engine:' + id, a.engine === 'sense' ? 'sense' : 'whisper')
          d.set(
            'vocab:' + id,
            [c.title, m.name, ...c.tasks.filter((t) => !m?.task || m.task === t.id).map((t) => t.title)]
              .join('，')
              .slice(0, 220),
          )
        }
        d.run(
          'INSERT INTO versions(id,course,name,size,hash,kind,at,status,message) VALUES(?,?,?,?,?,?,?,?,?)',
          id,
          c.id,
          name,
          size,
          sum,
          kind,
          now(),
          kind === 'file' ? 'stored' : 'queued',
          kind === 'file' ? '仅保存原件，暂不支持正文提取' : '等待本地解析',
        )
        m.versions.push(id)
        d.save(c, (prev ? '资料新版本 · ' : '导入资料 · ') + name, true)
        return { id: m.id, version: id, hash: sum, duplicate: false }
      })
      this.kick()
      return result
    } finally {
      if (fs.existsSync(temp)) fs.unlinkSync(temp)
    }
  }
  kick() {
    if (!this.closed && this.lab.cfg.workers !== false) setImmediate(() => this.pump())
  }
  action(course: string, version: string, action: string) {
    const d = this.lab
    d.resolve(d.course(course), version)
    const v = d.version(version)
    if (action === 'pause') {
      check(['queued', 'processing'].includes(v.status), '当前没有解析任务')
      d.run("UPDATE versions SET status='paused',message='已暂停，可从断点继续' WHERE id=?", version)
      if (this.current?.id === version) this.current.p?.kill()
    } else {
      check(
        ['retry', 'resume'].includes(action) && ['error', 'paused', 'partial', 'empty'].includes(v.status),
        '当前状态不可重试',
      )
      if (v.status === 'empty') {
        d.set('cursor:' + version, 0)
        d.set('parsed:' + version, false)
      }
      d.run("UPDATE versions SET status='queued',message='等待继续处理' WHERE id=?", version)
      this.kick()
    }
  }
  async pump() {
    if (this.closed || this.current) return
    const d = this.lab
    const item = d.get("SELECT id FROM versions WHERE status='queued' ORDER BY rowid LIMIT 1")
    if (!item) return
    const id = item.id,
      v = d.version(id)
    this.current = { id }
    d.run("UPDATE versions SET status='processing',message='正在提取正文' WHERE id=?", id)
    const active = () =>
      !this.closed && d.get('SELECT status FROM versions WHERE id=?', id)?.status === 'processing'
    try {
      if (!d.kv('parsed:' + id, false)) await this.extract(v, active)
      if (!active()) return
      const count = d.version(id).parts
      if (!count) {
        d.run(
          "UPDATE versions SET status='empty',message='未识别出可读文字，可补录或重试',progress=100 WHERE id=?",
          id,
        )
        return
      }
      this.exportText(v)
      for (;;) {
        if (!active()) return
        const todo = d.all(
          'SELECT id,body FROM parts WHERE version=? AND vector IS NULL ORDER BY ord LIMIT 8',
          id,
        )
        if (!todo.length) break
        d.run(
          "UPDATE versions SET message='生成本地语义索引',progress=? WHERE id=?",
          80 + Math.floor((d.version(id).embedded / count) * 19),
          id,
        )
        const vectors = await this.encoder.encode(todo.map((t) => t.body))
        if (!active()) return
        d.tx(() => todo.forEach((r, i) => d.run('UPDATE parts SET vector=? WHERE id=?', vectors[i], r.id)))
      }
      if (active())
        d.run("UPDATE versions SET status='ready',message='正文与语义索引已就绪',progress=100 WHERE id=?", id)
    } catch (e) {
      if (active()) {
        const partial = d.kv('parsed:' + id, false)
        d.run(
          'UPDATE versions SET status=?,message=? WHERE id=?',
          partial ? 'partial' : 'error',
          (partial ? '正文可读，语义索引未完成：' : '原件已保存，解析未完成：') +
            String((e as Error).message)
              .replaceAll(d.cfg.home, '主库')
              .slice(0, 240),
          id,
        )
      }
    } finally {
      if (!this.closed) d.contentChanged()
      this.current = undefined
      this.kick()
    }
  }
  async extract(v: Version, active: () => boolean) {
    const d = this.lab,
      p = python(d, 'parse'),
      closed = exit(p)
    this.current!.p = p
    const entry = 'cursor:' + v.id
    p.stdin.end(
      JSON.stringify({
        path: this.path(v.hash),
        kind: v.kind,
        models: this.models,
        engine: d.kv('engine:' + v.id, 'whisper'),
        vocabulary: d.kv('vocab:' + v.id, ''),
        skip: d.kv(entry, 0),
      }) + '\n',
    )
    let success = false,
      error = '',
      ord = v.parts
    try {
      for await (const line of createInterface({ input: p.stdout })) {
        if (!active()) break
        if (!line.startsWith('{')) continue
        const group = JSON.parse(line)
        if (group.error) {
          error = group.error
          continue
        }
        if (group.done) {
          success = true
          continue
        }
        if (!Array.isArray(group.parts)) continue
        d.tx(() => {
          for (const r of group.parts) {
            d.run(
              'INSERT INTO parts(version,ord,loc,body,start,end) VALUES(?,?,?,?,?,?)',
              v.id,
              ++ord,
              r.loc,
              r.body,
              r.start ?? null,
              r.end ?? null,
            )
            if (r.suggestion) d.set('hint:' + v.id + ':' + ord, r.suggestion)
          }
          d.set(entry, group.unit)
          d.set('units:' + v.id, group.total)
          d.run(
            'UPDATE versions SET progress=?,message=? WHERE id=?',
            Math.floor((group.unit / group.total) * 79),
            '已处理 ' + group.unit + ' / ' + group.total,
            v.id,
          )
        })
      }
    } finally {
      if (!success && !error) p.kill()
    }
    const end = await closed
    if (!active()) return
    if (!success || end.code !== 0) throw Error(error || end.error || '解析进程提前退出')
    d.set('parsed:' + v.id, true)
  }
  parts(id: string, from = 1, limit = 100): Part[] {
    return this.lab.all(
      "SELECT ord,loc,body,start,end,(SELECT json_extract(v,'$') FROM kv WHERE k='hint:'||parts.version||':'||parts.ord) AS suggestion FROM parts WHERE version=? AND ord>=? ORDER BY ord LIMIT ?",
      id,
      from,
      limit,
    )
  }
  exportText(v: Version) {
    const parts = this.parts(v.id, 1, -1),
      d = this.lab
    fs.writeFileSync(
      d.where('extracted', v.id + '.json'),
      JSON.stringify({ name: v.name, version: v.id, sha256: v.hash, parts }),
    )
    const code = v.kind === 'code',
      fence = String.fromCharCode(96).repeat(4)
    fs.writeFileSync(
      d.where('extracted', v.id + '.md'),
      '# ' +
        v.name +
        '\n\n' +
        parts
          .map(
            (r) =>
              '## ' + r.loc + ' · ' + r.ord + '\n\n' + (code ? fence + '\n' + r.body + '\n' + fence : r.body),
          )
          .join('\n\n'),
    )
    if (['audio', 'video', 'subtitle'].includes(v.kind)) {
      const stamp = (s: number) => {
        const ms = Math.round(s * 1000)
        const two = (n: number) => String(n).padStart(2, '0')
        return (
          [
            two(Math.floor(ms / 3600000)),
            two(Math.floor(ms / 60000) % 60),
            two(Math.floor(ms / 1000) % 60),
          ].join(':') +
          '.' +
          String(ms % 1000).padStart(3, '0')
        )
      }
      fs.writeFileSync(
        d.where('transcripts', v.id + '.vtt'),
        'WEBVTT\n\n' +
          parts
            .filter((p) => p.start != null)
            .map((p) => stamp(p.start!) + ' --> ' + stamp(p.end!) + '\n' + p.body)
            .join('\n\n'),
      )
    }
  }
  correct(a: Row) {
    const d = this.lab
    const id = d.tx(() => {
      d.assertRev(a.revision)
      const c = d.course(a.course)
      const m = d.resolve(c, a.version),
        old = d.version(a.version)
      check(m.versions.at(-1) === a.version, '请从最新版本纠正')
      check(['ready', 'empty', 'partial'].includes(old.status), '请等待解析完成')
      const id = uid(),
        ord = int(a.ord, 1, Math.max(1, old.parts)),
        body = txt(a.body, 20000, true)
      d.run(
        'INSERT INTO versions(id,course,name,size,hash,kind,at,status,message) VALUES(?,?,?,?,?,?,?,?,?)',
        id,
        c.id,
        old.name,
        old.size,
        old.hash,
        old.kind,
        now(),
        'queued',
        '已保存人工校订',
      )
      if (old.parts)
        d.run(
          'INSERT INTO parts(version,ord,loc,body,start,end,vector) SELECT ?,ord,loc,CASE WHEN ord=? THEN ? ELSE body END,start,end,CASE WHEN ord=? THEN NULL ELSE vector END FROM parts WHERE version=?',
          id,
          ord,
          body,
          ord,
          old.id,
        )
      else d.run("INSERT INTO parts(version,ord,loc,body) VALUES(?,1,'手动补录',?)", id, body)
      d.run(
        'INSERT INTO kv(k,v) SELECT replace(k,?,?),v FROM kv WHERE k LIKE ? AND k!=?',
        'hint:' + old.id + ':',
        'hint:' + id + ':',
        'hint:' + old.id + ':%',
        'hint:' + old.id + ':' + ord,
      )
      m.versions.push(id)
      d.set('corrected:' + id, true)
      if (m.url) d.set('web:' + id, m.url)
      d.set('units:' + id, d.kv('units:' + old.id, 1))
      d.set('parsed:' + id, true)
      d.save(c, '校订正文 · ' + m.name, true)
      return id
    })
    this.kick()
    return { version: id }
  }
  compare(c: Course, left: string, right: string, start = 1) {
    const m = this.lab.resolve(c, left)
    check(m.versions.includes(right), '只能比较同一资料在当前路线中的版本')
    const offset = int(start, 1, 50000000)
    const a = this.lab.version(left),
      b = this.lab.version(right)
    const leftRows = this.parts(left, offset, 40),
      rightRows = this.parts(right, offset, 40)
    const differences = []
    for (let n = 0; n < Math.max(leftRows.length, rightRows.length); n++) {
      const previous = leftRows[n],
        current = rightRows[n]
      if (previous?.body !== current?.body || previous?.loc !== current?.loc)
        differences.push({ ord: offset + n, previous, current })
    }
    return {
      left: a,
      right: b,
      differences,
      total: Math.max(a.parts, b.parts),
      sameOriginal: a.hash === b.hash,
      from: offset,
    }
  }
  restore(a: Row) {
    const d = this.lab
    const id = d.tx(() => {
      d.assertRev(a.revision)
      const c = d.course(a.course)
      check(c.branch === a.branch && a.confirm === true, '请核对当前路线并确认恢复', 409)
      const m = d.resolve(c, a.version),
        old = d.version(a.version)
      check(m.versions.at(-1) !== old.id, '已经是最新版本')
      check(['ready', 'empty', 'partial', 'stored'].includes(old.status), '请先完成所选版本的解析')
      check(fs.existsSync(this.path(old.hash)), '原件暂时不可用，未修改资料')
      const id = uid()
      d.run(
        'INSERT INTO versions(id,course,name,size,hash,kind,at,status,message) VALUES(?,?,?,?,?,?,?,?,?)',
        id,
        c.id,
        old.name,
        old.size,
        old.hash,
        old.kind,
        now(),
        old.status === 'stored' ? 'stored' : 'queued',
        '从历史版本恢复',
      )
      d.run(
        'INSERT INTO parts(version,ord,loc,body,start,end,vector) SELECT ?,ord,loc,body,start,end,vector FROM parts WHERE version=?',
        id,
        old.id,
      )
      d.run(
        'INSERT INTO kv(k,v) SELECT replace(k,?,?),v FROM kv WHERE k LIKE ?',
        'hint:' + old.id + ':',
        'hint:' + id + ':',
        'hint:' + old.id + ':%',
      )
      for (const prefix of ['units:', 'cursor:', 'corrected:', 'engine:', 'vocab:', 'web:']) {
        const payload = d.kv<unknown>(prefix + old.id, undefined)
        if (payload !== undefined) d.set(prefix + id, payload)
      }
      d.set('restoredFrom:' + id, old.id)
      d.set('parsed:' + id, true)
      const original = m.versions.indexOf(old.id) + 1
      m.versions.push(id)
      m.url = d.kv<string | undefined>('web:' + id, undefined)
      d.save(c, '从 V' + original + ' 恢复为 V' + m.versions.length + ' · ' + m.name.slice(0, 190), true)
      return id
    })
    this.kick()
    return { version: id }
  }
  async searchActive(input: Row) {
    const query = txt(input.q, 240, true),
      d = this.lab
    const groups: Record<string, string[]> = {
      文档: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'text', 'code'],
      图片: ['image'],
      音视频: ['audio', 'video', 'subtitle'],
      其他: ['file', 'web'],
    }
    const category = txt(input.kind, 12) || '全部'
    check(category === '全部' || Object.hasOwn(groups, category), '未识别的资料类型')
    const courses = d.courses().filter((c) => !input.course || c.id === input.course)
    if (!courses.length) return { hits: [], semantic: false }
    const lookup = new Map<string, { course: string; title: string }>()
    const all = courses.flatMap((c) =>
      c.materials.filter((m) => {
        if (input.task && m.task !== input.task) return false
        const v = m.versions.at(-1)!
        if (category !== '全部' && !groups[category].includes(d.version(v).kind)) return false
        lookup.set(v, { course: c.id, title: c.title })
        return true
      }),
    )
    const result = await this.search({ ...courses[0], materials: all }, query, 60, input.semantic !== false)
    for (const c of courses)
      check(
        d.get('SELECT branch FROM courses WHERE archived=0 AND id=?', c.id)?.branch === c.branch,
        '检索期间课程路线发生变化，请重试',
        409,
      )
    return { ...result, hits: result.hits.map((h) => ({ ...h, ...lookup.get(h.version) })) }
  }
  async search(c: Course, q: string, limit = 16, semantic = true, filter?: string) {
    q = txt(q, 240, true)
    const d = this.lab
    const list = c.materials
      .filter((m) => !filter || m.versions.includes(filter))
      .map((m) => [filter || m.versions.at(-1)!, m.name] as const)
    if (!list.length) return { hits: [] as SearchHit[], semantic: false }
    const names = new Map(list),
      ids = JSON.stringify([...names.keys()])
    const sql = 'SELECT p.version,p.ord,p.loc,p.body,p.start,p.end FROM parts p '
    const found = new Map<string, SearchHit>()
    const add = (r: Row, score: number) => {
      const k = r.version + ':' + r.ord
      if (!found.has(k) || score > found.get(k)!.score)
        found.set(k, {
          version: r.version,
          name: names.get(r.version)!,
          ord: r.ord,
          loc: r.loc,
          body: r.body,
          start: r.start,
          end: r.end,
          score,
        })
    }
    const terms = [...new Set([q, ...q.split(/[\s，。？！、；,;?!]+/u).filter((x) => x.length >= 2)])].slice(
      0,
      8,
    )
    for (const t of terms) {
      const rows =
        Array.from(t).length < 3
          ? d.all(
              sql +
                'WHERE p.version IN (SELECT value FROM json_each(?)) AND instr(lower(p.body),lower(?))>0 ORDER BY p.ord LIMIT 80',
              ids,
              t,
            )
          : d.all(
              sql +
                'JOIN search_index ON p.id=search_index.rowid WHERE search_index MATCH ? AND p.version IN (SELECT value FROM json_each(?)) ORDER BY rank LIMIT 80',
              '"' + t.replaceAll('"', '""') + '"',
              ids,
            )
      rows.forEach((r, i) => add(r, (t === q ? 2 : 1.1) - i * 0.001))
    }
    let vector = false
    if (semantic && this.encoder.ready()) {
      try {
        const [query] = await this.encoder.encode(['为这个句子生成表示以用于检索相关文章：' + q])
        const best: { id: number; score: number }[] = []
        const stmt = d.db.prepare(
          'SELECT id,vector FROM parts WHERE version IN (SELECT value FROM json_each(?)) AND vector IS NOT NULL',
        )
        for (const p of stmt.iterate(ids)) {
          const score = cosine(query, p.vector as Uint8Array)
          if (score < 0.37 || (best.length >= limit && score <= best.at(-1)!.score)) continue
          best.push({ id: Number(p.id), score })
          best.sort((a, b) => b.score - a.score)
          best.length = Math.min(best.length, limit)
        }
        for (const p of best) add(d.get(sql + 'WHERE p.id=?', p.id)!, p.score)
        vector =
          best.length > 0 ||
          d.get(
            'SELECT 1 FROM parts WHERE version IN (SELECT value FROM json_each(?)) AND vector IS NOT NULL LIMIT 1',
            ids,
          ) != null
      } catch {
        vector = false
      }
    }
    return { hits: [...found.values()].sort((a, b) => b.score - a.score).slice(0, limit), semantic: vector }
  }
  async preview(v: Version, n: number) {
    check(v.kind === 'pdf', '仅 PDF 需要分页预览')
    int(n, 1, 20000)
    const out = this.lab.where('previews', v.hash + '-' + n + '.png')
    if (!fs.existsSync(out)) {
      const tmp = out + '.' + uid() + '.png'
      const p = python(this.lab, 'preview'),
        done = exit(p)
      p.stdout.resume()
      p.stdin.end(JSON.stringify({ path: this.path(v.hash), page: n, out: tmp }) + '\n')
      const r = await done
      if (r.code !== 0 || !fs.existsSync(tmp)) throw new Problem('无法预览这一页，请下载原件查看', 404)
      fs.renameSync(tmp, out)
    }
    return out
  }
}
