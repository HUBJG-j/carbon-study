import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronRight,
  Download,
  GitBranch,
  GraduationCap,
  MessagesSquare,
  Minus,
  Plus,
  Search,
  Workflow,
} from 'lucide-react'
import type { Course } from '../shared.ts'
import {
  kindTitles,
  pageList,
  mainThread,
  modeTitles,
  teacherTag,
  type Graph,
  type LessonNode,
} from '../lesson.ts'
import { api, Heading, Modal, NoCourse, SelectCourse, useLab, when } from './ui.tsx'
import Rich from './Markdown.tsx'
import { ResourcePanel } from './Research.tsx'
import './flow.css'

import { PageGallery } from './PhotoPages.tsx'
const statuses: Record<string, string> = {
  live: '进行中',
  ended: '已结束',
  paused: '已暂停',
  history: '历史记录',
}
const preview = (text: string) =>
  text
    .replace(/^#{1,6}\s+/gm, '')
    .replaceAll('**', '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 190)
function match(n: LessonNode, q: string) {
  return [
    n.id,
    n.text,
    n.anchor?.quote,
    n.exercise?.no,
    n.exercise?.concepts.join(' '),
    n.exercise?.choices.join(' '),
    n.grade?.cause,
    n.grade?.expected,
    n.next,
    n.note,
    n.ocr,
    n.anchor?.formula,
    teacherTag(n.teacher),
    ...(n.workspace?.files.map((f) => f.name) || []),
    ...(n.workspace?.sources.map((s) => s.label) || []),
    ...(n.training?.map((t) => t.reason) || []),
    ...(n.refs?.map((v) => v.name) || []),
  ]
    .join(' ')
    .toLowerCase()
    .includes(q)
}
function Lane({
  list,
  query,
  select,
  depth = 0,
  thread = mainThread,
}: {
  list: LessonNode[]
  query: string
  select: (n: LessonNode) => void
  depth?: number
  thread?: string
}) {
  const nodes = list.filter((n) => n.thread === thread)
  const [collapsed, toggle] = useState(depth >= 2 && !query)
  return (
    <div className={'flow-lane ' + (depth ? 'is-fork' : '')}>
      {depth > 0 && (
        <button
          className="fork-toggle"
          aria-expanded={!collapsed || !!query}
          onClick={() => toggle(!collapsed)}
        >
          <GitBranch />
          追问 · {nodes.length} 个节点 <ChevronRight />
        </button>
      )}
      {(!collapsed || query) &&
        nodes.map((n, i) => {
          const branches = list.filter((v) => v.kind === 'branch' && v.parent === n.id)
          const Icon =
            n.kind === 'grade'
              ? Check
              : n.kind === 'lecture'
                ? GraduationCap
                : n.kind === 'branch'
                  ? GitBranch
                  : n.kind === 'study'
                    ? BookOpen
                    : MessagesSquare
          return (
            <div className="flow-joint" key={n.id}>
              <div className="flow-thread">
                {i > 0 && (
                  <i className="flow-edge">
                    <ArrowDown />
                  </i>
                )}
                <button
                  onClick={() => select(n)}
                  data-node-id={n.id}
                  className={'flow-node kind-' + n.kind + (query && match(n, query) ? ' flow-hit' : '')}
                >
                  <span className="flow-tag">
                    <Icon />
                    {kindTitles[n.kind]} {n.exercise?.no || ''}
                    {n.attempt ? ' · 第 ' + n.attempt + ' 次' : ''}
                    {n.grade ? ' · ' + n.grade.score + '/' + n.grade.max + ' 分' : ''}
                    <time>{when(n.at).split(' ').at(-1)}</time>
                  </span>
                  <span className="flow-text">{preview(n.text) || '图片作答'}</span>
                  {n.image && <small>附图 {pageList(n).length} 页</small>}
                  {!!n.workspace?.files.length && (
                    <small>已存文件 · {n.workspace.files.map((f) => f.name).join('，')}</small>
                  )}
                  {!!n.workspace?.sources.length && (
                    <small>课外来源 · {n.workspace.sources.filter((s) => !s.error).length} 份可核对</small>
                  )}
                  {!!n.returned?.length && <small>承接 {n.returned.length} 条追问结论</small>}
                  {n.next && <small>下一步 · {n.next}</small>}
                </button>
              </div>
              {!!branches.length && (
                <div className="fork-column">
                  {branches.map((b) =>
                    depth < 16 ? (
                      <Lane
                        key={b.id}
                        list={list}
                        select={select}
                        depth={depth + 1}
                        query={query}
                        thread={b.thread}
                      />
                    ) : (
                      <button key={b.id} className="secondary" onClick={() => select(b)}>
                        查看更深层追问
                      </button>
                    ),
                  )}
                </div>
              )}
            </div>
          )
        })}
    </div>
  )
}
export function FlowBoard({ course: c, locate }: { course: Course; locate?: (node: LessonNode) => void }) {
  const { go, lead } = useLab()
  const [data, set] = useState<Graph>(),
    [error, fail] = useState(''),
    [retry, again] = useState(0)
  const [search, find] = useState(''),
    [opened, expand] = useState<string[]>([]),
    [zoom, scale] = useState(100)
  const [mode, filter] = useState('all'),
    [detail, show] = useState<LessonNode>()
  const base = 'flow/' + c.id + '?branch=' + encodeURIComponent(c.branch)
  useEffect(() => {
    let active = true
    fail('')
    api<Graph>(base)
      .then((v) => {
        if (active && v.branch === c.branch) set(v)
      })
      .catch((e) => {
        if (active) fail(e.message)
      })
    return () => {
      active = false
    }
  }, [c.head, c.branch, retry])
  const groups = useMemo(() => {
    const result = new Map<string, LessonNode[]>()
    for (const n of data?.nodes || []) {
      if (!result.has(n.session)) result.set(n.session, [])
      result.get(n.session)!.push(n)
    }
    return result
  }, [data])
  const q = search.trim().toLowerCase()
  const list =
    data?.sessions.filter(
      (s) =>
        (mode === 'all' || s.mode === mode) &&
        (!q ||
          [s.title, s.goal, s.result].join(' ').toLowerCase().includes(q) ||
          groups.get(s.id)?.some((n) => match(n, q))),
    ) || []
  function select(n: LessonNode) {
    if (n.mode === 'lead') {
      if (locate) locate(n)
      else lead({ course: c.id, branch: c.branch, session: n.session, focus: n.id })
    } else show(n)
  }
  if (error)
    return (
      <div className="warning">
        {error}{' '}
        <button className="quiet" onClick={() => again(retry + 1)}>
          重试
        </button>
      </div>
    )
  if (!data || data.branch !== c.branch) return <p>正在连接本课的学习记录…</p>
  return (
    <section className="flow-board">
      <div className="flow-tools">
        <div className="searchinput">
          <Search />
          <input
            value={search}
            onChange={(e) => find(e.target.value)}
            placeholder="查题号、错因或课堂原话"
            aria-label="搜索流程图"
          />
        </div>
        <select value={mode} onChange={(e) => filter(e.target.value)} aria-label="按学习方式筛选">
          <option value="all">全部方式</option>
          {Object.entries(modeTitles).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <div className="flow-zoom">
          <button
            className="icon"
            onClick={() => scale(Math.max(55, zoom - 15))}
            aria-label="缩小"
            disabled={zoom <= 55}
          >
            <Minus />
          </button>
          <button onClick={() => scale(100)} aria-label="还原比例">
            {zoom}%
          </button>
          <button
            className="icon"
            onClick={() => scale(Math.min(145, zoom + 15))}
            aria-label="放大"
            disabled={zoom >= 145}
          >
            <Plus />
          </button>
        </div>
        <a className="quiet" download="CML-flow.json" href={'/api/' + base + '&download=1'}>
          <Download />
          流程 JSON
        </a>
      </div>
      <div className="flow-meta">
        <span>
          {list.length} 场学习 · {data.nodes.length} 个节点
        </span>
        <button className="textbtn" onClick={() => expand(opened.length ? [] : list.map((s) => s.id))}>
          {opened.length ? '全部收起' : '全部展开'}
        </button>
      </div>
      {!list.length && (
        <div className="flow-empty">
          <Workflow />
          <h3>{data.nodes.length ? '没有匹配的记录' : '还没有学习记录'}</h3>
          <p>记录一次自学、向助手提问，或进入主讲课堂，都会在这里留下轨迹。</p>
        </div>
      )}
      {list.map((s) => {
        const open = opened.includes(s.id) || !!q,
          Icon = s.mode === 'lead' ? GraduationCap : s.mode === 'self' ? BookOpen : MessagesSquare
        return (
          <article className={'flow-session mode-' + s.mode} key={s.id}>
            <button
              className="flow-summary"
              aria-expanded={open}
              onClick={() => {
                if (q) find('')
                expand(open ? opened.filter((k) => k !== s.id) : [...opened, s.id])
              }}
            >
              <span className="flow-badge">
                <Icon />
              </span>
              <div>
                <div className="inline wrap">
                  <b>{modeTitles[s.mode]}</b>
                  <small>
                    {when(s.at)} · {statuses[s.status]}
                  </small>
                </div>
                <strong>{preview(s.goal || s.title)}</strong>
                {s.result && s.result !== s.goal && <small>进展 · {preview(s.result)}</small>}
                <div className="flow-bottom">
                  {[s.title, s.progress, s.count + ' 个节点', s.branches ? s.branches + ' 条追问' : '']
                    .filter(Boolean)
                    .join('　·　')}
                </div>
              </div>
              <ChevronRight />
            </button>
            {open && (
              <div className="flow-grid" tabIndex={0}>
                <div className="flow-zoomspace" style={{ zoom: zoom / 100 }}>
                  <Lane list={groups.get(s.id) || []} query={q} select={select} />
                </div>
              </div>
            )}
          </article>
        )
      })}
      {!!list.length && (
        <small>
          场次按最近学习时间排列。历史记录只按已有的引用连接；相邻时间不代表因果关系。点击节点查看原文。
        </small>
      )}
      {detail && (
        <Modal
          title={kindTitles[detail.kind] + ' · ' + when(detail.at)}
          close={() => show(undefined)}
          size="wide"
        >
          <Rich text={detail.text} />
          {detail.image && (
            <PageGallery
              course={c}
              session={detail.mode === 'assist' ? 'assist' : detail.session}
              ids={pageList(detail)}
            />
          )}
          {detail.workspace && <ResourcePanel course={c} record={detail.workspace} />}
          {detail.minutes != null && (
            <p className="mt">
              实际 {detail.minutes} 分钟 · 计划完成量 {detail.credit} 分钟
            </p>
          )}
          {detail.refs?.map((r) => (
            <button
              className="quiet"
              key={r.version + r.ord}
              onClick={() => go('reader', c.id, r.version, String(r.ord), detail.task)}
            >
              {r.name} · {r.loc}
              <ArrowUpRight />
            </button>
          ))}
          <small className="flow-code">{detail.id}</small>
        </Modal>
      )}
    </section>
  )
}
export default function FlowPage() {
  const { go, course: c } = useLab()
  if (!c) return <NoCourse />
  return (
    <>
      <Heading
        title="课程流程图"
        subtitle={c.title + ' · ' + c.branches.find((b) => b.id === c.branch)?.label}
        back={() => go('archive', c.id)}
      >
        <SelectCourse id={c.id} onChange={(id) => go('flow', id)} />
      </Heading>
      <FlowBoard course={c} key={c.id + c.branch} />
    </>
  )
}
