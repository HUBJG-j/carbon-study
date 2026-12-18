import { useEffect, useState } from 'react'
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  ArrowRight,
  Clock3,
  BookOpen,
  Check,
  Flame,
  CalendarClock,
  CalendarCheck,
  AlarmClock,
  Settings2,
  Sun,
  Sunset,
  Moon,
  ArrowDownToLine,
  CalendarRange,
  CheckCircle2,
} from 'lucide-react'
import {
  dayAdd,
  daysTo,
  capacity,
  deadline,
  progress,
  ratio,
  total,
  minutesLabel,
  validateSlots,
  trainingDay,
  backlogPlan,
  type Slot,
  type Task,
  type Course,
} from '../shared.ts'
import {
  useLab,
  useBusy,
  Modal,
  Submit,
  api,
  monday,
  mondayNames,
  moveMonth,
  monthStart,
  fmtDay,
  Heading,
  Progress,
  Tag,
  Empty,
  NoCourse,
  TaskRow,
  type DialogState,
} from './ui.tsx'
import { Landscape, Notebook } from './Art.tsx'
import { NextStep, PlanHealth, ReviewPanel } from './Insights.tsx'

const timing = (h: number) =>
  h < 5
    ? ['夜深了', '把节奏放慢一点。']
    : h < 11
      ? ['早上好', '从今天的第一项训练开始。']
      : h < 14
        ? ['中午好', '给自己留一点学习时间。']
        : h < 18
          ? ['下午好', '继续今天的学习吧。']
          : ['晚上好', '一起完成今天的训练。']
const daysStreak = (dates: Set<string>, today: string) => {
  let d = dates.has(today) ? today : dayAdd(today, -1),
    n = 0
  while (dates.has(d)) {
    n++
    d = dayAdd(d, -1)
  }
  return n
}
export function MiniCalendar({ selected, select }: { selected: string; select: (day: string) => void }) {
  const { data } = useLab()
  const [month, setMonth] = useState(monthStart(selected))
  const start = monday(month),
    next = moveMonth(month, 1)
  const days = Array.from({ length: Math.max(35, Math.ceil(daysTo(next, start) / 7) * 7) }, (_, i) =>
    dayAdd(start, i),
  )
  const planned = new Set(
    data.courses.flatMap((c) => [
      ...c.slots.map((s) => s.day),
      ...c.logs.filter((l) => l.minutes > 0 || l.credit > 0).map((l) => l.day),
      ...c.tasks
        .filter((t) => !t.scheduling && t.done < t.minutes && !c.slots.some((s) => s.task === t.id))
        .map((t) => t.date || data.today),
    ]),
  )
  const exams = new Set(data.courses.map((c) => c.exam))
  const d = new Date(month + 'T12:00')
  return (
    <section className="panel mini">
      <div className="row">
        <h3>
          {d.getFullYear()} 年 {d.getMonth() + 1} 月
        </h3>
        <div className="inline">
          <button className="icon" aria-label="上个月" onClick={() => setMonth(moveMonth(month, -1))}>
            <ChevronLeft />
          </button>
          <button className="icon" aria-label="下个月" onClick={() => setMonth(next)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="minigrid">
        {mondayNames.map((s) => (
          <span key={s}>{s}</span>
        ))}
        {days.map((s) => (
          <button
            key={s}
            title={fmtDay(s)}
            aria-label={s}
            aria-pressed={s === selected}
            onClick={() => {
              select(s)
              setMonth(monthStart(s))
            }}
            className={[
              s === selected ? 'selected' : '',
              s === data.today ? 'current' : '',
              !s.startsWith(month.slice(0, 7)) ? 'other' : '',
              exams.has(s) ? 'exam' : planned.has(s) ? 'has' : '',
            ].join(' ')}
          >
            {Number(s.slice(-2))}
          </button>
        ))}
      </div>
      <div className="calendarlegend">
        <span>
          <i />
          有训练
        </span>
        <span>
          <i />
          考试日
        </span>
        <button
          className="textbtn"
          onClick={() => {
            select(data.today)
            setMonth(monthStart(data.today))
          }}
        >
          回到今天
        </button>
      </div>
    </section>
  )
}
export function Dashboard() {
  const { data, open, go } = useLab(),
    { today, courses } = data
  const [day, setDay] = useState(today),
    [filter, setFilter] = useState('全部')
  useEffect(() => setDay(today), [today])
  const entries = courses.flatMap((c) => c.logs.map((l) => ({ ...l, c })))
  const todayLogs = entries.filter((l) => l.day === today)
  const streak = daysStreak(new Set(entries.filter((l) => l.minutes > 0).map((l) => l.day)), today)
  const learn = total(todayLogs.map((l) => l.minutes))
  const all = courses.flatMap((c) => c.tasks.map((t) => ({ c, t })))
  const waiting = all.filter(({ c, t }) => trainingDay(c, t, today).kind === 'backlog').length
  const scheduledForToday = ({ c, t }: { c: Course; t: Task }) =>
    t.done < t.minutes &&
    (c.slots.some((s) => s.task === t.id && s.day <= today) ||
      (!t.scheduling && !c.slots.find((s) => s.task === t.id) && (!t.date || t.date <= today)))
  const pendingToday = new Set(all.filter(scheduledForToday).map(({ t }) => t.id))
  const byDay = (c: Course, t: Task, date: string) => {
    const records = c.logs.filter((l) => l.task === t.id && l.day === date)
    const index = records.findLastIndex((l) => l.credit < 0)
    return records.slice(index + 1).filter((l) => l.credit > 0 || l.minutes > 0)
  }
  const todayDone = new Set(
    all
      .filter(({ c, t }) => !pendingToday.has(t.id) && byDay(c, t, today).some((l) => l.credit > 0))
      .map(({ t }) => t.id),
  )
  const rows = all
    .map(({ c, t }) => {
      const assigned = c.slots.filter(
        (s) => s.task === t.id && (s.day === day || (day === today && s.day < today)),
      )
      const studied = byDay(c, t, day)
      const unscheduled = !c.slots.some((s) => s.task === t.id)
      const fallback =
        !t.scheduling &&
        unscheduled &&
        t.minutes > t.done &&
        (t.date ? t.date === day || (t.date < day && day === today) : day === today)
      const active = t.done < t.minutes && (assigned.length > 0 || fallback)
      const hasDone = studied.length > 0
      return {
        c,
        t,
        show: active || hasDone,
        done: !active && hasDone,
        amount: active
          ? assigned.length
            ? total(assigned.map((s) => s.minutes))
            : t.minutes - t.done
          : total(studied.map((l) => l.credit || l.minutes)),
        date: assigned[0]?.day || t.date,
      }
    })
    .filter((r) => r.show)
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.date || 'z').localeCompare(b.date || 'z'))
  const filtered = rows.filter((r) => filter === '全部' || r.done === (filter === '已完成'))
  const exams = courses.filter((c) => c.exam >= today).sort((a, b) => a.exam.localeCompare(b.exam))
  const hour = new Date().getHours(),
    [greet] = timing(hour)
  const part = hour >= 18 || hour < 5 ? <Moon /> : hour > 13 ? <Sunset /> : <Sun />
  const hasCourse = courses.length > 0
  const next = rows.filter((r) => !r.done)
  const overdue = next.filter((r) => r.date && r.date < today).length
  const dailyCount = todayDone.size + pendingToday.size
  return (
    <>
      <div className="hero">
        <Landscape />
        <div className="herotext">
          <div className="eyebrow">
            {part}
            {new Date(today + 'T12:00').getFullYear()}年{fmtDay(today, true)}
          </div>
          <h1>
            {greet}，
            {!hasCourse
              ? '准备好学习了吗？'
              : !pendingToday.size && todayDone.size
                ? '今天的训练已完成'
                : pendingToday.size
                  ? '开始今天的训练吧'
                  : '今天想学点什么？'}
          </h1>
          <div className="heroStats">
            <div>
              <span>
                <Clock3 />
                今日学习
              </span>
              <strong>
                {learn}
                <em>分钟</em>
              </strong>
            </div>
            <div>
              <span>
                <CheckCircle2 />
                完成任务
              </span>
              <strong>
                {todayDone.size}
                <em className="fraction">/ {dailyCount}</em>
              </strong>
            </div>
            <div>
              <span>
                <Flame />
                连续学习
              </span>
              <strong>
                {streak}
                <em>天</em>
              </strong>
            </div>
          </div>
        </div>
      </div>
      <div className="homegrid">
        <div className="stack">
          <NextStep />
          <section className="panel taskpanel">
            <div className="row wrap">
              <h2 className="sectionheading">
                {day === today ? '今日训练' : fmtDay(day) + '的训练'}{' '}
                <span className="count">{rows.length}</span>
              </h2>
              {hasCourse ? (
                <button
                  className="primary"
                  onClick={() => open('task', { assignDay: day >= today ? day : undefined })}
                >
                  <Plus />
                  添加任务
                </button>
              ) : (
                <button className="quiet muted" onClick={() => open('budget')}>
                  <Clock3 />
                  时间预算
                </button>
              )}
            </div>
            <div className="row filterrow">
              <div className="tabs">
                {['全部', '待完成', '已完成'].map((f) => (
                  <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
                    {f}
                  </button>
                ))}
              </div>
              {hasCourse && (
                <button className="textbtn muted" onClick={() => go('plan')}>
                  <CalendarRange />
                  训练计划
                </button>
              )}
            </div>
            {overdue > 0 && (
              <button className="alertline" onClick={() => go('plan')}>
                <AlarmClock />
                {overdue} 项训练逾期，可重新排程
                <ArrowRight />
              </button>
            )}
            {day === today && waiting > 0 && (
              <div className="backlog-notice">
                <div>
                  <b>{waiting} 项训练尚未指定日期</b>
                  <small>未计入今天，按空余时间预览后再安排。</small>
                </div>
                <button className="quiet" onClick={() => open('backlog')}>
                  预览排程
                  <ArrowRight />
                </button>
              </div>
            )}
            {!hasCourse ? (
              <div className="welcome">
                <Notebook />
                <h3>从第一门课程开始</h3>
                <p>添加考试日期和复习章节，自动排出每天的训练清单。</p>
                <div className="actions">
                  <button className="primary" onClick={() => open('course')}>
                    <Plus />
                    创建第一门课
                  </button>
                  <button className="quiet" onClick={() => open('course', { sample: true })}>
                    试用示例课程
                    <ArrowRight />
                  </button>
                </div>
              </div>
            ) : filtered.length ? (
              filtered.map((r) => (
                <TaskRow key={r.t.id} t={r.t} c={r.c} amount={r.amount} day={r.date} completed={r.done} />
              ))
            ) : (
              <Empty
                title={
                  rows.length ? '没有符合条件的训练' : day === today ? '今天暂无待办训练' : '这天还没有安排'
                }
                detail={rows.length ? '切换分类查看其他任务。' : '手动添加一项任务，或按考试日期生成计划。'}
                action={
                  <button className="secondary" onClick={() => go('plan')}>
                    查看训练计划
                    <ArrowRight />
                  </button>
                }
              />
            )}
          </section>
          {hasCourse && (
            <section className="panel recent">
              <div className="row">
                <h2>课程进度</h2>
                <button className="quiet muted" onClick={() => go('courses')}>
                  全部课程
                  <ChevronRight />
                </button>
              </div>
              {courses.slice(0, 5).map((c) => (
                <button className="line courseprogress" onClick={() => go('courses', c.id)} key={c.id}>
                  <i className="dot" style={{ background: c.color }} />
                  <span>{c.title}</span>
                  <Progress n={progress(c.tasks)} color={c.color} />
                  <small>{progress(c.tasks)}%</small>
                </button>
              ))}
            </section>
          )}
          {!hasCourse && (
            <section className="panel startrow">
              <div className="row">
                <h2>快速开始</h2>
              </div>
              <div className="quicklinks">
                <button onClick={() => open('course')}>
                  <span className="pastel">
                    <BookOpen />
                  </span>
                  <span>
                    <b>建立课程</b>
                    <small>记录考试和章节</small>
                  </span>
                </button>
                <button onClick={() => open('course', { thenUpload: true })}>
                  <span className="pastel amber">
                    <ArrowDownToLine />
                  </span>
                  <span>
                    <b>导入资料</b>
                    <small>保存原件和版本</small>
                  </span>
                </button>
                <button onClick={() => open('budget')}>
                  <span className="pastel blue">
                    <CalendarDays />
                  </span>
                  <span>
                    <b>规划时间</b>
                    <small>设置每日学习量</small>
                  </span>
                </button>
              </div>
            </section>
          )}
        </div>
        <aside className="stack">
          <MiniCalendar
            selected={day}
            select={(d) => {
              setDay(d)
              setFilter('全部')
            }}
          />
          <section className="panel exams">
            <div className="row">
              <h3 className="sectionheading">
                <CalendarClock />
                考试倒计时
              </h3>
              <button
                className="icon"
                aria-label="设置考试"
                onClick={() => (hasCourse ? go('courses') : open('course'))}
              >
                <Plus />
              </button>
            </div>
            {exams.length ? (
              exams.map((c) => (
                <button className="examrow" key={c.id} onClick={() => go('courses', c.id)}>
                  <i style={{ background: c.color }} />
                  <span>
                    {c.title}
                    <small>{fmtDay(c.exam, true)}</small>
                  </span>
                  <strong>
                    {daysTo(c.exam, today) || '今天'}
                    {daysTo(c.exam, today) > 0 && <em>天</em>}
                  </strong>
                </button>
              ))
            ) : (
              <div className="microempty">
                <p>还没有临近的考试</p>
                <button className="textbtn" onClick={() => (hasCourse ? go('courses') : open('course'))}>
                  添加考试日期
                  <ArrowRight />
                </button>
              </div>
            )}
          </section>
        </aside>
      </div>
    </>
  )
}
export function BudgetForm() {
  const { close, act, data } = useLab()
  const [dates, setDates] = useState(
    Object.entries(data.budget.exceptions).sort(([a], [b]) => a.localeCompare(b)),
  )
  return (
    <Modal title="学习时间预算" close={close}>
      <Submit
        submit="保存时间预算"
        onSave={async (fd) => {
          if (new Set(dates.map((v) => v[0])).size !== dates.length) throw Error('特殊日期不能重复')
          const schedule = {
            weekday: Number(fd.get('weekday')),
            weekend: Number(fd.get('weekend')),
            exceptions: Object.fromEntries(dates),
          }
          await act({ op: 'schedule', schedule }, '预算已保存，可重新生成计划')
          close()
        }}
      >
        <p>按当天可以投入的总分钟数排程。已学习时间会从当天预算中扣除。</p>
        <div className="two">
          <label>
            工作日（分钟）
            <input
              name="weekday"
              type="number"
              min="0"
              max="1440"
              required
              defaultValue={data.budget.weekday}
            />
          </label>
          <label>
            周末（分钟）
            <input
              name="weekend"
              type="number"
              min="0"
              max="1440"
              required
              defaultValue={data.budget.weekend}
            />
          </label>
        </div>
        <div className="row">
          <b>特殊日期</b>
          <button
            type="button"
            className="textbtn"
            onClick={() => setDates([...dates, [dayAdd(data.today, dates.length), 0]])}
          >
            <Plus />
            添加
          </button>
        </div>
        {dates.map(([day, n], i) => (
          <div key={i} className="inline">
            <input
              aria-label="特殊日期"
              type="date"
              required
              value={day}
              onChange={(e) => setDates(dates.map((x, j) => (j === i ? [e.target.value, n] : x)))}
            />
            <input
              aria-label="特殊分钟"
              type="number"
              required
              min={0}
              max={1440}
              value={n}
              onChange={(e) => setDates(dates.map((x, j) => (j === i ? [day, Number(e.target.value)] : x)))}
            />
            <button
              type="button"
              className="quiet red"
              onClick={() => setDates(dates.filter((_, j) => j !== i))}
            >
              移除
            </button>
          </div>
        ))}
        <small>设置为 0 分钟可将休息日留空。调整预算不会覆盖现有计划。</small>
      </Submit>
    </Modal>
  )
}
export function DraftForm({ x }: { x: DialogState }) {
  const { data, act, close } = useLab()
  const [slots, set] = useState<Slot[]>(x.plan.slots),
    [ack, confirm] = useState(false)
  const locks = data.courses.flatMap((c) => c.slots.filter((s) => s.locked && s.day >= data.today))
  const change = locks.some(
    (l) => !slots.some((s) => s.locked && s.task === l.task && s.day === l.day && s.minutes === l.minutes),
  )
  const tasks = data.courses.flatMap((c) => c.tasks.map((t) => ({ c, t })))
  const gaps = tasks
    .map(({ t, c }) => ({
      t,
      c,
      n: t.minutes - t.done - total(slots.filter((s) => s.task === t.id).map((s) => s.minutes)),
    }))
    .filter((i) => i.n > 0)
  let error = ''
  try {
    validateSlots(data.courses, data.budget, data.today, slots)
  } catch (e) {
    error = (e as Error).message
  }
  function edit(i: number, b: Partial<Slot>) {
    set(slots.map((s, j) => (j === i ? { ...s, ...b } : s)))
  }
  return (
    <Modal title={x.manual ? '调整训练安排' : '复习计划草案'} size="wide" close={close}>
      <Submit
        submit="确认应用"
        disabled={!!error || (change && !ack) || data.revision !== x.revision}
        onSave={async () => {
          await act(
            { op: 'plan.apply', revision: x.revision, slots, confirmUnlock: ack },
            '计划已应用，原安排保留在存档中',
          )
          close()
        }}
      >
        <p>
          共 {slots.length} 项安排 · {minutesLabel(total(slots.map((s) => s.minutes)))}
          。可修改日期和时长，锁定项下次重排保留。没有截止日时默认倒排两周，待排程区的任务请先指定日期或单独自动分配。
        </p>
        {data.revision !== x.revision && <div className="warning">学习进度已更新，请关闭后重新生成。</div>}
        {error && <div className="warning">{error}</div>}
        {!!gaps.length && (
          <div className="warning">
            <b>仍有 {total(gaps.map((g) => g.n))} 分钟未安排</b>
            {gaps.map(({ c, t, n }) => (
              <div className="row wrap mt8" key={t.id}>
                <span>
                  {t.title} · {n} 分钟{deadline(c, t, data.today) < data.today ? '（已过截止日）' : ''}
                </span>
                <button
                  type="button"
                  className="textbtn"
                  onClick={() =>
                    set([...slots, { course: c.id, task: t.id, minutes: n, day: data.today, locked: false }])
                  }
                >
                  加入草案
                  <Plus />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="draftlist">
          {slots.map((s, i) => {
            const item = tasks.find((x) => x.t.id === s.task)
            return (
              <div className="draftitem" key={i}>
                <div>
                  <b>{item?.t.title}</b>
                  <small>{item?.c.title}</small>
                </div>
                <input
                  aria-label="安排日期"
                  type="date"
                  required
                  min={data.today}
                  value={s.day}
                  onChange={(e) => edit(i, { day: e.target.value })}
                />
                <input
                  aria-label="安排分钟"
                  type="number"
                  min="1"
                  max="1440"
                  value={s.minutes}
                  onChange={(e) => edit(i, { minutes: Number(e.target.value) })}
                />
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={s.locked}
                    onChange={(e) => edit(i, { locked: e.target.checked })}
                  />
                  锁定
                </label>
                <button
                  className="quiet red"
                  type="button"
                  onClick={() => set(slots.filter((_, j) => j !== i))}
                >
                  移出
                </button>
              </div>
            )
          })}
        </div>
        {change && (
          <label className="checkbox">
            <input type="checkbox" checked={ack} onChange={(e) => confirm(e.target.checked)} />
            确认调整原先锁定的安排
          </label>
        )}
      </Submit>
    </Modal>
  )
}
export function BacklogPreview({ x }: { x: DialogState }) {
  const { data, act, close } = useLab()
  const schedule = backlogPlan(data.courses, data.budget, data.today, x.course)
  const assigned = new Set(schedule.slots.map((s) => s.task))
  const calendar = Array.from(new Set(schedule.slots.map((s) => s.day)))
  const tasks = new Map(data.courses.flatMap((c) => c.tasks.map((t) => [t.id, { t, c }] as const)))
  return (
    <Modal title="待排训练 · 排程预览" close={close} size="wide">
      <Submit
        submit="确认加入日历"
        disabled={!schedule.slots.length || x.openedRevision !== data.revision}
        onSave={async () => {
          await act(
            { op: 'plan.backlog', today: data.today, course: x.course, slots: schedule.slots, confirm: true },
            '已为 ' + assigned.size + ' 项训练加入日历',
          )
          close()
        }}
      >
        <p>
          共 {assigned.size} 项训练，分配到 {calendar.length}{' '}
          天。只新增这里列出的时段，已有安排、完成状态和真实用时保持不变。
        </p>
        {data.revision !== x.openedRevision && (
          <p className="warning">其他页面已经更新，请关闭后重新预览。</p>
        )}
        {schedule.gaps.length > 0 && (
          <div className="warning">
            以下任务仍有未安排的部分：
            {schedule.gaps.map((g) => (
              <div key={g.task}>
                {tasks.get(g.task)?.t.title} · {g.minutes} 分钟 · {g.reason}
              </div>
            ))}
          </div>
        )}
        <div className="backlog-days">
          {calendar.map((day) => (
            <section key={day}>
              <div className="row">
                <b>
                  {day === data.today ? '今天 · ' : day === dayAdd(data.today, 1) ? '明天 · ' : ''}
                  {fmtDay(day, true)}
                </b>
                <small>
                  新增 {total(schedule.slots.filter((s) => s.day === day).map((s) => s.minutes))} 分钟
                </small>
              </div>
              {schedule.slots
                .filter((s) => s.day === day)
                .map((s) => (
                  <div key={s.task} className="line row">
                    <div>
                      <b>{tasks.get(s.task)?.t.title}</b>
                      <small>{tasks.get(s.task)?.c.title}</small>
                    </div>
                    <span>{s.minutes} 分钟</span>
                  </div>
                ))}
            </section>
          ))}
        </div>
        {!calendar.length && <p>可先到「时间预算」调整可用时间，或在任务详情中单独指定日期。</p>}
      </Submit>
    </Modal>
  )
}
export function Planner() {
  const { data, open } = useLab()
  const { today, courses, budget } = data
  const [view, setView] = useState('周'),
    [day, select] = useState(today),
    { busy, run } = useBusy()
  const month = monthStart(day),
    start = monday(view === '周' ? day : month)
  const days = Array.from(
    { length: view === '周' ? 7 : Math.ceil(daysTo(moveMonth(month, 1), start) / 7) * 7 },
    (_, i) => dayAdd(start, i),
  )
  const slots = courses.flatMap((c) => c.slots)
  const items = courses.flatMap((c) => c.tasks.map((t) => ({ t, c })))
  const logs = courses.flatMap((c) => c.logs.map((l) => ({ ...l, c })))
  const due = slots.filter((s) => s.day < today).length
  const move = (n: number) => select(view === '周' ? dayAdd(day, 7 * n) : moveMonth(day, n))
  const prevDay = day < today
  const matches = slots.filter((s) => s.day === day)
  const pending = items.filter((i) => i.t.minutes > i.t.done)
  const backlog = pending.filter(({ t, c }) => trainingDay(c, t, today).kind === 'backlog')
  return (
    <>
      <Heading title="训练计划" subtitle="按考试日期倒排，每天只安排可用时间内的任务。">
        <button className="secondary" onClick={() => open('budget')}>
          <Settings2 />
          时间预算
        </button>
        <button
          className="primary"
          disabled={!pending.length || busy}
          onClick={() =>
            run(async () => open('draft', { plan: await api('plan', {}), revision: data.revision }))
          }
        >
          <CalendarCheck />
          自动倒排
        </button>
      </Heading>
      <PlanHealth />
      {!!backlog.length && (
        <details className="panel pending-calendar">
          <summary>待排程 · {backlog.length} 项</summary>
          <button className="secondary mt12" onClick={() => open('backlog')}>
            <CalendarClock />
            预览排程
          </button>
          {backlog.map(({ t, c }) => (
            <div className="line row wrap" key={t.id}>
              <div>
                <b>{t.title}</b>
                <small>
                  {c.title} · 剩余 {t.minutes - t.done} 分钟 {t.scheduleNote || ''}
                </small>
              </div>
              <button className="quiet" onClick={() => open('training', { course: c.id, task: t.id })}>
                安排训练日
              </button>
            </div>
          ))}
        </details>
      )}
      <div className="panel">
        <div className="row wrap">
          <div className="inline">
            <button className="icon bordered" aria-label="上一页" onClick={() => move(-1)}>
              <ChevronLeft />
            </button>
            <h3 className="period">
              {view === '周'
                ? fmtDay(start) + ' – ' + fmtDay(dayAdd(start, 6))
                : new Date(month + 'T12:00').toLocaleDateString('zh-CN', { year: 'numeric', month: 'long' })}
            </h3>
            <button className="icon bordered" aria-label="下一页" onClick={() => move(1)}>
              <ChevronRight />
            </button>
            <button className="quiet" onClick={() => select(today)}>
              今天
            </button>
          </div>
          <div className="switches">
            {['周', '月'].map((v) => (
              <button key={v} className={v === view ? 'chosen' : ''} onClick={() => setView(v)}>
                {v}视图
              </button>
            ))}
          </div>
        </div>
        <div className={'weekgrid ' + (view === '月' ? 'month' : '')}>
          {mondayNames.map((n) => (
            <span key={n}>周{n}</span>
          ))}
          {days.map((date) => {
            const tasks = slots.filter((s) => s.day === date),
              used =
                total(tasks.map((t) => t.minutes)) +
                total(logs.filter((l) => l.day === date).map((l) => l.minutes)),
              n = capacity(budget, date)
            return (
              <button
                key={date}
                className={
                  (date === day ? 'selected ' : '') +
                  (date === today ? 'current ' : '') +
                  (view === '月' && !date.startsWith(month.slice(0, 7)) ? 'other' : '')
                }
                onClick={() => select(date)}
              >
                <b>{Number(date.slice(8))}</b>
                <span className={'tiny ' + (used > n ? 'red' : '')}>
                  {used}
                  <span> / {n} 分钟</span>
                </span>
                <Progress n={n ? ratio(used, n) : used ? 100 : 0} color={used > n ? '#bc694e' : undefined} />
                {courses
                  .filter((c) => c.exam === date)
                  .map((c) => (
                    <small key={c.id} className="dueflag">
                      考试 · {c.title}
                    </small>
                  ))}
                {view === '周' &&
                  tasks.slice(0, 4).map((s, i) => (
                    <small
                      className="datechip"
                      key={i}
                      style={{ borderColor: courses.find((c) => c.id === s.course)?.color }}
                    >
                      {items.find((x) => x.t.id === s.task)?.t.title}
                    </small>
                  ))}
              </button>
            )
          })}
        </div>
        <div className="row wrap mt12">
          <small>
            工作日 {budget.weekday} 分钟 · 周末 {budget.weekend} 分钟
          </small>
          <button
            className="textbtn"
            disabled={!pending.length}
            onClick={() =>
              open('draft', {
                manual: true,
                revision: data.revision,
                plan: { slots: slots.filter((s) => s.day >= today), gaps: [] },
              })
            }
          >
            手动调整
            <ArrowRight />
          </button>
        </div>
      </div>
      {!courses.length ? (
        <div className="mt">
          <NoCourse />
        </div>
      ) : (
        <section className="panel mt">
          <div className="row wrap">
            <h2>{fmtDay(day, true)}</h2>
            <button className="quiet" disabled={prevDay} onClick={() => open('task', { assignDay: day })}>
              <Plus />
              添加任务
            </button>
          </div>
          {due > 0 && (
            <div className="warning mt12">{due} 项安排尚未完成。使用自动倒排，确认后可重新分配。</div>
          )}
          {matches.map((s, i) => {
            const m = items.find((m) => m.t.id === s.task)
            return m && <TaskRow key={i} c={m.c} t={m.t} day={s.day} amount={s.minutes} />
          })}
          {logs
            .filter((l) => l.day === day)
            .map((l) => (
              <div className="line" key={l.id}>
                <Check />
                <span className="grow">{l.c.tasks.find((t) => t.id === l.task)?.title || '历史任务'}</span>
                <small>
                  {l.adjustment
                    ? '计划量 ' + l.adjustment.before + ' → ' + l.adjustment.after + ' 分钟'
                    : '已学习 ' + l.minutes + ' 分钟'}
                </small>
              </div>
            ))}
          {!matches.length && !logs.some((l) => l.day === day) && (
            <Empty
              title="这天还没有训练安排"
              detail={
                pending.length ? '点击「自动倒排」查看草案，确认后才会生效。' : '请先添加尚未完成的训练任务。'
              }
            />
          )}
        </section>
      )}
    </>
  )
}
export function Stats() {
  const { data, go } = useLab(),
    { courses, today } = data
  const logs = courses.flatMap((c) => c.logs),
    days = Array.from({ length: 112 }, (_, i) => dayAdd(monday(today), i - 105))
  const all = total(logs.map((l) => l.minutes)),
    month = total(logs.filter((l) => l.day >= dayAdd(today, -29)).map((l) => l.minutes))
  const streak = daysStreak(new Set(logs.filter((l) => l.minutes > 0).map((l) => l.day)), today)
  const tasks = courses.flatMap((c) => c.tasks)
  const [sel, select] = useState(today)
  return (
    <>
      <Heading title="数据统计" subtitle="仅统计各课程当前路线。学习时长与计划完成量分开计算。" />
      <div className="statrow">
        {[
          ['累计学习', minutesLabel(all)],
          ['近 30 天', minutesLabel(month)],
          ['连续学习', streak + ' 天'],
          ['计划完成率', progress(tasks) + '%'],
        ].map(([t, v]) => (
          <section key={t} className="panel">
            <small>{t}</small>
            <h2>{v}</h2>
          </section>
        ))}
      </div>
      <section className="panel mt">
        <div className="row">
          <h2>学习热力图</h2>
          <small>最近 16 周</small>
        </div>
        <div className="heatwrap">
          <div className="heatdays">
            {mondayNames.map((n) => (
              <small key={n}>{n}</small>
            ))}
          </div>
          <div className="heat">
            {days.map((d) => {
              const n = total(logs.filter((l) => l.day === d).map((l) => l.minutes))
              return (
                <button
                  key={d}
                  className={(d === sel ? 'selected ' : '') + (d > today ? 'future' : '')}
                  disabled={d > today}
                  title={d + ' · ' + n + ' 分钟'}
                  style={{
                    backgroundColor: ['#eeeee8', '#cee0cd', '#93b59b', '#558e73', '#295d4c'][
                      n === 0 ? 0 : n <= 30 ? 1 : n <= 60 ? 2 : n <= 120 ? 3 : 4
                    ],
                  }}
                  onClick={() => select(d)}
                />
              )
            })}
          </div>
        </div>
        <div className="row wrap">
          <small>
            {fmtDay(sel)} · {minutesLabel(total(logs.filter((l) => l.day === sel).map((l) => l.minutes)))}
          </small>
          <div className="inline legend">
            <small>少</small>
            {['#eeeee8', '#cee0cd', '#93b59b', '#558e73', '#295d4c'].map((col) => (
              <i key={col} style={{ background: col }} />
            ))}
            <small>多</small>
          </div>
        </div>
      </section>
      <ReviewPanel day={sel} />
      <div className="dual mt">
        <section className="panel">
          <h2>各科训练进度</h2>
          {courses.map((c) => (
            <div className="lineblock" key={c.id}>
              <button className="row full" onClick={() => go('courses', c.id)}>
                <Tag c={c} />
                <b>{progress(c.tasks)}%</b>
              </button>
              <Progress n={progress(c.tasks)} color={c.color} />
            </div>
          ))}
          {!courses.length && <Empty title="暂无课程" />}
        </section>
        <section className="panel">
          <h2>实际用时分布</h2>
          {courses.map((c) => {
            const n = total(c.logs.map((l) => l.minutes))
            return (
              <div className="lineblock" key={c.id}>
                <div className="row">
                  <span>{c.title}</span>
                  <small>{minutesLabel(n)}</small>
                </div>
                <Progress n={ratio(n, all)} color={c.color} />
              </div>
            )
          })}
          {!courses.length && <Empty title="暂无学习记录" />}
        </section>
      </div>
    </>
  )
}
