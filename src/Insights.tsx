import { useMemo } from 'react'
import {
  ArrowRight,
  TriangleAlert,
  CalendarCheck2,
  ChartNoAxesCombined,
  ChevronRight,
  Clock3,
  BookMarked,
} from 'lucide-react'
import {
  canSchedule,
  capacity,
  dayAdd,
  deadline,
  minutesLabel,
  total,
  type Course,
  type Schedule,
} from '../shared.ts'
import { useLab, when, fmtDay } from './ui.tsx'

function planningRisks(courses: Course[], schedule: Schedule, today: string) {
  const days = new Map<string, number>()
  const deadlines = new Set<string>()
  const unscheduled: string[] = []
  let missing = 0
  for (const c of courses) {
    for (const l of c.logs) if (l.day >= today) days.set(l.day, (days.get(l.day) || 0) + l.minutes)
    for (const s of c.slots) if (s.day >= today) days.set(s.day, (days.get(s.day) || 0) + s.minutes)
    for (const t of c.tasks) {
      if (t.done >= t.minutes) continue
      const due = deadline(c, t, today)
      const planned = c.slots.filter((s) => s.task === t.id)
      if (due < today || planned.some((s) => s.day >= today && !canSchedule(c, t, s.day, today)))
        deadlines.add(t.title)
      const gap =
        t.minutes -
        t.done -
        total(planned.filter((s) => canSchedule(c, t, s.day, today)).map((s) => s.minutes))
      if (gap > 0) {
        missing += gap
        unscheduled.push(t.title)
      }
    }
  }
  const over = [...days].filter(
    ([day, n]) => capacity(schedule, day) < n && courses.some((c) => c.slots.some((s) => s.day === day)),
  )
  return { missing, unscheduled, deadlines: [...deadlines], over }
}
export function PlanHealth() {
  const { data } = useLab()
  const { missing, unscheduled, deadlines, over } = useMemo(
    () => planningRisks(data.courses, data.budget, data.today),
    [data.revision, data.today],
  )
  if (!data.courses.length || !data.courses.some((c) => c.tasks.length)) return null
  if (!missing && !deadlines.length && !over.length)
    return (
      <div className="info inline">
        <CalendarCheck2 />
        目前的安排符合可用时间和考试日期。
      </div>
    )
  return (
    <details className="warning planwarning">
      <summary>
        <TriangleAlert />{' '}
        {missing ? unscheduled.length + ' 项任务还需安排 ' + minutesLabel(missing) : '需要调整复习安排'}
        {over.length ? ' · ' + over.length + ' 天超出预算' : ''}
        {deadlines.length ? ' · ' + deadlines.length + ' 项截止冲突' : ''}
      </summary>
      {deadlines.length > 0 && <p>考试提前或已过截止日：{deadlines.join('、')}。请更新期限后重排。</p>}
      {over.map(([day, n]) => (
        <p key={day}>
          {fmtDay(day)}：当前 {n} 分钟，可用 {capacity(data.budget, day)} 分钟。
        </p>
      ))}
      {unscheduled.length > 0 && (
        <p>未完全安排：{unscheduled.join('、')}。可用「自动倒排」预览；锁定项冲突请先手动调整。</p>
      )}
    </details>
  )
}
export function ReviewPanel({ day }: { day: string }) {
  const { data, go } = useLab()
  const logs = data.courses
    .flatMap((c) => c.logs.filter((l) => l.day === day).map((l) => ({ l, c })))
    .sort((a, b) => a.l.at.localeCompare(b.l.at))
  const scores = data.courses
    .flatMap((c) => c.tasks.filter((t) => t.mastery > 0 && t.mastery < 75).map((t) => ({ c, t })))
    .sort((a, b) => a.t.mastery - b.t.mastery)
  const dates = Array.from({ length: 7 }, (_, i) => dayAdd(data.today, i - 6))
  const week = dates.map((d) =>
    total(
      data.courses
        .flatMap((c) => c.logs)
        .filter((l) => l.day === d)
        .map((l) => l.minutes),
    ),
  )
  const peak = Math.max(1, ...week)
  return (
    <>
      <div className="dual mt">
        <section className="panel">
          <div className="row">
            <h2 className="sectionheading">
              <ChartNoAxesCombined />
              近七天学习
            </h2>
            <small>{minutesLabel(total(week))}</small>
          </div>
          <div className="weekchart">
            {dates.map((date, i) => (
              <div key={date} className="barcell" title={date + ' · ' + week[i] + ' 分钟'}>
                <span>{week[i]}</span>
                <div>
                  <i
                    style={{
                      height: Math.max(2, (100 * week[i]) / peak) + '%',
                      backgroundColor: week[i] === 0 ? '#dfe5da' : i === 6 ? '#32654e' : '#91b298',
                    }}
                  />
                </div>
                <small>{i === 6 ? '今天' : date.slice(5).replace('-', '/')}</small>
              </div>
            ))}
          </div>
        </section>
        <section className="panel">
          <div className="row">
            <h2 className="sectionheading">
              <Clock3 />
              {fmtDay(day)}的记录
            </h2>
            <small>{logs.length} 次</small>
          </div>
          {!logs.length ? (
            <p className="mt12">这一天还没有学习记录。点击热力图上的日期查看其他天。</p>
          ) : (
            <div className="reviewlog">
              {logs.map(({ c, l }) => {
                const t = c.tasks.find((t) => t.id === l.task)
                return (
                  <button
                    className="line row"
                    key={l.id}
                    disabled={!t}
                    onClick={() => go('task', c.id, l.task)}
                  >
                    <span>
                      <b>{t?.title || '历史任务'}</b>
                      <small>
                        {c.title} · {when(l.at)}
                      </small>
                    </span>
                    <small>
                      {l.minutes} 分钟{l.mastery ? ' · 自评 ' + l.mastery + '%' : ''}
                    </small>
                  </button>
                )
              })}
            </div>
          )}
        </section>
      </div>
      <section className="panel mt">
        <div className="row">
          <h2 className="sectionheading">
            <BookMarked />
            还需要巩固
          </h2>
          <small>根据本人自评，不按用时推断</small>
        </div>
        {scores.length ? (
          scores.map(({ t, c }) => (
            <button className="line row" key={t.id} onClick={() => go('task', c.id, t.id)}>
              <span>
                <b>{t.title}</b>
                <small>
                  {c.title} · {t.chapter || '未分章'}
                </small>
              </span>
              <span className="inline">
                <span className="tag">自评 {t.mastery}%</span>
                <ChevronRight />
              </span>
            </button>
          ))
        ) : (
          <p className="mt12">暂无自评低于 75% 的任务。未自评的任务不会算作已掌握。</p>
        )}
      </section>
    </>
  )
}
export function NextStep() {
  const { data, go } = useLab()
  const last = data.courses
    .flatMap((c) => {
      const reads = Object.entries(c.positions || {})
        .map(([version, p]) => ({ version, p, file: c.materials.find((m) => m.versions.includes(version)) }))
        .filter((r) => r.file && r.p.at)
        .sort((a, b) => b.p.at!.localeCompare(a.p.at!))
      const lastLog = c.logs.at(-1),
        file = reads[0]
      if (!lastLog && !file) return []
      if (file && (!lastLog || file.p.at! >= lastLog.at)) {
        return [
          {
            c,
            at: file.p.at!,
            name: file.file!.name,
            detail:
              data.versions[file.version]?.kind === 'pdf'
                ? '第 ' + file.p.page + ' 页'
                : file.p.second
                  ? Math.floor(file.p.second / 60) + ' 分 ' + (file.p.second % 60) + ' 秒'
                  : '第 ' + file.p.ord + ' 个片段',
            path: ['reader', c.id, file.version, 'resume', file.p.task || 'course'],
          },
        ]
      }
      const task = c.tasks.find((t) => t.id === lastLog?.task && t.done < t.minutes)
      return task && lastLog
        ? [
            {
              c,
              at: lastLog.at,
              name: task.title,
              detail: '还剩 ' + minutesLabel(task.minutes - task.done),
              path: ['task', c.id, task.id],
            },
          ]
        : []
    })
    .sort((a, b) => b.at.localeCompare(a.at))[0]
  if (!last || data.timer) return null
  return (
    <button className="laststudy" onClick={() => go(...last.path)}>
      <span className="pastel">
        <BookMarked />
      </span>
      <span className="grow">
        <small>上次学到 · {last.c.title}</small>
        <b>{last.name}</b>
      </span>
      <span className="lastpos">{last.detail}</span>
      <span className="textbtn">
        继续
        <ArrowRight />
      </span>
    </button>
  )
}
