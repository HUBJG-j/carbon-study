import { chromium, type Page } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createApp } from '../server/app.ts'
import { base, uid, hash, type Row } from '../server/core.ts'
import { dayAdd, dayKey } from '../shared.ts'
import { catalog } from './lesson-fixture.ts'
import { listenFixture } from './listen.ts'

const home = path.join(base, 'verification', 'training-browser-' + uid())
const pictures = path.join(base, 'verification', 'training')
fs.mkdirSync(pictures, { recursive: true })
const { app, d, teach } = await createApp({
  port: 0,
  home: path.join(home, 'school'),
  local: path.join(home, 'private'),
  test: true,
  workers: false,
})
await app.ready()
const url = await listenFixture(app.server)
const course = d.edit({
  op: 'course.create',
  revision: d.rev(),
  title: '线性代数 · 自主复习',
  tasks: [{ title: '入门自学', chapter: '第一节', minutes: 15 }],
}).id!
d.edit({ op: 'course.create', revision: d.rev(), title: '高等数学 · 拓展' })
const c = () => d.course(course),
  task = c().tasks[0].id
const source = path.join(home, 'external')
fs.mkdirSync(source)
fs.writeFileSync(path.join(source, '补充讲义.md'), '课外文件标志：书签六号。矩阵初等行变换不改变秩。')
const calls: Row[] = []
teach.mesh.call = async (method, args) => {
  if (method === 'mesh_status') return catalog
  assert.equal(method, 'ask_codex')
  const state = JSON.parse(args.prompt.split('教学状态与本轮输入：').at(-1))
  const w = state.workspace
  const root = w.roots.find((r: Row) => r.label === '其他教材')
  assert(root)
  calls.push(state)
  const result =
    calls.length === 1
      ? {
          answer: '我会先核对你选定的补充讲义，再分开安排今天和明天的练习。',
          requests: [{ op: 'read_file', root: root.id, path: '补充讲义.md' }],
        }
      : {
          answer: '## 阅读结论\n初等行变换不改变矩阵的秩。可以先做一个二阶矩阵的例子，明天再独立检验。[S1]',
          tasks: [
            { title: '矩阵行变换', minutes: 25, day: 'today', chapter: '今日新课' },
            { title: '独立检测', minutes: 15, day: 'tomorrow', chapter: '次日复习' },
            { title: '扩展练习', minutes: 25, day: 'backlog', due: dayAdd(dayKey(), 2), chapter: '资料补充' },
          ],
          taskUpdates: [{ task, status: 'completed', reason: '已自学完，学生已确认' }],
          outputs: [{ name: '本节核对笔记.md', content: '由课堂整理的复习笔记。' }],
        }
  return {
    status: 'completed',
    jobId: uid(),
    sessionId: args.sessionId || uid(),
    reply: JSON.stringify(result),
  }
}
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
const browser = await chromium.launch({
  executablePath: candidates.find((p) => p && fs.existsSync(p)),
  headless: true,
})
const desk = await browser.newPage({
  viewport: { width: 1390, height: 995 },
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
const phone = await browser.newPage({
  viewport: { width: 390, height: 850 },
  hasTouch: true,
  isMobile: true,
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
const failures: string[] = []
const btn = (p: Page, n: string) => p.getByRole('button', { name: n, exact: true }).last()
const go = async (p: Page, h: string) => {
  await p.goto(url + '/#' + h, { waitUntil: 'domcontentloaded' })
  await p.locator('.surface').waitFor()
  await p.waitForTimeout(180)
}
const shot = async (p: Page, name: string) => {
  await p.waitForTimeout(170)
  await p.screenshot({ path: path.join(pictures, name + '.png'), animations: 'disabled' })
  const extra = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll<HTMLElement>(
        '.classroom,.courseIntro,.training-calendar,.lecture-column,.research-pick,.class-progress,.training-events,.training-filters,.dialog,.taskline,.research-panel',
      ),
    ]
      .filter((el) => el.scrollWidth - el.clientWidth > 2)
      .map((el) => [el.className, el.scrollWidth, el.clientWidth]),
  )
  assert.deepEqual(extra, [], name + ': ' + JSON.stringify(extra))
}
for (const p of [desk, phone]) {
  p.setDefaultTimeout(20000)
  p.on('pageerror', (e) => failures.push(e.message))
  p.on('response', (r) => {
    if (r.status() >= 400) console.log('HTTP', r.status(), new URL(r.url()).pathname)
  })
}
try {
  await go(desk, 'settings')
  await desk.locator('input[name=rootName]').fill('其他教材')
  await desk.locator('input[name=directory]').fill(source)
  await btn(desk, '授权只读目录').click()
  await btn(desk, '撤销目录').waitFor()
  await desk.locator('.research-settings').scrollIntoViewIfNeeded()
  await shot(desk, '01-folders')
  await go(desk, 'courses/' + course)
  await btn(desk, 'AI').click()
  await btn(desk, 'AI 主讲').click()
  await desk.getByLabel('主讲老师', { exact: true }).selectOption('codex')
  await desk.locator('.lobby-sheet textarea').fill('入门已自学完，请核对补充讲义，给我安排今天和明天的练习。')
  await desk.locator('.choice-research').filter({ hasText: '本地文件' }).locator('input').check()
  await desk.locator('.choice-research').filter({ hasText: '其他教材' }).locator('input').check()
  await desk.locator('.choice-research').filter({ hasText: '联网查证' }).locator('input').check()
  await desk.locator('.other-courses summary').click()
  await desk.locator('.other-courses input').check()
  await btn(desk, '授权并开课').scrollIntoViewIfNeeded()
  await shot(desk, '02-authorization')
  assert.equal(calls.length, 0)
  await btn(desk, '授权并开课').click()
  await btn(desk, '核对访问请求').click()
  await desk.getByRole('dialog', { name: '确认访问并继续教学' }).waitFor()
  assert.equal(calls.length, 1)
  await shot(desk, '03-request')
  await btn(desk, '允许本批并继续').click()
  await desk.locator('.training-events').first().waitFor()
  assert.equal(calls.length, 2)
  assert(calls[1].workspace.sources[0].body.includes('书签六号'))
  assert.equal(c().tasks.length, 4)
  assert.equal(c().tasks[0].done, 15)
  assert.equal(c().slots.length, 2)
  await desk.locator('.inline-cite').filter({ hasText: 'S1' }).click()
  await desk.locator('.research-content').filter({ hasText: '书签六号' }).waitFor()
  await shot(desk, '04-school')
  const href = await desk.locator('.research-download').getAttribute('href')
  assert(href)
  const download = await desk.request.get(url + href)
  assert.equal(download.status(), 200)
  assert.equal(hash(await download.body()), hash('由课堂整理的复习笔记。'))
  await btn(desk, '资料权限与工作区').click()
  await btn(desk, '全部关闭').click()
  await btn(desk, '保存本节权限').click()
  await desk.locator('.dialog').waitFor({ state: 'hidden' })
  await btn(desk, '返回训练台').click()
  await desk.locator('.classroom').waitFor({ state: 'hidden' })
  await go(phone, 'today')
  const list = phone.locator('.taskpanel')
  await list.getByText('矩阵行变换', { exact: true }).waitFor()
  assert.equal(await list.getByText('独立检测', { exact: true }).count(), 0)
  assert.equal(await list.getByText('扩展练习', { exact: true }).count(), 0)
  assert.equal(await phone.locator('.minigrid .has[aria-label="' + dayAdd(dayKey(), 2) + '"]').count(), 0)
  await shot(phone, '05-today')
  await btn(phone, '预览排程').click()
  await phone.getByRole('dialog', { name: '待排训练 · 排程预览' }).waitFor()
  assert.equal(c().slots.length, 2)
  await shot(phone, '05b-preview')
  await btn(phone, '取消').click()
  await phone.locator('.dialog').waitFor({ state: 'hidden' })
  await phone
    .locator('.minigrid [aria-label="' + dayAdd(dayKey(), 1) + '"]')
    .first()
    .click()
  await list.getByText('独立检测', { exact: true }).waitFor()
  assert.equal(await list.getByText('矩阵行变换', { exact: true }).count(), 0)
  await list.scrollIntoViewIfNeeded()
  await shot(phone, '06-tomorrow')
  await go(phone, 'courses/' + course)
  await phone.locator('.training-filters').scrollIntoViewIfNeeded()
  await shot(phone, '07-course')
  await btn(phone, '其他日期').click()
  assert.equal(await phone.locator('.taskline').count(), 1)
  await phone.locator('.taskline').getByText('独立检测', { exact: true }).click()
  await btn(phone, '调整训练日期').click()
  await phone.getByLabel('排程方式').selectOption('today')
  await btn(phone, '保存安排').click()
  await phone.locator('.dialog').waitFor({ state: 'hidden' })
  assert.equal(c().slots.find((s) => s.task === c().tasks[2].id)?.day, dayKey())
  await btn(phone, '标为已完成').click()
  await btn(phone, '确认').click()
  await btn(phone, '重新打开任务').waitFor()
  await btn(phone, '重新打开任务').click()
  await btn(phone, '确认').click()
  await btn(phone, '标为已完成').waitFor()
  assert.equal(c().tasks[2].done, 0)
  await go(desk, 'plan')
  await desk.locator('.pending-calendar summary').click()
  await desk.locator('.pending-calendar').getByText('扩展练习').waitFor()
  await shot(desk, '08-calendar')
  await btn(desk, '预览排程').click()
  await btn(desk, '确认加入日历').click()
  await desk.locator('.dialog').waitFor({ state: 'hidden' })
  assert(c().slots.some((s) => s.task === c().tasks[3].id))
  await go(desk, 'courses/' + course)
  await btn(desk, '归档课程').click()
  await btn(desk, '确认').click()
  await btn(desk, '恢复').waitFor()
  assert.equal(d.snapshot().archived.length, 1)
  await btn(desk, '删除课程').click()
  await btn(desk, '移到回收站').click()
  await btn(desk, '恢复课程').waitFor()
  assert.equal(d.snapshot().trash.length, 1)
  await shot(desk, '09-trash')
  await btn(desk, '恢复课程').click()
  await btn(desk, '确认').click()
  await btn(desk, '恢复').click()
  await btn(desk, '确认').click()
  await desk.getByRole('button', { name: '新建课程', exact: true }).waitFor()
  assert.equal(c().tasks.length, 4)
  await go(desk, 'courses/' + course)
  await btn(desk, '删除课程').click()
  await btn(desk, '移到回收站').click()
  await btn(desk, '彻底删除').click()
  const purge = desk.locator('.dialog')
  await purge.locator('input[type=checkbox]').check()
  assert(await btn(desk, '永久删除').isDisabled())
  await purge.locator('input:not([type=checkbox])').fill('线性代数 · 自主复习')
  assert(await btn(desk, '永久删除').isEnabled())
  await shot(desk, '10-purge')
  await btn(desk, '永久删除').click()
  await desk.locator('.dialog').waitFor({ state: 'hidden' })
  assert.equal(d.snapshot().trash.length, 0)
  assert.equal(d.courses().length, 1)
  assert.equal(d.get('SELECT count(*) n FROM work_docs')?.n, 0)
  assert.deepEqual(failures, [])
  console.log(
    'PASS: real browser desktop and touch viewport; file registration, bounded research preview, evidence, download, daily calendar, edited day, status reopen, archive, trash, restore and explicit destructive test only on isolated fixture.',
  )
} catch (e) {
  for (const [p, key] of [
    [desk, 'desktop'],
    [phone, 'phone'],
  ] as const) {
    await p.screenshot({ path: path.join(pictures, 'issue-' + key + '.png') }).catch(() => {})
    console.log('Last view', key, (await p.locator('body').innerText()).slice(-350))
  }
  console.log(failures)
  throw e
} finally {
  await browser.close()
  await app.close()
}
