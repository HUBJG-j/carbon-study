import { Lab, base, uid } from '../server/core.ts'
import { Library } from '../server/library.ts'
import path from 'node:path'
import fs from 'node:fs'
import { Readable } from 'node:stream'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
const folder = path.join(base, 'verification', 'fixtures')
const root = path.resolve(base, 'verification', 'readers-' + uid().slice(0, 8))
const d = new Lab({ home: root, port: 0, test: true }),
  lib = new Library(d)
try {
  const id = d.edit({
      op: 'course.create',
      title: '线性代数',
      tasks: [{ title: '矩阵的秩', minutes: 30 }],
      revision: 0,
    }).id!,
    c = d.course(id)
  const cases: Record<string, RegExp> = {
    'book.pdf': /矩阵/,
    'photo.png': /矩阵/,
    'book.docx': /乘积/,
    'data.xlsx': /向量组/,
    'class.wav': /矩[阵陣]|代[数數]/,
  }
  if (fs.existsSync(path.join(folder, 'deck.pptx'))) cases['deck.pptx'] = /\S{2,}/
  if (fs.existsSync(path.join(folder, 'lecture.mp4'))) {
    // Public 300 s AV timing fixture: Silero VAD independently found zero speech windows.
    cases['lecture.mp4'] = /^$/
    cases['spoken.mp4'] = /\S{2,}/
  }
  const files = []
  const note = await lib.importStream(
    { course: id, branch: c.branch },
    '方法代码.py',
    Readable.from(['def f(x):\n    if x > 0:\n        return x\n    return 0\n']),
  )
  files.push({ ...note, name: '方法代码.py', expect: /\n        return x/ })
  const html = await lib.importPage({
    course: id,
    branch: c.branch,
    url: 'https://example.org/reading',
    title: '静态网页样本',
    content: '保持列向量的线性组合。\n网页正文快照。',
  })
  files.push({ ...html, name: '静态网页样本.html', expect: /网页正文快照/ })
  const subtitle = await lib.importStream(
    { course: id, branch: c.branch },
    '对照字幕.vtt',
    Readable.from(['WEBVTT\n\n00:00:04.200 --> 00:00:08.200\n字幕定位测试\n']),
  )
  files.push({ ...subtitle, name: '对照字幕.vtt', expect: /字幕定位测试/ })
  const unknown = await lib.importStream(
    { course: id, branch: c.branch },
    '归档材料.bin',
    Readable.from([Buffer.from([0, 1, 2, 3])]),
  )
  assert.equal(d.version(unknown.version).status, 'stored')
  assert.deepEqual(fs.readFileSync(lib.path(unknown.hash)), Buffer.from([0, 1, 2, 3]))
  for (const [name, expect] of Object.entries(cases)) {
    const full = path.join(folder, name)
    const f = await lib.importStream(
      { course: id, branch: c.branch },
      name,
      fs.createReadStream(full),
      fs.statSync(full).size,
    )
    files.push({ ...f, name, expect })
  }
  if (fs.existsSync(path.join(base, '.runtime', 'models', 'speech_zh', 'model.int8.onnx'))) {
    const full = path.join(folder, 'class.wav')
    const f = await lib.importStream(
      { course: id, branch: c.branch, engine: 'sense' },
      'sense.wav',
      fs.createReadStream(full),
      fs.statSync(full).size,
    )
    files.push({ ...f, name: 'sense.wav', expect: /矩阵|代数/ })
  }
  const start = Date.now()
  let paused = false
  const video = files.find((f) => f.name.endsWith('.mp4'))
  while (
    Date.now() - start < 900000 &&
    files.some((x) => ['processing', 'queued'].includes(d.version(x.version).status))
  ) {
    if (
      video &&
      !paused &&
      d.kv<number>('cursor:' + video.version, 0) === 1 &&
      d.version(video.version).status === 'processing'
    ) {
      lib.action(c.id, video.version, 'pause')
      const before = d.version(video.version).parts
      await pause(900)
      assert.equal(d.version(video.version).status, 'paused')
      assert.equal(d.version(video.version).parts, before)
      lib.action(c.id, video.version, 'resume')
      paused = true
      console.log('Resuming after first complete audio window', before)
    }
    await pause(200)
  }
  let ok = true
  for (const f of files) {
    const v = d.version(f.version),
      parts = lib.parts(f.version),
      text = parts.map((p) => p.body).join(' ')
    const noSpeech = f.name === 'lecture.mp4'
    const pass = noSpeech
      ? v.status === 'empty' && v.parts === 0 && paused && d.kv<number>('cursor:' + f.version, 0) >= 3
      : v.status === 'ready' && v.embedded > 0 && f.expect.test(text)
    console.log(
      v.name,
      v.status,
      v.message,
      'parts',
      v.parts,
      'vectors',
      v.embedded,
      'matched',
      pass,
      ['video', 'pptx'].includes(v.kind)
        ? parts.slice(0, 3).map((p) => p.loc)
        : JSON.stringify(parts.slice(0, 3)).slice(0, 520),
    )
    if (!pass) ok = false
    if (v.kind === 'subtitle') {
      assert.equal(parts[0].start, 4.2)
      assert.equal(parts[0].end, 8.2)
      assert(fs.readFileSync(d.where('transcripts', v.id + '.vtt'), 'utf8').includes('00:00:04.200'))
    }
    if (!noSpeech) {
      const record = JSON.parse(fs.readFileSync(d.where('extracted', v.id + '.json'), 'utf8'))
      assert.equal(record.sha256, v.hash)
      assert.equal(record.parts.length, v.parts)
      assert(fs.statSync(d.where('extracted', v.id + '.md')).size > 0)
    }
    if (v.kind === 'pdf') {
      assert(fs.statSync(await lib.preview(v, 1)).size > 0)
      if (!parts.find((p) => p.loc.includes('2 页') && p.loc.includes('OCR'))) ok = false
    }
    if (
      !noSpeech &&
      ['audio', 'video'].includes(v.kind) &&
      !parts.some((p) => p.start != null && p.end! > p.start)
    )
      ok = false
    if (['class.wav', 'sense.wav'].includes(f.name))
      assert(
        parts.some((p: any) => p.body.includes('矩阵的秩') || p.suggestion?.includes('矩阵的秩')),
        '课程词汇同音校订提示应出现或原文已正确',
      )
  }
  for (const q of ['秩', '矩阵', '矩阵的秩', '消元以后怎样确定非零行数量']) {
    const result = await lib.search(d.course(id), q, 5, true)
    console.log(
      'query',
      q,
      result.semantic,
      result.hits.map((h) => [h.name, h.loc, Math.round(100 * h.score) / 100]),
    )
    if (!result.hits.length || !result.semantic) ok = false
  }
  console.log('Library under', path.basename(root))
  assert(ok, 'some readers were not verified')
} finally {
  lib.stop()
  d.close()
}
