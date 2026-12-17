import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { setTimeout as wait } from 'node:timers/promises'
import { base, uid } from '../server/core.ts'
import { createApp } from '../server/app.ts'
import { listenFixture } from './listen.ts'
import assert from 'node:assert/strict'

// A deterministic application-layer link simulator, not a claim about a particular phone.
// One fixed RTT per request and a bounded payload rate; no DNS/TCP/handshake simulation.
const rtt = Number(process.env.CML_TEST_RTT || 357),
  bytesPerSecond = Number(process.env.CML_TEST_BPS || 250000)
const root = path.resolve(base, 'verification', 'load-' + uid())
const examplePrivateURL = 'https://study.example.ts.net:8443'
let simulatePrivateNetwork = false
const { app, d } = await createApp({
  home: root,
  local: path.join(root, 'private'),
  port: 0,
  test: true,
  tailURL: examplePrivateURL,
  workers: false,
  noEvents: true, // The bounded request simulator is not a streaming HTTP proxy.
})
d.edit({
  op: 'course.create',
  title: '隔离样例 · 期末复习',
  revision: 0,
  tasks: [{ title: '线性方程组', minutes: 45 }],
})
await app.ready()
const entries: { url: string; status: number; bytes: number; at: number; encoding?: string }[] = []
const link = createServer(async (req, res) => {
  try {
    const raw: Buffer[] = []
    for await (const chunk of req) raw.push(chunk)
    const upstream = await app.inject({
      method: req.method as 'GET' | 'POST',
      url: req.url!,
      headers: simulatePrivateNetwork
        ? {
            ...req.headers,
            host: new URL(examplePrivateURL).host,
            origin: examplePrivateURL,
            'x-forwarded-proto': 'https',
          }
        : req.headers,
      payload: raw.length ? Buffer.concat(raw) : undefined,
    })
    const buf = upstream.rawPayload
    entries.push({
      url: req.url!,
      status: upstream.statusCode,
      bytes: buf.length,
      at: performance.now(),
      encoding: String(upstream.headers['content-encoding'] || 'identity'),
    })
    await wait(rtt + Math.round((buf.length * 1000) / bytesPerSecond))
    const headers = { ...upstream.headers }
    delete headers['transfer-encoding']
    delete headers.connection
    res.writeHead(upstream.statusCode, headers)
    res.end(buf)
  } catch {
    res.writeHead(500)
    res.end()
  }
})
const url = await listenFixture(link)
const executablePath =
  process.env.CML_BROWSER ||
  [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
    .filter(Boolean)
    .flatMap((p) =>
      ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((exe) =>
        path.join(p!, exe),
      ),
    )
    .find((p) => fs.existsSync(p))
const browser = await chromium.launch({ executablePath, headless: true })
const runs: Record<string, unknown>[] = []
try {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(20000)
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  const trials = ['cold', 'warm-1', 'warm-2']
  for (const trial of trials) {
    const t = performance.now()
    if (trial === 'cold') await p.goto(url, { waitUntil: 'commit' })
    else await p.reload({ waitUntil: 'commit' })
    await p.getByText('线性方程组', { exact: true }).first().waitFor({ state: 'visible' })
    const elapsed = Math.round(performance.now() - t)
    const traffic = entries
      .filter((e) => e.at >= t)
      .map(({ url, status, bytes, encoding }) => ({ url, status, bytes, encoding }))
    const out = {
      trial,
      elapsed,
      assetBytes: traffic.filter((a) => a.url.startsWith('/assets/')).reduce((n, a) => n + a.bytes, 0),
      apiTrips: traffic.filter((a) => a.url.startsWith('/api/')).length,
      traffic,
    }
    runs.push(out)
    console.log(trial, 'ms', elapsed, 'assets (bytes)', out.assetBytes, 'API trips', out.apiTrips)
    if (process.env.CML_FAST_CHECK === '1') {
      assert.equal(out.apiTrips, 1, 'one session + state bootstrap')
      if (trial === 'cold') assert(out.assetBytes <= 150000, 'compress initial assets to under 150 KB')
      else assert.equal(out.assetBytes, 0, 'do not redownload shell bundles on repeat navigation')
    }
    await p.evaluate(async () => {
      await navigator.serviceWorker.ready
    })
    await wait(rtt * 2 + 300)
  }
  assert.deepEqual(errors, [])
  const writeStarted = performance.now()
  await p.locator('.taskline .check').first().click()
  await p.getByRole('button', { name: '保存学习记录', exact: true }).click()
  await p.locator('.taskline.done').first().waitFor()
  const writes = entries.filter((e) => e.url.startsWith('/api/') && e.at >= writeStarted)
  console.log('write trips', writes.map((x) => x.url).join(','))
  if (process.env.CML_FAST_CHECK === '1')
    assert.deepEqual(
      writes.map((x) => x.url),
      ['/api/action'],
    )
  if (process.env.CML_FAST_CHECK === '1') {
    await p.context().setOffline(true)
    await p.reload({ waitUntil: 'domcontentloaded' })
    await p.getByRole('button', { name: '重新连接' }).waitFor()
    assert.equal(
      await p.getByText('线性方程组', { exact: true }).count(),
      0,
      'the offline public shell must contain no personal task',
    )
    await p.context().setOffline(false)
    await p.getByRole('button', { name: '重新连接' }).click()
    await p.getByText('线性方程组', { exact: true }).first().waitFor()
    // Exercise the phone-only connection panel via the isolated test server.
    const local = await app.inject({
      method: 'POST',
      url: '/api/session',
      headers: { 'x-cml': '1' },
      payload: {},
    })
    const owner = { cookie: String(local.headers['set-cookie']).split(';')[0], 'x-cml': '1' }
    const issue = await app.inject({ method: 'POST', url: '/api/settings/pair', headers: owner, payload: {} })
    simulatePrivateNetwork = true
    await p.reload({ waitUntil: 'domcontentloaded' })
    await p.getByPlaceholder('8 位配对码').fill(issue.json().code)
    await p.getByRole('button', { name: '配对并打开' }).click()
    await p.getByText('线性方程组', { exact: true }).first().waitFor()
    await p.reload({ waitUntil: 'domcontentloaded' })
    await p.getByText('线性方程组', { exact: true }).first().waitFor()
    await p.getByRole('button', { name: '更多', exact: true }).click()
    await p.locator('.footrail nav button').click()
    await p.getByRole('button', { name: '测一下连接' }).click()
    await p.getByText(/往返中位数/).waitFor()
    const summary = await p.getByText(/往返中位数/).innerText()
    console.log('isolated phone diagnostics:', summary)
    assert.equal(entries.filter((e) => e.url === '/api/health').length, 3)
    fs.mkdirSync(path.join(base, 'verification', 'screens'), { recursive: true })
    await p.screenshot({
      path: path.join(base, 'verification', 'screens', 'phone-speed.png'),
      fullPage: true,
    })
    const device = d.get("SELECT id FROM grants WHERE scope='device'")!
    await app.inject({
      method: 'POST',
      url: '/api/settings/revoke',
      headers: owner,
      payload: { id: device.id, confirm: true },
    })
    await p.reload({ waitUntil: 'domcontentloaded' })
    await p.getByPlaceholder('8 位配对码').waitFor()
    assert.equal(await p.getByText('线性方程组', { exact: true }).count(), 0)
    assert.deepEqual(errors, [])
  }
  const label = process.env.CML_FAST_CHECK === '1' ? 'optimized' : 'baseline'
  fs.writeFileSync(
    path.join(base, 'verification', 'simulated-link-' + label + '.json'),
    JSON.stringify({ rtt, bytesPerSecond, runs, writeTrips: writes.map((x) => x.url) }, null, 2),
  )
} finally {
  await browser.close()
  link.close()
  await app.close()
}
