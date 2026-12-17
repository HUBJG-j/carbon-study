import fs from 'node:fs'
import path from 'node:path'
import { randomInt } from 'node:crypto'
import { Readable } from 'node:stream'
import Fastify, { type FastifyRequest } from 'fastify'
import multipart from '@fastify/multipart'
import assets from '@fastify/static'
import QRCode from 'qrcode'
import {
  base,
  runtime,
  Lab,
  check,
  Problem,
  uid,
  hash,
  txt,
  randomKey,
  int,
  type Config,
  type Row,
} from './core.ts'
import { Library, mimeFor } from './library.ts'
import { Backups } from './backup.ts'
import { Vault } from './vault.ts'
import { Teaching } from './teaching.ts'
import { decide, invoke, specs, type Grant, type Name } from './tools.ts'
import { dayKey } from '../shared.ts'
import { lookupTail, privateAccess } from './network.ts'
import { saveRouteCopies, exportRoute, teachingNotes } from './export.ts'
import { earlyDigest } from './bootstrap.ts'

const arg = (a: any) => a as Row
const getCookie = (req: FastifyRequest) =>
  (req.headers.cookie || '')
    .split(/;\s*/)
    .find((i) => i.startsWith('cml_sid='))
    ?.slice(8)
const fail = (e: any) => (e instanceof Problem ? e : new Problem(e.message || '操作未完成'))
export async function createApp(cfg: Config) {
  const d = new Lab(cfg),
    lib = new Library(d),
    vault = new Vault(d),
    bk = new Backups(d, vault),
    teach = new Teaching(d, lib, vault)
  const app = Fastify({
    logger: false,
    bodyLimit: 8 * 1024 * 1024,
    requestTimeout: 0,
    connectionTimeout: 0,
    routerOptions: { maxParamLength: 120 },
  })
  const dist = path.join(base, 'dist')
  await app.register(multipart, { limits: { fileSize: 32 * 1024 ** 3, files: 1, fields: 0, parts: 2 } })
  await app.register(assets, {
    root: fs.existsSync(dist) ? dist : path.join(base, 'public'),
    serve: true,
    index: ['index.html'],
    dotfiles: 'deny',
    preCompressed: true,
    setHeaders(reply, file) {
      if (reply.request.url.startsWith('/api/')) return
      const logical = file.replace(/\.(?:br|gz)$/, '')
      if (path.basename(path.dirname(logical)) === 'assets') {
        reply.header('Cache-Control', 'public, max-age=31536000, immutable')
      } else if (path.basename(logical) === 'sw.js' || path.basename(logical) === 'index.html') {
        reply.header('Cache-Control', 'no-cache')
      } else {
        reply.header('Cache-Control', 'public, max-age=86400')
      }
    },
  })
  const local = (r: FastifyRequest) => {
    const h = r.headers
    return (
      !!h.host &&
      /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(h.host) &&
      !Object.keys(h).some(
        (k) => k.startsWith('x-forwarded-') || k.startsWith('tailscale-') || k === 'forwarded',
      )
    )
  }
  const owner = (r: FastifyRequest) => check(local(r), '此操作只能在本机管理页面进行', 403)
  let tail = cfg.tailURL || ''
  let pin: { digest: string; expires: number; remaining: number } | undefined
  const grantFor = (token: string | undefined) => {
    if (!token || token.length > 128) return undefined
    return d.get<Grant>(
      'SELECT id,label,course,branch,scope,expires FROM grants WHERE digest=? AND expires>?',
      hash(token),
      Date.now(),
    )
  }
  const give = (
    label: string,
    scope: string,
    days: number,
    course: string | null = null,
    branch: string | null = null,
  ) => {
    const key = randomKey()
    d.run(
      'INSERT INTO grants VALUES(?,?,?,?,?,?,?)',
      hash(key),
      uid(),
      label,
      course,
      branch,
      scope,
      Date.now() + days * 86400000,
    )
    if (scope !== 'owner') d.set('accessVersion', uid())
    return key
  }
  const halt = cfg.test ? null : randomKey()
  const haltFile = path.join(runtime, 'shutdown.key')
  if (halt)
    app.addHook('onListen', async () => {
      fs.writeFileSync(haltFile, halt, { mode: 0o600 })
    })
  app.addHook('onClose', async () => {
    teach.stop()
    lib.stop()
    bk.stop()
    const start = Date.now()
    while (bk.busy && Date.now() - start < 300000) await new Promise((ok) => setTimeout(ok, 200))
    if (!bk.busy) d.close()
    if (halt && fs.existsSync(haltFile) && fs.readFileSync(haltFile, 'utf8') === halt) fs.unlinkSync(haltFile)
  })
  app.addHook('onRequest', async (r, res) => {
    const route = r.routeOptions.url || r.url.split('?')[0]
    res
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('X-Frame-Options', 'SAMEORIGIN')
    res.header(
      'Content-Security-Policy',
      "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; script-src 'self' 'sha256-" +
        earlyDigest +
        "'; object-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
    )
    const here = local(r)
    if (!here) {
      check(tail, '手机入口尚未配置', 403)
      const target = new URL(tail)
      check(
        r.headers.host === target.host && target.protocol === 'https:' && target.hostname.endsWith('.ts.net'),
        '未知的访问地址',
        403,
      )
    }
    if (!route.startsWith('/api/')) return
    res.header('Cache-Control', 'private, no-store')
    if (r.headers.origin) {
      const origin = r.headers.origin
      check(origin === (here ? 'http://' + r.headers.host : new URL(tail).origin), '仅允许从训练台访问', 403)
    }
    check(r.headers['sec-fetch-site'] !== 'cross-site', '请从训练台入口访问', 403)
    if (route.startsWith('/api/v1/')) return
    if (!['GET', 'HEAD'].includes(r.method)) check(r.headers['x-cml'] === '1', '需要训练台请求头', 403)
    if (route === '/api/session' || route === '/api/health' || route === '/api/local-stop') return
    const g = grantFor(getCookie(r))
    check(g && (g.scope === 'device' || (here && g.scope === 'owner')), '设备尚未配对或授权已过期', 401)
  })
  app.setErrorHandler((err: any, r, res) => {
    const code = err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 500
    const message =
      err instanceof Problem
        ? err.message
        : code === 413
          ? '文件或请求体超过限制'
          : code === 409
            ? '页面资料已变更，请刷新'
            : code < 500
              ? '请求格式错误，请检查输入'
              : '操作未完成，请检查本机服务和主库状态'
    if (code >= 500)
      console.error(
        '[CML]',
        r.method,
        r.routeOptions.url,
        err.name,
        err.code || '',
        String(err.message).slice(0, 220),
      )
    res.code(code).send({ error: message })
  })
  app.get('/api/health', async () => ({ ok: true, service: 'carbon-model-lab', version: '1.0.0' }))
  app.post('/api/local-stop', async (r) => {
    owner(r)
    check(halt && r.headers['x-cml-stop'] === halt, '未授权的停止操作', 403)
    check(
      !bk.busy && !d.get("SELECT 1 FROM jobs WHERE status IN ('submitting','running')"),
      '教学或备份仍在执行，暂不能停止',
      409,
    )
    setTimeout(() => void app.close(), 180)
    return { ok: true }
  })
  const generation = uid()
  const stateVersion = () =>
    [generation, dayKey(), d.get('SELECT total_changes() AS n')!.n, bk.busy].join(':')
  const state = (r: FastifyRequest) => ({
    ...d.snapshot(),
    syncTag: stateVersion(),
    local: local(r),
    accessVersion: local(r) ? d.kv('accessVersion', '') : '',
    backup: local(r) ? bk.info() : { phase: bk.info().phase, pending: bk.info().pending },
    providers: d.kv<Row[]>('providers', []).map((p) => ({ id: p.id, label: p.label, model: p.model })),
    engines: {
      semantic: lib.encoder.ready(),
      speech: fs.existsSync(path.join(lib.models, 'asr', 'model.bin')),
      mesh: fs.existsSync(teach.mesh.file),
    },
  })
  app.post('/api/session', async (r, res) => {
    const here = local(r),
      prev = grantFor(getCookie(r))
    const success = () => ({
      local: here,
      ok: true,
      ...(arg(r.body || {}).bootstrap === true ? { state: state(r) } : {}),
    })
    if (prev && (prev.scope === 'device' || (here && prev.scope === 'owner'))) return success()
    if (!here) {
      const code = txt(arg(r.body || {}).code, 20)
      if (!code) return { local: false, paired: false }
      check(pin && pin.expires > Date.now() && pin.remaining > 0, '配对码已过期，请在电脑生成新码', 401)
      pin.remaining--
      check(pin.digest === hash(code.replace(/\s/g, '')), '配对码不正确', 401)
      pin = undefined
      d.set('lastDevicePair', new Date().toISOString())
    }
    const key = give(here ? '本机浏览器' : '手机 · ' + dayKey(), here ? 'owner' : 'device', here ? 14 : 60)
    res.header(
      'Set-Cookie',
      'cml_sid=' +
        key +
        '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' +
        (here ? 1209600 : 5184000) +
        (here ? '' : '; Secure'),
    )
    return success()
  })
  app.post('/api/logout', async (r, res) => {
    d.run('DELETE FROM grants WHERE digest=?', hash(getCookie(r) || ''))
    d.set('accessVersion', uid())
    res.header('Set-Cookie', 'cml_sid=; Path=/; HttpOnly; Max-Age=0; SameSite=Strict')
    return { ok: true }
  })
  app.get('/api/state', async (r) => (arg(r.query).since === stateVersion() ? { unchanged: true } : state(r)))
  app.post('/api/action', async (r) => {
    const a = arg(r.body)
    try {
      const result = a.op === 'proposal' ? decide(d, a) : d.edit(a)
      return a.withState === true ? { ...result, state: state(r) } : result
    } catch (e) {
      if (e instanceof Error && !('code' in e)) throw fail(e)
      throw e
    }
  })
  app.post('/api/plan', async (r) => d.preview(arg(r.body || {}).locks))
  app.get('/api/history/:course', async (r) => {
    const c = d.course(arg(r.params).course),
      memories = d.memories(c)
    const citations = Object.fromEntries(
      memories
        .filter((m) => m.role === 'assistant' && m.layer === '原始')
        .map((m) => [m.id, d.kv('citations:' + m.id, [])]),
    )
    return { memories, citations, checkpoints: d.checkpoints(c.id) }
  })
  app.get('/api/checkpoint/:course/:id', async (r) => {
    const { course, id } = arg(r.params)
    const state = d.body(id, course)
    return { state, memories: d.memories(state) }
  })
  app.post('/api/settings/save-route', async (r) => {
    owner(r)
    const a = arg(r.body),
      c = d.course(a.course)
    check(a.head === c.head, '存档已更新，请重新核对', 409)
    return saveRouteCopies(d, c)
  })
  app.get('/api/export/:course/:format', async (r, res) => {
    const { course, format } = arg(r.params)
    check(format === 'json' || format === 'md', '仅支持 Markdown 或 JSON')
    const c = d.course(course)
    check(c.head === arg(r.query).head, '版本已更新，请刷新后重新导出', 409)
    res
      .type('application/octet-stream')
      .header('Content-Disposition', 'attachment; filename="CML-' + c.head.slice(0, 10) + '.' + format + '"')
    return res.send(format === 'md' ? teachingNotes(d, c) : JSON.stringify(exportRoute(d, c), null, 2))
  })
  app.post('/api/upload', async (r) => {
    const a = arg(r.query)
    const expected = int(Number(a.size), 1, 32 * 1024 ** 3)
    lib.room(expected)
    const part = await r.file()
    check(part, '请选择需要导入的文件')
    return lib.importStream(a, part.filename, part.file, expected)
  })
  app.post('/api/web', async (r) => {
    const a = arg(r.body)
    check(a.confirm, '请确认存档地址')
    try {
      return await lib.importPage(a)
    } catch (e) {
      if (e instanceof Problem) throw e
      throw new Problem('无法获取网页，请手动粘贴正文或导入 HTML 原件')
    }
  })
  app.post('/api/text', async (r) => {
    const a = arg(r.body),
      body = Buffer.from(txt(a.content, 1000000, true))
    return lib.importStream(a, txt(a.name, 180, true) + '.md', Readable.from([body]), body.length)
  })
  app.post('/api/queue', async (r) => {
    const a = arg(r.body)
    lib.action(a.course, a.version, a.action)
    return { ok: true }
  })
  app.post('/api/correct', async (r) => lib.correct(arg(r.body)))
  app.post('/api/search', async (r) => {
    const a = arg(r.body),
      c = d.course(a.course)
    return lib.search(c, a.q, 32, a.semantic !== false, a.version)
  })
  function source(r: FastifyRequest) {
    const { course, id } = arg(r.params)
    const c = d.course(course)
    d.resolve(c, id)
    return d.version(id)
  }
  app.get('/api/parts/:course/:id', async (r) => {
    const v = source(r),
      from = int(Number(arg(r.query).from || 1), 1, 50000000)
    const c = d.course(arg(r.params).course)
    return {
      version: v,
      rows: lib.parts(v.id, from, 60),
      units: d.kv('units:' + v.id, 1),
      position: d.kv('position:' + c.branch + ':' + v.id, null),
    }
  })
  app.post('/api/position', async (r) => {
    const a = arg(r.body),
      c = d.course(a.course)
    d.resolve(c, a.id)
    check(c.branch === a.branch, '分支切换后不再更新原有阅读位置', 409)
    d.set('position:' + c.branch + ':' + a.id, {
      ord: int(a.ord, 1, 50000000),
      page: int(a.page, 1, 20000),
      second: int(a.second, 0, 8640000),
    })
    return { ok: true }
  })
  app.get('/api/preview/:course/:id/:page', async (r, res) => {
    const v = source(r),
      png = await lib.preview(v, Number(arg(r.params).page))
    return res.type('image/png').send(fs.createReadStream(png))
  })
  app.get('/api/file/:course/:id', async (r, res) => {
    const v = source(r),
      q = arg(r.query)
    let file = lib.path(v.hash),
      name = v.name,
      mime = mimeFor(v.name)
    if (q.format) {
      check(['md', 'json', 'vtt'].includes(q.format), '不支持的导出方式')
      file = d.where(q.format === 'vtt' ? 'transcripts' : 'extracted', v.id + '.' + q.format)
      name += '.' + q.format
      mime = q.format === 'vtt' ? 'text/vtt' : 'text/plain; charset=utf-8'
    }
    check(fs.existsSync(file), '该版本还未生成此文件', 404)
    const inline = q.download !== '1' && mime !== 'application/octet-stream'
    res
      .type(mime)
      .header(
        'Content-Disposition',
        (inline ? 'inline' : 'attachment') +
          "; filename*=UTF-8''" +
          encodeURIComponent(name).replaceAll("'", '%27'),
      )
    return res.sendFile(path.basename(file), path.dirname(file), { cacheControl: false, acceptRanges: true })
  })
  app.post('/api/teach/preview', async (r) => {
    const a = arg(r.body),
      c = d.course(a.course)
    return teach.prepare(c, a.task, txt(a.question, 12000, true), a.materials || [])
  })
  app.get('/api/teach/health', async () => teach.health())
  app.post('/api/teach/manual', async (r) => teach.manual(arg(r.body)))
  app.post('/api/teach', async (r) => {
    const a = arg(r.body)
    check(typeof a.proof === 'string' && a.proof.length === 64, '请先预览实际发送的档案')
    return teach.start(a)
  })
  app.post('/api/teach/status', async (r) => {
    const j = teach.job(arg(r.body).id)
    check(j.jobId, '未收到可查询的原端任务号，未自动重发')
    await teach.pollOne(j, true)
    return { status: teach.job(j.id).status }
  })
  app.get('/api/settings', async (r) => {
    owner(r)
    return {
      main: d.cfg.home,
      backup: bk.info(),
      lastRecovery: d.kv('lastRecovery', ''),
      lastDevicePair: d.kv('lastDevicePair', ''),
      grants: d.all(
        "SELECT id,label,scope,course,branch,expires FROM grants WHERE scope!='owner' AND expires>? ORDER BY rowid DESC",
        Date.now(),
      ),
      providers: d.kv<Row[]>('providers', []),
      tailURL: tail,
      qr: tail ? await QRCode.toDataURL(tail, { width: 200, margin: 1 }) : '',
      mesh: fs.existsSync(teach.mesh.file),
      parser: fs.existsSync(d.cfg.python || path.join(base, '.venv', 'Scripts', 'python.exe')),
    }
  })
  app.post('/api/settings/network', async (r) => {
    owner(r)
    const a = arg(r.body || {})
    const x =
      a.confirm === true && typeof a.enable === 'boolean'
        ? await privateAccess(d.cfg, a.enable)
        : await lookupTail(d.cfg.port, d.cfg.tailscale)
    tail = x.url
    if (!tail) pin = undefined
    return x
  })
  app.post('/api/settings/pair', async (r) => {
    owner(r)
    const code = String(randomInt(10000000, 100000000))
    pin = { digest: hash(code), expires: Date.now() + 300000, remaining: 5 }
    return { code, expires: pin.expires }
  })
  app.post('/api/settings/grant', async (r) => {
    owner(r)
    const a = arg(r.body),
      c = d.course(a.course)
    check(a.confirm === true && ['read', 'write'].includes(a.scope), '请选择并确认授权范围')
    return {
      token: give(txt(a.label, 60, true), a.scope, int(a.days, 1, 365), c.id, c.branch),
      course: c.id,
      branch: c.branch,
    }
  })
  app.post('/api/settings/revoke', async (r) => {
    owner(r)
    const a = arg(r.body)
    check(a.confirm === true, '请确认撤销')
    d.run("DELETE FROM grants WHERE id=? AND scope!='owner'", txt(a.id, 64, true))
    d.set('accessVersion', uid())
    return { ok: true }
  })
  app.post('/api/settings/provider', async (r) => {
    owner(r)
    const a = arg(r.body)
    if (a.remove) {
      check(a.confirm === true, '请确认移除')
      teach.deleteProvider(a.remove)
      return { ok: true }
    }
    return teach.configure(a)
  })
  app.post('/api/settings/clear-previews', async (r) => {
    owner(r)
    check(arg(r.body).confirm === true, '请确认清理')
    let count = 0
    for (const file of fs.readdirSync(d.where('previews'))) {
      if (/^[a-f0-9]{64}-[0-9]+\.png$/.test(file)) {
        fs.unlinkSync(d.where('previews', file))
        count++
      }
    }
    return { count }
  })
  app.post('/api/settings/backup', async (r) => {
    owner(r)
    const a = arg(r.body)
    if (a.action === 'setup') {
      check(a.confirm === true, '请确认已独立保存恢复口令')
      await bk.initialize(a.secret)
      void bk.run().catch(() => {})
      return { ok: true }
    }
    if (a.action === 'list') return { snapshots: await bk.snapshots() }
    check(['backup', 'verify', 'restore', 'check'].includes(a.action), '未识别的备份操作')
    check(!bk.busy && vault.has('backup'), '请先配置仓库，或等待当前任务结束')
    if (a.action === 'restore') check(a.confirm === true, '请确认还原至隔离目录')
    if (a.snapshot) check(/^[0-9a-f]{8,64}$/.test(a.snapshot), '无效的快照编号')
    void bk.run(a.action, a.snapshot).catch(() => {})
    return { ok: true }
  })
  app.post('/api/v1/:name', async (r) => {
    const h = r.headers.authorization || ''
    const g = grantFor(h.startsWith('Bearer ') ? h.slice(7) : '')
    check(g && ['read', 'write'].includes(g.scope), '客户端未授权', 401)
    const name = arg(r.params).name
    check(Object.hasOwn(specs, name), '接口不存在', 404)
    return invoke(d, lib, g, name as Name, arg(r.body), String(r.headers['idempotency-key'] || ''))
  })
  return { app, d, lib, bk, teach }
}
