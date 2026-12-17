import { useEffect, useState } from 'react'
import {
  BookMarked,
  ChevronRight,
  Clock3,
  Pause,
  Play,
  SquareCheck,
  Timer,
  Trash2,
  Flag,
  Link2,
} from 'lucide-react'
import { elapsedSeconds, type Course, type StudyTimer, type Task } from '../shared.ts'
import { useLab, useBusy, useHistory, when } from './ui.tsx'

export const formatSeconds = (s: number) =>
  [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':')
function useSeconds(t: StudyTimer, serverTime: number) {
  const [seconds, set] = useState(() => elapsedSeconds(t, serverTime))
  useEffect(() => {
    const local = Date.now(),
      tick = () => set(elapsedSeconds(t, serverTime + Date.now() - local))
    tick()
    if (!t.since) return
    const id = setInterval(tick, 1000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [t.id, t.since, t.elapsed, serverTime])
  return seconds
}
export function TimerBar({ value }: { value: StudyTimer }) {
  const { data, act, go, open } = useLab()
  const seconds = useSeconds(value, data.serverTime)
  const { run, busy } = useBusy()
  const c = data.courses.find((c) => c.id === value.course && c.branch === value.branch),
    task = c?.tasks.find((t) => t.id === value.task)
  if (!c || !task) return null
  const args = { course: c.id, task: task.id, branch: c.branch, timerId: value.id }
  return (
    <div className={'timebar ' + (!value.since ? 'paused' : '')}>
      <button className="time-title" title="返回计时任务" onClick={() => go('task', c.id, task.id)}>
        <Timer />
        <span>{task.title}</span>
      </button>
      <span className="digits">{formatSeconds(seconds)}</span>
      <div className="inline">
        <button
          className="icon"
          aria-label={value.since ? '暂停学习计时' : '继续学习计时'}
          disabled={busy}
          onClick={() => run(() => act({ ...args, op: value.since ? 'timer.pause' : 'timer.resume' }))}
        >
          {value.since ? <Pause /> : <Play />}
        </button>
        <button
          className="quiet finish"
          disabled={busy}
          onClick={() =>
            run(async () => {
              let elapsed = seconds,
                openedRevision = data.revision
              if (value.since) {
                const result = await act({ ...args, op: 'timer.pause' })
                elapsed = elapsedSeconds(result.timer)
                openedRevision = result.state?.revision ?? openedRevision
              }
              const actual = elapsed === 0 ? 0 : Math.max(1, Math.round(elapsed / 60))
              open('log', {
                ...args,
                amount: Math.min(actual, task.minutes - task.done),
                actual,
                elapsed,
                openedRevision,
              })
            })
          }
        >
          <SquareCheck />
          结束记录
        </button>
        <button
          className="icon"
          aria-label="放弃计时"
          onClick={() =>
            open('confirm', {
              title: '放弃这次学习计时？',
              message: '这次计时不会计入学习时长，已有的学习记录不受影响。',
              a: { ...args, op: 'timer.discard' },
            })
          }
        >
          <Trash2 />
        </button>
      </div>
    </div>
  )
}
export function BeginStudy({ c, t }: { c: Course; t: Task }) {
  const { data, act, go } = useLab(),
    { run, busy } = useBusy()
  if (data.timer?.task === t.id) return null
  if (data.timer)
    return (
      <button className="secondary" onClick={() => go('task', data.timer!.course, data.timer!.task)}>
        <Clock3 />
        返回计时任务
      </button>
    )
  return (
    <button
      className="secondary"
      disabled={busy}
      onClick={() =>
        run(() =>
          act(
            { op: 'timer.start', course: c.id, branch: c.branch, task: t.id },
            '计时已开始，切换设备后可接着记',
          ),
        )
      }
    >
      <Play />
      开始计时
    </button>
  )
}
export function StudyResume({ c, t }: { c: Course; t: Task }) {
  const { go, open } = useLab()
  const h = useHistory(c)
  const replaced = new Set(h.memories.map((m) => m.supersedes).filter(Boolean))
  const entries = h.memories.filter((m) => m.task === t.id && !replaced.has(m.id))
  const last = entries.filter((m) => m.layer === '接力' || m.layer === '过程').at(-1)
  const pins = entries.filter((m) => c.pinned?.includes(m.id))
  const marks = (c.bookmarks || []).filter((b) => b.task === t.id).reverse()
  const reading = Object.entries(c.positions || {})
    .filter(([, p]) => p.task === t.id)
    .sort((a, b) => (b[1].at || '').localeCompare(a[1].at || ''))[0]
  const file = reading ? c.materials.find((m) => m.versions.includes(reading[0])) : undefined
  return (
    <section className="panel mt studyresume">
      <div className="row wrap">
        <h2 className="sectionheading">
          <BookMarked />
          接着学
        </h2>
        <div className="actions">
          <button
            className="quiet"
            onClick={() => open('memory', { course: c.id, task: t.id, layer: '接力' })}
          >
            记下下次目标
          </button>
          <button className="quiet" onClick={() => open('savepoint', { course: c.id })}>
            存为节点
          </button>
        </div>
      </div>
      {last && (
        <div className="note">
          <small>
            {last.confirmed ? '本人记录' : '助手建议 · 待核对'} · {when(last.at)}
          </small>
          <div className="pre">{last.text.slice(0, 750)}</div>
        </div>
      )}
      {file && reading && (
        <button className="line row" onClick={() => go('reader', c.id, reading[0], 'resume', t.id)}>
          <span>
            <Link2 /> {file.name}
          </span>
          <small>
            上次的位置 <ChevronRight />
          </small>
        </button>
      )}
      {pins
        .filter((m) => m.id !== last?.id)
        .map((m) => (
          <button className="line" key={m.id} onClick={() => go('archive', c.id, t.id)}>
            <Flag />
            <span>{m.text.slice(0, 150)}</span>
          </button>
        ))}
      {marks.map((b) => (
        <button
          className="line"
          key={b.id}
          onClick={() => go('reader', c.id, b.version, String(b.ord), t.id, b.id)}
        >
          <BookMarked />
          <span className="grow">{b.label}</span>
          <ChevronRight />
        </button>
      ))}
      {!last && !file && !pins.length && !marks.length && (
        <p className="mt12">保存一次学习记录或阅读书签，下次从这里继续。</p>
      )}
    </section>
  )
}
