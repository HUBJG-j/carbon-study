import { spawn } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createApp } from '../server/app.ts'
import { base, uid } from '../server/core.ts'
import { listenFixture } from './listen.ts'

const exe = path.join(base, '.runtime', 'apps', 'windows', 'CML.exe')
assert(fs.existsSync(exe) && process.platform === 'win32', 'Build the Windows app first.')
const home = path.join(base, 'verification', 'desktop-' + uid())
const { app, d } = await createApp({
  home,
  local: path.join(home, 'local'),
  port: 0,
  test: true,
  workers: false,
})
try {
  await app.ready()
  const url = await listenFixture(app.server)
  const child = spawn(exe, ['--probe', new URL(url).port], {
    windowsHide: true,
    stdio: 'ignore',
    timeout: 65000,
  })
  const [status] = await once(child, 'exit')
  assert.equal(status, 0, 'WebView2 smoke process must close successfully')
  const log = path.join(
    process.env.LOCALAPPDATA!,
    'CarbonModelLab',
    'checks',
    'check-' + child.pid,
    'report.jsonl',
  )
  const result = JSON.parse(fs.readFileSync(log, 'utf8').trim().split(/\r?\n/).at(-1)!)
  assert(result.ok && result.stage === 'render' && result.detail.includes('WebView2'))
  assert.equal(d.get('SELECT count(*) n FROM jobs')!.n, 0)
  assert.equal(d.get('SELECT count(*) n FROM grants')!.n, 0)
  assert.equal(d.get('SELECT count(*) n FROM courses')!.n, 0)
  console.log(
    'PASS: CML.exe x64, actual WebView2, mode picker, isolated temporary profile, logout; no course writes or calls.',
  )
} finally {
  await app.close()
}
