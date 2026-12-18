export type Task = {
  /** Calendar tasks never implicitly appear in Today's list merely because they lack a slot. */
  scheduling?: 'calendar' | 'backlog'
  assignedBy?: 'teacher' | 'student'
  scheduleNote?: string
  id: string
  title: string
  chapter: string
  minutes: number
  done: number
  mastery: number
  note: string
  link: string
  date: string
  created: string
}
export type Slot = { course: string; task: string; day: string; minutes: number; locked: boolean }
export type Log = {
  adjustment?: { before: number; after: number; by: 'teacher' | 'student' }
  lesson?: string
  id: string
  task: string
  day: string
  minutes: number
  credit: number
  detail: string
  at: string
  mastery?: number
  elapsedSeconds?: number
}
export type StudyTimer = {
  id: string
  course: string
  branch: string
  task: string
  since: number | null
  elapsed: number
  updated: number
}
export function elapsedSeconds(timer: StudyTimer, time = Date.now()) {
  return Math.floor(
    Math.min(86400000, timer.elapsed + (timer.since === null ? 0 : Math.max(0, time - timer.since))) / 1000,
  )
}
export type Position = { ord: number; page: number; second: number; at?: string; task?: string }
export type Bookmark = Position & { id: string; version: string; label: string; task: string; at: string }
export type Material = {
  id: string
  name: string
  task: string
  tags: string
  note: string
  versions: string[]
  url?: string
}
export const layers = ['原始', '过程', '知识', '能力', '偏好', '课程', '接力'] as const
export type Layer = (typeof layers)[number]
export type Memory = {
  images?: string[]
  id: string
  task: string
  layer: Layer
  role: string
  text: string
  at: string
  confirmed: boolean
  source: string[]
  supersedes?: string
  agent?: string
}
export type State = {
  lessonTail?: string | null
  lessonDrafts?: string[]
  title: string
  exam: string
  color: string
  tasks: Task[]
  slots: Slot[]
  logs: Log[]
  materials: Material[]
  entries: string[]
  pinned?: string[]
  bookmarks?: Bookmark[]
  positions?: Record<string, Position>
}
export type Branch = { id: string; label: string; head: string; fork: string | null }
export type Course = State & { id: string; branch: string; head: string; branches: Branch[] }
export type Version = {
  id: string
  name: string
  size: number
  kind: string
  hash: string
  at: string
  status: string
  message: string
  progress: number
  parts: number
  embedded: number
}
export type Schedule = { weekday: number; weekend: number; exceptions: Record<string, number> }
export type Checkpoint = {
  id: string
  branch: string
  label: string
  at: string
  manual: number
  parent: string | null
}
export type Plan = {
  slots: Slot[]
  gaps: { task: string; course: string; minutes: number; reason: string }[]
}
export const colors = ['#497664', '#b67843', '#657baa', '#a36b85', '#637b86', '#968048', '#8c72a6', '#bd6b5d']
export const dayKey = (d = new Date()) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
export const dayAdd = (s: string, n: number) => {
  const d = new Date(s + 'T12:00:00')
  d.setDate(d.getDate() + n)
  return dayKey(d)
}
export const daysTo = (s: string, base = dayKey()) =>
  Math.round((Date.parse(s) - Date.parse(base)) / 86400000)
export const validDay = (s: string) =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && dayAdd(s, 0) === s
export function capacity(schedule: Schedule, day: string) {
  return (
    schedule.exceptions[day] ??
    ([0, 6].includes(new Date(day + 'T12:00:00').getDay()) ? schedule.weekend : schedule.weekday)
  )
}
export const ratio = (done: number, total: number) =>
  total ? Math.min(100, Math.round((done * 100) / total)) : 0
export const total = (ns: number[]) => ns.reduce((a, b) => a + b, 0)
export const progress = (tasks: Task[]) =>
  ratio(total(tasks.map((t) => t.done)), total(tasks.map((t) => t.minutes)))
export function taskStatus(t: Task) {
  return t.done >= t.minutes ? 'completed' : t.done > 0 ? 'in_progress' : 'pending'
}
export function trainingDay(c: Course, t: Task, today: string) {
  const assigned = c.slots.filter((s) => s.task === t.id).sort((a, b) => a.day.localeCompare(b.day))
  if (t.done >= t.minutes) return { kind: 'completed', label: '已完成', slots: assigned, day: '' }
  const first = assigned[0]?.day || (!t.scheduling ? t.date || today : '')
  const kind = !first ? 'backlog' : first < today ? 'overdue' : first === today ? 'today' : 'future'
  const label =
    kind === 'backlog'
      ? '待排程'
      : kind === 'today'
        ? '今日训练'
        : kind === 'overdue'
          ? '已逾期'
          : first === dayAdd(today, 1)
            ? '明天'
            : first.slice(5).replace('-', '月') + '日'
  return { kind, label, slots: assigned, day: first }
}
export const minutesLabel = (n: number) =>
  n < 60 ? n + ' 分钟' : Math.floor(n / 60) + ' 小时' + (n % 60 ? ' ' + (n % 60) + ' 分钟' : '')
export const sizeLabel = (n: number) =>
  n >= 1073741824
    ? (n / 1073741824).toFixed(1) + ' GB'
    : n >= 1048576
      ? (n / 1048576).toFixed(1) + ' MB'
      : n >= 1024
        ? Math.ceil(n / 1024) + ' KB'
        : n + ' B'
export function deadline(c: Pick<State, 'exam'>, t: Task, today: string) {
  const last = c.exam ? dayAdd(c.exam, -1) : dayAdd(today, 13)
  return t.date ? (c.exam && last < t.date ? last : t.date) : last
}
// The two-week default is a planning horizon, not a hard deadline for explicit dates.
export function canSchedule(c: Pick<State, 'exam'>, t: Task, day: string, today: string) {
  return (
    validDay(day) &&
    day >= today &&
    daysTo(day, today) <= 3650 &&
    (!t.date || day <= t.date) &&
    (!c.exam || day < c.exam)
  )
}
// Reserve fixed work first. Earliest deadlines get first claim on scarce capacity.
// Distribute each deadline cohort over its remaining days, then fill tasks in chapter order.
export function plan(courses: Course[], settings: Schedule, today: string, locks?: Slot[]): Plan {
  const remaining = new Map<string, number>(),
    slots: Slot[] = [],
    gaps: Plan['gaps'] = []
  const used = new Map<string, number>()
  const free = (d: string) => Math.max(0, capacity(settings, d) - (used.get(d) || 0))
  const items = courses
    .flatMap((c) => {
      for (const l of c.logs) if (l.day >= today) used.set(l.day, (used.get(l.day) || 0) + l.minutes)
      return c.tasks
        .filter((t) => t.done < t.minutes && t.scheduling !== 'backlog')
        .map((t) => ({ t, c, due: deadline(c, t, today) }))
    })
    .sort((a, b) => a.due.localeCompare(b.due))
  const lookup = new Map(items.map((x) => [x.t.id, x]))
  items.forEach(({ t }) => remaining.set(t.id, t.minutes - t.done))
  const add = (s: Slot) => {
    const row = slots.find((j) => j.task === s.task && j.day === s.day && j.locked === s.locked)
    if (row) row.minutes += s.minutes
    else slots.push({ ...s })
    used.set(s.day, (used.get(s.day) || 0) + s.minutes)
    remaining.set(s.task, remaining.get(s.task)! - s.minutes)
  }
  for (const s of locks ?? courses.flatMap((c) => c.slots.filter((s) => s.locked && s.day >= today))) {
    const item = lookup.get(s.task)
    if (!item) continue
    const n = Math.min(remaining.get(s.task)!, s.minutes)
    if (n <= 0) continue
    if (!canSchedule(item.c, item.t, s.day, today) || n > free(s.day))
      throw Error('锁定任务与可用时间或考试日期冲突，请先调整锁定项')
    add({ ...s, minutes: n, course: item.c.id, locked: true })
  }
  for (const due of new Set(items.map((i) => i.due))) {
    const batch = items.filter((i) => i.due === due)
    const days = Array.from({ length: Math.max(0, Math.min(3660, daysTo(due, today) + 1)) }, (_, i) =>
      dayAdd(today, i),
    ).filter((d) => free(d) > 0)
    let need = total(batch.map((i) => remaining.get(i.t.id)!)),
      available = total(days.map(free))
    let cursor = 0
    for (const d of days) {
      if (!need) break
      const cap = free(d)
      // Prefer sessions of at least 20 minutes over many 5-minute fragments,
      // except for a small daily budget, a final remainder or a deadline crunch.
      const target =
        available <= need
          ? cap
          : Math.min(cap, need, Math.max(20, Math.ceil((need * cap) / available / 5) * 5))
      let budget = target
      while (budget && cursor < batch.length) {
        const { t, c } = batch[cursor],
          n = Math.min(budget, remaining.get(t.id)!)
        if (n) {
          add({ course: c.id, task: t.id, day: d, minutes: n, locked: false })
          budget -= n
          need -= n
        }
        if (!remaining.get(t.id)) cursor++
      }
      available -= cap
    }
    for (const { c, t } of batch)
      if (remaining.get(t.id))
        gaps.push({
          course: c.id,
          task: t.id,
          minutes: remaining.get(t.id)!,
          reason: due < today ? '截止日期已过' : '可用时间不足',
        })
  }
  return { slots: slots.sort((a, b) => a.day.localeCompare(b.day)), gaps }
}
export function validateSlots(courses: Course[], schedule: Schedule, today: string, slots: Slot[]) {
  const byId = new Map(courses.flatMap((c) => c.tasks.map((t) => [t.id, { t, c }] as const)))
  const used = new Map<string, number>(),
    assigned = new Map<string, number>()
  for (const c of courses) for (const l of c.logs) used.set(l.day, (used.get(l.day) || 0) + l.minutes)
  for (const s of slots) {
    const i = byId.get(s.task)
    if (
      !i ||
      i.c.id !== s.course ||
      !Number.isSafeInteger(s.minutes) ||
      s.minutes < 1 ||
      typeof s.locked !== 'boolean'
    )
      throw Error('计划项无效，请重新生成')
    if (!canSchedule(i.c, i.t, s.day, today)) throw Error('请在今天到截止日之间安排任务，考试当天不排该科')
    used.set(s.day, (used.get(s.day) || 0) + s.minutes)
    assigned.set(s.task, (assigned.get(s.task) || 0) + s.minutes)
    if (used.get(s.day)! > capacity(schedule, s.day)) throw Error(s.day + ' 超出当日可用时间')
    if (assigned.get(s.task)! > i.t.minutes - i.t.done) throw Error('任务安排超出剩余用时')
  }
}

// Preview only. Reserve existing days and actual minutes first, then spread
// pending tasks across the remaining days without replacing an existing slot.
export function backlogPlan(courses: Course[], schedule: Schedule, today: string, course?: string) {
  const remaining = new Map<string, number>()
  const slots: Slot[] = [],
    gaps: Plan['gaps'] = []
  const use = (day: string, n: number) =>
    remaining.set(day, (remaining.get(day) ?? capacity(schedule, day)) - n)
  const items = courses
    .flatMap((c) => {
      for (const s of c.slots) use(s.day, s.minutes)
      for (const l of c.logs) use(l.day, l.minutes)
      if (course && c.id !== course) return []
      return c.tasks
        .filter((t) => t.scheduling && t.done < t.minutes && !c.slots.some((s) => s.task === t.id))
        .map((t) => ({ t, c, last: deadline(c, t, today) }))
    })
    .sort((a, b) => a.last.localeCompare(b.last))
  let pointer = 0
  for (const { c, t, last } of items) {
    let need = t.minutes - t.done
    const days = Math.max(0, Math.min(366, daysTo(last, today) + 1))
    for (let k = 0; k < days && need > 0; k++) {
      const i = ((pointer < days ? pointer : 0) + k) % days
      const day = dayAdd(today, i)
      const minutes = Math.min(need, Math.max(0, remaining.get(day) ?? capacity(schedule, day)))
      if (!minutes) continue
      slots.push({ course: c.id, task: t.id, minutes, day, locked: false })
      need -= minutes
      use(day, minutes)
    }
    if (slots.at(-1)?.task === t.id) pointer = daysTo(slots.at(-1)!.day, today) + 1
    if (need)
      gaps.push({
        task: t.id,
        course: c.id,
        minutes: need,
        reason: last < today ? '已过截止日' : '可用时间不足',
      })
  }
  return { slots: slots.sort((a, b) => a.day.localeCompare(b.day)), gaps }
}
