import { Lab, check, hash, now, uid, type Row } from './core.ts'
import {
  mainThread,
  report,
  sessionStatus,
  type Graph,
  type LessonNode,
  type Session,
  type Edge,
} from '../lesson.ts'
import type { Course } from '../shared.ts'
export const taskBasis = (c: Course) =>
  hash(JSON.stringify([c.tasks, c.slots, c.exam, c.materials.map((m) => m.versions)]))

// Immutable tails are safe lookup keys. Keep a bounded cache so autosaving one answer
// does not repeatedly decompress a course's entire timeline on a slow phone.
const cached = new WeakMap<Lab, Map<string, { nodes: LessonNode[]; bytes: number }>>()
export function events(d: Lab, c: Course): LessonNode[] {
  if (!c.lessonTail) return []
  let pool = cached.get(d)
  if (!pool) {
    pool = new Map()
    cached.set(d, pool)
  }
  const key = c.id + ':' + c.lessonTail
  const prior = pool.get(key)
  if (prior) return prior.nodes
  const list = d.all(
    'WITH RECURSIVE trail(id,prev,body,i) AS (' +
      'SELECT id,prev,body,0 FROM lesson_events WHERE id=? AND course=? UNION ALL ' +
      'SELECT e.id,e.prev,e.body,t.i+1 FROM trail t JOIN lesson_events e ON e.id=t.prev WHERE e.course=?' +
      ') SELECT body FROM trail ORDER BY i DESC',
    c.lessonTail,
    c.id,
    c.id,
  )
  const nodes = list.map((row) => JSON.parse(row.body) as LessonNode)
  const bytes = list.reduce((n, row) => n + row.body.length * 2, 0)
  if (bytes < 12000000) {
    if (pool.size >= 8 || [...pool.values()].reduce((s, v) => s + v.bytes, bytes) > 24000000) pool.clear()
    pool.set(key, { nodes, bytes })
  }
  return nodes
}
type New = Pick<LessonNode, 'session' | 'kind' | 'text'> & Partial<LessonNode>
export function append(d: Lab, c: Course, n: New): LessonNode {
  const value: LessonNode = { id: uid(), at: now(), task: '', thread: mainThread, mode: 'lead', ...n }
  d.run(
    'INSERT INTO lesson_events VALUES(?,?,?,?)',
    value.id,
    c.id,
    c.lessonTail || null,
    JSON.stringify(value),
  )
  c.lessonTail = value.id
  return value
}
export function sessions(c: Course, nodes: LessonNode[]): Session[] {
  const groups = new Map<string, LessonNode[]>()
  for (const n of nodes) {
    if (!groups.has(n.session)) groups.set(n.session, [])
    groups.get(n.session)!.push(n)
  }
  return [...groups.values()]
    .map((group) => {
      const first = group[0],
        last = group.at(-1)!,
        main = group.filter((n) => n.thread === mainThread)
      const task = c.tasks.find((t) => t.id === first.task)
      const r = report(main)
      const summary = main.findLast(
        (n) => n.kind === 'lecture' || n.kind === 'grade' || n.kind === 'study' || n.kind === 'note',
      )
      return {
        id: first.session,
        mode: first.mode,
        title: task?.title || c.title,
        goal: first.text.slice(0, 200),
        at: first.at,
        last: last.at,
        task: first.task,
        count: group.length,
        branches: group.filter((n) => n.kind === 'branch').length,
        status: first.history ? 'history' : sessionStatus(group),
        progress: r.book.length
          ? '作答 ' +
            r.submitted +
            '/' +
            r.book.length +
            ' · 已批 ' +
            r.graded +
            (r.total ? ' · ' + r.earned + '/' + r.total + ' 分' : '')
          : first.kind === 'study'
            ? (first.minutes || 0) + ' 分钟'
            : '',
        result: (main.findLast((n) => n.next)?.next || summary?.text || '').slice(0, 180),
      }
    })
    .sort((a, b) => b.last.localeCompare(a.last))
}
function previousLearning(d: Lab, c: Course) {
  const nodes: LessonNode[] = []
  const base = { thread: mainThread, history: true }
  for (const l of c.logs) {
    if (l.lesson) continue
    const id = 'log:' + l.id
    nodes.push({
      ...base,
      id,
      session: id,
      kind: 'study',
      mode: 'self',
      at: l.at,
      task: l.task,
      text: l.detail || '记录学习进度',
      minutes: l.minutes,
      credit: l.credit,
    })
  }
  for (const b of c.bookmarks || []) {
    const id = 'bookmark:' + b.id
    nodes.push({
      ...base,
      id,
      session: id,
      kind: 'bookmark',
      mode: 'self',
      at: b.at,
      task: b.task,
      text: b.label,
      refs: [
        {
          cite: '原文',
          version: b.version,
          name: c.materials.find((m) => m.versions.includes(b.version))?.name || '原资料',
          loc: '第 ' + b.page + ' 页 · ' + b.second + ' 秒',
          ord: b.ord,
          start: b.second,
        },
      ],
    })
  }
  const linked = new Map(nodes.map((n) => [n.id, n]))
  for (const m of d.memories(c)) {
    if (m.source.some((s) => s.startsWith('lesson:'))) continue
    const id = 'memory:' + m.id
    const parent = m.source.map((s) => linked.get(s) || linked.get('memory:' + s)).find(Boolean)
    const chat = m.layer === '原始' && (!!m.agent || m.role === 'assistant')
    const resource =
      chat && m.role === 'assistant'
        ? d.kv<(import('../ai-access.ts').WorkspaceRecord & { request?: unknown }) | null>(
            'assist-resources:' + m.id,
            null,
          )
        : null
    if (resource) delete resource.request
    const node: LessonNode = {
      ...base,
      id,
      session: parent?.session || id,
      parent: parent?.id,
      kind: chat ? (m.role === 'user' ? 'prompt' : 'lecture') : 'note',
      mode: parent?.mode || (chat || m.agent ? 'assist' : 'self'),
      text: m.text,
      task: m.task,
      at: m.at,
      memory: m.id,
      ...(m.images?.length ? { images: m.images, image: m.images[0], imageMode: 'original' as const } : {}),
      workspace: resource || undefined,
      sources: m.source,
      status: m.confirmed ? 'confirmed' : 'inferred',
      refs: d.kv('citations:' + m.id, []),
      teacher: m.agent ? { agent: m.agent, label: m.agent, model: '', effort: '', vision: false } : undefined,
    }
    linked.set(id, node)
    nodes.push(node)
  }
  return nodes
}
export function graph(d: Lab, c: Course): Graph {
  const nodes = [...previousLearning(d, c), ...events(d, c)].sort((a, b) => a.at.localeCompare(b.at))
  const ids = new Set(nodes.map((n) => n.id)),
    edges: Edge[] = []
  const order = new Map<string, string>()
  let priorRoot = ''
  const roots = new Set<string>()
  for (const n of nodes) {
    const lane = n.session + ':' + n.thread
    const prev = order.get(lane)
    if (!roots.has(n.session)) {
      if (priorRoot) edges.push({ from: priorRoot, to: n.id, type: 'chronology' })
      roots.add(n.session)
      priorRoot = n.id
    }
    if (n.parent && ids.has(n.parent))
      edges.push({
        from: n.parent,
        to: n.id,
        type:
          n.kind === 'branch'
            ? 'fork'
            : n.kind === 'grade'
              ? 'assess'
              : n.kind === 'answer'
                ? 'attempt'
                : n.kind === 'conclusion' || n.kind === 'note'
                  ? 'evidence'
                  : 'reply',
      })
    for (const from of n.returned || []) if (ids.has(from)) edges.push({ from, to: n.id, type: 'return' })
    if (prev && prev !== n.parent && !n.history) edges.push({ from: prev, to: n.id, type: 'next' })
    order.set(lane, n.id)
  }
  return {
    schema: 'cml.flow/1',
    course: c.id,
    branch: c.branch,
    head: c.head,
    nodes,
    sessions: sessions(c, nodes),
    edges,
  }
}
export function readFlow(d: Lab, c: Course, a: Row) {
  const flow = graph(d, c)
  const chosen = flow.nodes.filter(
    (n) =>
      (!a.node || n.id === a.node) &&
      (!a.session || n.session === a.session) &&
      (!a.thread || n.thread === a.thread) &&
      (!a.query ||
        [
          n.id,
          n.text,
          n.anchor?.quote,
          n.anchor?.formula,
          n.note,
          n.ocr,
          n.exercise?.no,
          n.exercise?.concepts.join(' '),
          n.grade?.cause,
          n.grade?.expected,
          ...(n.workspace?.files.map((f) => f.name) || []),
          ...(n.workspace?.sources.map((s) => s.label) || []),
          ...(n.training?.map((t) => t.reason) || []),
          n.next,
        ]
          .join(' ')
          .toLowerCase()
          .includes(a.query.toLowerCase())),
  )
  const start = a.offset || 0
  // A course token is not a standing grant to read local or cross-course
  // excerpts. Keep the citation trail and artifact hashes, not tool payloads.
  const nodes = chosen.slice(start, start + a.limit).map((n) => {
    const w = n.workspace
    if (!w) return n
    return {
      ...n,
      workspace: {
        ref: w.ref,
        job: w.job,
        files: w.files,
        sources: w.sources.map(({ cite, label, at, sha256, error }) => ({
          cite,
          label: error ? '未取得' : label,
          at,
          sha256,
          error,
        })),
      },
    }
  })
  const included = new Set(nodes.map((n) => n.id))
  const sessionIds = new Set(nodes.map((n) => n.session))
  return {
    ...flow,
    sessions: flow.sessions.filter((s) => sessionIds.has(s.id)),
    nodes,
    edges: flow.edges.filter((e) => included.has(e.from) || included.has(e.to)),
    total: chosen.length,
    nextOffset: start + nodes.length < chosen.length ? start + nodes.length : null,
  }
}
export function courseGuard(d: Lab, a: Row) {
  const c = d.course(a.course)
  check(
    !d.get('SELECT archived FROM courses WHERE id=?', c.id)?.archived && a.branch === c.branch,
    '该学习路线已切换或归档，请重新进入',
    409,
  )
  return c
}
