import test from 'node:test'
import assert from 'node:assert/strict'
import { experimentDocument, evaluate } from '../src/experiment.ts'
import { mathText } from '../src/math-text.ts'
import { parseLesson } from '../server/lesson-protocol.ts'
import type { Widget } from '../lesson.ts'

test('offline controls use numeric expressions without ambient names, I/O, dynamic code, loops or mutation', () => {
  const vars = evaluate(
    'const y=Math.pow(x,2)+1; let z=y>9?"高":"低"; return {y,z,a:Math.sqrt(4),cx:x*15};',
    { x: 3 },
  )
  assert.equal(vars.get('y'), 10)
  assert.equal(vars.get('z'), '高')
  assert.equal(vars.get('cx'), 45)
  for (const script of [
    'window.location',
    'return {bad:document.cookie};',
    'return {x: parent};',
    'return {x:fetch("https://example.invalid")};',
    'return {x:Math["sin"](3)};',
    'while(true){}',
    'return {x:Math.max.constructor("return 3")()};',
    'const a=1; a=4;',
    'return {x:1/0};',
    'return {x:Math.pow(1e12,99)};',
    'return {x:()=>1};',
    'return {x:globalThis};',
    'return {constructor:1};',
    'return {x:import("fs")};',
  ])
    assert.throws(() => evaluate(script, {}))
  assert.throws(() => evaluate(' '.repeat(4010), {}))
})
test('experiment view is script-free, CSP-contained, escaped, offline and capped', () => {
  const widget: Widget = {
    title: 'test',
    type: 'experiment',
    html:
      '<style>p{display:none}</style><svg viewBox="0 0 90 40" onload="run()"><circle cx="{{cx}}" cy="5" r="3" fill="url(https://example.invalid)"/><foreignObject><img src="http://example.invalid/"></foreignObject></svg>' +
      '<script>fake()</script><meta http-equiv="refresh"><a href="https://example.invalid/">click</a><p style="color:red;background:url(https://example.invalid)">值：{{caption}}</p>',
    script: 'return {cx:x*2,caption:"<b>literal</b>"};',
    css: 'p{color:red} body{background:url(https://example.invalid)}',
  }
  const html = experimentDocument(widget, { x: 4 })
  assert(
    html.includes("default-src 'none'") && html.includes("connect-src 'none'") && html.includes('cx="8"'),
  )
  assert(html.includes('&lt;b&gt;literal&lt;/b&gt;'))
  assert(!/<script|onload|example\.invalid|<a |<img|<foreignObject|refresh|fake\(\)/.test(html))
  assert.throws(() => experimentDocument({ ...widget, html: '<p>x</p>'.repeat(250) }, {}))
})
test('Markdown keeps code literal and distinguishes inline math, display matrices and authenticated source labels', () => {
  const fence = '\x60\x60\x60ts\nconst formula = "\\\\(x\\\\)"; // [M1]\n\x60\x60\x60'
  const inline = '\x60\\(keep\\) [M1]\x60'
  const value = mathText(
    '混合 \\(a+b\\)，看 [M1] 或 [M2]。\n\\[\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}\\]\n' +
      fence +
      '\n' +
      inline,
    { M1: '段落' },
  )
  assert(value.includes('$a+b$') && value.includes('$$\n\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}\n$$'))
  assert(value.includes(fence) && value.includes(inline))
  assert(value.includes('[M1](#cml-ref-M1)') && !value.includes('ref-M2'))
  assert.equal(mathText('$x$ 与 \\(y\\)'), '$x$ 与 $y$')
  assert(mathText('| Ａ | \\( |x| \\) |').includes('\\vert'))
})
test('protocol strips unknown operations, grade data and answer keys from questions, and respects malformed waits', () => {
  assert.equal(
    parseLesson(JSON.stringify({ answer: '请你回答：结果是什么？', advance: true })).advance,
    false,
  )
  const p = parseLesson(
    JSON.stringify({
      answer: '先独立完成',
      questions: [
        { no: '1', kind: 'single', text: '题目', choices: ['甲', '乙'], answer: '乙', expected: '提前公布' },
        { no: '2', kind: 'other', text: '非法题型' },
      ],
      advance: true,
      deleteMaterials: true,
      tasks: [{ title: '练习', minutes: -1 }],
      progress: { task: 'other', credit: -3, detail: '不成立' },
      widgets: [
        {
          type: 'experiment',
          title: '非法控件',
          html: '<b>拒绝</b>',
          controls: [{ key: 'x', min: 5, max: 1, step: 0, value: 3 }],
        },
      ],
    }),
  )
  assert.equal(p.questions.length, 1)
  assert(!JSON.stringify(p.questions).includes('提前公布'))
  assert(!Object.hasOwn(p, 'deleteMaterials'))
  assert(!p.advance && p.malformed && !p.progress && !p.tasks.length && !p.widgets.length)
})
