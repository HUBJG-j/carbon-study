import { Lab, check, uid, type Row } from './core.ts'
import { events, append, taskBasis } from './flow.ts'
import { numbered, parseLesson } from './lesson-protocol.ts'
import {
  mainThread,
  questionBook,
  sessionStatus,
  type Teacher,
  type LessonNode,
  type Metric,
} from '../lesson.ts'
import type { Course } from '../shared.ts'
import type { Turn } from './teaching.ts'
import { changeCourse, pinTrainingDays } from './scheduling.ts'
import { granted, saveResources } from './resources.ts'
type Lesson = ReturnType<typeof parseLesson>
function validatedMetrics(nodes: LessonNode[], out: Lesson, graded: string[]) {
  const result: Metric[] = []
  for (const m of out.metrics) {
    if (m.category !== 'illustration' && !m.evidence.trim()) continue
    if (
      m.category === 'ability' &&
      !graded.some((no) => {
        const position = m.evidence.indexOf(no)
        if (position < 0) return false
        const before = position ? m.evidence[position - 1] : '',
          after = m.evidence[position + no.length] || ''
        return (
          !/[0-9.]/.test(before) &&
          !/[0-9]/.test(after) &&
          !(after === '.' && /\d/.test(m.evidence[position + no.length + 1] || ''))
        )
      })
    )
      continue
    const prev = nodes
      .flatMap((n) => n.metrics || [])
      .findLast((v) => v.label === m.label && v.category === m.category)
    result.push({ ...m, change: prev ? Math.round((m.percent - prev.percent) * 100) / 100 : undefined })
  }
  return result
}
export function finishLesson(d: Lab, c: Course, j: Turn, meta: Row, raw: string, authorized: boolean) {
  check(raw.trim() && raw.length <= 220000, '课堂回复为空或过长，请核对原端')
  const out = parseLesson(raw),
    all = events(d, c),
    nodes = all.filter((n) => n.session === meta.lesson.session)
  const { session, thread, posted, remaining } = meta.lesson
  const teacher: Teacher = meta.lesson.teacher
  const parts = nodes.filter((n) => n.thread === thread),
    input = parts.filter((n) => posted.includes(n.id))
  check(input.length && input.every((n) => n.job === j.id), '找不到原始课堂请求')
  const side = thread !== mainThread,
    active = d.get('SELECT branch,archived FROM courses WHERE id=?', c.id)
  const allowed =
    authorized && sessionStatus(nodes) === 'live' && active?.branch === c.branch && !active.archived
  const workspace = saveResources(d, c, j.id, meta, out, granted(d, c, session, teacher.agent), allowed)
  const waiting = out.requests.length > 0 || out.invalidTools
  const normal = allowed && taskBasis(c) === meta.basisHash && !waiting
  const parent = input.at(-1)!.id,
    id = uid()
  const refs = meta.refs || []
  const used = refs.filter((r: Row) => out.answer.includes('[' + r.cite + ']')).map((r: Row) => r.cite)
  const common = { session, thread, teacher, job: j.id, task: c.tasks.find((t) => t.id === j.task)?.id || '' }
  const message = {
    ...common,
    workspace,
    id,
    kind: 'lecture' as const,
    parent,
    refs,
    used,
    widgets: out.widgets,
    text: out.answer,
    next: out.next,
    checkpoint: meta.basis,
    status: out.safe ? 'archived' : 'plain',
  }
  const remember = (
    layer: '知识' | '能力' | '偏好' | '过程' | '原始' | '课程' | '接力',
    text: string,
    source: string,
    task = common.task,
  ) => {
    const m = d.remember(c, {
      role: 'assistant',
      confirmed: false,
      agent: j.agent,
      task,
      layer,
      text: text.slice(0, 155000),
      source: ['lesson:' + source, ...refs.map((r: Row) => 'part:' + r.version + ':' + r.ord)],
    })
    if (refs.length) d.set('citations:' + m.id, refs)
    return m
  }
  if (waiting) {
    append(d, c, { ...message, status: 'research', next: '核对本轮资料请求后继续。' })
  } else if (side) {
    append(d, c, message)
    if (out.conclusion) {
      const { blocker, resolved, next } = out.conclusion
      const text =
        '卡点：' +
        blocker.slice(0, 240) +
        ' · ' +
        (resolved ? '已解决' : '待验证') +
        ' · 下一步：' +
        next.slice(0, 240)
      const n = append(d, c, {
        ...common,
        kind: 'conclusion',
        parent: id,
        text,
        next: next.slice(0, 240),
        status: resolved ? 'resolved' : 'open',
      })
      remember('过程', text, n.id)
    }
  } else {
    const book = questionBook(parts),
      earned: string[] = [],
      graded = new Set<string>()
    const pending = book.filter((q) => !q.grade)
    const adjustments: string[] = []
    const results: string[] = []
    const carried = meta.lesson.carry?.length
      ? parts.filter((n) => n.kind === 'answer' && meta.lesson.carry.includes(n.id))
      : input
    for (const n of carried) {
      if (n.kind !== 'answer') continue
      const q = book.find((v) => v.question.id === n.question && v.answer?.id === n.id && !v.grade)
      if (!q) continue
      const problem = q.question.exercise!,
        matches = out.grades.filter((g) => g.no === problem.no)
      if (matches.length !== 1 || matches[0].score > problem.points) {
        adjustments.push(problem.no + '：未收到可核对的逐题批改，保留原作答，不计分。')
        continue
      }
      const g = matches[0]
      const grade = {
        score: g.score,
        max: problem.points,
        cause: g.cause,
        correct: g.score === problem.points && g.correct !== false,
        expected: g.expected,
      }
      append(d, c, {
        ...common,
        kind: 'grade',
        parent: n.id,
        text: g.feedback,
        grade,
        attempt: n.attempt,
        question: q.question.id,
        refs,
      })
      earned.push(problem.no)
      graded.add(q.question.id)
      results.push(
        problem.no + '：' + g.score + '/' + problem.points + ' ' + g.feedback.slice(0, 600) + ' ' + g.cause,
      )
    }
    const clear = pending.every((q) => graded.has(q.question.id))
    const metrics = validatedMetrics(
      all.filter((n) => n.thread === mainThread),
      out,
      earned,
    )
    if (!normal && (out.tasks.length || out.plan || out.progress || out.taskUpdates.length))
      adjustments.push('记录已存档。因课堂暂停、切换或课程内容改变，未自动调整任务和计划。')
    if (out.malformed) adjustments.push('有题目的格式不完整，未列入作答区。请老师重新出题。')
    let training: LessonNode['training']
    if (normal) {
      const changes = changeCourse(
        d,
        c,
        pinTrainingDays(out, meta.scheduleDay),
        common.task,
        id,
        clear && !out.malformed,
      )
      training = changes.changes
      common.task = changes.task
      adjustments.push(...changes.notes)
    }
    if (!clear && out.questions.length) adjustments.push('上一组尚未全部批改，暂不发新题。')
    if (adjustments.length)
      append(d, c, { ...common, kind: 'adjust', parent, training, text: adjustments.join('\n') })
    const advance = normal && clear && !out.questions.length && out.advance && remaining > 0 ? remaining : 0
    const visible = remember('原始', out.answer, id)
    append(d, c, { ...message, task: common.task, metrics, advance, memory: visible.id, note: out.note })
    const serial = new Set(all.filter((n) => n.kind === 'exercise').map((n) => n.exercise!.no))
    const questions: string[] = []
    if (clear)
      for (const v of out.questions) {
        const numberedQuestion = numbered(v, serial)
        append(d, c, { ...common, kind: 'exercise', parent: id, ...numberedQuestion, refs })
        questions.push(numberedQuestion.exercise.no + '：' + v.text.slice(0, 300))
      }
    if (out.read && c.materials.some((m) => m.versions.includes(out.read!.version)))
      d.set('turn:' + j.id, { ...meta, read: out.read })
    for (const note of out.memories) {
      if (note.layer === '能力' && !earned.length) continue
      remember(note.layer, note.text, id)
    }
    if (out.note) remember('知识', out.note, id)
    if (results.length) remember('能力', '逐题反馈：\n' + results.join('\n'), id)
    const handoff = [
      out.next || out.answer.slice(-420),
      questions.length ? '待答：' + questions.join('；') : '',
      ...metrics.map((m) => m.label + ' ' + m.percent + '% · ' + m.evidence),
    ].filter(Boolean)
    remember('接力', handoff.join('\n').slice(0, 10000), id)
  }
  d.run(
    "UPDATE jobs SET status='completed',reply=?,detail=? WHERE id=?",
    raw,
    out.safe ? '课堂已存档' : '已保存文字回复，未执行结构化操作',
    j.id,
  )
  d.save(
    c,
    side
      ? '主讲 · 旁支已存档'
      : '主讲 · ' + (out.grades.length ? '批改与下一步' : out.questions.length ? '讲解与出题' : '本轮已存档'),
    true,
  )
}
