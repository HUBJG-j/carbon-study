// Test the actual ZIP extraction, with a disposable Windows profile and no foreground browser.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as wait } from 'node:timers/promises'
import { once } from 'node:events'
import { listenFixture } from '../tests/listen.ts'

const cwd = path.resolve(process.argv[2])
const version = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version
assert.equal(path.basename(cwd), 'CML-Windows-Starter-' + version)
assert(!fs.existsSync(path.join(cwd, '.runtime')), 'Use a fresh extraction, not a used copy.')
const profile = fs.mkdtempSync(path.join(path.dirname(cwd), 'CML profile-'))
const probe = net.createServer()
const url = await listenFixture(probe)
const env = { ...process.env, USERPROFILE: profile, CML_NO_BROWSER: '1', CML_PORT: new URL(url).port }
const run = { cwd, env, windowsHide: true }
const home = execFileSync(process.execPath, ['-p', 'require("node:os").homedir()'], run).toString().trim()
assert.equal(home, profile, 'Test profile was not isolated')
const entry = ['--disable-warning=ExperimentalWarning', 'server/starter.mjs']
try {
  const conflict = spawn(process.execPath, entry, { ...run, stdio: 'ignore' })
  assert.equal((await once(conflict, 'exit'))[0], 1)
  assert(!fs.existsSync(path.join(profile, 'CML-Study')))
} finally {
  await new Promise((ok) => probe.close(ok))
}
const key = path.join(cwd, '.runtime', 'shutdown.key')
const title = '函数练习'
const post = (endpoint, body, extra = {}) =>
  fetch(url + '/api/' + endpoint, {
    method: 'POST',
    headers: { 'x-cml': '1', 'content-type': 'application/json', ...extra },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  })
for (let pass = 0; pass < 2; pass++) {
  const child = pass
    ? spawn(process.execPath, entry, run)
    : spawn(process.env.ComSpec, ['/d', '/c', 'Start-CML.cmd'], run)
  child.stdin.end()
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (b) => (output += b))
  const done = once(child, 'exit')
  try {
    for (let n = 0; n < 150 && child.exitCode === null && !fs.existsSync(key); n++) await wait(100)
    assert(fs.existsSync(key), 'Starter did not become ready: ' + output)
    const health = await (await fetch(url + '/api/health')).json()
    assert.deepEqual(health, { ok: true, service: 'carbon-model-lab', version })
    assert.equal((await fetch(url + '/api/state')).status, 401)
    const html = await (await fetch(url)).text()
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)]
    assert(assets.length >= 2)
    for (const [, file] of assets) assert.equal((await fetch(url + file)).status, 200)
    const session = await post('session', { bootstrap: true })
    const { local, state } = await session.json()
    assert(local)
    assert.equal(state.courses.length, pass)
    if (!pass) {
      const cookie = session.headers.get('set-cookie').split(';')[0]
      const made = await post(
        'action',
        {
          op: 'course.create',
          revision: 0,
          title,
          tasks: [{ title: '画图', minutes: 15 }],
        },
        { cookie },
      )
      assert.equal(made.status, 200, await made.text())
    } else {
      assert.equal(state.courses[0].title, title)
      assert.equal(state.courses[0].tasks[0].minutes, 15)
    }
    assert(fs.existsSync(path.join(profile, 'CML-Study', 'Library', 'database', 'carbon.sqlite')))
  } finally {
    if (fs.existsSync(key)) {
      const reply = await post('local-stop', {}, { 'x-cml-stop': fs.readFileSync(key, 'utf8') })
      assert.equal(reply.status, 200)
    }
    const [code] = await Promise.race([done, wait(15000, [null], { ref: false })])
    assert.equal(code, 0, output)
    assert(!fs.existsSync(key))
  }
}
console.log('PASS: extracted CMD, port conflict, loopback session, UI, course creation, stop and restart.')
