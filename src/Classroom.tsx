import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudCheck,
  Ellipsis,
  FileText,
  GitBranch,
  GraduationCap,
  History,
  Loader2,
  MessageCircleQuestion,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  Workflow,
  X,
} from 'lucide-react'
import { progress, type Course } from '../shared.ts'
import {
  mainThread,
  maxPages,
  pageList,
  photoFields,
  report,
  selectedTeacher,
  sessionStatus,
  teacherTag,
  type Endpoint,
  type LessonView,
  type Teacher,
  type Anchor,
  type Cite,
  type LessonNode,
  type Draft,
} from '../lesson.ts'
import { api, Modal, SelectCourse, SelectTask, useLab, when, type Item, type RoomLink } from './ui.tsx'
import { LessonStream, type StreamProps } from './LessonStream.tsx'
import { useDrafts } from './lesson-drafts.ts'
import { Scorecard } from './LessonWidgets.tsx'
import Picture, { type PictureTarget, type Region } from './Picture.tsx'
import { FlowBoard } from './Flow.tsx'
import { PageGallery } from './PhotoPages.tsx'
import Rich from './Markdown.tsx'
import './classroom.css'
import { AccessPicker } from './Research.tsx'
import { noAccess, hasAccess } from '../ai-access.ts'

const settings = (teacher?: Teacher) => ({
  agent: teacher?.agent || '',
  model: teacher?.model || '',
  effort: teacher?.effort || '',
})
type Choice = ReturnType<typeof settings>
const effortLabels: Record<string, string> = {
  none: '关闭',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '极高',
  max: '最大',
  ultra: '超高',
}
function TeacherPicker({
  options,
  value,
  set,
}: {
  options: Endpoint[]
  value: Choice
  set: (c: Choice) => void
}) {
  const current = options.find((p) => p.id === value.agent)
  const picked = current?.models.find((m) => m.model === value.model)
  const valid = current && !current.disabled && !!picked
  return (
    <div className="teacher-picker">
      <div className="teacher-fields">
        <label>
          主讲老师
          <select
            aria-label="主讲老师"
            value={value.agent}
            onChange={(e) => {
              const agent = e.target.value,
                provider = options.find((v) => v.id === agent)
              set({ agent, model: provider?.models[0]?.model || '', effort: '' })
            }}
          >
            <option value="">选择助手</option>
            {options.map((v) => (
              <option key={v.id} value={v.id} disabled={v.disabled}>
                {v.label}
                {v.disabled ? ' · ' + v.status : ''}
              </option>
            ))}
          </select>
        </label>
        <label>
          模型
          <select
            aria-label="课堂模型"
            disabled={!current || current.models.length < 2}
            value={value.model}
            onChange={(e) => set({ ...value, model: e.target.value, effort: '' })}
          >
            {current?.models.map((v) => (
              <option key={v.model} value={v.model}>
                {v.model || '跟随原端'}
              </option>
            )) || <option>先选择老师</option>}
          </select>
        </label>
        <label>
          思考强度
          <select
            aria-label="课堂思考强度"
            disabled={!picked?.efforts.length}
            value={value.effort}
            onChange={(e) => set({ ...value, effort: e.target.value })}
          >
            <option value="">{picked?.efforts.length ? '默认' : '跟随原端'}</option>
            {picked?.efforts.map((v) => (
              <option key={v} value={v}>
                {effortLabels[v] || v} · {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {valid ? (
        <small>
          {picked.image ? '可提交多页照片' : '该选项未声明图像能力'} ·{' '}
          {picked.efforts.length ? '可手动指定思考强度' : '此配置不支持单独调整思考强度'}
          {value.agent === 'codex' && !value.model ? '。选择具体模型可查看可用档位和原图能力。' : ''}
        </small>
      ) : (
        <small>
          {current?.disabled
            ? '该助手暂不可用，请自行选择其他老师。'
            : '只列出已接入的助手，不自动切换模型或账户。'}
        </small>
      )}
    </div>
  )
}
function useChoices() {
  const [options, set] = useState<Endpoint[]>([]),
    [working, work] = useState(false)
  const { notice } = useLab()
  const reload = useCallback(async () => {
    work(true)
    try {
      set(await api<Endpoint[]>('classroom/options'))
    } catch (e) {
      notice((e as Error).message)
    } finally {
      work(false)
    }
  }, [notice])
  useEffect(() => {
    void reload()
  }, [reload])
  return { options, working, reload }
}
type Options = ReturnType<typeof useChoices>
function canSelect(options: Endpoint[], v: Choice) {
  const m = options.find((p) => p.id === v.agent && !p.disabled)?.models.find((m) => m.model === v.model)
  return !!m && (!v.effort || m.efforts.includes(v.effort))
}
function Consent({ course, teacher }: { course: Course; teacher: string }) {
  return (
    <div className="lesson-consent">
      <BookOpen />
      <div>
        <strong>只授权这节课 · {teacher || '所选老师'}</strong>
        <p>
          可读取「{course.title}
          」当前路线的资料和记录，安排章节与任务、调整未锁定计划、讲题、批改、记笔记和更新进度。追问沿用同一老师，另开对话。切换到新服务需重新确认。
        </p>
        <small>
          可安排今天或其他日期的训练，标记完成、部分完成或重新打开。额外资料按下方选项开放，不能删除原件或改动其他课程。
        </small>
      </div>
    </div>
  )
}
function Intro({
  c,
  link,
  view,
  choices,
  started,
}: {
  c: Course
  link: RoomLink
  view: LessonView
  choices: Options
  started: (session: string, job?: string) => void
}) {
  const { lead, notice, reading, refresh, data } = useLab()
  const [access, grant] = useState(() => ({ ...noAccess(), files: true, network: true }))
  const [v, set] = useState(settings()),
    [task, pick] = useState(c.tasks.find((t) => t.id === link.task)?.id || '')
  const [goal, edit] = useState(''),
    [working, work] = useState(false)
  const { options } = choices
  const title = c.tasks.find((t) => t.id === task)?.title || c.title
  const aim = '从上次进度继续，用例题讲清「' + title + '」，再检查我是否能独立完成。'
  const pending = view.sessions.find((s) => s.status !== 'ended')
  async function start() {
    if (working) return
    work(true)
    const base = { course: c.id, branch: c.branch }
    let session = ''
    try {
      const opened = await api('classroom/action', {
        ...base,
        ...v,
        op: 'open',
        access,
        confirm: true,
        task,
        head: c.head,
        goal: goal.trim() || aim,
      })
      session = opened.session
      const pos = reading.current
      const source =
        pos?.course === c.id && pos?.branch === c.branch ? { version: pos.id, ord: pos.ord } : undefined
      const turn = await api('classroom/action', {
        ...base,
        session,
        teacher: session,
        last: session,
        op: 'send',
        text: '请按本节目标开始教学。',
        source,
      })
      started(session, turn.id)
      void refresh()
    } catch (e) {
      if (session) started(session)
      notice((e as Error).message)
      void refresh()
    } finally {
      work(false)
    }
  }
  return (
    <div className="class-lobby">
      <header className="class-bar">
        <button className="quiet" disabled={working} onClick={() => lead(null)}>
          <ArrowLeft />
          返回训练台
        </button>
        <span className="class-brand">
          <img src="/mark.svg" alt="" />
          CML <i />
          AI 主讲
        </span>
        <div />
      </header>
      <div className="lobby-scroll">
        <div className="lobby-wrap">
          <div className="lobby-title">
            <span className="lecture-emblem">
              <GraduationCap />
            </span>
            <div>
              <h1>今天想学什么？</h1>
              <p>讲解、练习和追问，留在同一门课里。</p>
            </div>
          </div>
          {pending && (
            <button disabled={working} className="resume-last" onClick={() => started(pending.id)}>
              <Play />
              <span>
                <b>继续上次课堂</b>
                <small>{pending.goal}</small>
              </span>
              <small>{pending.progress || when(pending.last)}</small>
              <ChevronRight />
            </button>
          )}
          <div className="lobby-sheet">
            <div className="lobby-overline">
              <b>新课堂</b>
              <small>
                {c.materials.length} 份课程资料 · {c.tasks.length} 项任务
              </small>
            </div>
            <div className="two">
              <label>
                课程
                <SelectCourse
                  id={c.id}
                  onChange={(id) => {
                    const next = data.courses.find((v) => v.id === id)
                    if (next) lead({ course: id, branch: next.branch })
                  }}
                />
              </label>
              <label>
                从哪里开始
                <SelectTask course={c} id={task} onChange={pick} />
              </label>
            </div>
            <label>
              本节目标
              <textarea
                value={goal}
                maxLength={2500}
                placeholder={aim}
                onChange={(e) => edit(e.target.value)}
                rows={3}
              />
            </label>
            <div>
              <div className="lobby-overline">
                <b>教学配置</b>
                <button className="textbtn" disabled={choices.working} onClick={choices.reload}>
                  <RefreshCw className={choices.working ? 'spin' : ''} />
                  检查连接
                </button>
              </div>
              <TeacherPicker options={options} value={v} set={set} />
            </div>
            <Consent course={c} teacher={options.find((p) => p.id === v.agent)?.label || ''} />
            <AccessPicker course={c} value={access} apply={grant} />
            <div className="row wrap">
              <small>开课才会向所选助手发送内容。</small>
              <button className="primary" disabled={working || !canSelect(options, v)} onClick={start}>
                {working ? <Loader2 className="spin" /> : <Sparkles />}授权并开课 <ArrowRight />
              </button>
            </div>
          </div>
          {!!view.sessions.length && (
            <div className="lobby-recent">
              <h3>
                <History />
                最近的课堂
              </h3>
              {view.sessions.map((s) => (
                <button key={s.id} onClick={() => started(s.id)} disabled={working}>
                  <span>
                    <b>{s.goal}</b>
                    <small>
                      {when(s.at)} · {s.progress || s.count + ' 条记录'}
                      {s.branches ? ' · ' + s.branches + ' 条追问' : ''}
                    </small>
                  </span>
                  <em>{s.status === 'ended' ? '回看' : '继续'}</em>
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function Documents({
  c,
  source,
  close,
  select,
}: {
  c: Course
  source?: Cite
  close: () => void
  select: (r: Cite) => void
}) {
  const [from, change] = useState(source?.ord || 1),
    [version, choose] = useState(source?.version || c.materials[0]?.versions.at(-1) || '')
  const [rows, set] = useState<Item[]>([]),
    [error, fail] = useState(''),
    [q, find] = useState('')
  const [hits, results] = useState<Item[]>()
  const seq = useRef(0)
  useEffect(() => {
    const id = ++seq.current
    if (!version) return
    fail('')
    set([])
    void api('parts/' + c.id + '/' + version + '?from=' + from)
      .then((v) => {
        if (id === seq.current) set(v.rows)
      })
      .catch((e) => {
        if (id === seq.current) fail(e.message)
      })
  }, [version, from])
  const material = c.materials.find((m) => m.versions.includes(version))
  const search = async () => {
    if (!q.trim()) {
      results(undefined)
      return
    }
    const r = await api('search', { course: c.id, q: q.trim() })
    results(r.hits)
  }
  return (
    <Modal title="课程资料" close={close} size="wide">
      {!c.materials.length ? (
        <p>本课还没有导入资料。老师可以先根据学习目标展开教学。</p>
      ) : (
        <>
          <div className="row wrap">
            <select
              value={version}
              aria-label="课堂资料"
              onChange={(e) => {
                choose(e.target.value)
                change(1)
                results(undefined)
              }}
            >
              {c.materials.map((m) =>
                m.versions.map((v, i) => (
                  <option key={v} value={v}>
                    {m.name} · V{i + 1}
                  </option>
                )),
              )}
            </select>
            <a
              className="quiet"
              href={'#reader/' + c.id + '/' + version + '/' + from}
              target="_blank"
              rel="noopener noreferrer"
            >
              另页读原件 <ArrowRight />
            </a>
          </div>
          <div className="row mt12">
            <div className="searchinput">
              <input
                placeholder="查当前课程中的原文"
                value={q}
                onChange={(e) => {
                  find(e.target.value)
                  if (!e.target.value) results(undefined)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void search()
                }}
              />
            </div>
            <button className="secondary" onClick={search}>
              查找
            </button>
          </div>
          {error && <p className="warning">{error}</p>}
          <div className="lecture-references">
            {(hits || rows.slice(0, 6)).map((r) => (
              <article key={(r.version || version) + r.ord}>
                <div className="row wrap">
                  <small>
                    {r.name || material?.name} · {r.loc} · #{r.ord}
                  </small>
                  <button
                    className="textbtn"
                    onClick={() => {
                      select({
                        cite: '原文',
                        version: r.version || version,
                        name: r.name || material?.name || '',
                        loc: r.loc,
                        ord: r.ord,
                        start: r.start,
                      })
                      close()
                    }}
                  >
                    本轮优先使用
                  </button>
                </div>
                <Rich text={r.body} />
              </article>
            ))}
            {hits && !hits.length && <p>没有匹配的资料片段。</p>}
            {!hits && !rows.length && !error && <p>还没有解析好的正文，可另页查看原件。</p>}
          </div>
          {!hits && (
            <div className="row mt12">
              <button className="quiet" disabled={from === 1} onClick={() => change(Math.max(1, from - 6))}>
                上一组
              </button>
              <button className="quiet" disabled={rows.length <= 6} onClick={() => change(from + 6)}>
                下一组
              </button>
            </div>
          )}
        </>
      )}
    </Modal>
  )
}

type Dialog =
  | 'research'
  | 'teacher'
  | 'progress'
  | 'end'
  | 'menu'
  | 'threads'
  | 'sources'
  | 'flow'
  | 'authorize'
  | 'conflict'
  | 'receipt'
  | 'drafts'
  | 'conclusion'
type ActiveProps = {
  c: Course
  link: RoomLink
  view: LessonView
  reload: () => Promise<void>
  choices: Options
  openingJob?: string
  offline: boolean
}
function Active({ c, link, view, reload, choices, openingJob, offline }: ActiveProps) {
  const { lead, notice, refresh, data } = useLab()
  const { nodes, session } = view
  const teacher = selectedTeacher(nodes)!
  const state = sessionStatus(nodes)
  const permitted = view.authorized.includes(teacher.agent)
  const enabled = state === 'live' && permitted
  const drafts = useDrafts(c.id, c.branch, session, view.drafts)
  const [dialog, open] = useState<Dialog>(),
    [target, crop] = useState<PictureTarget>(),
    [reference, peek] = useState<Cite>(),
    [source, useSource] = useState<Cite>()
  const [configuration, set] = useState(settings(teacher))
  const [access, grant] = useState(view.access || noAccess())
  const [versions, setVersions] = useState<Draft[]>([])
  const [summary, describe] = useState(''),
    [resolved, resolve] = useState(false)
  const [side, show] = useState(
    () => nodes.find((n) => n.id === link.focus && n.thread !== mainThread)?.thread || '',
  )
  const [focus, locate] = useState(() => (link.focus ? { id: link.focus, nonce: Date.now() } : undefined))
  const [busy, working] = useState(false)
  const [posting, submit] = useState<string[]>([]),
    active = useRef(new Set<string>())
  const [automatic, auto] = useState(true),
    [lastJob, track] = useState(openingJob || ''),
    [fresh, reset] = useState(false)
  const [away, leave] = useState(false)
  const opening = useRef(false),
    closing = useRef(false)
  const anchor = nodes.find((n) => n.id === side && n.kind === 'branch')
  const from = nodes.find((n) => n.id === anchor?.parent)
  const main = nodes.filter((n) => n.thread === mainThread),
    last = main.at(-1)!
  const branches = nodes.filter((n) => n.kind === 'branch')
  const r = report(main)
  const stamp = nodes.findLast((n) => ['open', 'teacher', 'resume'].includes(n.kind))!.id
  const scope = { course: c.id, branch: c.branch, session }
  const close = () => open(undefined)
  const authorized = view.authorized.includes(configuration.agent)
  const running = (thread: string) =>
    posting.includes(thread) ||
    view.jobs.some((j) => j.thread === thread && ['submitting', 'running'].includes(j.status))
  const run = async (fn: () => Promise<unknown>) => {
    if (opening.current) return
    opening.current = true
    working(true)
    try {
      await fn()
    } catch (e) {
      notice((e as Error).message)
      void reload()
    } finally {
      working(false)
      opening.current = false
    }
  }
  const sync = async () => {
    void refresh()
    await reload()
  }
  const research = (thread: string, job: string) =>
    run(async () => {
      if (offline || running(thread) || !enabled) return
      track('')
      const latest = nodes.findLast((n) => n.thread === thread)
      if (!latest || latest.job !== job) {
        notice('对话已更新，请从最新的请求继续。')
        return
      }
      await api('classroom/action', {
        ...scope,
        op: 'send',
        thread,
        last: latest.id,
        teacher: stamp,
        researchJob: job,
        confirmTools: true,
        newThread: fresh,
      })
      await sync()
      if (fresh) reset(false)
    })
  async function change(op: string, fields: Item = {}) {
    const result = await api('classroom/action', { ...scope, op, last: last.id, ...fields })
    close()
    await sync()
    return result
  }
  function jump(thread: string, id?: string) {
    if (thread !== mainThread) show(thread)
    else show('')
    if (id) locate({ id, nonce: Date.now() })
  }
  function goto(n: LessonNode) {
    void run(async () => {
      await drafts.flush()
      close()
      if (n.session !== session) lead({ ...scope, session: n.session, focus: n.id })
      else jump(n.thread, n.id)
    })
  }
  function ask(anchor: Anchor, image?: string) {
    return run(async () => {
      const result = await api('classroom/action', { ...scope, op: 'branch', anchor, image })
      await sync()
      jump(result.thread)
    })
  }
  const savePicture = async (image: string, region: Region, branchNode?: string) => {
    if (!target) return
    if (target.node || branchNode) {
      const n = nodes.find((v) => v.id === (branchNode || target.node))!
      await ask({ node: n.id, quote: n.text.slice(0, 320) || '图片选区', region }, image)
    } else if (target.key) {
      const ids = [...pageList(drafts.get(target.key))]
      if (target.replace != null) {
        if (!ids[target.replace] || ids[target.replace] !== target.original)
          throw Error('原页已变化，请重新选择要替换的照片')
        ids[target.replace] = image
      } else {
        if (ids.length >= maxPages) throw Error('最多附 12 张图片，请先移除不需要的页面')
        ids.push(image)
      }
      drafts.change(target.key, photoFields(ids))
      try {
        await drafts.flush([target.key])
      } catch {
        notice('照片已附在本页，草稿尚未同步，请先保留页面并重试。')
      }
    }
  }
  const deliver = async (thread: string, keys: string[], text?: string, chain = false) => {
    if (active.current.has(thread) || closing.current || !enabled || offline) return
    if (chain && document.hidden) return
    active.current.add(thread)
    submit([...active.current])
    try {
      const values = await drafts.flush(!keys.length && !chain ? ['message:' + thread] : keys)
      const answers = keys[0]?.startsWith('answer:')
      const composed = values[0] || (!chain && text ? drafts.get('message:' + thread) : undefined)
      const submitted = answers
        ? {
            answers: values.map((d) => ({
              id: d.key.slice(7),
              text: d.text,
              ...photoFields(pageList(d)),
              version: d.version,
            })),
          }
        : { text: text ?? composed?.text, ...photoFields(pageList(composed)), version: composed?.version }
      if (chain && (document.hidden || closing.current)) return
      const resp = await api('classroom/action', {
        ...scope,
        op: 'send',
        thread,
        last: nodes.findLast((n) => n.thread === thread)?.id,
        teacher: stamp,
        automatic: chain,
        newThread: fresh && !chain,
        source: thread === mainThread ? source : undefined,
        ...submitted,
      })
      drafts.clear(!keys.length && !chain ? ['message:' + thread] : keys)
      if (thread === mainThread) {
        track(resp.id)
        useSource(undefined)
      }
      if (fresh && !chain) reset(false)
      await sync()
    } catch (e) {
      notice((e as Error).message)
      await sync()
    } finally {
      active.current.delete(thread)
      submit([...active.current])
    }
  }
  const canAdvance = !!(
    enabled &&
    automatic &&
    !offline &&
    !away &&
    !target &&
    !side &&
    !dialog &&
    last.job &&
    last.job === lastJob &&
    last.kind === 'lecture' &&
    last.advance &&
    !r.pending.length &&
    !drafts.get('message:main').text &&
    !drafts.get('message:main').image &&
    !running(mainThread)
  )
  useEffect(() => {
    if (!canAdvance) return
    const timer = window.setTimeout(() => {
      if (!document.hidden && !closing.current) void deliver(mainThread, [], undefined, true)
    }, 6000)
    return () => clearTimeout(timer)
  }, [canAdvance, last.id])
  useEffect(() => {
    const hide = () => {
      leave(document.hidden)
      if (document.hidden) track('')
    }
    document.addEventListener('visibilitychange', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])
  const exit = (toLobby = false) =>
    run(async () => {
      closing.current = true
      try {
        await drafts.flush()
        if (enabled) await change('pause')
        if (toLobby) lead({ course: c.id, branch: c.branch })
        else lead(null)
      } finally {
        closing.current = false
      }
    })
  const pause = () =>
    run(async () => {
      await drafts.flush()
      track('')
      await change('pause')
    })
  const resume = () => (permitted ? run(() => change('resume')) : open('authorize'))
  useEffect(() => {
    const back = (event: Event) => {
      if (event.defaultPrevented || document.querySelector('.dialog')) return
      event.preventDefault()
      if (anchor) show('')
      else if (!busy && !closing.current) void exit()
    }
    window.addEventListener('cml:back', back)
    return () => window.removeEventListener('cml:back', back)
  })
  function pickTeacher() {
    set(settings(teacher))
    grant(view.access || noAccess())
    open('teacher')
    void choices.reload()
  }
  const openSource = (r?: Cite) => {
    peek(r)
    open('sources')
  }
  const checkJob = (id: string) =>
    run(async () => {
      await api('teach/status', { id })
      await sync()
    })
  const history = (key: string, posted?: string) =>
    run(async () => {
      await drafts.flush([key])
      setVersions(await api<Draft[]>('classroom/drafts', { ...scope, key, posted }))
      open('drafts')
    })
  const sideBar = anchor ? (
    <div className="side-lesson-head">
      <div className="row">
        <b className="inline">
          <GitBranch />
          旁支追问
        </b>
        <div className="inline">
          <button className="quiet" onClick={() => open('threads')}>
            全部 {branches.length}
          </button>
          <button className="icon" onClick={() => show('')} aria-label="收起追问">
            <X />
          </button>
        </div>
      </div>
      <div className="row wrap">
        {from && (
          <button className="textbtn" onClick={() => jump(from.thread, from.id)}>
            <ChevronLeft />
            {from.thread === mainThread ? '定位到主课原文' : '回到上一层追问'}
          </button>
        )}
        {enabled && nodes.some((n) => n.thread === side && n.kind === 'lecture') && (
          <button
            className="textbtn"
            onClick={() => {
              const last = nodes.findLast((n) => n.thread === side && n.kind === 'conclusion')
              describe((last?.text || '').replace(/^本人确认已解决：|^本人标记待复习：/, '').slice(0, 600))
              resolve(last?.status === 'resolved')
              open('conclusion')
            }}
          >
            核对结论
          </button>
        )}
      </div>
    </div>
  ) : null
  const props = (thread: string): StreamProps => ({
    today: data.today,
    sending: posting.includes(thread),
    pausedForAside: thread === mainThread && !!anchor,
    course: c,
    view,
    teacher,
    thread,
    drafts,
    enabled,
    busy: running(thread) || busy || offline,
    ask,
    picture: crop,
    choose: jump,
    post: (keys, text) => void deliver(thread, keys, text),
    research: (job) => void research(thread, job),
    focus,
    peek: openSource,
    checkJob,
    source,
    history,
    clearSource: () => useSource(undefined),
  })
  const status =
    state === 'ended'
      ? '已结束'
      : state === 'paused'
        ? '已暂停'
        : !permitted
          ? '需授权'
          : r.pending.length
            ? '等待作答或批改'
            : '学习中'
  return (
    <div className="live-class">
      <header className="lecture-top">
        <div className="class-course">
          <button aria-label="返回训练台" className="icon" onClick={() => exit()} disabled={busy}>
            <ArrowLeft />
          </button>
          <div className="lesson-context">
            <b>{c.title}</b>
            <small>AI 主讲 · {status}</small>
          </div>
        </div>
        <button
          className="teacher-pill"
          onClick={pickTeacher}
          disabled={!enabled}
          title="更换主讲、模型与思考强度"
          aria-label="调整主讲配置"
        >
          <Sparkles />
          <span>{teacherTag(teacher)}</span>
          <ChevronDown />
        </button>
        <div className="lecture-nav">
          {enabled && (
            <button
              className="quiet research-toggle"
              aria-label="资料权限与工作区"
              title="资料权限与工作区"
              onClick={() => {
                grant(view.access || noAccess())
                open('research')
              }}
            >
              <BookOpen />
              <span>{view.access && hasAccess(view.access) ? '权限已开' : '资料权限'}</span>
            </button>
          )}
          <button className="quiet" aria-label="课程资料" title="课程资料" onClick={() => openSource()}>
            <FileText />
            <span>资料</span>
          </button>
          <button className="quiet" aria-label="课程流程图" title="课程流程图" onClick={() => open('flow')}>
            <Workflow />
            <span>流程图</span>
          </button>
          {enabled ? (
            <button className="quiet" onClick={pause} disabled={busy} aria-label="暂停课堂" title="暂停课堂">
              <Pause />
              <span>暂停</span>
            </button>
          ) : null}
          <button aria-label="课堂菜单" className="icon" onClick={() => open('menu')}>
            <Ellipsis />
          </button>
        </div>
      </header>
      <div className="class-progress">
        <button className="lesson-pace" onClick={() => open('progress')} aria-label="查看课堂进度">
          <span>课程计划 {progress(c.tasks)}%</span>
          <i>
            <i style={{ width: progress(c.tasks) + '%' }} />
          </i>
          <span>
            作答 {r.submitted}/{r.book.length}
          </span>
          {r.total > 0 && (
            <span>
              得分 {r.earned}/{r.total}
            </span>
          )}
          <ChevronRight />
        </button>
        <div className="inline">
          <button className="branch-switch" onClick={() => open('threads')}>
            <MessageCircleQuestion />
            追问 {branches.length}
          </button>
          <span className="draft-status">
            {offline ? (
              '暂时离线'
            ) : drafts.failure ? (
              '草稿未存'
            ) : drafts.dirty ? (
              '正在保存…'
            ) : (
              <>
                <CloudCheck />
                已保存
              </>
            )}
          </span>
        </div>
      </div>
      {offline && (
        <div className="class-alert">主机未连接。当前输入留在页面，请保持页面打开并在恢复后保存。</div>
      )}
      {drafts.failure && (
        <button className="class-alert" onClick={() => open('conflict')}>
          {drafts.failure.error} · 处理草稿
        </button>
      )}
      {canAdvance && (
        <div className="class-countdown">
          <span>稍后继续讲解 · 最多再推进 {last.advance} 轮</span>
          <button className="textbtn" onClick={() => auto(false)}>
            停止自动推进
          </button>
        </div>
      )}
      {fresh && (
        <button className="class-alert" onClick={() => reset(false)}>
          下一轮新建原生会话，继续使用课堂记录 · 取消
        </button>
      )}
      <div className={'lesson-panes ' + (anchor ? 'with-side' : '')}>
        <LessonStream {...props(mainThread)} />
        {anchor && <LessonStream key={anchor.id} {...props(anchor.id)} header={sideBar} />}
      </div>
      {!enabled && (
        <div className="class-paused">
          <span>
            {state === 'ended'
              ? '本节已结束，所有课堂内容可回看。'
              : permitted
                ? '课堂已暂停，不会派发新任务。'
                : '从存档继续前，请确认本路线的教学授权。'}
          </span>
          <button
            className="primary"
            onClick={() => (state === 'ended' ? exit(true) : resume())}
            disabled={busy}
          >
            <Play />
            {state === 'ended' ? '新开课堂' : '继续课堂'}
          </button>
        </div>
      )}
      {target && (
        <Picture
          target={target}
          {...scope}
          close={() => crop(undefined)}
          vision={teacher.vision || ['dsh', 'antigravity'].includes(teacher.agent)}
          save={savePicture}
        />
      )}
      {dialog === 'research' && (
        <Modal title="资料权限与工作区" close={close} size="wide">
          <div className="fields">
            <AccessPicker course={c} value={access} apply={grant} />
            <div className="research-location">
              <b>主课存档位置</b>
              <code>{view.workspace}</code>
              <small>
                每轮一个目录：INDEX.json 记录结构，sources.json 记录出处，outputs/
                放生成文件。旁支使用自己的线程编号。SQLite 是正式存档，文件可在原消息下载。
              </small>
            </div>
            <p>更改访问范围后，下一轮不沿用原生会话。已交给老师的内容不能撤回。</p>
            <button
              className="primary"
              disabled={busy || view.jobs.some((j) => ['running', 'submitting'].includes(j.status))}
              onClick={() => run(() => change('access', { access, confirm: true }))}
            >
              <Check />
              保存本节权限
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'teacher' && (
        <Modal title="调整主讲配置" close={close} size="wide">
          <div className="fields">
            <TeacherPicker
              options={choices.options}
              value={configuration}
              set={(v) => {
                if (v.agent !== configuration.agent)
                  grant(v.agent === teacher.agent ? view.access || noAccess() : noAccess())
                set(v)
              }}
            />
            <AccessPicker course={c} value={access} apply={grant} />
            <p>下一轮生效，所有追问跟随主讲。不会改变已发送任务或历史记录。</p>
            {!authorized && (
              <Consent
                course={c}
                teacher={choices.options.find((p) => p.id === configuration.agent)?.label || ''}
              />
            )}
            <button
              className="primary"
              disabled={busy || !canSelect(choices.options, configuration)}
              onClick={() => run(() => change('teacher', { ...configuration, access, confirm: true }))}
            >
              <Check />
              {authorized ? '应用到下一轮' : '授权并切换'}
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'authorize' && (
        <Modal title="确认从这里续课" close={close}>
          <div className="fields">
            <Consent course={c} teacher={teacherTag(teacher)} />
            <p>只继承所选存档及以前的内容。不会调用其他学习路线的原生会话。</p>
            <button
              className="primary"
              disabled={busy}
              onClick={() => run(() => change('resume', { confirm: true }))}
            >
              授权并继续
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'progress' && (
        <Modal title="进度与能力" close={close}>
          <Scorecard nodes={main} prior={view.previousAbilities} />
        </Modal>
      )}
      {dialog === 'flow' && (
        <Modal title="课程流程图" close={close} size="flow-dialog">
          <FlowBoard course={c} locate={goto} />
        </Modal>
      )}
      {dialog === 'end' && (
        <Modal title="结束本节课堂？" close={close}>
          <p>讲解、题目、作答、批改与追问都会留下。下课后这节课只供回看；想稍后继续，请选择暂停。</p>
          <div className="dialog-buttons">
            <button className="quiet" onClick={close}>
              取消
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await drafts.flush()
                  await change('end')
                })
              }
            >
              确认下课
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'menu' && (
        <Modal title="本节课堂" close={close}>
          <section className="lesson-menu">
            <button onClick={() => exit(true)}>
              <History />
              切换课堂或新开一节
            </button>
            <button onClick={() => open('progress')}>
              <GraduationCap />
              进度、得分与薄弱点
            </button>
            <button onClick={() => open('flow')}>
              <Workflow />
              查看课程流程图
            </button>
            <button onClick={() => open('receipt')}>
              <FileText />
              教学回执与调用记录
            </button>
            {enabled && (
              <>
                <button onClick={pickTeacher}>
                  <Settings2 />
                  主讲老师与模型
                </button>
                <button
                  onClick={() => {
                    grant(view.access || noAccess())
                    open('research')
                  }}
                >
                  <BookOpen />
                  资料权限与工作区
                </button>
                <button
                  onClick={() => {
                    reset(!fresh)
                    close()
                  }}
                >
                  <RotateCcw />
                  {fresh ? '取消新开会话' : '下一轮新开原生会话'}
                </button>
                <label className="checkbox">
                  <input
                    type="checkbox"
                    checked={automatic}
                    onChange={(e) => {
                      auto(e.target.checked)
                      if (!e.target.checked) track('')
                    }}
                  />
                  自动推进讲解，遇题即停（最多两轮）
                </label>
                <button onClick={pause}>
                  <Pause />
                  暂停课堂
                </button>
              </>
            )}
            {state !== 'ended' && (
              <button className="red" onClick={() => open('end')}>
                <Square />
                结束本节
              </button>
            )}
          </section>
        </Modal>
      )}
      {dialog === 'threads' && (
        <Modal title={'旁支追问 · ' + branches.length} close={close}>
          <div className="branch-menu">
            {!branches.length && (
              <p>选中讲解中的一句话，或点击某条消息下的「框选截图」，即可在旁边另开一段追问。</p>
            )}
            {branches.map((b) => {
              const trail = nodes.filter((n) => n.thread === b.id),
                summary = trail.findLast((n) => n.kind === 'conclusion')
              return (
                <button
                  key={b.id}
                  onClick={() => {
                    jump(b.id)
                    close()
                  }}
                >
                  <GitBranch />
                  <div>
                    <b>{b.text || '截图'}</b>
                    <small>
                      {when(b.at)} · {trail.filter((n) => n.kind === 'prompt').length} 次提问 ·{' '}
                      {summary?.status === 'resolved' ? '已解决' : '待验证'}
                    </small>
                    {summary && <p>{summary.text}</p>}
                  </div>
                  <ChevronRight />
                </button>
              )
            })}
          </div>
        </Modal>
      )}
      {dialog === 'receipt' && (
        <Modal title="教学回执" close={close}>
          <div className="branch-menu">
            {view.jobs.map((j) => {
              const origin = nodes.find((n) => n.job === j.id)
              return (
                <div key={j.id} className="receipt">
                  <b>
                    {j.thread === mainThread ? '主课' : '追问'} · {teacherTag(origin?.teacher)}
                  </b>
                  <p>
                    {when(j.started)} · {j.detail}
                  </p>
                  <small>
                    平台轮次 {j.id}
                    <br />
                    桥接任务 {j.jobId || '—'}
                    <br />
                    原生会话 {j.native || '—'}
                  </small>
                  {j.jobId && j.status === 'review' && (
                    <button className="quiet" onClick={() => checkJob(j.id)}>
                      核对原任务
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </Modal>
      )}
      {dialog === 'sources' && <Documents c={c} source={reference} close={close} select={useSource} />}
      {dialog === 'conclusion' && (
        <Modal title="只把结论带回主课" close={close}>
          <div className="fields">
            <label>
              卡点、解决办法或下次要练的内容
              <textarea rows={4} value={summary} onChange={(e) => describe(e.target.value)} maxLength={600} />
            </label>
            <label className="checkbox">
              <input type="checkbox" checked={resolved} onChange={(e) => resolve(e.target.checked)} />
              这个问题我已经理解
            </label>
            <p>只更新本课的过程记忆，不复制追问对话，不更改题目得分。</p>
            <button
              className="primary"
              disabled={!summary.trim() || busy || running(side)}
              onClick={() =>
                run(() =>
                  change('conclusion', {
                    thread: side,
                    last: nodes.findLast((n) => n.thread === side)?.id,
                    resolved,
                    summary,
                  }),
                )
              }
            >
              确认结论
            </button>
          </div>
        </Modal>
      )}
      {dialog === 'drafts' && (
        <Modal title="作答草稿 · 最近 30 版" close={close}>
          <p>只有提交的答案会发送给老师。使用旧稿会另存一版，不会替换已提交的作答。</p>
          <div className="lecture-references">
            {versions.map((v) => (
              <article key={v.version}>
                <div className="row">
                  <small>{when(v.at || '')}</small>
                  {enabled && (
                    <button
                      className="quiet"
                      onClick={() =>
                        run(async () => {
                          drafts.change(v.key, { text: v.text, ...photoFields(pageList(v)) })
                          await drafts.flush([v.key])
                          close()
                          jump(mainThread, v.key.slice(7))
                        })
                      }
                    >
                      使用这版
                    </button>
                  )}
                </div>
                <Rich text={v.text || '（未填写文字）'} />
                <PageGallery course={c} session={session} ids={pageList(v)} caption="草稿图片" />
              </article>
            ))}
            {!versions.length && <p>尚无保存的草稿。</p>}
          </div>
        </Modal>
      )}
      {dialog === 'conflict' && drafts.failure && (
        <Modal title="这份草稿还没同步" close={close}>
          <p>{drafts.failure.error}</p>
          <textarea readOnly value={drafts.failure.text} rows={5} />
          <div className="dialog-buttons">
            <button
              className="quiet"
              onClick={() =>
                run(async () => {
                  await drafts.flush()
                  close()
                })
              }
            >
              重试保存
            </button>
            <button
              className="secondary"
              onClick={() => {
                drafts.discardConflict()
                close()
              }}
            >
              放弃本机输入，使用主库版本
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
export default function Classroom({ link }: { link: RoomLink }) {
  const { data, lead, notice } = useLab(),
    c = data.courses.find((v) => v.id === link.course && v.branch === link.branch)
  const [view, set] = useState<LessonView>(),
    [error, fail] = useState(''),
    [job, track] = useState(''),
    [offline, connection] = useState(false)
  const choices = useChoices()
  const seq = useRef(0)
  const prior = useRef<LessonView | undefined>(undefined)
  const reload = useCallback(async () => {
    const id = ++seq.current
    try {
      const old = prior.current
      const since =
        link.session && old?.session === link.session && old.branch === link.branch ? old.head : undefined
      const response = await api<LessonView & { unchanged?: boolean }>('classroom/view', {
        course: link.course,
        branch: link.branch,
        session: link.session || '',
        since,
      })
      if (id === seq.current) {
        const fresh = response.unchanged && old ? { ...old, ...response } : response
        prior.current = fresh
        set(fresh)
        fail('')
        connection(false)
      }
    } catch (e) {
      if (id === seq.current) {
        fail((e as Error).message)
        connection(true)
      }
    }
  }, [link.course, link.branch, link.session])
  useEffect(() => {
    if (c) void reload()
    return () => {
      seq.current++
    }
  }, [data.revision, c?.head, reload])
  useEffect(() => {
    const was = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const test = () => {
      if (!document.hidden) void reload()
    }
    const lost = () => connection(true)
    window.addEventListener('online', test)
    window.addEventListener('offline', lost)
    document.addEventListener('visibilitychange', test)
    return () => {
      document.body.style.overflow = was
      window.removeEventListener('online', test)
      window.removeEventListener('offline', lost)
      document.removeEventListener('visibilitychange', test)
    }
  }, [reload])
  useEffect(() => {
    if (view && error) notice(error)
  }, [error])
  function started(session: string, id?: string) {
    track(id || '')
    lead({ ...link, session, focus: undefined })
  }
  const valid = view && view.session === (link.session || '') && view.branch === link.branch
  return (
    <main className="classroom" aria-label="AI 主讲" role="main">
      {!c || !valid ? (
        <div className="launch">
          {!c ? (
            <p>课程或学习路线已切换，请重新进入。</p>
          ) : error ? (
            <>
              <p>{error}</p>
              <button className="secondary" onClick={reload}>
                重试
              </button>
            </>
          ) : (
            <p>
              <Loader2 className="spin" /> 正在读取课堂存档…
            </p>
          )}
          <button className="quiet" onClick={() => lead(null)}>
            返回训练台
          </button>
        </div>
      ) : link.session ? (
        <Active
          key={link.session}
          c={c}
          view={view}
          reload={reload}
          link={link}
          choices={choices}
          openingJob={job}
          offline={offline}
        />
      ) : (
        <Intro c={c} view={view} link={link} choices={choices} started={started} />
      )}
    </main>
  )
}
