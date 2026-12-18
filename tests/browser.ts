import { chromium, type Page } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { base, uid } from '../server/core.ts'
import { createApp } from '../server/app.ts'
import { dayAdd, dayKey } from '../shared.ts'
import assert from 'node:assert/strict'
import { listenFixture } from './listen.ts'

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
const executablePath = candidates.find((p) => p && fs.existsSync(p))
const dir = path.resolve(base, 'verification', 'screens')
fs.mkdirSync(dir, { recursive: true })
const root = path.join(base, 'verification', 'browser-' + uid())
const { app, d, lib } = await createApp({
  port: 0,
  home: root,
  test: true,
  local: path.join(root, 'private'),
})
await app.ready()
const url = await listenFixture(app.server)
const b = await chromium.launch({ executablePath, headless: true })
const errors: string[] = []
const desktop = await b.newPage({
  viewport: { width: 1440, height: 990 },
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
const mobile = await b.newPage({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 1,
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
for (const p of [desktop, mobile]) {
  p.setDefaultTimeout(10000)
  p.on('pageerror', (e) => {
    console.error('pageerror', e.message)
    errors.push(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('favicon'))
      console.error('console', m.text().slice(0, 180))
  })
  p.on('response', (r) => {
    if (r.status() >= 400) console.error(r.status(), r.url().replace(url, ''))
  })
}
const shot = async (p: Page, name: string) => {
  await p.waitForTimeout(180)
  await p.screenshot({ path: path.join(dir, name + '.png'), fullPage: true, animations: 'disabled' })
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert(overflow <= 1, name + ' horizontal overflow: ' + overflow)
}
const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).first()
const nav = async (p: Page, route: string) => {
  await p.evaluate((h) => (location.hash = h), route)
  await p.waitForTimeout(150)
}
const go = async (p: Page) => {
  await p.goto(url)
  await p.locator('.hero').waitFor()
}
try {
  await go(desktop)
  await go(mobile)
  await shot(desktop, 'home-empty')
  await shot(mobile, 'mobile-empty')
  await btn(desktop, '创建第一门课').click()
  await desktop.locator('input[name=title]').fill('线性代数')
  await desktop.locator('input[name=exam]').fill(dayAdd(dayKey(), 9))
  await desktop
    .locator('.dialog textarea')
    .fill(
      '第二章 | 矩阵的秩 | 50\n第二章 | 初等行变换练习 | 35\n第三章 | 向量组的线性相关性 | 60\n第四章 | 方阵的特征值 | 25',
    )
  await shot(desktop, 'create-course')
  await btn(desktop, '创建课程').click()
  await desktop.locator('.courseIntro').waitFor()
  await shot(desktop, 'course')
  const first = d.courses()[0],
    tid = first.tasks[0].id
  for (const [name, n, color, chapter, task] of [
    ['大学英语', 5, '#657baa', 'Unit 04', '精读课文与词汇复习'],
    ['毛泽东思想和中国特色社会主义理论体系概论', 13, '#b67843', '第一章', '整理考点和背诵提纲'],
  ] as const) {
    d.edit({
      op: 'course.create',
      revision: d.rev(),
      title: name,
      exam: dayAdd(dayKey(), n),
      color,
      tasks: [{ title: task, chapter, minutes: 80 }],
    })
  }
  await desktop.reload()
  await desktop.locator('.courseIntro').waitFor()
  await nav(desktop, 'plan')
  await btn(desktop, '自动倒排').click()
  await desktop.locator('.draftitem').first().waitFor()
  await shot(desktop, 'plan-preview')
  await btn(desktop, '确认应用').click()
  await desktop.locator('.dialog').waitFor({ state: 'hidden' })
  await shot(desktop, 'week')
  await btn(desktop, '月视图').click()
  await shot(desktop, 'month')
  await nav(desktop, 'today')
  await desktop.locator('.taskline').first().waitFor()
  await desktop.locator('.taskline .check').first().click()
  await desktop.locator('.dialog textarea').fill('已理解基础概念；下次从行变换开始。')
  await btn(desktop, '保存学习记录').click()
  await desktop.locator('.dialog').waitFor({ state: 'hidden' })
  await shot(desktop, 'home-active')
  await mobile.reload()
  await mobile.locator('.taskline').first().waitFor()
  await shot(mobile, 'mobile-home')
  await nav(desktop, 'task/' + first.id + '/' + tid)
  await btn(desktop, '导入').click()
  await desktop.locator('input[aria-label="选择资料文件"]').setInputFiles({
    name: '线代课堂提要.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('## 初等变换\n对矩阵进行初等行变换不改变矩阵的秩。\n第二节：伴随矩阵'),
  })
  await btn(desktop, '保存到资料库').click()
  await desktop.locator('.dialog').waitFor({ state: 'hidden' })
  const version = d.course(first.id).materials[0].versions[0]
  await desktop.waitForFunction(
    async (id) => {
      const r = await (await fetch('/api/state')).json()
      return r.versions[id]?.status === 'ready'
    },
    version,
    { timeout: 90000 },
  )
  await nav(desktop, 'library/' + first.id)
  // Deliberately hold the vector response until a literal one-character hit is
  // usable. This checks the actual fast path instead of increasing the timeout.
  let release!: () => void
  const block = new Promise<void>((ok) => {
    release = ok
  })
  const original = lib.searchActive.bind(lib)
  let slow = false
  lib.searchActive = async (input) => {
    if (input.semantic === true) {
      slow = true
      await block
    }
    return original(input)
  }
  await desktop.locator('.searchinput input').fill('秩')
  await btn(desktop, '全文检索').click()
  try {
    await desktop.locator('.hit').first().waitFor()
    assert(slow)
    assert((await desktop.locator('.hit').first().innerText()).includes('不改变矩阵的秩'))
  } finally {
    release()
    lib.searchActive = original
  }
  await desktop.locator('.results b').first().filter({ hasNotText: '正在补充' }).waitFor({ timeout: 45000 })
  await shot(desktop, 'library')
  await desktop.locator('.hit').first().click()
  await desktop.locator('.part').first().waitFor()
  await shot(desktop, 'reader')
  await btn(desktop, 'AI').click()
  await btn(desktop, 'AI 辅助').click()
  await desktop.locator('.tutor').waitFor()
  await desktop.locator('.tutor select[aria-label="选择教学助手"]').selectOption('codex')
  await desktop.locator('.composer textarea').fill('继续学习非零行。')
  await btn(desktop, '预览发送').click()
  await desktop.locator('.dialog').waitFor()
  assert.equal(d.all('SELECT id FROM jobs').length, 0, 'preview cannot dispatch')
  await shot(desktop, 'teaching-preview')
  await btn(desktop, '取消').click()
  await btn(desktop, '粘贴外部答复').click()
  await desktop.locator('.dialog textarea[name=response]').fill('先把矩阵化成 **阶梯形**，再看 $R_2-2R_1$。')
  await desktop.locator('.dialog textarea[name=next]').fill('下一步验证零行。')
  await btn(desktop, '保存到当前路线').click()
  await desktop.locator('.tutor .katex').first().waitFor()
  assert.equal(d.all('SELECT id FROM jobs').length, 0, 'manual import cannot dispatch')
  await shot(desktop, 'manual-teaching')
  await btn(desktop, '收起教学助手').click()
  await nav(desktop, 'archive/' + first.id)
  await btn(desktop, '手动存档').click()
  await desktop.locator('.dialog input[name=label]').fill('第一轮学习结束')
  await btn(desktop, '保存节点').click()
  await desktop.locator('.dialog').waitFor({ state: 'hidden' })
  await btn(desktop, '历史存档').click()
  await desktop.locator('.timeline .record').first().waitFor()
  await shot(desktop, 'history')
  await btn(desktop, '从这里继续').click()
  await desktop.locator('.dialog input').fill('独立复习路线')
  await btn(desktop, '创建并切换').click()
  await desktop.locator('.dialog').waitFor({ state: 'hidden' })
  assert.equal(d.course(first.id).branches.length, 2)
  await desktop.locator('.routecard summary').click()
  const jsonLink = await desktop.getByText('下载 JSON', { exact: true }).getAttribute('href')
  assert(jsonLink)
  const routeData = await desktop.evaluate(async (u) => (await fetch(u)).json(), jsonLink)
  assert(routeData.records.some((r: any) => r.text.includes('下一步验证零行')))
  assert(!JSON.stringify(routeData).includes('cml_sid'))
  await nav(desktop, 'settings')
  await desktop.getByText('正式主库', { exact: true }).waitFor()
  await shot(desktop, 'settings')
  await mobile.reload()
  await mobile.locator('.surface').waitFor()
  for (const r of [
    'courses',
    'courses/' + first.id,
    'plan',
    'task/' + first.id + '/' + tid,
    'archive/' + first.id,
    'library/' + first.id,
    'reader/' + first.id + '/' + version,
    'stats',
    'settings',
  ]) {
    await nav(mobile, r)
    await shot(mobile, 'mobile-' + r.replaceAll('/', '-').slice(0, 11))
  }
  await nav(mobile, 'task/' + first.id + '/' + tid)
  await btn(mobile, 'AI').click()
  await btn(mobile, 'AI 辅助').click()
  await mobile.locator('.tutor').waitFor()
  await shot(mobile, 'mobile-teaching')
  await btn(mobile, '收起教学助手').click()
  await nav(mobile, 'today')
  await mobile.setViewportSize({ width: 340, height: 780 })
  await shot(mobile, 'mobile-compact')
  await nav(desktop, 'today')
  await desktop.setViewportSize({ width: 1024, height: 768 })
  await shot(desktop, 'tablet')
  assert.deepEqual(errors, [])
  console.log(
    'PASS: headless Edge; desktop and mobile layouts, create, schedule, log, upload, short search, reader, preview-only teaching, snapshot fork, statistics, settings.',
  )
} catch (e) {
  for (const [p, name] of [
    [desktop, 'desk-error'],
    [mobile, 'mobile-error'],
  ] as const)
    await p.screenshot({ path: path.join(dir, name + '.png'), fullPage: true })
  throw e
} finally {
  await b.close()
  await app.close()
}
