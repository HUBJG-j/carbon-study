import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Check,
  BookOpen,
  Clock3,
  X,
  Loader2,
  CalendarDays,
  Files,
  Settings2,
  ChartNoAxesCombined,
  History,
  Sun,
  GraduationCap,
  Plus,
} from 'lucide-react'
import {
  dayKey,
  daysTo,
  dayAdd,
  progress,
  ratio,
  trainingDay,
  type Schedule,
  type Course,
  type Task,
  type Version,
  type Memory,
  type Checkpoint,
  type StudyTimer,
} from '../shared.ts'
export type Item = Record<string, any>
export type Data = {
  events?: boolean
  timer?: StudyTimer | null
  serverTime: number
  syncTag?: string
  today: string
  courses: Course[]
  versions: Record<string, Version>
  budget: Schedule
  revision: number
  free: number
  archived: { id: string; title: string }[]
  trash?: { id: string; title: string; at: string; wasArchived: boolean }[]
  jobs: Item[]
  local: boolean
  accessVersion: string
  backup: Item
  providers: Item[]
  proposals: Item[]
  engines: Item
}
export type Hist = {
  workspaces?: Record<string, import('../ai-access.ts').WorkspaceRecord & { request?: Item }>
  memories: Memory[]
  checkpoints: Checkpoint[]
  citations: Record<string, Item[]>
  head?: string
  branch?: string
}
export type DialogState = { type: string; course?: string; task?: string; [key: string]: any }
export type RoomLink = { course: string; branch: string; session?: string; focus?: string; task?: string }
export type UI = {
  reading: { current: Item | null }
  data: Data
  course?: Course
  route: string[]
  open: (type: string, options?: Item) => void
  close: () => void
  notice: (v: string) => void
  act: (a: Item, success?: string) => Promise<Item>
  refresh: () => Promise<Data | undefined>
  go: (...parts: string[]) => void
  ask: () => void
  lead: (link: RoomLink | null) => void
}
export const Space = createContext<UI>(null!)
export const useLab = () => useContext(Space)
export async function api<T = Item>(url: string, body?: any): Promise<T> {
  const response = await fetch(
    '/api/' + url,
    body === undefined
      ? { cache: 'no-store', signal: AbortSignal.timeout(30000) }
      : {
          method: 'POST',
          signal: AbortSignal.timeout(url === 'session' ? 12000 : 180000),
          headers: { 'content-type': 'application/json', 'X-CML': '1' },
          body: JSON.stringify(body),
        },
  )
  const result = await response.json().catch(() => ({ error: '未收到有效数据，请检查连接' }))
  if (!response.ok) throw Error(result.error || '操作未完成')
  return result
}
export const titles: Record<string, string> = {
  today: '今日训练',
  courses: '课程中心',
  plan: '训练计划',
  library: '资料库',
  archive: '训练档案',
  stats: '数据统计',
  settings: '设置',
  task: '学习任务',
  reader: '资料阅读',
  flow: '课程流程图',
}
export const icons = {
  today: Sun,
  courses: BookOpen,
  plan: CalendarDays,
  library: Files,
  archive: History,
  stats: ChartNoAxesCombined,
  settings: Settings2,
}
export const when = (s: string, detail = true) =>
  s
    ? new Date(s).toLocaleString(
        'zh-CN',
        detail
          ? { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }
          : { year: 'numeric', month: 'long', day: 'numeric' },
      )
    : '—'
export const fmtDay = (day: string, week = false) =>
  new Date(day + 'T12:00').toLocaleDateString('zh-CN', {
    month: 'long',
    day: 'numeric',
    ...(week ? { weekday: 'long' } : {}),
  })
export const monthStart = (day: string) => day.slice(0, 7) + '-01'
export const monday = (day: string) => dayAdd(day, -((new Date(day + 'T12:00').getDay() + 6) % 7))
export const moveMonth = (day: string, n: number) => {
  const d = new Date(monthStart(day) + 'T12:00')
  d.setMonth(d.getMonth() + n)
  return dayKey(d)
}
export const mondayNames = ['一', '二', '三', '四', '五', '六', '日']
export const countdown = (exam: string, today: string) => {
  if (!exam) return '未设考试'
  const n = daysTo(exam, today)
  return n < 0 ? '考试已过' : n === 0 ? '今天考试' : n + ' 天'
}
export function useHistory(c?: Course): Hist {
  const { notice } = useLab()
  const [value, set] = useState<Hist>({ memories: [], checkpoints: [], citations: {} })
  useEffect(() => {
    let current = true
    set((prev) => (prev.branch === c?.branch ? prev : { memories: [], checkpoints: [], citations: {} }))
    if (c)
      api<Hist>('history/' + c.id)
        .then((v) => {
          if (current && v.branch === c.branch) set(v)
        })
        .catch((e) => {
          if (current) notice(e.message)
        })
    return () => {
      current = false
    }
  }, [c?.id, c?.head])
  return value.branch === c?.branch
    ? value
    : { memories: [] as Memory[], checkpoints: [] as Checkpoint[], citations: {} as Record<string, Item[]> }
}
export function Heading({
  title,
  subtitle,
  children,
  back,
}: {
  title: string
  subtitle?: string
  children?: ReactNode
  back?: () => void
}) {
  return (
    <div className="heading">
      <div className="inline gap12">
        {back && (
          <button className="icon bordered" aria-label="返回" onClick={back}>
            <ChevronLeft />
          </button>
        )}
        <div>
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
export function Progress({ n, color }: { n: number; color?: string }) {
  return (
    <div className="progress" aria-label={'进度 ' + n + '%'} role="progressbar" aria-valuenow={n}>
      <i style={{ width: Math.min(100, n) + '%', backgroundColor: color }} />
    </div>
  )
}
export function Tag({ c }: { c: Course }) {
  return (
    <span className="tag" style={{ background: c.color + '12', color: c.color }}>
      <i className="dot" style={{ background: c.color }} />
      {c.title}
    </span>
  )
}
export function Empty({
  title,
  detail,
  action,
  icon,
}: {
  title: string
  detail?: string
  action?: ReactNode
  icon?: ReactNode
}) {
  return (
    <div className="empty">
      {icon || <BookOpen size={32} />}
      <h3>{title}</h3>
      {detail && <p>{detail}</p>}
      {action}
    </div>
  )
}
export function NoCourse() {
  const { open } = useLab()
  return (
    <div className="panel">
      <Empty
        icon={<GraduationCap size={38} />}
        title="先建一门课程"
        detail="学习任务、资料和记忆都按课程保存。"
        action={
          <button className="primary" onClick={() => open('course')}>
            <Plus />
            新建课程
          </button>
        }
      />
    </div>
  )
}
export function SelectCourse({
  id,
  onChange,
  all = false,
}: {
  id: string
  onChange: (s: string) => void
  all?: boolean
}) {
  const { data } = useLab()
  return (
    <select aria-label="选择课程" value={id} onChange={(e) => onChange(e.target.value)}>
      {all && <option value="">全部课程</option>}
      {data.courses.map((c) => (
        <option key={c.id} value={c.id}>
          {c.title}
        </option>
      ))}
    </select>
  )
}
export function SelectTask({
  course,
  id,
  onChange,
}: {
  course?: Course
  id: string
  onChange: (s: string) => void
}) {
  return (
    <select value={id} aria-label="选择任务" onChange={(e) => onChange(e.target.value)}>
      <option value="">整门课程</option>
      {course?.tasks.map((t) => (
        <option key={t.id} value={t.id}>
          {t.title}
        </option>
      ))}
    </select>
  )
}
export function Modal({
  children,
  title,
  close,
  size = '',
}: {
  children: ReactNode
  title: string
  close: () => void
  size?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const onClose = useRef(close)
  onClose.current = close
  useEffect(() => {
    const back = document.activeElement as HTMLElement,
      el = ref.current
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    function key(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose.current()
      }
      if (e.key === 'Tab' && el) {
        const list = [
          ...el.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input:not(:disabled),select,textarea,a[href]',
          ),
        ].filter((a) => a.offsetParent !== null)
        if (!list.length) return
        if (e.shiftKey && document.activeElement === list[0]) {
          list.at(-1)?.focus()
          e.preventDefault()
        } else if (!e.shiftKey && document.activeElement === list.at(-1)) {
          list[0].focus()
          e.preventDefault()
        }
      }
    }
    window.addEventListener('keydown', key)
    const t = setTimeout(() => {
      // Never pull focus back from the next field during a fast tap, autofill or IME composition.
      if (!el?.isConnected || el.contains(document.activeElement)) return
      const first = el.querySelector<HTMLElement>('[data-first],input:not([type="hidden"]),textarea')
      ;(first || el).focus({ preventScroll: true })
    }, 50)
    return () => {
      document.body.style.overflow = previous
      clearTimeout(t)
      window.removeEventListener('keydown', key)
      back?.focus?.({ preventScroll: true })
    }
  }, [])
  return (
    <div
      className="scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        className={'dialog ' + size}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="dialog-title">
          <h2>{title}</h2>
          <button aria-label="关闭" className="icon" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
export function Submit({
  children,
  onSave,
  submit = '保存',
  danger = false,
  disabled = false,
  cancel,
  extra,
}: {
  children: ReactNode
  onSave: (fd: FormData) => Promise<any>
  submit?: string
  danger?: boolean
  disabled?: boolean
  cancel?: () => void
  extra?: ReactNode
}) {
  const { close } = useLab()
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  async function handle(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    setError('')
    setBusy(true)
    try {
      await onSave(new FormData(e.currentTarget))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={handle}>
      <div className="fields">
        {children}
        {error && (
          <div className="warning" role="alert">
            {error}
          </div>
        )}
      </div>
      <div className="dialog-buttons">
        {extra}
        <div className="spacer" />
        <button className="secondary" type="button" onClick={cancel || close} disabled={busy}>
          取消
        </button>
        <button className={danger ? 'danger' : 'primary'} disabled={disabled || busy} type="submit">
          {busy ? <Loader2 className="spin" /> : null}
          {submit}
        </button>
      </div>
    </form>
  )
}
export function TaskRow({
  c,
  t,
  amount,
  completed,
  day,
  onCheck,
}: {
  c: Course
  t: Task
  amount?: number
  completed?: boolean
  day?: string
  onCheck?: () => void
}) {
  const { data, open, go } = useLab()
  const done = completed ?? t.done === t.minutes
  const n = amount ?? (done ? t.minutes : t.minutes - t.done)
  const late = !done && ((t.date && t.date < data.today) || (day && day < data.today))
  const scheduled = trainingDay(c, t, data.today)
  return (
    <div className={'taskline ' + (done ? 'done' : '')}>
      <button
        className={'check ' + (done ? 'checked' : '')}
        title={done ? '已完成，查看详情' : '记录完成'}
        aria-label={(done ? '查看' : '完成 ') + t.title}
        onClick={
          done || data.timer?.task === t.id
            ? () => go('task', c.id, t.id)
            : onCheck || (() => open('log', { course: c.id, task: t.id, amount: n }))
        }
      >
        {done && <Check />}
      </button>
      <button className="tasklink" onClick={() => go('task', c.id, t.id)}>
        <div className="tasktext">
          <strong>{t.title}</strong>
          <div className="inline">
            <Tag c={c} />
            {t.chapter && <span className="chapter">{t.chapter}</span>}
            {!day && !done && (
              <span className={'training-stamp stamp-' + scheduled.kind}>
                {scheduled.label}
                {scheduled.slots.length > 1 ? ' 等 ' + scheduled.slots.length + ' 个时段' : ''}
              </span>
            )}
            {late && <span className="late">逾期</span>}
          </div>
        </div>
        <div className="rightmeta">
          <span className="inline">
            <Clock3 />
            {n} 分钟
          </span>
          {t.done > 0 && !done && <small>已完成 {ratio(t.done, t.minutes)}%</small>}
        </div>
        <ChevronRight className="subtle chevron" />
      </button>
    </div>
  )
}
export function CourseCard({ c }: { c: Course }) {
  const { go, data } = useLab(),
    n = progress(c.tasks)
  return (
    <button
      className="coursecard"
      onClick={() => go('courses', c.id)}
      style={{ '--accent': c.color } as React.CSSProperties}
    >
      <div className="row">
        <span className="courseicon">
          <BookOpen />
        </span>
        <span className="muted">{countdown(c.exam, data.today)}</span>
      </div>
      <h3>{c.title}</h3>
      <span className="muted">
        {c.tasks.length} 项训练 · {c.materials.length} 份资料
      </span>
      <div className="row">
        <Progress n={n} color={c.color} />
        <b>{n}%</b>
      </div>
    </button>
  )
}
export function useBusy() {
  const [busy, setBusy] = useState(false),
    { notice } = useLab()
  async function run(work: () => Promise<unknown>) {
    if (busy) return
    setBusy(true)
    try {
      await work()
    } catch (e) {
      notice((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return { busy, run }
}
export const labels: Item = {
  ready: '已索引',
  queued: '排队中',
  processing: '处理中',
  partial: '正文就绪',
  paused: '已暂停',
  empty: '待补录',
  stored: '仅原件',
  error: '解析未完成',
  image: '图片',
  pdf: 'PDF',
  text: '文档',
  code: '代码',
  audio: '音频',
  video: '视频',
  web: '网页',
  file: '附件',
  subtitle: '字幕',
}
export function statusLabel(s: string) {
  return labels[s] || s.toUpperCase()
}
export const urlFile = (course: string, version: string) => '/api/file/' + course + '/' + version
export const fileIconClass = (kind: string) =>
  ['pdf', 'video', 'audio', 'image', 'web', 'code', 'pptx', 'xlsx'].includes(kind) ? kind : 'text'
export function parseBatch(text: string) {
  const rows = text
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
  if (!rows.length) return []
  return rows.map((line) => {
    const bits = line.replace(/^[-*•]\s+/, '').split(/\s*[|｜\t]\s*/)
    const last = bits.at(-1)!.match(/^(\d{1,5})\s*(分钟|min)?$/i)
    const minutes = last && bits.length > 1 ? Number(bits.pop()?.match(/\d+/)?.[0]) : 30
    const chapter = bits.length > 1 ? bits.shift()! : ''
    return { title: bits.join(' · '), minutes, chapter }
  })
}
