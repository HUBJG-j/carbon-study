import test from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { listenFixture } from './listen.ts'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { setTimeout as wait } from 'node:timers/promises'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { base, uid, type Row } from '../server/core.ts'
import { createApp } from '../server/app.ts'
import { context, specs } from '../server/tools.ts'
import { dayKey } from '../shared.ts'
async function setup(t: any) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cml-server-'))
  const home = path.join(folder, 'main'),
    tailURL = 'https://training.example.ts.net:8443'
  const services = await createApp({
    port: 0,
    home,
    tailURL,
    local: path.join(folder, 'private'),
    workers: false,
    test: true,
  })
  const { app, d } = services
  await app.ready()
  const url = await listenFixture(app.server)
  t.after(async () => {
    await app.close()
    if (path.dirname(folder) === os.tmpdir() && path.basename(folder).startsWith('cml-server-'))
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 })
  })
  const session = await app.inject({
    url: '/api/session',
    method: 'POST',
    headers: { 'x-cml': '1' },
    payload: {},
  })
  assert.equal(session.statusCode, 200, session.body)
  const cookie = String(session.headers['set-cookie']).split(';')[0]
  const get = (url: string) => app.inject({ url: '/api/' + url, headers: { cookie } })
  const post = (url: string, payload: Row) =>
    app.inject({ url: '/api/' + url, headers: { cookie, 'x-cml': '1' }, method: 'POST', payload })
  const cid = d.edit({
    op: 'course.create',
    revision: d.rev(),
    title: '数学测试',
    tasks: [{ title: '消元', minutes: 60 }],
  }).id!
  const c = d.course(cid),
    task = c.tasks[0].id
  async function grant(scope = 'write') {
    const r = await post('settings/grant', {
      label: '测试客户端',
      course: c.id,
      scope,
      days: 2,
      confirm: true,
    })
    assert.equal(r.statusCode, 200)
    return r.json().token
  }
  const tool = (name: string, body: Row, token: string, rid = uid()) =>
    app.inject({
      url: '/api/v1/' + name,
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'idempotency-key': rid },
      payload: { course: cid, ...body },
    })
  return { ...services, c, task, url, get, post, cookie, grant, tool, tailURL }
}
test('paired phone uses the same state and cannot change local services or manage external grants', async (t) => {
  const { app, c, post, get, task, d, tailURL } = await setup(t)
  const headers = { host: new URL(tailURL).host, origin: tailURL, 'x-forwarded-proto': 'https', 'x-cml': '1' }
  const session = (code: string) =>
    app.inject({ url: '/api/session', method: 'POST', headers, payload: { code, bootstrap: true } })
  const req = async () => app.inject({ url: '/api/state', headers })
  assert.equal((await req()).statusCode, 401)
  assert.deepEqual((await session('')).json(), { local: false, paired: false })
  const pin = (await post('settings/pair', {})).json().code
  const paired = await session(pin)
  assert.equal(paired.statusCode, 200)
  assert.equal(paired.json().state.local, false)
  assert.equal(paired.json().state.courses[0].id, c.id)
  assert.equal(paired.json().state.backup.folder, undefined)
  assert(String(paired.headers['cache-control']).includes('no-store'))
  assert(String(paired.headers['set-cookie']).includes('Secure'))
  assert.equal((await session(pin)).statusCode, 401)
  const cookie = String(paired.headers['set-cookie']).split(';')[0]
  const mobile = { ...headers, cookie }
  const conditional = '/api/state?since=' + encodeURIComponent(paired.json().state.syncTag)
  assert.deepEqual((await app.inject({ url: conditional, headers: mobile })).json(), { unchanged: true })
  const write = await app.inject({
    url: '/api/action',
    method: 'POST',
    headers: mobile,
    payload: {
      op: 'task.log',
      course: c.id,
      task,
      credit: 22,
      minutes: 21,
      revision: d.rev(),
      withState: true,
    },
  })
  assert.equal(write.statusCode, 200, write.body)
  assert.equal(write.json().state.courses[0].tasks[0].done, 22)
  assert.equal((await app.inject({ url: conditional, headers: mobile })).json().courses[0].tasks[0].done, 22)
  assert.equal((await get('state')).json().courses[0].tasks[0].done, 22)
  assert.equal((await app.inject({ url: '/api/settings', headers: mobile })).statusCode, 403)
  assert.equal(
    (await app.inject({ url: '/api/settings/pair', headers: mobile, method: 'POST', payload: {} }))
      .statusCode,
    403,
  )
  const g = (await get('settings')).json().grants.find((g: Row) => g.scope === 'device')
  await post('settings/revoke', { id: g.id, confirm: true })
  assert.equal((await app.inject({ url: '/api/state', headers: mobile })).statusCode, 401)
  assert.deepEqual(
    (
      await app.inject({ url: '/api/session', method: 'POST', headers: mobile, payload: { bootstrap: true } })
    ).json(),
    { local: false, paired: false },
  )
})
test('public build files negotiate compression and cache by content hash; private responses do not', async (t) => {
  const { app, get, post } = await setup(t)
  const html = await app.inject({ url: '/' })
  assert.match(html.body, /__cmlOpening/)
  assert.match(String(html.headers['content-security-policy']), /sha256-/)
  const name = html.body.match(/src="(\/assets\/index-[^"]+\.js)"/)?.[1]
  assert(name)
  for (const enc of ['br', 'gzip', 'identity']) {
    const r: import('light-my-request').Response = await app.inject({
      url: name,
      headers: { 'accept-encoding': enc },
    })
    assert.equal(r.statusCode, 200)
    assert.match(String(r.headers['cache-control']), /immutable/)
    assert.match(String(r.headers.vary), /Accept-Encoding/i)
    if (enc !== 'identity') {
      assert.equal(r.headers['content-encoding'], enc)
      assert(r.rawPayload.length < 150000)
    }
  }
  const sw = await app.inject({ url: '/sw.js' })
  assert(!sw.body.includes('__CML_BUILD__'))
  assert(sw.body.includes(name))
  assert(!String(sw.headers['cache-control']).includes('immutable'))
  assert.match((await get('state')).headers['cache-control'] as string, /no-store/)
  assert.match((await post('session', { bootstrap: true })).headers['cache-control'] as string, /no-store/)
})
test('large course views compress over paired links without caching private content', async (t) => {
  const { d, c, app, cookie } = await setup(t)
  d.edit({
    op: 'task.update',
    course: c.id,
    task: c.tasks[0].id,
    revision: d.rev(),
    note: '课堂讨论'.repeat(3600),
  })
  for (const encoding of ['gzip', 'gzip;q=0, br']) {
    const response = await app.inject({ url: '/api/state', headers: { cookie, 'accept-encoding': encoding } })
    assert.equal(response.statusCode, 200)
    assert.match(String(response.headers['cache-control']), /no-store/)
    if (encoding === 'gzip') {
      assert.equal(response.headers['content-encoding'], 'gzip')
      assert.equal(
        JSON.parse(gunzipSync(response.rawPayload).toString('utf8')).courses[0].tasks[0].note.length,
        14400,
      )
    } else assert(!response.headers['content-encoding'])
  }
})
test('grants bind to one branch, read-only rights, idempotency and owner-confirmed proposals', async (t) => {
  const { d, c, grant, tool, post, task, get } = await setup(t)
  const read = await grant('read'),
    write = await grant()
  const q = { layer: '知识', text: '两个行向量成比例', task }
  assert.equal((await tool('get_learning_context', { task }, read)).statusCode, 200)
  assert.equal((await tool('append_memory', q, read)).statusCode, 403)
  const id = uid()
  const first = await tool('append_memory', q, write, id)
  assert.equal(first.statusCode, 200)
  const again = await tool('append_memory', q, write, id)
  assert.equal(again.json().id, first.json().id)
  assert.equal(d.memories(d.course(c.id)).length, 1)
  assert.equal(d.memories(d.course(c.id))[0].confirmed, false)
  assert.equal((await tool('append_memory', { ...q, text: 'changed' }, write, id)).statusCode, 409)
  const another = d.edit({ op: 'course.create', revision: d.rev(), title: '另一门课程' })
  assert.equal((await tool('get_learning_context', { course: another.id }, read)).statusCode, 403)
  const r = await tool('update_progress', { task, minutes: 13, credit: 12, mastery: 50 }, write)
  assert(r.json().pending)
  assert.equal(d.course(c.id).tasks[0].done, 0)
  await post('action', { op: 'proposal', id: r.json().id, accept: true, revision: d.rev() })
  assert.equal(d.course(c.id).tasks[0].done, 12)
  const p = await tool(
    'update_plan',
    { slots: [{ course: c.id, task, minutes: 20, day: dayKey(), locked: true }] },
    write,
  )
  assert(p.json().pending)
  assert.equal(d.course(c.id).slots.length, 0)
  assert.equal(
    (await post('action', { op: 'proposal', id: p.json().id, accept: true, revision: d.rev() })).statusCode,
    200,
  )
  assert.equal(d.course(c.id).slots[0].minutes, 20)
  const cp = await tool('create_checkpoint', { label: '外部节点' }, write)
  assert.equal(cp.json().head, d.course(c.id).head)
  d.edit({ op: 'fork', course: c.id, label: '新路线', revision: d.rev(), checkpoint: c.head })
  assert.equal((await tool('resume_learning', {}, write)).statusCode, 403)
  const other = await grant()
  assert.equal((await tool('resume_learning', { checkpoint: cp.json().head }, other)).statusCode, 403)
  const state = (await get('state')).json()
  assert(!JSON.stringify(state).includes(other))
})
test('REST all file boundaries, source locators, original range reads, manual corrections', async (t) => {
  const { d, lib, c, grant, tool, get, post, app, cookie } = await setup(t)
  const write = await grant()
  const o = await tool('add_material', { text: '矩阵的秩', name: '课堂.txt' }, write)
  assert.equal(o.statusCode, 200, o.body)
  const id = o.json().version
  d.run("INSERT INTO parts(version,ord,loc,body,start,end) VALUES(?,1,'第 9 页','矩阵的秩',10,25)", id)
  d.run("UPDATE versions SET status='ready' WHERE id=?", id)
  const search = await tool('search_materials', { query: '矩阵' }, write)
  assert.equal(search.json().hits[0].version, id)
  assert.equal((await tool('read_material', { version: id, page: 9 }, write)).json().parts[0].loc, '第 9 页')
  assert.equal((await tool('read_material', { version: id, page: 7 }, write)).json().parts.length, 0)
  assert.equal(
    (await tool('read_material', { version: id, section: '第 9 页' }, write)).json().parts.length,
    1,
  )
  assert.equal(
    (await tool('read_material', { version: id, section: '另一节' }, write)).json().parts.length,
    0,
  )
  assert.equal((await tool('read_material', { version: id, start: 20, end: 15 }, write)).statusCode, 400)
  const sourced = await tool(
    'append_memory',
    { layer: '接力', text: '回到第九页的定义', source: ['part:' + id + ':1'] },
    write,
  )
  assert.equal(sourced.statusCode, 200)
  assert.equal((await get('history/' + c.id)).json().citations[sourced.json().id][0].loc, '第 9 页')
  assert.equal(
    (
      await tool(
        'append_memory',
        { layer: '知识', text: '错误的引用', source: ['part:' + id + ':44'] },
        write,
      )
    ).statusCode,
    400,
  )
  assert.equal(
    (await tool('read_material', { version: id, start: 14, end: 22 }, write)).json().parts.length,
    1,
  )
  assert.equal((await tool('read_material', { version: id, start: 26 }, write)).json().parts.length, 0)
  const f = await get('file/' + c.id + '/' + id + '?download=1')
  assert.equal(f.statusCode, 200, f.body)
  assert.equal(f.rawPayload.toString('utf8'), '矩阵的秩')
  const corrected = await post('correct', {
    course: c.id,
    version: id,
    revision: d.rev(),
    ord: 1,
    body: '矩阵的非零行',
  })
  assert.equal(corrected.statusCode, 200)
  assert.equal(d.course(c.id).materials[0].versions.length, 2)
  const v = await lib.importStream(
    { course: c.id, branch: c.branch },
    'speech.wav',
    Readable.from([Buffer.from('RIFF0123456789')]),
  )
  const bytes = await app.inject({
    url: '/api/file/' + c.id + '/' + v.version,
    headers: { cookie, range: 'bytes=4-7' },
  })
  assert.equal(bytes.statusCode, 206)
  assert.equal(bytes.body, '0123')
  const read = await get('file/' + c.id + '/' + v.version)
  assert.equal(read.headers['accept-ranges'], 'bytes')
  assert.equal(read.statusCode, 200)
  const denied = await post('web', {
    url: 'http://127.0.0.1/',
    branch: c.branch,
    course: c.id,
    confirm: true,
  })
  assert.equal(denied.statusCode, 400)
})
test('a real stdio MCP client discovers learning tools, reads the flow, and roundtrips memory and a dated training proposal through REST', async (t) => {
  const { url, c, grant, tool, d, post, task } = await setup(t)
  const value = await grant()
  const wire = new StdioClientTransport({
    command: process.execPath,
    args: ['--no-warnings', path.join(base, 'server', 'mcp.ts')],
    env: { CML_URL: url, CML_TOKEN: value },
    stderr: 'pipe',
  })
  const client = new Client({ name: 'cml-roundtrip', version: '1.0.0' })
  try {
    await client.connect(wire)
    const names = (await client.listTools()).tools.map((h) => h.name).sort()
    assert.deepEqual(names, Object.keys(specs).sort())
    const flow = await client.callTool({
      name: 'get_learning_flow',
      arguments: { course: c.id, branch: c.branch },
    })
    assert(!flow.isError && JSON.stringify(flow.content).includes('cml.flow/1'))
    const write = await client.callTool({
      name: 'append_memory',
      arguments: { course: c.id, layer: '接力', text: '接续测试曲线', requestId: uid() },
    })
    assert(!write.isError, JSON.stringify(write.content))
    const r = await tool('search_memory', { query: '曲线' }, value)
    assert.equal(r.json()[0].text, '接续测试曲线')
    const requestId = uid()
    const change = {
      tasks: [{ key: 'review', title: '次日练习', day: 'tomorrow', minutes: 25 }],
      taskUpdates: [{ task, status: 'in_progress', percent: 50, reason: '已核实一半' }],
    }
    const train = await client.callTool({
      name: 'manage_training',
      arguments: { course: c.id, requestId, ...change },
    })
    assert(!train.isError, JSON.stringify(train.content))
    const same = await tool('manage_training', change, value, requestId)
    assert.equal(same.statusCode, 200, same.body)
    const { id, pending } = same.json()
    assert(pending && JSON.stringify(train.content).includes(id))
    assert.equal(d.snapshot().proposals.length, 1)
    assert.equal(d.course(c.id).tasks.length, 1)
    assert.equal(d.course(c.id).tasks[0].done, 0)
    const accepted = await post('action', { op: 'proposal', id, revision: d.rev(), accept: true })
    assert.equal(accepted.statusCode, 200, accepted.body)
    const ctx = (await tool('get_learning_context', {}, value)).json()
    assert.equal(ctx.tasks[0].completed, 30)
    assert.equal(ctx.tasks[1].training.day, ctx.schedule.tomorrow)
    assert.equal(ctx.schedule.assignments[0].minutes, 25)
    assert.equal(ctx.recentStudy.at(-1).minutes, 0)
  } finally {
    await client.close()
  }
})
test('preview does not invoke a model; isolated HTTP teaching adapter persists full response, handoff and proposal', async (t) => {
  const { d, c, task, post, teach } = await setup(t)
  let calls = 0
  const mock = createServer((req, res) => {
    calls++
    let raw = ''
    req.on('data', (b) => (raw += b))
    req.on('end', () => {
      assert(raw.includes('一步一步教'))
      assert(!raw.includes('另一个分支的答案'))
      const content = JSON.stringify({
        answer: '请先写出第一步。',
        memories: [{ layer: '接力', text: '下一节检查行交换' }],
        progress: { minutes: 5, credit: 5 },
      })
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ choices: [{ message: { content } }] }))
    })
  })
  await listenFixture(mock)
  t.after(() => mock.close())
  const url = 'http://127.0.0.1:' + (mock.address() as any).port + '/v1'
  const p = await post('settings/provider', { label: '本地协议测试', model: 'example', url })
  const args = {
    course: c.id,
    branch: c.branch,
    task,
    head: c.head,
    materials: [],
    agent: p.json().id,
    question: '一步一步教',
  }
  const preview = await post('teach/preview', args)
  assert.equal(preview.statusCode, 200)
  assert.equal(calls, 0)
  assert.equal((await post('teach', args)).statusCode, 400)
  assert.equal((await post('teach', { ...args, confirm: true, proof: '0'.repeat(64) })).statusCode, 409)
  assert.equal(calls, 0)
  const s = await post('teach', { ...args, confirm: true, proof: preview.json().proof })
  assert.equal(s.statusCode, 200, s.body)
  const j = s.json().id
  for (let i = 0; i < 70 && teach.job(j).status !== 'completed'; i++) await wait(50)
  assert.equal(teach.job(j).status, 'completed')
  assert.equal(calls, 1)
  assert.equal(d.course(c.id).tasks[0].done, 0)
  assert.equal(d.snapshot().proposals.length, 1)
  assert(context(d, d.course(c.id), task).memory.some((m) => m.text === '下一节检查行交换'))
  assert.equal((await post('teach', { ...args, confirm: true, proof: preview.json().proof })).statusCode, 409)
  assert.equal(calls, 1)
})
test('a saved job is polled rather than reissued, resumed IDs stay on their own learning branch', async (t) => {
  const { d, c, teach, task } = await setup(t)
  const prompts: Row[] = []
  let responses = 0
  teach.mesh.call = async (method: string, args: Row) => {
    if (method === 'mesh_job')
      return {
        jobId: args.jobId,
        status: 'completed',
        sessionId: 'test-native-' + ++responses,
        reply: '第 ' + responses + ' 次教学',
      }
    prompts.push(args)
    return { status: 'running', jobId: uid() }
  }
  const fire = async (course = c, newThread = false) => {
    const j = await teach.start({
      course: course.id,
      branch: course.branch,
      head: course.head,
      agent: 'codex',
      task,
      question: '继续',
      confirm: true,
      newThread,
    })
    await wait(20)
    const running = teach.job(j.id)
    assert(running.jobId)
    await teach.pollOne(running)
    assert.equal(teach.job(j.id).status, 'completed')
    return running
  }
  const first = await fire()
  await fire(d.course(c.id))
  assert.equal(prompts.length, 2)
  assert.equal(prompts[1].sessionId, 'test-native-1')
  assert.equal(prompts[1].parentJobId, first.jobId)
  await fire(d.course(c.id), true)
  assert.equal(prompts[2].sessionId, undefined)
  assert(prompts[2].prompt.includes('第 2 次教学'))
  d.edit({ op: 'fork', revision: d.rev(), course: c.id, label: '从头学习', checkpoint: c.head })
  await fire(d.course(c.id))
  assert.equal(prompts[3].sessionId, undefined)
  assert(!prompts[3].prompt.includes('第 2 次教学'))
})
test('manual teaching round and readable exports never leak a future branch into a previous snapshot', async (t) => {
  const { d, c, task, get, post } = await setup(t)
  const write = await post('teach/manual', {
    course: c.id,
    head: c.head,
    branch: c.branch,
    task,
    question: '说明思路',
    response: '仅原线可见的解答',
    next: '进入下一章',
  })
  assert.equal(write.statusCode, 200)
  const head = d.course(c.id).head
  const md = await get('export/' + c.id + '/md?head=' + head)
  assert.equal(md.statusCode, 200)
  assert(md.body.includes('仅原线可见的解答'))
  const r = await post('settings/save-route', { course: c.id, head })
  assert.equal(r.statusCode, 200)
  assert(fs.readFileSync(d.where('memory', r.json().markdown), 'utf8').includes('进入下一章'))
  assert.equal(d.all('SELECT * FROM jobs').length, 0)
  d.edit({ op: 'fork', course: c.id, revision: d.rev(), label: '独立验算', checkpoint: c.head })
  assert.equal((await get('export/' + c.id + '/md?head=' + head)).statusCode, 409)
  const old = await get('export/' + c.id + '/json?head=' + d.course(c.id).head)
  assert.equal(old.statusCode, 200)
  assert(!old.body.includes('仅原线可见的解答'))
  assert(!old.body.includes('进入下一章'))
})
test('a running job completing after route switch is attributed only to its original branch', async (t) => {
  const { d, c, task, teach } = await setup(t)
  teach.mesh.call = async () => ({ jobId: uid(), status: 'running' })
  const request = await teach.start({
    agent: 'codex',
    course: c.id,
    task,
    question: '原路线问题',
    head: c.head,
    branch: c.branch,
    confirm: true,
  })
  await wait(20)
  const j = teach.job(request.id)
  d.edit({ revision: d.rev(), op: 'fork', course: c.id, checkpoint: c.head, label: '不看答案' })
  teach.receive(j, { jobId: j.jobId, status: 'completed', reply: '仅留在原路线的答案' })
  assert(!JSON.stringify(context(d, d.course(c.id))).includes('仅留在原路线的答案'))
  assert.equal(d.snapshot().jobs.length, 0)
  d.edit({ op: 'switch', course: c.id, target: c.branch, revision: d.rev() })
  assert(JSON.stringify(context(d, d.course(c.id))).includes('仅留在原路线的答案'))
  const count = d.course(c.id).entries.length
  teach.receive(j, { jobId: j.jobId, status: 'completed', reply: '仅留在原路线的答案' })
  assert.equal(d.course(c.id).entries.length, count, 'completed response must not be stored twice')
})
