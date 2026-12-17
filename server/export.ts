import fs from 'node:fs'
import path from 'node:path'
import { Lab, now, uid, type Row } from './core.ts'
import { visible, currentMemory } from './tools.ts'
import type { Course } from '../shared.ts'
import { graph, events } from './flow.ts'
import { kindTitles, teacherTag } from '../lesson.ts'

// Export one visible route, never an unrelated branch, access grant or provider configuration.
export function exportRoute(d: Lab, c: Course) {
  const timeline = visible(d, c)
  const notes = d.memories(c)
  const versions = d.versions([c])
  const sources = Object.fromEntries(
    notes.map((m) => [m.id, d.kv('citations:' + m.id, [])]).filter(([, v]) => v.length),
  )
  const { branches, entries, ...state } = c
  return {
    schema: 'cml.route/1',
    flow: graph(d, c),
    generated: now(),
    route: branches.find((b) => b.id === c.branch),
    state: { ...state, positions: d.positions(c) },
    versions,
    history: timeline,
    records: notes,
    current: currentMemory(notes).map((r) => r.id),
    sources,
    checkpoints: timeline.map((cp) => ({ id: cp.id, state: d.body(cp.id, c.id) })),
  }
}
export function teachingNotes(d: Lab, c: Course) {
  const label = c.branches.find((b) => b.id === c.branch)?.label
  const notes = currentMemory(d.memories(c))
  const sections = [
    '# ' + c.title,
    '路线：' + label + '  ·  节点：' + c.head,
    '## 训练任务',
    ...c.tasks.map(
      (t) =>
        '- [' +
        (t.done === t.minutes ? 'x' : ' ') +
        '] ' +
        [t.chapter, t.title].filter(Boolean).join(' / ') +
        ' · ' +
        t.done +
        '/' +
        t.minutes +
        ' 分钟' +
        (t.mastery ? ' · 自评 ' + t.mastery + '%' : '') +
        (t.note ? '\n  ' + t.note.replaceAll('\n', '\n  ') : ''),
    ),
    '## 资料引用',
    ...c.materials.map(
      (m) =>
        '- ' +
        m.name +
        ' · V' +
        m.versions.length +
        ' · ' +
        m.versions.at(-1) +
        (m.tags ? ' · ' + m.tags : '') +
        (m.note ? '\n  ' + m.note : ''),
    ),
    '## 阅读书签',
    ...(c.bookmarks || []).map(
      (b) => '- ' + b.label + ' · ' + b.version + '#' + b.ord + ' · 页 ' + b.page + ' · ' + b.second + ' 秒',
    ),
    '## 学习记录',
    ...c.logs.map(
      (l) => '- ' + l.day + ' · ' + l.minutes + ' 分钟 · ' + (l.detail || '完成 ' + l.credit + ' 分钟计划量'),
    ),
    '## 当前有效记忆',
  ]
  for (const m of notes) {
    const cites = d.kv<Row[]>('citations:' + m.id, [])
    sections.push(
      '### ' +
        (c.pinned?.includes(m.id) ? '置顶 · ' : '') +
        m.layer +
        ' · ' +
        (m.confirmed ? '本人记录' : '待核对') +
        ' · ' +
        m.at,
      '记录：' + m.id + (m.task ? ' · 任务：' + m.task : '') + (m.agent ? ' · 来源：' + m.agent : ''),
      m.text,
    )
    if (m.source.length) sections.push('依据：' + m.source.join('，'))
    for (const r of cites)
      sections.push('- [' + r.cite + '] ' + r.name + ' · ' + r.loc + ' · ' + r.version + '#' + r.ord)
  }
  for (const n of events(d, c)) {
    sections.push(
      '### ' +
        kindTitles[n.kind] +
        ' · ' +
        n.at +
        ' · ' +
        (n.thread === 'main' ? '主讲' : '旁支') +
        ' ' +
        teacherTag(n.teacher),
      '节点 ' + n.id + ' · 场次 ' + n.session + (n.parent ? ' · 来自 ' + n.parent : ''),
      (n.exercise ? n.exercise.no + ' · ' : '') + n.text,
      ...(n.exercise?.choices || []),
      n.grade
        ? '得分 ' + n.grade.score + '/' + n.grade.max + ' · ' + n.grade.cause + ' · ' + n.grade.expected
        : '',
      n.image ? '课堂图片 SHA-256：' + n.image : '',
      n.next ? '下一步：' + n.next : '',
      ...(n.metrics || []).map((m) => m.label + ' ' + m.percent + '% · ' + m.evidence),
    )
  }
  return sections.filter(Boolean).join('\n\n') + '\n'
}
export function saveRouteCopies(d: Lab, c: Course) {
  const label = c.id + '-' + c.head
  const files = [
    { name: d.where('memory', label + '.md'), data: teachingNotes(d, c) },
    { name: d.where('checkpoints', label + '.json'), data: JSON.stringify(exportRoute(d, c), null, 2) },
  ]
  for (const f of files) {
    if (fs.existsSync(f.name)) continue
    const tmp = f.name + '.' + uid() + '.partial'
    try {
      fs.writeFileSync(tmp, f.data, { flag: 'wx' })
      fs.renameSync(tmp, f.name)
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp)
    }
  }
  return { markdown: path.basename(files[0].name), json: path.basename(files[1].name) }
}
