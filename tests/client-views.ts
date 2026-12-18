import { chromium, webkit, devices, type Page } from 'playwright-core'
import { createServer } from 'node:http'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import path from 'node:path'
import { base, uid, hash } from '../server/core.ts'
import { createApp } from '../server/app.ts'
import { listenFixture } from './listen.ts'
import { mockHost } from './lesson-fixture.ts'
import { clientVersion } from '../server/clients.ts'

const folder = path.join(base, 'verification', 'client-' + uid()),
  output = path.join(base, 'verification', 'app-build')
const local = path.join(folder, 'config'),
  release = path.join(local, 'test-clients', 'android')
fs.mkdirSync(release, { recursive: true })
fs.mkdirSync(output, { recursive: true })
const fixture = Buffer.alloc(32000, 0)
fixture.writeUInt32LE(0x04034b50)
fs.writeFileSync(path.join(release, 'CML-Android.apk'), fixture)
fs.writeFileSync(
  path.join(release, 'release.json'),
  JSON.stringify({
    version: clientVersion,
    code: 20100,
    sha256: hash(fixture),
    size: fixture.length,
    certificate: 'b'.repeat(64),
  }),
)
const tailURL = 'https://training.example.ts.net:8443'
const { app, d, teach } = await createApp({
  test: true,
  home: path.join(folder, 'lab'),
  local,
  tailURL,
  port: 0,
  workers: false,
  noEvents: true,
})
const calls = mockHost(teach, true)
const course = d.edit({
  op: 'course.create',
  title: '数学 · 一次函数',
  revision: d.rev(),
  tasks: [{ title: '斜率与变化量', minutes: 30 }],
}).id!
await app.ready()
const url = await listenFixture(app.server)
const privateView = createServer(async (req, res) => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk)
  const response = await app.inject({
    method: req.method as 'GET' | 'POST',
    url: req.url!,
    headers: { ...req.headers, host: new URL(tailURL).host, origin: tailURL, 'x-forwarded-proto': 'https' },
    ...(chunks.length ? { payload: Buffer.concat(chunks) } : {}),
  })
  const headers = { ...response.headers }
  delete headers['transfer-encoding']
  delete headers.connection
  if (process.env.CML_CLIENT_TRACE)
    console.log(
      req.method,
      req.url?.split('?')[0],
      response.statusCode,
      headers['content-type'],
      response.rawPayload.length,
      headers['content-encoding'],
    )
  // Only the synthetic loopback fixture uses HTTP. The actual private endpoint must issue Secure cookies.
  if (headers['set-cookie']) {
    assert(String(headers['set-cookie']).includes('Secure'))
    headers['set-cookie'] = String(headers['set-cookie']).replace('; Secure', '')
  }
  res.writeHead(response.statusCode, headers)
  res.end(response.rawPayload)
})
const phoneURL = await listenFixture(privateView)
const paths = [
  process.env.CML_BROWSER,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap((root) =>
      ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((f) =>
        path.join(root!, f),
      ),
    ),
]
const wantSafari = process.env.CML_WEBKIT === '1'
const browser = wantSafari
  ? await webkit.launch({ headless: true })
  : await chromium.launch({ executablePath: paths.find((v) => v && fs.existsSync(v)), headless: true })
const errors: string[] = []
function watch(page: Page) {
  page.setDefaultTimeout(wantSafari ? 60000 : 24000)
  page.on('response', (r) => {
    if (r.status() >= 400 && ![401, 403].includes(r.status()))
      errors.push('HTTP ' + r.status() + ' ' + new URL(r.url()).pathname)
  })
  page.on('console', (m) => {
    if (m.type() === 'error' && !/(401|403) \(|favicon/.test(m.text())) errors.push(m.text().slice(0, 180))
  })
  page.on('pageerror', (e) => errors.push(e.name + ': ' + e.message.slice(0, 130)))
  page.on('requestfailed', (r) => {
    if (process.env.CML_CLIENT_TRACE)
      console.warn('request failed', new URL(r.url()).pathname, r.failure()?.errorText)
  })
  page.on('request', (r) => {
    if (r.url().startsWith('http') && ![url, phoneURL].includes(new URL(r.url()).origin))
      errors.push('unexpected external request')
  })
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).last()
const snap = async (page: Page, label: string) => {
  await page.waitForTimeout(300)
  const extra = await page.evaluate(() =>
    Math.max(
      ...[
        document.documentElement,
        ...document.querySelectorAll<HTMLElement>(
          '.classroom,.lecture-top,.lobby-sheet,.lesson-panes,.grade-sheet,.live-class',
        ),
      ].map((el) => el.scrollWidth - el.clientWidth),
    ),
  )
  assert(extra < 3, 'overflow in ' + label + ': ' + extra + 'px')
  await page.screenshot({
    path: path.join(output, (wantSafari ? 'webkit-' : 'edge-') + label + '.png'),
    animations: 'disabled',
  })
}
const back = async (page: Page) => {
  const handled = await page.evaluate(
    () => !window.dispatchEvent(new Event('cml:back', { cancelable: true })),
  )
  assert.equal(handled, true)
}
try {
  const pc = await browser.newPage({
    viewport: { width: 1400, height: 1050 },
    locale: 'zh-CN',
    reducedMotion: 'reduce',
  })
  watch(pc)
  await pc.goto(url + '/#settings', { waitUntil: 'domcontentloaded' })
  await pc.getByAltText('客户端安装页二维码').waitFor()
  assert.equal(await pc.locator('.pairdisplay img').count(), 2)
  await pc.getByRole('button', { name: '时间预算', exact: true }).first().click()
  await pc.locator('.dialog input').nth(1).focus()
  await pc.waitForTimeout(150)
  assert(
    await pc
      .locator('.dialog input')
      .nth(1)
      .evaluate((el) => el === document.activeElement),
  )
  await back(pc)
  await pc.locator('.dialog').waitFor({ state: 'hidden' })
  assert.equal(await pc.locator('.install-clients a').getAttribute('href'), '/install/CML-Android.apk')
  await pc.locator('.install-clients').scrollIntoViewIfNeeded()
  await snap(pc, 'client-settings')
  const apple = await browser.newPage({
    ...devices['iPad Pro 11'],
    deviceScaleFactor: 1,
    viewport: { width: 834, height: 1194 },
    locale: 'zh-CN',
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  watch(apple)
  await apple.goto(phoneURL + '/install')
  assert.match(await apple.locator('h2').first().innerText(), /iPad/)
  await snap(apple, 'ipad-install')
  await Promise.all([
    apple.waitForURL(phoneURL + '/', { waitUntil: 'domcontentloaded' }),
    apple.getByRole('link', { name: '前往训练台首页' }).click(),
  ])
  await apple
    .locator('input[name=code]')
    .waitFor()
    .catch(async (e) => {
      console.error(
        'Fixture view',
        apple.url(),
        errors,
        (await apple.locator('body').innerText()).slice(0, 210),
      )
      throw e
    })
  assert.equal(await apple.locator('meta[name=apple-mobile-web-app-capable]').getAttribute('content'), 'yes')
  assert.equal(
    await apple.locator('link[rel=apple-touch-icon]').getAttribute('href'),
    '/apple-touch-icon.png',
  )
  assert.equal(
    await apple.evaluate(async () => (await (await fetch('/manifest.webmanifest')).json()).display),
    'standalone',
  )
  await snap(apple, 'ipad-pair')
  await button(pc, '生成配对码').click()
  const code = pc.locator('.pairdisplay strong').first()
  await code.waitFor()
  const digits = (await code.innerText()).replace(/\s/g, '')
  assert(digits.length === 8)
  await apple.locator('input[name=code]').fill(digits)
  await button(apple, '配对并打开').click()
  await apple.locator('.ai-button').waitFor()
  assert.equal(await apple.evaluate(async () => (await fetch('/api/settings')).status), 403)
  await apple.reload()
  await apple.locator('.ai-button').waitFor()
  await snap(apple, 'ipad-home')
  await button(apple, 'AI').click()
  await button(apple, 'AI 主讲').click()
  await apple.locator('.lobby-sheet').waitFor()
  await apple.getByLabel('主讲老师', { exact: true }).selectOption('codex')
  await apple.getByLabel('课堂模型', { exact: true }).selectOption('class-math')
  await snap(apple, 'ipad-lobby')
  assert.equal(calls.length, 0)
  await button(apple, '授权并开课').click()
  await apple.locator('.node-exercise').first().waitFor()
  await apple.locator('.node-exercise').first().getByRole('button', { name: '追问', exact: true }).click()
  await apple.locator('.side-stream').waitFor()
  await apple.setViewportSize({ width: 1194, height: 834 })
  await apple.getByLabel('旁支追问', { exact: true }).fill('为什么？')
  await button(apple, '发送追问').click()
  await apple.locator('.side-stream .node-conclusion').waitFor()
  await snap(apple, 'ipad-landscape-lesson')
  await back(apple)
  await apple.locator('.side-stream').waitFor({ state: 'hidden' })
  await button(apple, '查看课堂进度').click()
  await apple.locator('.dialog').waitFor()
  await back(apple)
  await apple.locator('.dialog').waitFor({ state: 'hidden' })
  await back(apple)
  await apple.locator('.classroom').waitFor({ state: 'hidden' })
  await apple.setViewportSize({ width: 694, height: 900 })
  await apple.goto(phoneURL + '/#flow/' + course)
  await apple.locator('.flow-summary').first().click()
  await snap(apple, 'ipad-split-flow')
  const phone = await browser.newPage({
    userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/130 Mobile Safari/537.36',
    viewport: { width: 390, height: 842 },
    isMobile: true,
    hasTouch: true,
    locale: 'zh-CN',
  })
  watch(phone)
  await phone.goto(phoneURL + '/install')
  assert.equal(await phone.locator('h2').first().innerText(), 'Android')
  const deep = await phone.getByRole('link', { name: '用安卓版打开' }).getAttribute('href')
  assert.equal(new URL(deep!).searchParams.get('server'), tailURL)
  assert.equal(await phone.locator('a[download]').getAttribute('href'), '/install/CML-Android.apk')
  assert.equal(await phone.evaluate(async () => (await fetch('/api/state')).status), 401)
  await snap(phone, 'android-install')
  assert.equal(calls.length, 2)
  assert.deepEqual(errors, [])
  console.log(
    'PASS:',
    wantSafari ? 'WebKit' : 'Edge',
    browser.version(),
    'install QR and store-free pages, iPad pairing and reload, portrait/landscape lecture, back stack, split view, Android deep link and private access.',
  )
} finally {
  await browser.close()
  privateView.close()
  await app.close()
}
