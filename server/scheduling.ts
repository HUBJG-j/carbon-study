import { Lab, check, now, uid, type Row } from './core.ts'
import {
  capacity,
  dayKey,
  dayAdd,
  deadline,
  daysTo,
  validDay,
  validateSlots,
  canSchedule,
  total,
  taskStatus,
  trainingDay,
  backlogPlan,
  type Course,
  type Slot,
  type Task,
} from '../shared.ts'
import type { parseLesson } from './lesson-protocol.ts'

type Response = ReturnType<typeof parseLesson>
export type Instruction = Pick<Response, 'tasks' | 'taskUpdates' | 'invalidSchedule'> &
  Partial<Pick<Response, 'plan' | 'progress' | 'focus'>>
type Change = {
  task: string
  title: string
  before: number
  after: number
  minutes: number
  status: string
  reason: string
  days: { day: string; minutes: number }[]
  created: boolean
  problem?: string
}
export function requestedDay(input: string | undefined, today: string) {
  const value = (input || 'auto').trim().toLowerCase()
  if (['today', '今天', '今日', '今日训练'].includes(value)) return today
  if (['tomorrow', '明天', '明日'].includes(value)) return dayAdd(today, 1)
  if (['后天', 'day_after_tomorrow'].includes(value)) return dayAdd(today, 2)
  if (['backlog', 'unscheduled', '待排程', '暂不安排'].includes(value)) return 'backlog'
  if (['auto', '自动'].includes(value)) return 'auto'
  return value
}
// Bind "tomorrow" to the calendar the teacher saw. A late reply or a draft
// approved after midnight must not shift an explicit date without warning.
export function pinTrainingDays<T extends Partial<Pick<Instruction, 'tasks' | 'taskUpdates' | 'plan'>>>(
  input: T,
  reference = dayKey(),
): T {
  const date = (value?: string) => (value ? requestedDay(value, reference) : undefined)
  return {
    ...input,
    tasks: input.tasks?.map((t) => ({
      ...t,
      day: date(t.day ?? t.scheduledDay ?? t.date),
      due: date(t.due),
    })),
    taskUpdates: input.taskUpdates?.map((u) => ({ ...u, day: date(u.day) })),
    plan: input.plan?.map((s) => ({ ...s, day: requestedDay(s.day, reference) })),
  }
}
export function scheduleContext(d: Lab, c: Course, today = dayKey()) {
  const limit = c.exam ? Math.max(1, Math.min(45, daysTo(c.exam, today))) : 14
  const others = d.courses().filter((v) => v.id !== c.id)
  // Occupied minutes are sufficient. Do not leak other course names or student answers.
  const calendar = Array.from({ length: limit }, (_, i) => {
    const day = dayAdd(today, i)
    const budget = capacity(d.budget(), day)
    const spent = total(
      [c, ...others].flatMap((v) => v.logs.filter((l) => l.day === day).map((l) => l.minutes)),
    )
    const external = total(others.flatMap((v) => v.slots.filter((s) => s.day === day).map((s) => s.minutes)))
    const own = c.slots.filter((s) => s.day === day),
      reserved = total(own.map((s) => s.minutes))
    return {
      day,
      budget,
      spent,
      otherReserved: external,
      courseReserved: reserved,
      locked: total(own.filter((s) => s.locked).map((s) => s.minutes)),
      free: c.exam && day >= c.exam ? 0 : Math.max(0, budget - spent - external - reserved),
    }
  })
  return {
    today,
    tomorrow: dayAdd(today, 1),
    exam: c.exam || null,
    calendar,
    activeTimerTask: d.timer()?.course === c.id ? d.timer()?.task : null,
    assignments: c.slots
      .filter((s) => s.day >= today)
      .slice(0, 300)
      .map(({ task, day, minutes, locked }) => ({ task, day, minutes, locked })),
    rule: 'day 是训练日，due 是最晚完成日；考试当天不排课。free 已扣除已用和全部在排分钟。只改点名的任务，保留其他安排与锁定项。',
  }
}
export const scheduleProtocol = [
  '你有排程能力。按训练台的本地 today、tomorrow、calendar.free、考试与任务期限排课。区分今天、具体未来日期与暂不排程，不要把今天当所有新增任务的默认日期。依据学生意图、先修关系、复习间隔安排练习，优先给出具体日期。',
  '新增 tasks:[{key:"review1",chapter:"章节",title:"复习内容",minutes:20,day:"YYYY-MM-DD",due:"可选截止日",note:"原因"}]。day 可为 today、tomorrow、具体日期、auto（从今天找可用时间）、backlog（明确不排）。due 仅在有真实期限时传。不要重复已有任务。focus 可用已有任务 ID 或新 key。',
  '排程可用 plan:[{task:"已有ID或新key",day:"YYYY-MM-DD",minutes:20}]，同一任务可分天。仅替换点名任务的未锁定时段，保留其他任务。整项移到另一天也可用 taskUpdates 的 day。不要用截止日期代替训练日。',
  '调控完成状态：taskUpdates:[{task:"ID或新key",status:"completed",reason:"学生确认或本轮验收依据"}]。status 可为 completed（完成）、in_progress（同时传 done 为已完成的计划分钟或 percent）、pending（重置）、reopen（重新打开上次完成，保留历史）。可附 day 或仅传 day 和 reason 重新排程。没有证据不标完成。只按实际授课、学生明确自述或评分依据推进。不得替学生完成未答题；不虚构真实用时或自评。也可用 progress:{task,credit,detail} 表达增量，勿与同一任务的状态重复。',
].join('\n')

function slotLabel(day: string, today: string) {
  return day === today ? '今日训练 · ' + day : day === dayAdd(today, 1) ? '明日训练 · ' + day : day
}
function targetDone(t: Task, u: Instruction['taskUpdates'][number], c: Course) {
  const explicit = u.done ?? (u.percent == null ? undefined : Math.round((t.minutes * u.percent) / 100))
  check(u.done == null || u.percent == null, '请只指定一种完成量')
  if (u.status === 'completed' || u.status === 'done') {
    check(explicit == null || explicit === t.minutes, '完成状态与完成量冲突')
    return t.minutes
  }
  if (u.status === 'pending') {
    check(explicit == null || explicit === 0, '待完成状态与完成量冲突')
    return 0
  }
  if (u.status === 'reopen') {
    check(t.done === t.minutes, '任务尚未完成，无须重新打开')
    const prev = c.logs.findLast((l) => l.task === t.id && l.credit > 0)
    const before = explicit ?? prev?.adjustment?.before ?? Math.max(0, t.done - (prev?.credit || t.minutes))
    check(before < t.minutes, '重新打开后的完成量必须小于计划量')
    return before
  }
  if (u.status === 'in_progress')
    check(explicit != null && explicit > 0 && explicit < t.minutes, '进行中需要介于零和总量之间的完成量')
  check(explicit == null || explicit <= t.minutes, '完成量超出任务总量')
  return explicit ?? t.done
}
function applyDone(
  d: Lab,
  c: Course,
  t: Task,
  n: number,
  reason: string,
  by: 'teacher' | 'student',
  lesson?: string,
) {
  const before = t.done
  if (before === n) return
  check(t.id !== d.timer()?.task, '正在计时，请先结束计时')
  const slots = c.slots.filter((s) => s.task === t.id)
  const locked = total(slots.filter((s) => s.locked).map((s) => s.minutes))
  check(n <= t.minutes - locked, '与已锁定安排冲突，请先调整锁定项')
  const credit = n - before
  t.done = n
  let left = Math.max(0, credit)
  for (const s of slots.filter((s) => !s.locked).sort((a, b) => a.day.localeCompare(b.day))) {
    const used = Math.min(s.minutes, left)
    s.minutes -= used
    left -= used
  }
  c.slots = c.slots.filter((v) => v.minutes > 0)
  c.logs.push({
    id: uid(),
    lesson,
    at: now(),
    day: dayKey(),
    task: t.id,
    minutes: 0,
    credit,
    detail: reason,
    adjustment: { by, before, after: n },
  })
}
export function changeCourse(
  d: Lab,
  c: Course,
  out: Instruction,
  focus: string,
  lecture: string | undefined,
  canCredit: boolean,
  by: 'teacher' | 'student' = 'teacher',
  today = dayKey(),
) {
  const notes: string[] = [],
    changes: Change[] = []
  const created = new Set<string>(),
    aliases = new Map<string, string>(),
    intent = new Map<string, string>(),
    reasons = new Map<string, string>()
  const original = new Map(c.tasks.map((t) => [t.id, t.done]))
  const problems = new Map<string, string>()
  const issue = (key: string, why: string) => {
    const title = c.tasks.find((t) => t.id === key)?.title || key
    notes.push('未执行 · ' + title + '：' + why)
    problems.set(key, why)
  }
  const rememberAlias = (key: string, id: string) => {
    if (!key) return
    if (aliases.has(key) && aliases.get(key) !== id) aliases.set(key, '')
    else aliases.set(key, id)
  }
  for (const t of c.tasks) rememberAlias(t.title, t.id)
  const resolve = (key?: string) =>
    key ? c.tasks.find((t) => t.id === key)?.id || aliases.get(key) || '' : ''
  if (out.invalidSchedule) notes.push('部分训练指令格式不完整，无效项未应用。')
  const list = out.tasks || []
  for (const input of list) {
    const due = input.due ? requestedDay(input.due, today) : ''
    if (due && !validDay(due)) {
      issue(input.title, '截止日期无效')
      continue
    }
    const same = c.tasks.find((t) => t.title === input.title && t.chapter === input.chapter)
    if (
      input.key &&
      (c.tasks.some((t) => t.id === input.key) ||
        (aliases.has(input.key) && aliases.get(input.key) !== same?.id))
    ) {
      issue(input.title, '任务引用名重复，请使用唯一 key')
      continue
    }
    const day = input.day ?? input.scheduledDay ?? input.date
    if (same) {
      if (input.key) rememberAlias(input.key, same.id)
      if (day && !created.has(same.id) && same.done < same.minutes)
        intent.set(same.id, requestedDay(day, today))
      continue
    }
    const added = d.addTask(c, { ...input, date: due })
    created.add(added.id)
    added.scheduling = 'backlog'
    added.assignedBy = by
    rememberAlias(added.title, added.id)
    if (input.key) rememberAlias(input.key, added.id)
    intent.set(added.id, !day && out.invalidSchedule ? 'backlog' : requestedDay(day, today))
    reasons.set(added.id, input.note || '新增训练')
  }
  const task = resolve(out.focus) || focus || [...created][0] || ''
  const changed = new Set<string>()
  for (const u of out.taskUpdates || []) {
    const id = resolve(u.task),
      t = c.tasks.find((v) => v.id === id)
    if (!t) {
      issue(u.task, '找不到唯一的本课任务')
      continue
    }
    if (changed.has(id)) {
      issue(id, '同一轮不能重复调整状态')
      continue
    }
    try {
      const n = targetDone(t, u, c)
      if (n > t.done) check(canCredit, '仍有未作答或未批改的题目')
      if (n !== t.done || u.day) check(d.timer()?.task !== t.id, '任务正在计时')
      check(!(n > t.done && created.has(id) && by === 'teacher'), '不能在创建轮直接认定新任务已完成')
      const before = t.done
      applyDone(d, c, t, n, u.reason, by, lecture)
      if (before > n && !u.day && !c.slots.some((s) => s.task === id)) intent.set(id, 'auto')
      if (u.day && n < t.minutes) intent.set(id, requestedDay(u.day, today))
      if (n === t.minutes) intent.delete(id)
      if (n !== before) changed.add(id)
      reasons.set(id, u.reason)
    } catch (e) {
      issue(id, (e as Error).message)
    }
  }
  if (out.progress) {
    const p = out.progress,
      id = p.task ? resolve(p.task) : task,
      t = c.tasks.find((t) => t.id === id)
    if (!t) issue(p.task || '当前任务', '无法匹配任务')
    else if (changed.has(id)) issue(id, '已应用绝对完成量，不再重复累计')
    else if (!canCredit || p.credit > t.minutes - t.done || created.has(id))
      issue(id, '待答题、创建轮或剩余完成量限制')
    else
      try {
        applyDone(d, c, t, t.done + p.credit, p.detail, by, lecture)
        changed.add(id)
        reasons.set(id, p.detail)
        if (t.done === t.minutes) intent.delete(id)
      } catch (e) {
        issue(id, (e as Error).message)
      }
  }
  const assigned = new Map<string, Slot[]>()
  for (const s of out.plan || []) {
    const id = resolve(s.task)
    if (!id) {
      issue(s.task, '排程无法匹配本课任务')
      continue
    }
    const rows = assigned.get(id) || []
    rows.push({ course: c.id, task: id, day: requestedDay(s.day, today), minutes: s.minutes, locked: false })
    assigned.set(id, rows)
    intent.set(id, 'explicit')
  }
  const courses = d.courses().map((x) => (x.id === c.id ? c : x)),
    budget = d.budget()
  const external = courses.filter((x) => x.id !== c.id).flatMap((x) => x.slots.filter((s) => s.day >= today))
  const spent = courses.flatMap((x) => x.logs.filter((l) => l.day >= today))
  const locked = (t: Task) => total(c.slots.filter((s) => s.task === t.id && s.locked).map((s) => s.minutes))
  const error = (t: Task, msg: string) => {
    issue(t.id, msg)
    if (created.has(t.id) || !c.slots.some((s) => s.task === t.id)) {
      t.scheduling = 'backlog'
      t.scheduleNote = msg
      t.assignedBy = by
    }
  }
  // Validate all explicit moves as one group, so two tasks may swap days even at full capacity.
  // On conflict keep previous slots intact; independent new tasks still get a chance below.
  const moves = new Map<string, Slot[]>()
  const auto: Task[] = []
  for (const [id, day] of intent) {
    const t = d.task(c, id)
    if (d.timer()?.task === id) {
      error(t, '任务正在计时，不能移动')
      continue
    }
    if (t.done >= t.minutes) {
      error(t, '已完成，请先重新打开')
      continue
    }
    const available = t.minutes - t.done - locked(t)
    if (available <= 0) {
      error(t, '剩余安排都已锁定')
      continue
    }
    if (day === 'auto') {
      auto.push(t)
      continue
    }
    const rows =
      assigned.get(id) ??
      (day === 'backlog' ? [] : [{ course: c.id, task: id, day, minutes: available, locked: false }])
    if (rows.some((s) => !canSchedule(c, t, s.day, today))) {
      error(t, '训练日无效、已过去或超出截止日')
      continue
    }
    if (total(rows.map((s) => s.minutes)) > available) {
      error(t, '安排超过未锁定的剩余量')
      continue
    }
    moves.set(id, rows)
  }
  const commit = (group: Map<string, Slot[]>) => {
    const keep = c.slots.filter((s) => s.locked || !group.has(s.task))
    const next = [...group.values()].flat(),
      days = new Set(next.map((s) => s.day))
    validateSlots(
      courses,
      budget,
      today,
      [...external, ...keep, ...next].filter((s) => days.has(s.day) && s.day >= today),
    )
    c.slots = [...keep, ...next]
    for (const [id, rows] of group) {
      const t = d.task(c, id)
      t.assignedBy = by
      t.scheduling = rows.length || locked(t) ? 'calendar' : 'backlog'
      const remaining = t.minutes - t.done - locked(t) - total(rows.map((s) => s.minutes))
      t.scheduleNote = rows.length && remaining > 0 ? '另有 ' + remaining + ' 分钟待排程' : ''
      if (!reasons.has(id)) reasons.set(id, '调整训练日期')
    }
  }
  if (moves.size)
    try {
      commit(moves)
    } catch {
      for (const [id, slots] of moves)
        try {
          commit(new Map([[id, slots]]))
        } catch (e) {
          error(d.task(c, id), (e as Error).message)
        }
    }
  let preferred = 0
  for (const t of auto.sort((a, b) => deadline(c, a, today).localeCompare(deadline(c, b, today)))) {
    let need = t.minutes - t.done - locked(t)
    const remain = [...external, ...c.slots.filter((s) => s.task !== t.id || s.locked)]
    const end = deadline(c, t, today)
    const rows: Slot[] = []
    const horizon = Math.min(365, daysTo(end, today))
    const offsets = Array.from({ length: Math.max(0, horizon + 1) }, (_, i) => i)
    const rotation = preferred <= horizon ? preferred : 0
    for (const i of [...offsets.slice(rotation), ...offsets.slice(0, rotation)]) {
      if (!need) break
      const day = dayAdd(today, i)
      const free =
        capacity(budget, day) -
        total(spent.filter((s) => s.day === day).map((s) => s.minutes)) -
        total(remain.filter((s) => s.day === day).map((s) => s.minutes))
      const minutes = Math.min(need, Math.max(0, free))
      if (minutes > 0) {
        rows.push({ course: c.id, task: t.id, day, minutes, locked: false })
        need -= minutes
      }
    }
    if (need > 0 && !created.has(t.id) && c.slots.some((s) => s.task === t.id && !s.locked)) {
      error(t, '没有足够空余时段，保留原安排')
      continue
    }
    if (!rows.length) {
      error(t, '截止日前没有空余时段，保留为待排程')
      continue
    }
    try {
      commit(new Map([[t.id, rows]]))
      preferred = daysTo(rows.at(-1)!.day, today) + 1
    } catch (e) {
      error(t, (e as Error).message)
    }
  }
  c.slots.sort((x, y) => x.day.localeCompare(y.day))
  for (const id of new Set([...reasons.keys(), ...intent.keys(), ...changed])) {
    const t = d.task(c, id),
      status = taskStatus(t),
      before = original.get(id) || 0
    if (t.scheduling && status !== 'completed' && !c.slots.some((s) => s.task === id))
      t.scheduling = 'backlog'
    if (status === 'completed') t.scheduleNote = ''
    const training = trainingDay(c, t, today)
    const days = training.slots.map((s) => ({ day: s.day, minutes: s.minutes }))
    const schedule = days.length
      ? days.map((s) => slotLabel(s.day, today) + ' · ' + s.minutes + ' 分钟').join('；')
      : training.label
    const label = status === 'completed' ? '已完成' : status === 'in_progress' ? '进行中' : '待完成'
    const message = [
      created.has(id) ? '新增' : '更新',
      t.title,
      label + ' ' + t.done + '/' + t.minutes + ' 分钟',
      status === 'completed' ? '' : schedule,
      t.scheduleNote || '',
    ]
      .filter(Boolean)
      .join(' · ')
    notes.push(message)
    changes.push({
      task: id,
      title: t.title,
      minutes: t.minutes,
      before,
      after: t.done,
      status,
      reason: reasons.get(id) || '',
      days,
      created: created.has(id),
      problem: problems.get(id),
    })
  }
  return { task, notes, changes, errors: [...problems.values()] }
}
export function studentTask(d: Lab, a: Row) {
  return d.tx(() => {
    d.assertRev(a.revision)
    const c = d.course(a.course)
    check(a.branch === c.branch, '当前学习路线已变化', 409)
    const t = d.task(c, a.task)
    const day = a.day == null ? undefined : String(a.day)
    const status =
      a.status === 'reopen'
        ? 'reopen'
        : a.status === 'completed'
          ? 'completed'
          : a.status === 'pending'
            ? 'pending'
            : undefined
    check(day || status, '请指定训练日期或目标状态')
    const u = {
      task: t.id,
      day,
      status,
      reason: status ? '本人调整任务状态' : '本人调整训练日期',
    } as Instruction['taskUpdates'][number]
    const result = changeCourse(
      d,
      c,
      { tasks: [], taskUpdates: [u], invalidSchedule: false },
      t.id,
      undefined,
      true,
      'student',
    )
    check(!result.errors.length, result.errors[0] || '未能调整')
    return { head: d.save(c, '调整训练 · ' + t.title, true) }
  })
}
export function addBacklog(d: Lab, a: Row) {
  return d.tx(() => {
    d.assertRev(a.revision)
    check(a.confirm === true && a.today === dayKey(), '日期已变化，请重新预览', 409)
    const courses = d.courses(),
      budget = d.budget(),
      course = a.course ? String(a.course) : undefined
    const slots = backlogPlan(courses, budget, a.today, course).slots
    check(
      slots.length && JSON.stringify(slots) === JSON.stringify(a.slots),
      '可用时间已变化或没有待排项，请重新预览',
      409,
    )
    const days = new Set(slots.map((s) => s.day))
    const keep = courses.flatMap((c) => c.slots.filter((s) => days.has(s.day)))
    check(!slots.some((s) => s.task === d.timer()?.task), '请先结束相关任务计时', 409)
    validateSlots(courses, budget, a.today, [...keep, ...slots])
    for (const c of courses) {
      const more = slots.filter((s) => s.course === c.id)
      if (!more.length) continue
      for (const t of c.tasks) {
        const planned = more.filter((s) => s.task === t.id)
        if (!planned.length) continue
        const left = t.minutes - t.done - total(planned.map((s) => s.minutes))
        t.scheduling = 'calendar'
        t.scheduleNote = left ? '另有 ' + left + ' 分钟待排程' : ''
      }
      c.slots = [...c.slots, ...more].sort((x, y) => x.day.localeCompare(y.day))
      d.save(c, '为待排任务安排训练日', true)
    }
    return { assigned: slots.length }
  })
}
