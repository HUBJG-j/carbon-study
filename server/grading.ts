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
import { dayKey, validateSlots, type Course } from '../shared.ts'
import type { Turn } from './teaching.ts'

type Lesson = ReturnType<typeof parseLesson>
function changeCourse(d: Lab, c: Course, out: Lesson, focus: string, lecture: string, canCredit: boolean) {
  const notes: string[] = []
  const newIds = new Map<string, string>()
  for (const task of out.tasks) {
    if (c.tasks.some((t) => t.chapter === task.chapter && t.title === task.title)) continue
    const added = d.addTask(c, task)
    newIds.set(added.title, added.id)
    notes.push('新增任务：' + [task.chapter, task.title].filter(Boolean).join(' / '))
  }
  const resolve = (id?: string) => (id ? c.tasks.find((t) => t.id === id)?.id || newIds.get(id) || '' : '')
  const task = resolve(out.focus) || focus || [...newIds.values()][0] || ''
  if (out.progress) {
    const p = out.progress
    const t = c.tasks.find((t) => t.id === (p.task ? resolve(p.task) : task))
    const protectedMinutes = c.slots
      .filter((s) => s.task === t?.id && s.locked)
      .reduce((sum, s) => sum + s.minutes, 0)
    if (canCredit && t && p.credit <= t.minutes - t.done - protectedMinutes && d.timer()?.task !== t.id) {
      d.progress(c, { task: t.id, minutes: 0, credit: p.credit, detail: p.detail }, lecture)
      notes.push('计划完成量 +' + p.credit + ' 分钟 · ' + t.title + '：' + p.detail + '（未推算实际时长）')
    } else notes.push('未增加完成量：请先核对待答题、计时、锁定安排或剩余任务量。')
  }
  if (out.plan) {
    try {
      const today = dayKey(),
        all = d.courses().map((v) => (v.id === c.id ? c : v))
      const other = all.filter((v) => v.id !== c.id).flatMap((v) => v.slots.filter((s) => s.day >= today))
      const locked = c.slots.filter((s) => s.locked && s.day >= today)
      const next = out.plan.map((p) => ({
        day: p.day,
        course: c.id,
        task: resolve(p.task),
        minutes: p.minutes,
        locked: false,
      }))
      validateSlots(all, d.budget(), today, [...other, ...locked, ...next])
      c.slots = [...c.slots.filter((s) => s.day < today), ...locked, ...next]
      notes.push('已调整本课 ' + next.length + ' 个时段，保留锁定安排。')
    } catch {
      notes.push('排程未修改：任务、可用时间或考试日期有冲突。')
    }
  }
  return { task, notes }
}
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
  const normal = allowed && taskBasis(c) === meta.basisHash
  const parent = input.at(-1)!.id,
    id = uid()
  const refs = meta.refs || []
  const used = refs.filter((r: Row) => out.answer.includes('[' + r.cite + ']')).map((r: Row) => r.cite)
  const common = { session, thread, teacher, job: j.id, task: c.tasks.find((t) => t.id === j.task)?.id || '' }
  const message = {
    ...common,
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
  if (side) {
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
    for (const n of input) {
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
    if (!normal && (out.tasks.length || out.plan || out.progress))
      adjustments.push('记录已存档。因课堂暂停、切换或课程内容改变，未自动调整任务和计划。')
    if (out.malformed) adjustments.push('有题目的格式不完整，未列入作答区。请老师重新出题。')
    if (normal) {
      const changes = changeCourse(d, c, out, common.task, id, clear)
      common.task = changes.task
      adjustments.push(...changes.notes)
    }
    if (!clear && out.questions.length) adjustments.push('上一组尚未全部批改，暂不发新题。')
    if (adjustments.length) append(d, c, { ...common, kind: 'adjust', parent, text: adjustments.join('\n') })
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
