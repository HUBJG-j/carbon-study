import fs from 'node:fs'
import path from 'node:path'
import { chromium, type Page } from 'playwright-core'
import assert from 'node:assert/strict'
import { base, uid } from '../server/core.ts'
import { createApp } from '../server/app.ts'
import { listenFixture } from './listen.ts'
import { mockHost } from './lesson-fixture.ts'
import { graph } from '../server/flow.ts'
const candidates = [
  process.env.CML_BROWSER,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap((root) =>
      ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((f) =>
        path.join(root!, f),
      ),
    ),
]
const root = path.join(base, 'verification', 'class-ui-' + uid()),
  screens = path.join(base, 'verification', 'classroom-screens')
fs.mkdirSync(screens, { recursive: true })
const { app, d, teach } = await createApp({
  home: root,
  port: 0,
  test: true,
  local: path.join(root, 'private'),
  workers: false,
})
await app.ready()
const url = await listenFixture(app.server)
const calls = mockHost(teach, true)
const course = d.edit({
  op: 'course.create',
  revision: d.rev(),
  title: '数学 · 函数的变化',
  tasks: [{ title: '一次函数与图像', chapter: '第二章', minutes: 50 }],
}).id!
const c = () => d.course(course)
d.edit({
  op: 'task.log',
  revision: d.rev(),
  course,
  task: c().tasks[0].id,
  credit: 5,
  minutes: 6,
  detail: '预习直线图像',
})
const browser = await chromium.launch({
  executablePath: candidates.find((p) => p && fs.existsSync(p)),
  headless: true,
})
const desk = await browser.newPage({
  viewport: { width: 1380, height: 938 },
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
const mobile = await browser.newPage({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 1,
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
const errors: string[] = []
const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).last()
const shot = async (p: Page, name: string) => {
  await p.waitForTimeout(150)
  await p.screenshot({ path: path.join(screens, name + '.png'), animations: 'disabled' })
  const bad = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll<HTMLElement>(
        '.classroom,.lesson-stream,.lecture-scroll,.lecture-column,.live-class,.class-progress,.class-write,.lesson-article',
      ),
    ]
      .filter((el) => el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(bad, [], name + ' scroll overflow: ' + JSON.stringify(bad))
}
for (const p of [desk, mobile]) {
  p.setDefaultTimeout(12500)
  p.on('pageerror', (e) => errors.push(e.message.slice(0, 250)))
  p.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('favicon'))
      console.warn('Console:', m.text().slice(0, 180))
  })
  p.on('response', (r) => {
    if (r.status() >= 400) console.warn('HTTP', r.status(), r.url().replace(url, ''))
  })
  p.on('request', (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(url)) errors.push('external request')
  })
}
async function modes(p: Page) {
  await p.goto(url + '/#courses/' + course)
  await button(p, 'AI').click()
  await button(p, 'AI 主讲').waitFor()
}
async function quote(p: Page) {
  await p
    .locator('.main-stream .node-lecture .markdown p')
    .first()
    .evaluate((el) => {
      el.scrollIntoView({ block: 'center' })
      const range = document.createRange()
      range.selectNodeContents(el.querySelector('strong')!)
      getSelection()!.removeAllRanges()
      getSelection()!.addRange(range)
    })
  await button(p, '划词追问').click()
}
try {
  await modes(desk)
  await shot(desk, '01-modes')
  await button(desk, 'AI 主讲').click()
  await desk.getByLabel('主讲老师', { exact: true }).selectOption('codex')
  await desk.getByLabel('课堂模型', { exact: true }).selectOption('class-math')
  await desk.getByLabel('课堂思考强度', { exact: true }).selectOption('high')
  await desk.locator('.lobby-sheet textarea').fill('学会从直线图像判断斜率，再练两道题。')
  assert.equal(calls.length, 0)
  await shot(desk, '02-opening')
  await button(desk, '授权并开课').click()
  await desk.locator('.node-exercise').first().waitFor()
  assert.equal(calls.length, 1)
  await desk.locator('.node-lecture').first().scrollIntoViewIfNeeded()
  await desk.frameLocator('iframe').first().locator('circle').waitFor()
  assert.equal(await desk.frameLocator('iframe').first().locator('circle').getAttribute('cx'), '135')
  await desk.getByLabel('横坐标', { exact: true }).first().press('ArrowRight')
  await desk.waitForTimeout(350)
  assert.equal(await desk.frameLocator('iframe').first().locator('circle').getAttribute('cx'), '165')
  assert.equal(await desk.locator('iframe').first().getAttribute('sandbox'), '')
  assert((await desk.locator('.node-lecture .katex').count()) >= 6)
  assert.equal(await desk.locator('.katex-error').count(), 0)
  assert.equal(await desk.locator('.node-lecture table').count(), 1)
  await desk.locator('.main-stream .lecture-scroll').evaluate((el) => (el.scrollTop = 215))
  await shot(desk, '03-talk')
  await desk.getByLabel('主课消息', { exact: true }).fill('这里仍然保留我的草稿')
  const single = desk.locator('.node-exercise').first()
  await single.locator('.exercise-choices button').nth(1).click()
  await desk.getByLabel('作答 2.2', { exact: true }).fill('6')
  await desk.waitForTimeout(1480)
  await shot(desk, '04-answer')
  await quote(desk)
  const side = desk.getByLabel('旁支追问', { exact: true })
  await side.fill('能换一种角度说明吗？')
  await button(desk, '发送追问').click()
  await desk.locator('.side-stream .node-conclusion').waitFor()
  assert.equal(calls.length, 2)
  await button(desk, '核对结论').click()
  await desk.locator('.dialog textarea').fill('看横坐标每改变一个单位时的增量。')
  await desk.locator('.dialog input[type=checkbox]').check()
  await button(desk, '确认结论').click()
  await desk.locator('.side-stream .node-conclusion').last().filter({ hasText: '本人确认已解决' }).waitFor()
  assert.equal(await desk.locator('.main-stream').getByText('这是变化的快慢。', { exact: false }).count(), 0)
  assert.equal(await desk.getByLabel('主课消息', { exact: true }).inputValue(), '这里仍然保留我的草稿')
  await shot(desk, '05-branch')
  await desk
    .locator('.side-stream .node-lecture')
    .first()
    .getByRole('button', { name: '追问', exact: true })
    .click()
  await desk.getByText('回到上一层追问', { exact: true }).waitFor()
  await button(desk, '收起追问').click()
  await desk.locator('.main-stream .node-lecture').first().getByRole('button', { name: '框选截图' }).click()
  const origin = desk.getByAltText('待裁剪的图片')
  await origin.waitFor()
  const bounds = (await origin.boundingBox())!
  await desk.mouse.move(bounds.x + 10, bounds.y + 10)
  await desk.mouse.down()
  await desk.mouse.move(bounds.x + bounds.width * 0.95, bounds.y + bounds.height * 0.45, { steps: 5 })
  await desk.mouse.up()
  await shot(desk, '06-crop')
  await button(desk, '截取并追问').click()
  await desk.locator('.side-stream .lesson-photo img').first().waitFor()
  const media = graph(d, c()).nodes.find((n) => n.image)
  assert(media?.anchor?.region && media.anchor.region.h < 0.5)
  await side.fill('看这张局部图')
  await button(desk, '发送追问').click()
  await desk.locator('.side-stream .node-conclusion').waitFor()
  assert(calls.at(-1)!.args.lessonImage)
  await button(desk, '收起追问').click()
  await desk.reload()
  await desk.locator('.node-exercise').first().waitFor()
  assert.equal(await desk.getByLabel('作答 2.2', { exact: true }).inputValue(), '6')
  assert.equal(await desk.locator('.exercise-choices .selected').count(), 1)
  await modes(mobile)
  await button(mobile, 'AI 主讲').click()
  await mobile.locator('.lobby-recent button').first().click()
  await mobile.locator('.node-exercise').last().waitFor()
  assert.equal(await mobile.getByLabel('作答 2.2', { exact: true }).inputValue(), '6')
  await shot(mobile, '07-mobile-exercise')
  await button(desk, '一起提交 2 题').click()
  await desk.locator('.grade-sheet').waitFor()
  await mobile.locator('.grade-sheet').waitFor()
  assert.equal(calls.length, 4)
  assert(!calls.at(-1)!.args.prompt.includes('看这张局部图'))
  assert(!calls.at(-1)!.args.prompt.includes('这里仍然保留我的草稿'))
  await desk.locator('.grade-sheet').evaluate((el) => el.scrollIntoView({ block: 'start' }))
  await shot(desk, '08-feedback')
  await button(desk, '作答草稿').click()
  await desk.getByRole('dialog').getByText('6', { exact: true }).waitFor()
  await button(desk, '关闭').click()
  await button(mobile, '查看课堂进度').click()
  await mobile.getByRole('dialog').getByText('代入计算', { exact: true }).waitFor()
  await shot(mobile, '09-mobile-scores')
  await button(mobile, '关闭').click()
  await button(mobile, '追问 3').click()
  await mobile.locator('.branch-menu button').first().click()
  await mobile.locator('.side-stream .node-conclusion').first().waitFor()
  await shot(mobile, '10-mobile-side')
  await button(mobile, '收起追问').click()
  await button(desk, '调整主讲配置').click()
  await desk.getByLabel('主讲老师', { exact: true }).selectOption('dsh')
  assert(await desk.getByLabel('课堂思考强度', { exact: true }).isDisabled())
  await button(desk, '授权并切换').click()
  await desk.locator('.teacher-pill').filter({ hasText: 'DSH' }).waitFor()
  await desk.getByLabel('主课消息', { exact: true }).evaluate(async (el) => {
    const canvas = document.createElement('canvas')
    canvas.width = 540
    canvas.height = 170
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 540, 170)
    ctx.fillStyle = 'black'
    ctx.font = 'bold 64px Arial'
    // A three-digit marker can also occur inside a random workspace or memory UUID.
    ctx.fillText('N = 73261985', 30, 101)
    const image = await new Promise<Blob>((ok) => canvas.toBlob((blob) => ok(blob!), 'image/png'))
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File([image], 'sample.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await desk.getByAltText('待裁剪的图片').waitFor()
  await button(desk, '旋转').click()
  await desk.getByAltText('待裁剪的图片').waitFor()
  await shot(desk, '12-direct-photo')
  await button(desk, '截取并追问').click()
  await side.fill('请看图说明这个式子。')
  await button(desk, '发送追问').click()
  await desk.locator('.side-stream .node-conclusion').waitFor()
  assert.equal(calls.at(-1)!.name, 'ask_dsh')
  assert.equal(calls.at(-1)!.args.lessonImages?.length, 1)
  assert(!calls.at(-1)!.args.prompt.replace(/\s/g, '').includes('73261985'))
  assert.equal(await desk.getByLabel('主课消息', { exact: true }).inputValue(), '这里仍然保留我的草稿')
  await button(desk, '收起追问').click()
  await button(desk, '课程流程图').click()
  await desk.locator('.flow-summary').first().click()
  await desk.locator('.flow-grid').waitFor()
  await desk.getByLabel('搜索流程图').fill('两个单位')
  await desk.locator('.flow-hit').first().waitFor()
  await button(desk, '缩小').click()
  await desk
    .locator('.flow-hit')
    .first()
    .evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await shot(desk, '11-flow')
  await desk.locator('.flow-node.kind-lecture').first().click()
  await desk.locator('.dialog').waitFor({ state: 'hidden' })
  await button(desk, '暂停课堂').click()
  await button(mobile, '继续课堂').waitFor()
  await button(mobile, '继续课堂').click()
  await button(desk, '暂停课堂').waitFor()
  await button(desk, '课堂菜单').click()
  await button(desk, '结束本节').click()
  await button(desk, '确认下课').click()
  await button(desk, '新开课堂').waitFor()
  await button(desk, '返回训练台').click()
  await button(desk, '课程流程图').click()
  await desk.locator('.flow-summary').first().waitFor()
  const nodes = graph(d, c())
  assert(nodes.sessions.some((s) => s.status === 'ended' && s.branches === 4))
  assert(nodes.sessions.some((s) => s.mode === 'self'))
  assert.equal(await desk.locator('.flow-summary').count(), 2)
  assert.equal(calls.length, 5)
  assert.deepEqual(errors, [])
  console.log(
    'PASS: full-page lecture, interactive isolated SVG, math, tabular grading, paired views, nested branch, cropped image, draft restore, flow, handoff, pause and end; synthetic teacher only.',
  )
} catch (e) {
  console.error('Browser errors', errors)
  console.error(
    'Fixture calls',
    calls.map((v) => v.name),
  )
  for (const [p, label] of [
    [desk, 'desk'],
    [mobile, 'phone'],
  ] as const) {
    await p.screenshot({ path: path.join(screens, 'error-' + label + '.png') }).catch(() => {})
    console.error(label, (await p.locator('body').innerText()).slice(-500))
  }
  throw e
} finally {
  await browser.close()
  await app.close()
}
