// Optional local-only visual regression. The private input never enters SQLite, fixtures, or an agent.
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { base, uid, type Row } from '../server/core.ts'
import { createApp } from '../server/app.ts'
import { listenFixture } from './listen.ts'
import type { LessonNode, Teacher, Widget } from '../lesson.ts'

const file = process.env.CML_REFERENCE
assert(file && path.isAbsolute(file), 'Specify an external reconstruction file.')
const record = JSON.parse(fs.readFileSync(file, 'utf8'))
assert.equal(record.format, 'cml-classroom-reconstruction/1')
const messages: Row[] = record.messages
const root = path.join(base, 'verification', 'reference-' + uid())
const { app, d, teach } = await createApp({
  port: 0,
  home: root,
  local: path.join(root, 'private'),
  test: true,
  workers: false,
})
await app.ready()
const url = await listenFixture(app.server)
teach.mesh.call = async () => {
  throw Error('No model calls in this test')
}
const c = d.course(d.edit({ op: 'course.create', revision: d.rev(), title: '本机排版复验' }).id!)
const session = uid()
const teacher: Teacher = { label: '本机参考', agent: 'fixture', model: '', effort: '', vision: false }
const at = new Date().toISOString()
const node = { session, thread: 'main', task: '', at, teacher, mode: 'lead' as const }
const nodes: LessonNode[] = [{ ...node, id: session, kind: 'open', text: '离线重放，不写入课程' }]
for (const m of messages) {
  const formulas = m.formulas
    .map((f: Row, i: number) =>
      f.display
        ? i % 2
          ? '\\[' + f.tex + '\\]'
          : '$$' + f.tex + '$$'
        : i % 2
          ? '\\(' + f.tex + '\\)'
          : '$' + f.tex + '$',
    )
    .join('\n\n')
  const tables = m.tables
    .map((t: Row) => {
      const rows = t.rows.map(
        (row: Row[]) =>
          '| ' +
          row.map((cell) => cell.value.replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' ')).join(' | ') +
          ' |',
      )
      rows.splice(1, 0, '| ' + t.rows[0].map(() => '---').join(' | ') + ' |')
      return rows.join('\n')
    })
    .join('\n\n')
  const widgets: Widget[] = m.blocks
    .filter((b: Row) => b.type === 'metrics')
    .map((b: Row) => ({
      type: 'bars',
      title: b.title,
      rows: b.rows.map((w: Row) => ({
        label: w.label,
        percent: w.percent,
        change: w.changePoints ?? undefined,
        color: w.fill?.color?.includes('57, 132') ? 'blue' : 'green',
        category: 'illustration',
        evidence: '',
      })),
    }))
  nodes.push({ ...node, id: uid(), kind: 'lecture', text: formulas })
  nodes.push({ ...node, id: uid(), kind: 'lecture', text: tables, widgets })
}
const counts = {
  groups: messages.length,
  formulas: messages.reduce((sum, m) => sum + m.formulas.length, 0),
  tables: messages.reduce((sum, m) => sum + m.tables.length, 0),
  metrics: messages.reduce((sum, m) => sum + m.widgets.length, 0),
}
const executablePath = [
  process.env.CML_BROWSER,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap((root) =>
      ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((f) =>
        path.join(root!, f),
      ),
    ),
].find((p) => p && fs.existsSync(p))
const browser = await chromium.launch({ executablePath, headless: true })
try {
  for (const width of [1376, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      isMobile: width < 600,
      locale: 'zh-CN',
      serviceWorkers: 'block',
    })
    const failures: string[] = []
    page.on('pageerror', (e) => failures.push(e.name))
    await page.route('**/*', async (route) => {
      const addr = route.request().url()
      if (!addr.startsWith(url + '/')) {
        failures.push('not local')
        return route.abort()
      }
      if (addr.includes('/api/classroom/options')) return route.fulfill({ json: [] })
      if (addr.includes('/api/classroom/view'))
        return route.fulfill({
          json: {
            session,
            nodes,
            drafts: [],
            authorized: [],
            sessions: [],
            branch: c.branch,
            head: c.head,
            jobs: [],
          },
        })
      if (addr.includes('/api/classroom/action')) {
        failures.push('unexpected write')
        return route.abort()
      }
      return route.continue()
    })
    await page.addInitScript((v) => sessionStorage.setItem('cml-room', JSON.stringify(v)), {
      course: c.id,
      branch: c.branch,
      session,
    })
    await page.goto(url)
    await page.locator('.node-lecture').last().waitFor({ timeout: 60000 })
    const output = await page.evaluate(async () => {
      await document.fonts.ready
      const cards = Array.from(document.querySelectorAll<HTMLElement>('.node-lecture'))
      return {
        groups: cards.length / 2,
        formulas: cards
          .filter((_, i) => !(i % 2))
          .reduce((s, e) => s + e.querySelectorAll('.katex').length, 0),
        tables: document.querySelectorAll('.node-lecture table').length,
        metrics: document.querySelectorAll('.metric-row [role="progressbar"]').length,
        errors: document.querySelectorAll('.katex-error,.katex-html .merror').length,
        overflow: cards.filter((el) => el.scrollWidth > el.clientWidth + 2).length,
        bars: [...document.querySelectorAll<HTMLElement>('.metric-row [role="progressbar"]')].every((el) => {
          const expected = Number(el.getAttribute('aria-valuenow')) / 100
          return (
            Math.abs(
              el.firstElementChild!.getBoundingClientRect().width / el.getBoundingClientRect().width -
                expected,
            ) < 0.01
          )
        }),
      }
    })
    console.log('Local reference regression', width, output)
    assert.deepEqual(failures, [])
    assert.deepEqual(output, { ...counts, errors: 0, overflow: 0, bars: true })
    await page.close()
  }
  assert.equal(d.courses()[0].lessonTail, null)
  console.log(
    'PASS: reference arrays exercised in isolation without network, model calls or fixture persistence.',
  )
} finally {
  await browser.close()
  await app.close()
}
