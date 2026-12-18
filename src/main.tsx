import { createRoot } from 'react-dom/client'
import { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react'
import {
  PanelLeft,
  Menu,
  Search,
  Plus,
  ArrowRight,
  ChevronRight,
  Sparkles,
  HardDrive,
  WifiOff,
  Loader2,
  X,
  History,
  MoreHorizontal,
  FileText,
  GraduationCap,
  BookOpen,
  MessagesSquare,
} from 'lucide-react'
import { sizeLabel, dayAdd } from '../shared.ts'
import {
  Space,
  useLab,
  Modal,
  Submit,
  api,
  icons,
  titles,
  Tag,
  type Data,
  type DialogState,
  type Item,
  type UI,
  type RoomLink,
} from './ui.tsx'
import { Dashboard, BudgetForm, DraftForm, Planner, Stats, BacklogPreview } from './Dashboard.tsx'
import { Courses, CourseForm, TaskForm, Lesson, LogForm, TrainingForm, CourseAction } from './Courses.tsx'
import { LibraryPage, MaterialForm, UploadForm, CorrectForm, Reader, BookmarkForm } from './Materials.tsx'
import { ArchivePage, ArchiveForm } from './Archive.tsx'
import { Settings, SetupForm } from './Settings.tsx'
import { Versions } from './Versions.tsx'
import { Teaching } from './Teaching.tsx'
import { TimerBar } from './Study.tsx'
import './style.css'
import './components.css'
import './study.css'
const Classroom = lazy(() => import('./Classroom.tsx'))
const FlowPage = lazy(() => import('./Flow.tsx'))
function lastRoom(): RoomLink | null {
  try {
    return JSON.parse(sessionStorage.getItem('cml-room') || 'null')
  } catch {
    return null
  }
}

function locationParts() {
  const sections = location.hash.slice(1).split('/').map(decodeURIComponent)
  return Object.hasOwn(titles, sections[0]) ? sections : ['today']
}
declare global {
  interface Window {
    __cmlOpening?: Promise<Item | null>
  }
}
function Pairing({ onReady }: { onReady: (snapshot?: Data) => void }) {
  const [err, error] = useState(''),
    [busy, work] = useState(false)
  return (
    <main className="launch">
      <img src="/mark.svg" width={58} alt="CML" />
      <h1>连接到你的训练台</h1>
      <p>在电脑端打开「设置 → 手机连接 → 生成配对码」，在这里输入 8 位数字。</p>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          work(true)
          try {
            const r = await api('session', {
              code: new FormData(e.currentTarget).get('code'),
              bootstrap: true,
            })
            if (r.ok) onReady(r.state)
            else error('请输入配对码')
          } catch (e) {
            error((e as Error).message)
          } finally {
            work(false)
          }
        }}
      >
        <input
          name="code"
          placeholder="8 位配对码"
          inputMode="numeric"
          pattern="[0-9]{8}"
          autoComplete="one-time-code"
          maxLength={8}
          required
        />
        {err && <p className="red">{err}</p>}
        <button className="primary full" disabled={busy}>
          配对并打开
          <ArrowRight />
        </button>
        {!/CMLAndroid\//.test(navigator.userAgent) && (
          <a className="quiet" href="/install">
            安装到手机或 iPad
          </a>
        )}
      </form>
    </main>
  )
}
function SearchBox() {
  const { data, go, close } = useLab()
  const [q, set] = useState('')
  const list = data.courses
    .flatMap((c) => [
      { title: c.title, detail: '课程', path: ['courses', c.id] },
      ...c.tasks.map((t) => ({
        title: t.title,
        detail: c.title + ' · ' + (t.chapter || '训练任务'),
        path: ['task', c.id, t.id],
      })),
      ...c.materials.map((m) => ({
        title: m.name,
        detail: c.title + ' · 资料',
        path: ['reader', c.id, m.versions.at(-1)!],
      })),
    ])
    .filter((i) => (i.title + i.detail).toLowerCase().includes(q.trim().toLowerCase()))
    .slice(0, 30)
  return (
    <Modal title="搜索训练台" close={close}>
      <div className="searchinput">
        <Search />
        <input
          data-first
          placeholder="课程、章节、任务或资料名称"
          value={q}
          onChange={(e) => set(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && list.length) {
              go(...list[0].path)
              close()
            }
          }}
        />
      </div>
      <div className="searchmatches">
        {list.map((i) => (
          <button
            className="line row full"
            key={i.path.join('/')}
            onClick={() => {
              go(...i.path)
              close()
            }}
          >
            <div>
              <b>{i.title}</b>
              <small>{i.detail}</small>
            </div>
            <ChevronRight />
          </button>
        ))}
        {!list.length && <p className="mt">没有匹配的课程、任务或资料。</p>}
      </div>
      <div className="row mt">
        <button
          className="textbtn"
          onClick={() => {
            go('library')
            close()
          }}
        >
          <FileText />
          检索资料正文
        </button>
        <button
          className="textbtn"
          onClick={() => {
            go('archive')
            close()
          }}
        >
          <History />
          查找学习记忆
        </button>
      </div>
    </Modal>
  )
}
function Confirm({ x }: { x: DialogState }) {
  const { act, go, close } = useLab()
  return (
    <Modal close={close} title={x.title}>
      <Submit
        submit="确认"
        danger={!!x.a?.op.match(/remove|unlink|archive/) || x.danger}
        onSave={async () => {
          if (x.cb) await x.cb()
          else await act({ ...x.a, confirm: true }, '已更新')
          close()
          if (x.to) go(...x.to)
        }}
      >
        <p>{x.message}</p>
      </Submit>
    </Modal>
  )
}
function Proposal({ p }: { p: Item }) {
  const { data, act, close } = useLab(),
    c = data.courses.find((c) => c.id === p.course)
  const [confirm, setConfirm] = useState(false)
  if (!c) return null
  const change = c.head !== p.head,
    pro = p.body
  const when = (day: string) =>
    day === data.today
      ? '今天 · ' + day
      : day === dayAdd(data.today, 1)
        ? '明天 · ' + day
        : new Map([
            ['today', '今日训练'],
            ['tomorrow', '明天'],
            ['auto', '按预算排程'],
            ['backlog', '待排程'],
          ]).get(day) || day
  const title = (id: string) =>
    c.tasks.find((t) => t.id === id)?.title || pro.tasks?.find((t: Item) => t.key === id)?.title || id
  return (
    <Modal title="核对助手建议" close={close}>
      <Submit
        submit="确认采纳"
        disabled={change && !confirm}
        extra={
          <button
            className="quiet red"
            type="button"
            onClick={async () => {
              await act({ op: 'proposal', id: p.id, accept: false }, '已忽略草案')
              close()
            }}
          >
            忽略
          </button>
        }
        onSave={async () => {
          await act({ op: 'proposal', id: p.id, accept: true, reconfirmed: confirm }, '已应用建议')
          close()
        }}
      >
        <Tag c={c} />
        {p.kind === 'update_progress' ? (
          <div className="note">
            {c.tasks.find((t) => t.id === pro.task)?.title} · 完成量 {pro.credit} 分钟，实际 {pro.minutes}{' '}
            分钟 {pro.mastery != null ? '，掌握 ' + pro.mastery + '%' : ''}
            <p>{pro.detail}</p>
          </div>
        ) : p.kind === 'add_tasks' || p.kind === 'manage_training' ? (
          <>
            <p>
              以下调整只应用到本课程。未指定日期时按可用预算排程，不覆盖锁定安排。调整进度不会增加实际学习时间。
            </p>
            <div className="boxlist">
              {(pro.tasks || []).map((t: Item, i: number) => (
                <div className="lineblock" key={i}>
                  <div className="row">
                    <b>{t.title}</b>
                    <small>{t.minutes} 分钟</small>
                  </div>
                  <small>
                    {t.chapter ? t.chapter + ' · ' : ''}
                    {pro.plan?.some((s: Item) => t.key && s.task === t.key)
                      ? '按下方时段安排'
                      : when(t.day || 'auto')}
                    {t.due ? ' · 截止 ' + t.due : ''}
                  </small>
                  {t.note && <p>{t.note}</p>}
                </div>
              ))}
              {(pro.taskUpdates || []).map((u: Item, i: number) => (
                <div key={'update' + i} className="lineblock">
                  <b>{title(u.task)}</b>
                  <div>
                    {
                      (
                        {
                          completed: '已完成',
                          done: '已完成',
                          pending: '待完成',
                          in_progress: '进行中',
                          reopen: '重新打开',
                        } as Item
                      )[u.status]
                    }{' '}
                    {u.done != null ? u.done + ' 分钟' : ''} {u.percent != null ? u.percent + '%' : ''}{' '}
                    {u.day ? when(u.day) : ''}
                  </div>
                  <small>{u.reason}</small>
                </div>
              ))}
              {(pro.plan || []).map((s: Item, i: number) => (
                <div key={'slot' + i} className="row">
                  <span>{title(s.task)}</span>
                  <small>
                    {when(s.day)} · {s.minutes} 分钟
                  </small>
                </div>
              ))}
            </div>
          </>
        ) : (
          <>
            <p>以下安排将替换该课程现有计划，包含锁定安排。其他课程不变。</p>
            <div className="boxlist">
              {pro.slots.map((s: Item, i: number) => (
                <div className="row" key={i}>
                  <span>{c.tasks.find((t) => t.id === s.task)?.title}</span>
                  <small>
                    {s.day} · {s.minutes} 分钟
                  </small>
                </div>
              ))}
            </div>
          </>
        )}
        {change && (
          <label className="checkbox">
            <input type="checkbox" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
            生成建议后进度有变化，我已重新核对。
          </label>
        )}
      </Submit>
    </Modal>
  )
}
function Dialogs({ x }: { x: DialogState }) {
  switch (x.type) {
    case 'backlog':
      return <BacklogPreview x={x} />
    case 'training':
      return <TrainingForm x={x} />
    case 'courseDelete':
    case 'coursePurge':
      return <CourseAction x={x} />
    case 'course':
      return <CourseForm x={x} />
    case 'task':
      return <TaskForm x={x} />
    case 'log':
      return <LogForm x={x} />
    case 'upload':
      return <UploadForm x={x} />
    case 'material':
      return <MaterialForm x={x} />
    case 'correct':
      return <CorrectForm x={x} />
    case 'bookmark':
      return <BookmarkForm x={x} />
    case 'versions':
      return <Versions x={x} />
    case 'budget':
      return <BudgetForm />
    case 'draft':
      return <DraftForm x={x} />
    case 'confirm':
      return <Confirm x={x} />
    case 'search':
      return <SearchBox />
    case 'proposal':
      return <Proposal p={x.p} />
    case 'memory':
    case 'fork':
    case 'savepoint':
    case 'compare':
      return <ArchiveForm x={x} />
    case 'backup':
    case 'grant':
    case 'provider':
      return <SetupForm x={x} />
    default:
      return null
  }
}
function App() {
  const [room, setRoom] = useState<RoomLink | null>(lastRoom)
  const lead = useCallback((next: RoomLink | null) => {
    try {
      if (next?.session) sessionStorage.setItem('cml-room', JSON.stringify(next))
      else sessionStorage.removeItem('cml-room')
    } catch {
      /* A restricted WebView can still use the current classroom. */
    }
    setRoom(next)
  }, [])
  const [data, setData] = useState<Data>(),
    [route, setRoute] = useState(locationParts),
    [modal, setModal] = useState<DialogState | null>(null)
  const [message, setMessage] = useState(''),
    [offline, setOffline] = useState(''),
    [pair, setPair] = useState(false),
    [tutor, teach] = useState(false)
  const [newVersion, showUpdate] = useState(false)
  const [mobile, menu] = useState(false),
    [collapse, hide] = useState(localStorage.getItem('cml-collapsed') === '1')
  const timer = useRef<number>(0),
    serial = useRef(0),
    ready = useRef(false)
  const baseRevision = useRef<number | undefined>(undefined)
  const latest = useRef<Data | undefined>(undefined)
  const reading = useRef<Item | null>(null)
  useEffect(() => {
    if ((pair || data) && !performance.getEntriesByName('cml-home-ready').length)
      performance.mark('cml-home-ready')
  }, [pair, !!data])
  baseRevision.current = data?.revision
  const notice = useCallback((s: string) => {
    setMessage(s)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setMessage(''), 4700)
  }, [])
  const accept = useCallback((next: Data) => {
    if (latest.current && latest.current.revision > next.revision) return
    latest.current = next
    setData(next)
    setPair(false)
    ready.current = true
    setOffline('')
  }, [])
  const refresh = useCallback(async () => {
    const id = ++serial.current
    try {
      const tag = latest.current?.syncTag
      const d = await api<Data | { unchanged: true }>(
        'state' + (tag ? '?since=' + encodeURIComponent(tag) : ''),
      )
      if ('unchanged' in d) {
        if (id === serial.current) setOffline('')
        return latest.current
      }
      if (id === serial.current) accept(d)
      return d
    } catch (e) {
      if (id !== serial.current) return
      const msg = (e as Error).message
      if (msg.includes('设备尚未配对')) {
        latest.current = undefined
        setData(undefined)
        setPair(true)
        ready.current = false
      } else setOffline('电脑端暂时无法连接，新的操作尚未保存。')
    }
  }, [accept])
  const boot = useCallback(
    async (paired?: Data) => {
      try {
        if (paired) {
          accept(paired)
          return
        }
        const first = window.__cmlOpening
        delete window.__cmlOpening
        const auth = first ? await first : await api('session', { bootstrap: true })
        if (!auth) throw Error('未连接训练台，请确认电脑和手机的私人网络均在线。')
        if (!auth.ok) {
          setPair(true)
          return
        }
        setPair(false)
        if (auth.state) accept(auth.state)
        else await refresh()
      } catch (e) {
        setOffline((e as Error).message || '无法连接服务')
      }
    },
    [refresh, accept],
  )
  const go = useCallback((...parts: string[]) => {
    const dest = '#' + parts.filter(Boolean).map(encodeURIComponent).join('/')
    if (dest === location.hash) setRoute(locationParts())
    else location.hash = dest
    menu(false)
  }, [])
  const open = useCallback((type: string, x: Item = {}) => {
    setModal({ type, openedRevision: baseRevision.current, ...x })
    menu(false)
  }, [])
  const close = useCallback(() => setModal(null), [])
  useEffect(() => {
    // Android's system back and tablets with an external keyboard close the
    // frontmost layer before moving in page history. Classroom owns its drafts.
    const back = (event: Event) => {
      if (event.defaultPrevented) return
      const dialog = document.querySelector('.dialog')
      if (dialog) {
        event.preventDefault()
        dialog.querySelector<HTMLButtonElement>('.dialog-title button[aria-label="关闭"]')?.click()
      } else if (room) {
        if (!room.session) {
          event.preventDefault()
          lead(null)
        }
      } else if (tutor) {
        event.preventDefault()
        teach(false)
      } else if (mobile) {
        event.preventDefault()
        menu(false)
      }
    }
    window.addEventListener('cml:back', back)
    const today = (event: Event) => {
      if (room || document.querySelector('.dialog')) {
        event.preventDefault()
        notice('请先保存并退出当前课堂或编辑窗口。')
      } else {
        menu(false)
        teach(false)
      }
    }
    window.addEventListener('cml:today', today)
    return () => {
      window.removeEventListener('cml:back', back)
      window.removeEventListener('cml:today', today)
    }
  }, [room, tutor, mobile, lead, notice])
  useEffect(() => {
    void boot()
    const sw = navigator.serviceWorker
    const controlled = !!sw?.controller
    const update = () => {
      if (controlled) showUpdate(true)
    }
    sw?.addEventListener('controllerchange', update)
    const to = () => {
      lead(null)
      setRoute(locationParts())
      setModal(null)
      menu(false)
      window.scrollTo({ top: 0 })
    }
    const focus = () => {
      if (ready.current && !document.hidden) void refresh()
    }
    const error = (e: PromiseRejectionEvent) => {
      e.preventDefault()
      notice(e.reason?.message || '未保存，请重试')
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') menu(false)
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        if (!document.querySelector('.dialog,.classroom')) open('search')
      }
    }
    window.addEventListener('keydown', key)
    window.addEventListener('hashchange', to)
    window.addEventListener('unhandledrejection', error)
    document.addEventListener('visibilitychange', focus)
    window.addEventListener('online', focus)
    return () => {
      sw?.removeEventListener('controllerchange', update)
      window.removeEventListener('keydown', key)
      window.removeEventListener('hashchange', to)
      window.removeEventListener('unhandledrejection', error)
      document.removeEventListener('visibilitychange', focus)
      window.removeEventListener('online', focus)
    }
  }, [])
  const busy =
    data &&
    (Object.values(data.versions).some((v) => ['processing', 'queued'].includes(v.status)) ||
      data.jobs.some((j) => ['running', 'submitting'].includes(j.status)) ||
      data.backup.busy)
  useEffect(() => {
    if (!data?.events || !('EventSource' in window)) return
    let stream: EventSource | undefined,
      debounce = 0
    const listen = () => {
      if (document.hidden) {
        stream?.close()
        stream = undefined
        return
      }
      if (stream) return
      stream = new EventSource('/api/changes')
      stream.onmessage = (e) => {
        const revision = Number(e.data)
        if (!Number.isSafeInteger(revision) || revision === latest.current?.revision) return
        clearTimeout(debounce)
        debounce = window.setTimeout(() => {
          if (revision !== latest.current?.revision) void refresh()
        }, 280)
      }
      stream.addEventListener('revoke', () => {
        stream?.close()
        serial.current++
        latest.current = undefined
        ready.current = false
        setData(undefined)
        setModal(null)
        teach(false)
        lead(null)
        setPair(true)
      })
    }
    listen()
    document.addEventListener('visibilitychange', listen)
    return () => {
      clearTimeout(debounce)
      stream?.close()
      document.removeEventListener('visibilitychange', listen)
    }
  }, [data?.events, refresh])
  useEffect(() => {
    if (!data) return
    const t = window.setInterval(
      () => {
        if (!document.hidden) void refresh()
      },
      busy ? 2100 : 12000,
    )
    return () => clearInterval(t)
  }, [!!busy, !!data])
  if (pair) return <Pairing onReady={(state) => void boot(state)} />
  if (!data)
    return (
      <main className="launch">
        <img width={52} src="/mark.svg" alt="CML" />
        <h1>碳基小模型训练台</h1>
        {offline ? (
          <>
            <p>{offline}</p>
            <button className="secondary" onClick={() => void boot()}>
              重新连接
            </button>
          </>
        ) : (
          <p>
            <Loader2 className="spin" /> 正在打开本机主库…
          </p>
        )}
      </main>
    )
  const course = data.courses.find((c) => c.id === route[1]) || (!route[1] ? data.courses[0] : undefined)
  const current =
    route[0] === 'task'
      ? 'courses'
      : route[0] === 'reader'
        ? 'library'
        : route[0] === 'flow'
          ? 'archive'
          : route[0]
  const enterAI = () => {
    if (tutor) teach(false)
    else open('modes')
  }
  const act = async (a: Item, success?: string) => {
    try {
      const v = await api('action', {
        revision: modal?.openedRevision ?? data.revision,
        ...a,
        withState: true,
      })
      if (v.state) {
        serial.current++
        accept(v.state)
      } else await refresh()
      if (success) notice(success)
      return v
    } catch (e) {
      if ((e as Error).message.includes('刷新')) await refresh()
      throw e
    }
  }
  const ctx: UI = {
    route,
    course,
    reading,
    data,
    notice,
    open,
    close,
    refresh,
    act,
    go,
    ask: enterAI,
    lead,
  }
  const view: Item = {
    today: <Dashboard />,
    courses: <Courses />,
    task: <Lesson />,
    plan: <Planner />,
    library: <LibraryPage />,
    reader: <Reader key={route.join('.') + course?.branch} />,
    archive: <ArchivePage />,
    flow: (
      <Suspense fallback={<p>正在读取本路线…</p>}>
        <FlowPage />
      </Suspense>
    ),
    stats: <Stats />,
    settings: <Settings />,
  }
  const toggle = () => {
    if (window.innerWidth <= 900) menu(!mobile)
    else {
      hide(!collapse)
      localStorage.setItem('cml-collapsed', collapse ? '0' : '1')
    }
  }
  const nav = (key: keyof typeof icons) => {
    const Ic = icons[key]
    return (
      <button
        key={key}
        className={current === key ? 'active' : ''}
        title={titles[key]}
        onClick={() => go(key)}
      >
        <Ic />
        <span>{titles[key]}</span>
      </button>
    )
  }
  return (
    <Space.Provider value={ctx}>
      <div
        inert={!!room}
        className={
          'shell ' + (mobile ? 'menuopen ' : '') + (collapse ? 'collapsed ' : '') + (tutor ? 'teaching' : '')
        }
      >
        {mobile && <div className="navscrim" onClick={() => menu(false)} />}
        <aside className="rail">
          <button className="brand" onClick={() => go('today')}>
            <img src="/mark.svg" alt="" />
            <div>
              <strong>CML</strong>
              <span>碳基小模型训练台</span>
            </div>
          </button>
          <nav className="navgroup">
            {(['today', 'courses', 'plan', 'library', 'archive', 'stats'] as const).map(nav)}
          </nav>
          <section className="railcourses">
            <div className="row">
              <small>我的课程</small>
              <button aria-label="新增课程" className="icon" onClick={() => open('course')}>
                <Plus />
              </button>
            </div>
            {data.courses.map((c) => (
              <button
                className={route[1] === c.id ? 'selected' : ''}
                key={c.id}
                onClick={() => go('courses', c.id)}
              >
                <i className="dot" style={{ background: c.color }} />
                <span>{c.title}</span>
              </button>
            ))}
            {!data.courses.length && (
              <button className="add-dash" onClick={() => open('course')}>
                <Plus />
                添加课程
              </button>
            )}
          </section>
          <div className="footrail">
            <nav className="navgroup">{nav('settings')}</nav>
            <button className="local-state" onClick={() => go('settings')}>
              <span className={'live ' + (offline ? 'bad' : '')} />
              <span>
                {offline ? '连接已中断' : data.local ? '本机已连接' : '私人连接'}
                <small>{data.local ? '主库可用 ' + sizeLabel(data.free) : '电脑端同步'}</small>
              </span>
              <HardDrive />
            </button>
          </div>
        </aside>
        <div className="workspace">
          <header className="topbar">
            <div className="inline">
              <button className="icon" onClick={toggle} aria-label="切换导航">
                <PanelLeft className="desktop" />
                <Menu className="mobile" />
              </button>
              <i className="divider" />
              <button className="crumbtop" onClick={() => go('today')}>
                训练台
              </button>
              <ChevronRight className="crumbicon" />
              <span className="pagetitle">{titles[route[0]]}</span>
            </div>
            <div className="inline topactions">
              <button className="find" onClick={() => open('search')} aria-label="全局搜索">
                <Search />
                <span>搜索</span>
                <kbd>Ctrl K</kbd>
              </button>
              <i className="divider" />
              <button
                className={'ai-button ' + (tutor ? 'active' : '')}
                aria-expanded={tutor || modal?.type === 'modes'}
                onClick={enterAI}
              >
                <Sparkles />
                AI
              </button>
            </div>
          </header>
          <main className={'surface page-' + route[0]}>
            {newVersion && (
              <div className="row info wrap">
                <span>有新版可用。保存当前输入后刷新，不会重新配对。</span>
                <div className="inline">
                  <button className="quiet" onClick={() => showUpdate(false)}>
                    稍后
                  </button>
                  <button className="secondary" onClick={() => location.reload()}>
                    刷新版本
                  </button>
                </div>
              </div>
            )}
            {data.timer && <TimerBar value={data.timer} />}
            {offline && (
              <button className="warning inline full" onClick={() => void boot()}>
                <WifiOff />
                {offline} 点此重连
              </button>
            )}
            {data.free < 5 * 1024 ** 3 && (
              <button className="alertline" onClick={() => go('settings')}>
                主库空间不足 5 GB，请整理磁盘。
              </button>
            )}
            {!!data.proposals.length && (
              <button className="alertline" onClick={() => open('proposal', { p: data.proposals[0] })}>
                有 {data.proposals.length} 份学习调整建议待确认
                <ArrowRight />
              </button>
            )}
            {view[route[0]]}
          </main>
        </div>
        {tutor && <Teaching close={() => teach(false)} />}
        <nav className="bottomnav">
          {(['today', 'courses', 'plan', 'library'] as const).map(nav)}
          <button
            onClick={() => menu(true)}
            className={['settings', 'stats', 'archive'].includes(current) ? 'active' : ''}
          >
            <MoreHorizontal />
            <span>更多</span>
          </button>
        </nav>
        {modal && <Dialogs key={modal.type} x={modal} />}
        {modal?.type === 'modes' && (
          <Modal title="选择学习方式" close={close}>
            <div className="mode-list">
              <button aria-label="自主学习" onClick={close}>
                <span>
                  <BookOpen />
                </span>
                <div>
                  <b>自主学习</b>
                  <small>继续阅读、做笔记和训练，不调用模型。</small>
                </div>
                <ChevronRight />
              </button>
              <button
                aria-label="AI 辅助"
                onClick={() => {
                  close()
                  teach(true)
                }}
              >
                <span>
                  <MessagesSquare />
                </span>
                <div>
                  <b>AI 辅助</b>
                  <small>在当前页面旁边提问，发送前核对资料。</small>
                </div>
                <ChevronRight />
              </button>
              <button
                aria-label="AI 主讲"
                className="lead-choice"
                onClick={() => {
                  close()
                  const c = course || data.courses[0]
                  if (!c) {
                    open('course')
                    return
                  }
                  const task =
                    route[0] === 'task' ? route[2] : route[0] === 'reader' ? reading.current?.task : ''
                  lead({ course: c.id, branch: c.branch, task })
                }}
              >
                <span>
                  <GraduationCap />
                </span>
                <div>
                  <b>AI 主讲</b>
                  <small>进入全页课堂，边讲边练。划词追问、批改和进度自动存档。</small>
                </div>
                <ChevronRight />
              </button>
            </div>
            <small>选择模式不会发送资料或消耗模型额度。</small>
          </Modal>
        )}
      </div>
      {room && (
        <Suspense
          fallback={
            <div className="launch" role="status">
              正在打开课堂…
              <button className="quiet" onClick={() => lead(null)}>
                返回
              </button>
            </div>
          }
        >
          <Classroom link={room} key={room.course + room.branch} />
        </Suspense>
      )}
      {message && (
        <div className="toast" role="status">
          <span>{message}</span>
          <button className="icon" onClick={() => setMessage('')} aria-label="关闭提示">
            <X />
          </button>
        </div>
      )}
    </Space.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
if ('serviceWorker' in navigator && !import.meta.env.DEV)
  void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {})
