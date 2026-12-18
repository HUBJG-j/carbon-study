import { chromium, type Page } from 'playwright-core'
import path from 'node:path'
import fs from 'node:fs'
import { base, uid } from '../server/core.ts'
import { createApp } from '../server/app.ts'
import { listenFixture } from './listen.ts'
import { dayKey, dayAdd } from '../shared.ts'
import assert from 'node:assert/strict'

const root = path.join(base, 'verification', 'course-journey-' + uid().slice(0, 8))
const work = path.join(base, 'verification', 'screens')
fs.mkdirSync(work, { recursive: true })
const { app, d } = await createApp({
  test: true,
  local: path.join(root, 'private'),
  home: path.join(root, 'main'),
  port: 0,
})
await app.ready()
const url = await listenFixture(app.server)
const executablePath =
  process.env.CML_BROWSER ||
  [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
    .filter(Boolean)
    .flatMap((root) =>
      ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((f) =>
        path.join(root!, f),
      ),
    )
    .find((p) => fs.existsSync(p))
const b = await chromium.launch({ headless: true, executablePath })
const desk = await b.newPage({
  viewport: { width: 1440, height: 970 },
  locale: 'zh-CN',
  reducedMotion: 'reduce',
})
const phone = await b.newPage({
  viewport: { width: 390, height: 850 },
  locale: 'zh-CN',
  isMobile: true,
  hasTouch: true,
  reducedMotion: 'reduce',
})
const errors: string[] = []
for (const p of [desk, phone]) {
  p.setDefaultTimeout(12500)
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.on('response', (r) => {
    if (r.status() >= 400) console.log('HTTP', r.status(), new URL(r.url()).pathname)
  })
}
const nav = async (p: Page, to: string) => {
  await p.goto(url + '/#' + to, { waitUntil: 'domcontentloaded' })
  await p.locator('.surface').waitFor()
  await p.waitForTimeout(110)
}
const btn = (p: Page, name: string) => p.getByRole('button', { name, exact: true }).first()
const submit = async (p: Page, name: string) => {
  await btn(p, name).click()
  await p.locator('.dialog').waitFor({ state: 'hidden' })
}
const shot = async (p: Page, name: string) => {
  await p.waitForTimeout(250)
  const isWide = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)
  assert.equal(isWide, false, name + ' overflows the screen')
  await p.screenshot({
    path: path.join(work, 'study-' + name + '.png'),
    animations: 'disabled',
    fullPage: true,
  })
}
try {
  const course = d.edit({
    revision: 0,
    op: 'course.create',
    title: '概率论与数理统计',
    exam: dayAdd(dayKey(), 8),
    tasks: [
      {
        chapter: '第一章 · 随机事件',
        title: '有放回与不放回抽样',
        minutes: 45,
        note: '先用树形图解释，再列出算式。',
      },
      { chapter: '第二章 · 随机变量', title: '复习二项分布', minutes: 55 },
    ],
  }).id!
  const first = d.course(course),
    task = first.tasks[0].id
  const readerText =
    '## 事件与样本空间\n试验的每一种可能结果叫样本点。\n## 两次抽球\n盒子里有三个蓝球和两个白球，放回后再抽一次。'
  await nav(desk, 'task/' + course + '/' + task)
  await btn(desk, '开始计时').click()
  await desk.locator('.timebar').waitFor()
  await nav(phone, 'task/' + course + '/' + task)
  assert.equal(await phone.locator('.time-title span').textContent(), '有放回与不放回抽样')
  await btn(phone, '暂停学习计时').click()
  await btn(phone, '继续学习计时').waitFor()
  await btn(phone, '继续学习计时').click()
  await btn(phone, '暂停学习计时').waitFor()
  await shot(phone, 'timer')
  await btn(phone, '结束记录').click()
  await phone.locator('.dialog').waitFor()
  await phone.locator('input[name=credit]').fill('15')
  await phone.locator('input[name=minutes]').fill('12')
  assert.equal(await phone.locator('input[name=credit]').inputValue(), '15')
  assert.equal(await phone.locator('input[name=minutes]').inputValue(), '12')
  await phone.locator('select[name=mastery]').selectOption('50')
  await phone.locator('textarea[name=detail]').fill('我想用树形图核对第二次抽球的概率。')
  await submit(phone, '保存学习记录')
  assert.equal(d.snapshot().timer, null)
  assert.equal(d.course(course).logs.length, 1)
  assert.equal(d.course(course).logs[0].minutes, 12)
  assert.equal(d.course(course).logs[0].credit, 15)
  await desk.getByText('掌握程度 50%', { exact: true }).waitFor({ timeout: 6500 })
  console.log('Cross-device progress reached the open desktop without a refresh.')
  await btn(desk, '导入').click()
  await btn(desk, '笔记').click()
  await desk.locator('.dialog input[name=title]').fill('条件概率手记')
  await desk.locator('textarea[name=content]').fill(readerText)
  await submit(desk, '保存到资料库')
  await desk.getByText('条件概率手记.md', { exact: true }).first().click()
  await desk.locator('.part').nth(1).waitFor({ timeout: 60000 })
  await desk.locator('.part').nth(1).locator('.textbtn').first().click()
  await btn(desk, '在这里加书签').click()
  await desk.locator('.dialog input[name=label]').fill('先想第二次放回的影响')
  await submit(desk, '保存书签')
  await btn(desk, '摘记片段 2').click()
  await desk.locator('.dialog textarea').fill('放回后两次抽样相互独立。')
  await desk.locator('input[name=pin]').check()
  await submit(desk, '保存记忆')
  await shot(desk, 'annotated')
  let courseState = d.course(course)
  assert.equal(courseState.bookmarks?.length, 1)
  assert.equal(courseState.bookmarks?.[0].task, task)
  assert.equal(courseState.pinned?.length, 1)
  const file = courseState.materials[0]
  const start = file.versions[0]
  const memory = d.memories(courseState).find((m) => m.text.includes('相互独立'))
  assert(memory?.source.includes('part:' + start + ':2'))
  await btn(desk, 'AI').click()
  await btn(desk, 'AI 辅助').click()
  await desk.locator('select[aria-label="选择教学助手"]').selectOption('codex')
  await desk.locator('.composer textarea').fill('请解释我正在读的这一段。')
  await btn(desk, '预览发送').click()
  await desk.getByText('含 1 条置顶', { exact: true }).waitFor()
  assert((await desk.locator('.dialog .boxlist').innerText()).includes('两次抽球'))
  await shot(desk, 'preview')
  await btn(desk, '取消').click()
  await btn(desk, '收起教学助手').click()
  assert.equal(d.all('SELECT * FROM jobs').length, 0)
  await btn(desk, '编辑笔记').click()
  assert.equal(await desk.locator('textarea[name=content]').inputValue(), readerText)
  await desk
    .locator('textarea[name=content]')
    .fill(readerText + '\n## 新一轮解题思路\n先列出两次白球的路径，再相乘。')
  await submit(desk, '保存新版本')
  await desk.locator('.part').nth(2).waitFor({ timeout: 60000 })
  await btn(desk, '对比与恢复').click()
  await desk.getByText('恢复 V1 为新版', { exact: true }).waitFor()
  await desk.locator('.difference.added').filter({ hasText: '新一轮解题思路' }).waitFor()
  assert((await desk.locator('.dialog').innerText()).includes('新一轮解题思路'))
  await shot(desk, 'revision')
  await btn(desk, '恢复 V1 为新版').click()
  await submit(desk, '确认')
  await desk.getByText(/本版从 V1 恢复/).waitFor()
  courseState = d.course(course)
  assert.equal(courseState.materials[0].versions.length, 3)
  assert.equal(d.version(courseState.materials[0].versions[2]).hash, d.version(start).hash)
  await nav(desk, 'task/' + course + '/' + task)
  await desk.getByText('先想第二次放回的影响', { exact: true }).first().waitFor()
  await btn(desk, '记下下次目标').click()
  assert.equal(await desk.locator('.dialog select[name=layer]').inputValue(), '接力')
  await desk.locator('.dialog textarea').fill('下一次用不放回的情况对照解题。')
  await submit(desk, '保存记忆')
  await desk.getByText('下一次用不放回的情况对照解题。', { exact: false }).first().waitFor()
  await shot(desk, 'lesson')
  await nav(desk, 'archive/' + course)
  await desk.locator('.record.pinned').waitFor()
  await desk.locator('.record.pinned summary').click()
  assert((await desk.locator('.record.pinned').innerText()).includes('两次抽球'))
  await shot(desk, 'archive')
  await nav(desk, 'stats')
  await desk.getByText('还需要巩固', { exact: true }).waitFor()
  assert((await desk.locator('.reviewlog').innerText()).includes('12 分钟'))
  await shot(desk, 'insights')
  await phone.reload()
  await phone.locator('.studyresume').waitFor()
  await phone.getByText('先想第二次放回的影响', { exact: true }).first().click()
  await phone.locator('.part.chosen').waitFor()
  assert((await phone.locator('.part.chosen').first().innerText()).includes('两次抽球'))
  await shot(phone, 'bookmark')
  await nav(phone, 'stats')
  await shot(phone, 'insights-mobile')
  await nav(phone, 'today')
  await shot(phone, 'resume-mobile')
  // Drive the complete citation UI with an isolated assistant response. Live teaching
  // uses a separate opt-in test with native receipts, never a mock posing as a live result.
  const branch = d.course(course)
  const message = d.remember(branch, {
    task,
    layer: '原始',
    role: 'assistant',
    agent: 'manual',
    text: '先核对第二段 [M1]，未提供的 [M9] 不能点击。',
    source: ['part:' + start + ':2'],
  })
  d.set('citations:' + message.id, [
    { cite: 'M1', version: start, ord: 2, loc: '第二节', name: '条件概率手记' },
  ])
  d.save(branch, '模拟片段跳转')
  await desk.reload()
  await nav(desk, 'task/' + course + '/' + task)
  await btn(desk, 'AI').click()
  await btn(desk, 'AI 辅助').click()
  await desk.locator('.inline-cite').waitFor()
  assert.equal(await desk.locator('.inline-cite').count(), 1)
  await desk.locator('.inline-cite').click()
  await desk.locator('.part.chosen').filter({ hasText: '两次抽球' }).first().waitFor()
  assert(desk.url().includes(start + '/2'))
  await shot(desk, 'source-jump')
  await btn(desk, '收起教学助手').click()
  assert.deepEqual(errors, [])
  console.log(
    'PASS: cross-device timer, manual time, attached notes, bookmark, source, pin, anchored teaching preview, revision comparison, restore, insights and resume.',
  )
} catch (e) {
  for (const [p, id] of [
    [desk, 'desktop'],
    [phone, 'phone'],
  ] as const) {
    await p
      .screenshot({ path: path.join(work, 'journey-' + id + '-issue.png'), fullPage: true })
      .catch(() => {})
    console.log(id, (await p.locator('body').innerText()).slice(-320))
  }
  throw e
} finally {
  await b.close()
  await app.close()
}
