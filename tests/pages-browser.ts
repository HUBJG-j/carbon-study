import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright-core'
import { createApp } from '../server/app.ts'
import { base, uid, type Row } from '../server/core.ts'
import { pageList, questionBook } from '../lesson.ts'
import { events } from '../server/flow.ts'
import { catalog } from './lesson-fixture.ts'
import { listenFixture } from './listen.ts'
import { pageSamples, edge } from './page-samples.ts'

const samples = await pageSamples()
const browserInputs = samples.pages.map((s, i) => ({
  name: 'page-' + i + '.png',
  mimeType: 'image/png',
  buffer: Buffer.from(s.split(',')[1], 'base64'),
}))
const dir = path.join(base, 'verification', 'mobile3', 'views')
fs.mkdirSync(dir, { recursive: true })
async function exercise(ipad: boolean) {
  const root = fs.mkdtempSync(path.join(dir, 'test-'))
  const { d, app, teach } = await createApp({
    home: path.join(root, 'school'),
    local: path.join(root, 'local'),
    workers: false,
    test: true,
    port: 0,
  })
  await app.ready()
  const url = await listenFixture(app.server)
  const course = d.edit({
    op: 'course.create',
    title: '线性代数 · 纸上推导',
    tasks: [{ title: '分步计算', minutes: 20 }],
    revision: d.rev(),
  }).id!
  const c = () => d.course(course)
  const calls: Row[] = []
  teach.mesh.call = async (method, a) => {
    if (method === 'mesh_status') return catalog
    assert.equal(method, 'ask_codex')
    const meta = d.kv<Row>('turn:' + d.get('SELECT id FROM jobs ORDER BY rowid DESC LIMIT 1')!.id, {})
    calls.push({ files: a.lessonImages?.length || (a.lessonImage ? 1 : 0), thread: meta.lesson?.thread })
    const intro = {
      answer: '请把写在纸上的计算过程按顺序拍下来。',
      questions: [{ kind: 'photo', text: '由第一行开始，逐页写出计算结果。', no: '1.1', points: 10 }],
    }
    const result = !meta.lesson
      ? { answer: '看到了辅助提问的照片。' }
      : meta.lesson.thread !== 'main'
        ? { answer: '这张图留在追问里', conclusion: { blocker: '看图', resolved: true, next: '回主课' } }
        : calls.length === 1
          ? intro
          : meta.delivery?.ids?.length === 3
            ? {
                answer: '三页作为一份作答核对。',
                grades: [{ no: '1.1', score: 10, correct: true, feedback: '三页计算完整。' }],
              }
            : { answer: '已查看主课照片。' }
    return {
      jobId: uid(),
      sessionId: uid(),
      status: 'completed',
      reply: JSON.stringify({ ...result, seenPages: meta.delivery?.codes }),
    }
  }
  const browser = await (ipad ? webkit : chromium).launch({
    headless: true,
    ...(!ipad ? { executablePath: edge() } : {}),
  })
  const p = await browser.newPage({
    locale: 'zh-CN',
    // Intercept a single upload on the network, not a service worker's internal fetch.
    serviceWorkers: 'block',
    viewport: ipad ? { width: 1024, height: 800 } : { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  })
  const errs: string[] = []
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => errs.push(e.message.slice(0, 220)))
  const btn = (n: string) => p.getByRole('button', { name: n, exact: true }).last()
  const shot = async (name: string) => {
    await p.waitForTimeout(210)
    await p.screenshot({
      path: path.join(dir, (ipad ? 'ipad-' : 'android-') + name + '.png'),
      animations: 'disabled',
    })
    const bad = await p.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll<HTMLElement>(
          '.dialog,.classroom,.class-compose,.class-write,.photo-tray,.tutor,.composer',
        ),
      ]
        .filter((v) => v.scrollWidth > v.clientWidth + 3)
        .map((v) => [v.className, v.scrollWidth, v.clientWidth]),
    )
    assert.deepEqual(bad, [], name + ': ' + JSON.stringify(bad))
  }
  const capture = async (name: string, i: number, submit = '使用这张图') => {
    const chosen = p.waitForEvent('filechooser')
    await btn(name).click()
    const dialog = await chosen
    assert.equal(await dialog.element().getAttribute('capture'), 'environment')
    await dialog.setFiles(browserInputs[i])
    if (name === '资料库拍照') return
    await p.getByAltText('待裁剪的图片').waitFor()
    await p.waitForFunction(
      () => (document.querySelector('img[alt="待裁剪的图片"]') as HTMLImageElement)?.naturalWidth > 0,
    )
    if (i === 0 && name === '拍照 1.1') await shot('editor')
    if (name === '主课拍照') await btn('附到主课').click()
    await btn(submit).click()
    await p.locator('.picture-editor').waitFor({ state: 'hidden' })
  }
  try {
    await p.goto(url + '/#courses/' + course)
    await btn('AI').click()
    await btn('AI 主讲').click()
    await p.getByLabel('主讲老师', { exact: true }).selectOption('codex')
    await p.getByLabel('课堂模型', { exact: true }).selectOption('class-math')
    await p.locator('.lobby-sheet textarea').fill('检验多页推导')
    await btn('授权并开课').click()
    await btn('拍照 1.1').waitFor()
    await capture('拍照 1.1', 0)
    let failedUpload = 0
    await p.route(
      '**/api/classroom/photo',
      (route) => {
        failedUpload++
        return route.abort('internetdisconnected')
      },
      { times: 1 },
    )
    const pending = p.waitForEvent('filechooser')
    await btn('拍照 1.1').click()
    await (await pending).setFiles(browserInputs[2])
    await p.waitForFunction(
      () => (document.querySelector('img[alt="待裁剪的图片"]') as HTMLImageElement)?.naturalWidth > 0,
    )
    await btn('使用这张图').click()
    await p.locator('.picture-editor .warning').waitFor()
    assert.equal(failedUpload, 1)
    assert.equal(await p.locator('.photo-tray article').count(), 1)
    assert.equal(calls.length, 1)
    await btn('使用这张图').click()
    await p.locator('.picture-editor').waitFor({ state: 'hidden' })
    await capture('拍照 1.1', 1)
    await btn('前移第 3 页').click()
    await capture('重拍第 2 页', 1, '替换这一页')
    await btn('提交本题').scrollIntoViewIfNeeded()
    await shot('three-pages')
    assert.equal(calls.length, 1)
    await btn('提交本题').click()
    await p.locator('.grade-sheet').first().waitFor()
    const answer = questionBook(events(d, c()))[0]
    assert.equal(answer.grade?.grade?.score, 10)
    assert.equal(answer.answers.length, 1)
    assert.equal(new Set(pageList(answer.answer)).size, 3)
    assert.equal(calls.at(-1)?.files, 3)
    await shot('single-grade')
    await capture('主课拍照', 0)
    await btn('发送主课消息').click()
    await p.getByText('已查看主课照片。', { exact: true }).first().waitFor()
    await p
      .locator('.main-stream .node-lecture')
      .last()
      .getByRole('button', { name: '追问', exact: true })
      .click()
    await capture('追问拍照', 1)
    await btn('发送追问').click()
    await p.locator('.side-stream .node-conclusion').first().waitFor()
    assert(calls.at(-1)?.thread !== 'main' && calls.at(-1)?.files === 1)
    await shot('side')
    await btn('收起追问').click()
    await btn('返回训练台').click()
    await p.locator('.classroom').waitFor({ state: 'hidden' })
    await btn('AI').click()
    await btn('AI 辅助').click()
    await p.getByLabel('选择教学助手', { exact: true }).selectOption('codex')
    await capture('辅助拍照', 1)
    await p.getByLabel('辅助看图模型', { exact: true }).selectOption('class-math')
    await p.getByLabel('向助手提问', { exact: true }).fill('拍照核对')
    await shot('assist')
    await btn('预览发送').click()
    await p.getByText(/将按顺序发送 1 张照片/).waitFor()
    assert.equal(calls.length, 4)
    await btn('确认发送').click()
    await p.getByText('看到了辅助提问的照片。', { exact: true }).first().waitFor()
    assert.equal(calls.at(-1)?.files, 1)
    await btn('收起教学助手').click()
    await p.goto(url + '/#library/' + course)
    await btn('导入资料').click()
    await capture('资料库拍照', 0)
    await p.getByAltText('资料照片预览').first().waitFor()
    await shot('library')
    await btn('保存到资料库').click()
    await p.locator('.dialog').waitFor({ state: 'hidden' })
    assert.equal(c().materials.length, 1)
    assert.equal(calls.length, 5)
    assert.deepEqual(errs, [])
    console.log(
      'PASS:',
      ipad ? 'iPad WebKit' : 'Android viewport',
      'all five capture inputs, simulated camera files, failed upload + retry, replace/reorder, one submission and one grade, main vs side, assist preview, material import. Physical cameras not exercised.',
    )
  } catch (e) {
    console.log('Failed step after', calls.length, 'calls:', errs)
    await p.screenshot({ path: path.join(dir, (ipad ? 'ipad' : 'android') + '-fail.png') }).catch(() => {})
    throw e
  } finally {
    await browser.close()
    await app.close()
    if (
      path.dirname(fs.realpathSync.native(root)) === fs.realpathSync.native(dir) &&
      path.basename(root).startsWith('test-')
    )
      fs.rmSync(root, { recursive: true, maxRetries: 3 })
  }
}
await exercise(false)
if (process.env.CML_WEBKIT === '1') await exercise(true)
