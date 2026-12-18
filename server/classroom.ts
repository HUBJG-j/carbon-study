import { Lab, check, Problem, now, txt, uid, int, type Row } from './core.ts'
import type { Teaching, Turn } from './teaching.ts'
import type { Course } from '../shared.ts'
import { context } from './tools.ts'
import { append, courseGuard, events, sessions, taskBasis } from './flow.ts'
import { pageIds, checkPages } from './photos.ts'
import { prepareDelivery, pageProtocol } from './pages.ts'
import { lessonPrompt, shortNode } from './lesson-protocol.ts'
import { finishLesson } from './grading.ts'
import {
  accessKey,
  authorize,
  granted,
  manifest,
  permissions,
  resourceMeta,
  runRequests,
  scopeStamp,
  workspaceRef,
} from './resources.ts'
import type { Evidence, WorkspaceRecord } from '../ai-access.ts'
import {
  mainThread,
  selectedTeacher,
  pageList,
  photoFields,
  questionBook,
  sessionStatus,
  teacherTag,
  type Teacher,
  type LessonNode,
  type Endpoint,
  type Anchor,
  type Draft,
  type LessonView,
} from '../lesson.ts'

const rights = (branch: string, session: string) => 'lesson-allow:' + branch + ':' + session
const allow = (d: Lab, c: Course, session: string) => d.kv<string[]>(rights(c.branch, session), [])
const auth = (d: Lab, c: Course, session: string, agent: string, confirm: boolean) => {
  const list = allow(d, c, session)
  if (list.includes(agent)) return
  check(confirm === true, '请先确认将本课程内容发送给所选主讲老师', 403)
  d.set(rights(c.branch, session), [...list, agent])
}
const lane = (nodes: LessonNode[], thread: string) => nodes.filter((n) => n.thread === thread)
const threadOf = (nodes: LessonNode[], a: Row) => {
  const thread = txt(a.thread, 64) || mainThread
  check(
    thread === mainThread || nodes.some((n) => n.kind === 'branch' && n.id === thread),
    '旁支不在当前课堂',
    404,
  )
  return thread
}
function current(d: Lab, a: Row) {
  const c = courseGuard(d, a),
    session = txt(a.session, 64, true)
  const nodes = events(d, c).filter((n) => n.session === session)
  check(nodes[0]?.kind === 'open', '此课堂不在当前路线', 404)
  const teacher = selectedTeacher(nodes)!
  const thread = threadOf(nodes, a)
  return { c, session, nodes, teacher, thread }
}
const storedDraft = (d: Lab, c: Course, session: string, key: string): Draft | undefined => {
  const row = d.get(
    'SELECT body FROM lesson_drafts WHERE branch=? AND session=? AND key=?',
    c.branch,
    session,
    key,
  )
  return row && JSON.parse(row.body)
}
function validDraft(d: Lab, c: Course, session: string, key: string, version?: string) {
  const before = storedDraft(d, c, session, key)
  check(
    (before?.version || '') === (version || ''),
    '草稿已在另一台设备更改，请先复制当前输入，再重新打开课堂核对',
    409,
  )
  return before
}
function checkActive(d: Lab, x: ReturnType<typeof current>, a: Row) {
  const { nodes, session, thread, teacher, c } = x
  check(sessionStatus(nodes) === 'live', '课堂已暂停或结束，请先继续学习', 409)
  check(allow(d, c, session).includes(teacher.agent), '这条路线尚未授权所选助手，请先确认续课', 403)
  check(a.last === lane(nodes, thread).at(-1)?.id, '这段对话已更新，保留了你的输入，请核对后再发', 409)
  check(
    a.teacher === nodes.findLast((n) => ['open', 'teacher', 'resume'].includes(n.kind))?.id,
    '主讲配置已变更，请核对后再发送',
    409,
  )
  check(
    !d.get(
      "SELECT 1 FROM jobs j JOIN lesson_turns l ON l.id=j.id WHERE j.branch=? AND l.session=? AND l.thread=? AND j.status IN ('running','submitting')",
      c.branch,
      session,
      thread,
    ),
    '本段对话仍在进行，未重复发送',
    409,
  )
}
function anchorOf(node: LessonNode, input: Row) {
  const anchor: Anchor = { node: node.id, quote: txt(input.quote, 3500) || node.text.slice(0, 380) }
  if (input.formula) anchor.formula = txt(input.formula, 5000, true)
  if (input.start != null) {
    anchor.start = int(input.start, 0, 2_000_000)
    anchor.end = int(input.end, anchor.start, 2_000_000)
  }
  if (input.region) {
    const { x, y, w, h } = input.region
    check(
      [x, y, w, h].every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1) &&
        w > 0 &&
        h > 0 &&
        x + w <= 1.001 &&
        y + h <= 1.001,
      '截图区域无效',
    )
    anchor.region = { x, y, w, h }
  }
  return anchor
}
export class Classroom {
  d: Lab
  host: Teaching
  constructor(host: Teaching) {
    this.d = host.d
    this.host = host
  }
  async options(): Promise<Endpoint[]> {
    let models: Endpoint['models'] = [],
      clients: Row = {}
    try {
      const r = await this.host.mesh.call('mesh_status', { inspect: true, listCodexModels: true })
      models = Array.isArray(r.codexModels) ? r.codexModels : []
      clients = r.inspection?.clients || {}
    } catch {}
    const native = (id: string, label: string, models: Endpoint['models']): Endpoint => {
      const status = clients[id]
      const disabled = status?.level === 'service_disabled' || status?.service?.status === 'service_disabled'
      return {
        id,
        label,
        models,
        disabled: disabled || status?.available !== true,
        status: disabled ? '服务停用' : status?.available ? '已连接' : '未就绪',
      }
    }
    const plain = (model: string) => ({ model, efforts: [], image: false })
    return [
      native('codex', 'Codex', [plain(''), ...models]),
      native('dsh', 'DSH', [{ ...plain(''), image: true }]),
      native(
        'antigravity',
        'Antigravity',
        ['pro', 'flash', 'flash_lite'].map((m) => ({ ...plain(m), image: true })),
      ),
      ...this.d.kv<Row[]>('providers', []).map((p) => ({
        id: p.id,
        label: p.label,
        models: [{ model: p.model, efforts: p.efforts || [], image: p.vision === true }],
      })),
    ]
  }
  async select(a: Row): Promise<Teacher> {
    const agent = txt(a.agent, 80, true),
      model = txt(a.model, 160),
      effort = txt(a.effort, 20)
    const p = (await this.options()).find((p) => p.id === agent)
    check(p && !p.disabled, '所选助手不可用，未切换账号、模型或助手')
    const current = p.models.find((m) => m.model === model)
    check(current && (!effort || current.efforts.includes(effort)), '所选模型或思考强度不可用，请重新核对')
    return { agent, model, effort, label: p.label, vision: current.image }
  }
  view(a: Row): LessonView {
    const d = this.d,
      c = courseGuard(d, a),
      all = events(d, c),
      session = txt(a.session, 64)
    const nodes = all.filter((n) => n.session === session)
    check(!session || nodes[0]?.kind === 'open', '当前学习路线不包含这节课', 404)
    const drafts = d
      .all('SELECT body FROM lesson_drafts WHERE branch=? AND session=?', c.branch, session)
      .map((r) => JSON.parse(r.body))
    const jobs = d.all<LessonView['jobs'][number]>(
      'SELECT j.id,l.thread,j.agent,j.status,j.detail,j.jobId,j.native,j.started FROM jobs j JOIN lesson_turns l ON l.id=j.id WHERE j.branch=? AND l.session=? ORDER BY j.rowid DESC',
      c.branch,
      session,
    )
    const earlier = all.slice(
      0,
      all.findIndex((n) => n.id === session),
    )
    const previousAbilities = session
      ? [
          ...new Map(
            earlier.flatMap((n) =>
              (n.metrics || []).filter((m) => m.category === 'ability').map((m) => [m.label, m] as const),
            ),
          ).values(),
        ]
      : []
    return {
      head: c.head,
      branch: c.branch,
      ...(session
        ? {
            access: permissions(granted(d, c, session, selectedTeacher(nodes)!.agent)),
            workspace: 'workspaces/' + workspaceRef(c.id, c.branch, session, 'main'),
          }
        : {}),
      nodes,
      sessions: session ? [] : sessions(c, all),
      session,
      authorized: allow(d, c, session),
      drafts,
      jobs,
      previousAbilities,
    }
  }
  draftHistory(a: Row) {
    const d = this.d,
      { c, session } = current(d, a)
    const key = txt(a.key, 100, true),
      draft = storedDraft(d, c, session, key)
    const posted = a.posted
      ? events(d, c).find(
          (n) =>
            n.session === session &&
            n.id === a.posted &&
            n.kind === 'answer' &&
            'answer:' + n.question === key,
        )
      : undefined
    const version = a.posted ? posted?.draftVersion : draft?.version
    if (!version) return []
    return d
      .all(
        'WITH RECURSIVE edits(version,prev,body,depth) AS (' +
          'SELECT version,prev,body,0 FROM lesson_draft_history WHERE version=? AND course=? AND session=? UNION ALL ' +
          'SELECT h.version,h.prev,h.body,e.depth+1 FROM edits e JOIN lesson_draft_history h ON e.prev=h.version WHERE h.course=? AND h.session=? AND e.depth<29) ' +
          'SELECT body FROM edits ORDER BY depth',
        version,
        c.id,
        session,
        c.id,
        session,
      )
      .map((row) => JSON.parse(row.body) as Draft)
  }
  draft(a: Row) {
    const d = this.d
    return d.tx(() => {
      const { c, session, nodes, thread } = current(d, a)
      check(sessionStatus(nodes) !== 'ended', '已下课，不再更改草稿', 409)
      const target = txt(a.question, 64)
      if (target)
        check(
          nodes.some((n) => n.id === target && n.kind === 'exercise' && n.thread === thread),
          '找不到该题目',
        )
      const key = target ? 'answer:' + target : 'message:' + thread
      const before = validDraft(d, c, session, key, a.version)
      const text = typeof a.text === 'string' ? a.text : ''
      check(text.length <= 16000, '草稿最多 16000 个字符')
      const images = pageIds(a)
      checkPages(d, c, session, images)
      if (before && before.text === text && JSON.stringify(pageList(before)) === JSON.stringify(images))
        return before
      const draft: Draft = { key, version: uid(), text, ...photoFields(images), at: now() }
      d.run(
        'INSERT INTO lesson_draft_history VALUES(?,?,?,?,?)',
        draft.version,
        c.id,
        session,
        before?.version || null,
        JSON.stringify(draft),
      )
      d.run(
        'INSERT OR REPLACE INTO lesson_drafts VALUES(?,?,?,?)',
        c.branch,
        session,
        key,
        JSON.stringify(draft),
      )
      d.bump()
      return draft
    })
  }
  async action(a: Row) {
    const d = this.d
    if (a.op === 'send') return this.send(a)
    if (a.op === 'draft') return this.draft(a)
    const chosen = ['teacher', 'open'].includes(a.op) ? await this.select(a) : undefined
    return d.tx(() => {
      const c = courseGuard(d, a)
      if (a.op === 'open') {
        check(c.head === a.head, '课程已有更新，请核对后再开课', 409)
        const session = uid(),
          task = txt(a.task, 64)
        if (task) d.task(c, task)
        auth(d, c, session, chosen!.agent, a.confirm)
        d.set(accessKey(c.branch, session, chosen!.agent), authorize(d, c, a.access))
        append(d, c, {
          kind: 'open',
          id: session,
          session,
          teacher: chosen,
          task,
          text: txt(a.goal, 2500, true),
          checkpoint: c.head,
        })
        return { session, head: d.save(c, 'AI 主讲 · 开课', true) }
      }
      const { session, nodes, teacher } = current(d, a)
      const status = sessionStatus(nodes)
      const task = nodes.findLast((n) => n.thread === mainThread && n.task)?.task || ''
      const common = { session, task }
      if (a.op === 'branch') {
        check(status === 'live', '请先继续课堂')
        const origin = nodes.find((n) => n.id === a.anchor?.node)
        check(origin, '原文节点不属于本课')
        const anchor = anchorOf(origin, a.anchor)
        const id = uid(),
          images = pageIds(a)
        checkPages(d, c, session, images)
        append(d, c, {
          ...common,
          id,
          thread: id,
          kind: 'branch',
          text: anchor.quote,
          anchor,
          parent: origin.id,
          ...photoFields(images),
          teacher,
        })
        return { session, thread: id, head: d.save(c, '主讲 · 新建旁支追问') }
      }
      if (a.op === 'conclusion') {
        const thread = threadOf(nodes, a),
          trail = lane(nodes, thread)
        check(
          status === 'live' && thread !== mainThread && trail.some((n) => n.kind === 'lecture'),
          '请先完成一次旁支追问',
        )
        check(a.last === trail.at(-1)?.id, '该旁支已更新，请重新核对', 409)
        check(typeof a.resolved === 'boolean', '请确认疑问是否解决')
        const summary = txt(a.summary, 600, true),
          origin = trail.at(-1)!
        const prev = trail.findLast((n) => n.kind === 'conclusion')
        const previous = prev && d.memories(c).findLast((m) => m.source.includes('lesson:' + prev.id))
        const n = append(d, c, {
          ...common,
          thread,
          kind: 'conclusion',
          parent: origin.id,
          text: (a.resolved ? '本人确认已解决：' : '本人标记待复习：') + summary,
          status: a.resolved ? 'resolved' : 'open',
          sources: prev ? [prev.id] : [],
        })
        d.remember(c, {
          role: 'user',
          confirmed: true,
          layer: '过程',
          text: n.text,
          task: c.tasks.some((t) => t.id === task) ? task : '',
          source: ['lesson:' + n.id],
          supersedes: previous?.id,
        })
        return { session, thread, head: d.save(c, '主讲 · 本人核对旁支结论', true) }
      }
      check(a.last === lane(nodes, mainThread).at(-1)?.id, '课堂已更新，请重新核对', 409)
      if (a.op === 'access') {
        check(
          status === 'live' && a.confirm === true && allow(d, c, session).includes(teacher.agent),
          '请先授权当前课堂',
        )
        const permit = authorize(d, c, a.access)
        d.set(accessKey(c.branch, session, teacher.agent), permit)
        append(d, c, {
          ...common,
          kind: 'adjust',
          text:
            '资料权限已更新 · 本地' +
            (permit.files ? '已开' : '已关') +
            ' · 联网' +
            (permit.network ? '已开' : '已关') +
            ' · 其他课程 ' +
            permit.courses.length +
            ' 门',
        })
        return { session, head: d.save(c, '主讲 · 资料权限', true) }
      }
      if (a.op === 'teacher') {
        check(status === 'live', '请先继续课堂')
        auth(d, c, session, chosen!.agent, a.confirm)
        if (a.access != null) {
          check(a.confirm === true, '请确认切换后的资料权限')
          d.set(accessKey(c.branch, session, chosen!.agent), authorize(d, c, a.access))
        }
        append(d, c, {
          ...common,
          kind: 'teacher',
          teacher: chosen,
          text: '下一轮使用 ' + teacherTag(chosen),
        })
      } else if (a.op === 'resume') {
        check(
          status === 'paused' || (status === 'live' && !allow(d, c, session).includes(teacher.agent)),
          '课堂无需续课或已结束',
          409,
        )
        auth(d, c, session, teacher.agent, a.confirm)
        append(d, c, { ...common, kind: 'resume', teacher, text: '从已保存的进度继续' })
      } else if (a.op === 'pause' || a.op === 'end') {
        check(status !== 'ended' && (a.op === 'end' || status === 'live'), '已暂停或结束', 409)
        const ending = a.op === 'end'
        append(d, c, {
          ...common,
          kind: ending ? 'end' : 'pause',
          text: ending ? '本次课堂已结束' : '已暂停 · 等你回来',
        })
        if (ending) {
          d.set(rights(c.branch, session), [])
          d.run('DELETE FROM kv WHERE k LIKE ?', 'tool-grant:' + c.branch + ':' + session + ':%')
        }
      } else throw new Problem('不支持的课堂操作')
      return {
        session,
        head: d.save(
          c,
          '主讲 · ' + ({ teacher: '调整老师', resume: '继续', pause: '暂停', end: '下课' } as Row)[a.op],
          true,
        ),
      }
    })
  }
  pendingResearch = new Set<string>()
  async send(a: Row) {
    const job = txt(a.researchJob, 64)
    if (!job) return this.sendTurn(a)
    check(!this.pendingResearch.has(job), '正在读取这批资料，不会重复发送', 409)
    this.pendingResearch.add(job)
    try {
      return await this.sendTurn(a)
    } finally {
      this.pendingResearch.delete(job)
    }
  }
  private async sendTurn(a: Row) {
    const d = this.d,
      initial = current(d, a)
    checkActive(d, initial, a)
    const { c, session, nodes, thread, teacher } = initial
    const { agent } = teacher,
      side = thread !== mainThread
    const turns = lane(nodes, thread),
      last = turns.at(-1)!
    const root = turns[0],
      book = questionBook(turns)
    const goal = nodes[0].text
    const anchor = side ? nodes.find((n) => n.id === root.parent) : undefined
    const task =
      nodes.findLast((n) => n.thread === mainThread && c.tasks.some((t) => t.id === n.task))?.task || ''
    const provider = d.kv<Row[]>('providers', []).find((p) => p.id === agent)
    check(['codex', 'dsh', 'antigravity'].includes(agent) || provider, '模型配置已移除，请手动选择老师')
    const question = txt(a.text, 16000)
    const attached = pageIds(a)
    const answers: {
      question: LessonNode
      text: string
      attempt: number
      images: string[]
      version?: string
    }[] = []
    if (a.answers != null) {
      check(
        !side && Array.isArray(a.answers) && a.answers.length > 0 && a.answers.length <= 16,
        '请选择要提交的题目',
      )
      for (const input of a.answers) {
        const q = book.find((v) => v.question.id === input?.id)
        check(q && !answers.some((v) => v.question.id === q.question.id), '题目不在本课堂或已重复提交')
        const text = txt(input.text, 16000)
        const images = pageIds(input)
        check(text || images.length, '请先作答')
        answers.push({
          question: q.question,
          text,
          images,
          attempt: q.answers.length + 1,
          version: input.version,
        })
      }
    }
    const automatic = a.automatic === true
    const permit = granted(d, c, session, agent)
    const researchJob = txt(a.researchJob, 64)
    let previousPages: string[] = [],
      pageGroups: { no: string; count: number }[] = []
    let external: Evidence[] = [],
      depth = 0,
      carry: string[] = [],
      originalQuestion = ''
    if (researchJob) {
      const parent = d.kv<Row>('turn:' + researchJob, {})
      const record = d.kv<WorkspaceRecord | null>('tool-record:' + researchJob, null)
      const prior = d.get(
        'SELECT id,question FROM jobs WHERE id=? AND branch=? AND agent=? AND status=?',
        researchJob,
        c.branch,
        agent,
        'completed',
      )
      check(
        prior &&
          record?.requests?.length &&
          last.job === researchJob &&
          parent.lesson?.thread === thread &&
          parent.lesson?.session === session,
        '只能继续本段对话最新的资料请求',
        409,
      )
      check(
        !automatic &&
          !answers.length &&
          !attached.length &&
          !question &&
          a.confirmTools === true &&
          parent.workspace?.depth < 2,
        '请核对具体访问请求。不会自动发送新网址或读取新资料',
        403,
      )
      check(
        !d.kv('detached-turn:' + researchJob, false) && parent.workspace.stamp === scopeStamp(permit),
        '访问授权已变化，请重新提问',
        409,
      )
      previousPages = parent.delivery?.ids ?? pageList(parent.lesson)
      pageGroups = parent.lesson.pageGroups || []
      depth = parent.workspace.depth + 1
      originalQuestion = parent.workspace.originalQuestion || prior.question
      carry = parent.lesson.carry?.length
        ? parent.lesson.carry
        : parent.lesson.posted.filter((k: string) => nodes.some((n) => n.id === k && n.kind === 'answer'))
      const newEvidence = await runRequests(d, c, permit, record.requests, session, thread)
      const previous: Evidence[] = parent.workspace.sources || []
      external = [
        ...previous,
        ...newEvidence.map((s, i) => ({ ...s, cite: 'S' + (previous.length + i + 1) })),
      ]
    }
    const pending = book.filter((v) => !v.grade)
    if (automatic)
      check(
        !side &&
          last.kind === 'lecture' &&
          !!last.advance &&
          !pending.length &&
          !answers.length &&
          !attached.length &&
          !question,
        '已到等待节点或连续推进上限',
        409,
      )
    const promptText = automatic
      ? '继续当前教学单元。'
      : researchJob
        ? '已核对资料请求，请按本次工具返回的结果继续解答。'
        : question ||
          (!answers.length && (attached.length || (side && turns.length === 1 && pageList(root).length))
            ? '请解释所附图片。'
            : '')
    check(promptText || answers.length, '请填写课堂消息')
    check(!answers.length || (!question && !attached.length), '请单独提交作答')
    const images = researchJob
      ? previousPages
      : answers.length
        ? answers.flatMap((v) => v.images)
        : [...(side && turns.length === 1 ? pageList(root) : []), ...attached]
    if (images.length) {
      check(
        teacher.vision || ['dsh', 'antigravity'].includes(agent),
        '请先明确选择能接收图片的主讲模型。原图保留在草稿中。',
      )
      checkPages(d, c, session, images)
      if (answers.length)
        pageGroups = answers.map((v) => ({ no: v.question.exercise!.no, count: v.images.length }))
    }
    const delivery = prepareDelivery(session, agent, images, teacher.model)
    const input = answers.length
      ? answers.map((v) => ({
          no: v.question.exercise!.no,
          text: v.text,
          attempt: v.attempt,
          hasImage: !!v.images.length,
          pages: v.images.length,
        }))
      : promptText
    check(JSON.stringify(input).length < 56000, '本轮文字过多，请分次提交')
    const query = [
      goal,
      task ? d.task(c, task).title : '',
      root.anchor?.quote,
      promptText,
      ...answers.map((v) => v.question.text),
    ]
      .filter(Boolean)
      .map((s) => s!.slice(0, 65))
      .join(' ')
      .slice(0, 230)
    const docs = (await this.host.lib.search(c, query, 6)).hits
    const recentLecture = turns.findLast((n) => n.kind === 'lecture')
    const read = recentLecture?.job ? d.kv<Row>('turn:' + recentLecture.job, {}).read : null
    const focus = c.materials.filter((m) => m.task === task).concat(c.materials)
    const put = (version: string, from: number, limit: number, priority = false) => {
      if (!c.materials.some((m) => m.versions.includes(version))) return
      const name = d.resolve(c, version).name
      const picked = this.host.lib
        .parts(version, from, limit)
        .map((row) => ({ ...row, name, version, score: 0 }))
      if (priority) docs.unshift(...picked)
      else docs.push(...picked)
    }
    if (read && !side) put(read.version, read.from, 4, true)
    if (a.source?.version) put(txt(a.source.version, 64, true), int(a.source.ord, 1, 5e7), 2, true)
    for (const m of focus.slice(0, 10))
      if (!docs.some((r) => r.version === m.versions.at(-1))) put(m.versions.at(-1)!, 1, 1)
    const refs = docs
      .filter((r, i) => docs.findIndex((x) => x.version === r.version && x.ord === r.ord) === i)
      .slice(0, 10)
      .map((r) => ({ ...r, body: r.body.slice(0, 1700) }))
    const info = context(d, c, task, query)
    const archive = events(d, c),
      history = archive.filter((n) => n.thread === mainThread)
    const actualSources = new Set(info.memory.flatMap((m) => m.source.filter((s) => s.startsWith('lesson:'))))
    const returned = side
      ? []
      : archive.filter((n) => n.kind === 'conclusion' && actualSources.has('lesson:' + n.id)).map((n) => n.id)
    const records = turns.slice(-14).map(shortNode)
    const id = uid()
    const workspace = manifest(d, c, session, thread, id, permit, agent, external, refs, task)
    const request = {
      workspace,
      originalQuestion: originalQuestion || undefined,
      submittedForGrading: carry.length
        ? turns.filter((n) => carry.includes(n.id)).map(shortNode)
        : undefined,
      goal,
      thread,
      anchor: root.anchor,
      origin: anchor ? shortNode(anchor) : undefined,
      records,
      pending: pending.slice(0, 16).map((q) => shortNode(q.question)),
      lastNumber: history.findLast((n) => n.exercise)?.exercise?.no,
      previousMetrics: [
        ...new Map(
          history.flatMap((n) =>
            (n.metrics || []).filter((m) => m.category !== 'illustration').map((m) => [m.label, m] as const),
          ),
        ).values(),
      ].slice(-32),
      ...(side && anchor?.question
        ? { anchoredQuestion: shortNode(nodes.find((n) => n.id === anchor.question)!) }
        : {}),
      submissions: answers.map((v) => shortNode(v.question)),
      input,
      automatic,
      picture: delivery
        ? {
            mode: '原图',
            count: images.length,
            pageGroups,
            order: '按题号出现顺序依次附图，各题从第一页到末页',
          }
        : undefined,
    }
    const prompt = [pageProtocol(delivery), lessonPrompt(info, refs, request, side)]
      .filter(Boolean)
      .join('\n')
    const receipt = d.tx(() => {
      const fresh = current(d, a)
      checkActive(d, fresh, a)
      const course = fresh.c
      check(
        scopeStamp(granted(d, course, session, agent)) === scopeStamp(permit),
        '额外资料权限已变更，本轮未发送',
        409,
      )
      check(taskBasis(course) === taskBasis(c), '任务或资料已改变，请核对后再发送', 409)
      if (provider)
        check(
          d
            .kv<Row[]>('providers', [])
            .some((p) => p.id === agent && p.model === teacher.model && p.endpoint === provider.endpoint),
          '模型服务已经更改，本轮未发送',
          409,
        )
      const previous = d.get<Turn>(
        "SELECT j.* FROM jobs j JOIN lesson_turns l ON l.id=j.id WHERE j.branch=? AND l.session=? AND l.thread=? AND j.status='completed' AND NOT EXISTS(SELECT 1 FROM kv WHERE k='detached-turn:'||j.id) ORDER BY j.rowid DESC LIMIT 1",
        c.branch,
        session,
        thread,
      )
      const lastConfig = previous && d.kv<Row>('turn:' + previous.id, {}).lesson?.teacher
      const switchedToDefault = !!(
        lastConfig &&
        ((lastConfig.model && !teacher.model) || (lastConfig.effort && !teacher.effort))
      )
      const sameAccess =
        !previous || (d.kv<Row>('turn:' + previous.id, {}).workspace?.stamp || '') === scopeStamp(permit)
      const same = !a.newThread && sameAccess && !switchedToDefault && previous?.agent === agent
      const parent = (!a.newThread && sameAccess && !provider && previous?.jobId) || null
      const message = answers.length
        ? '提交 ' + answers.map((v) => v.question.exercise!.no).join('、') + ' 的作答'
        : promptText
      const common = {
        session,
        thread,
        teacher,
        task,
        job: id,
        returned: returned.length ? returned : undefined,
      }
      const picture = (ids: string[]) =>
        ids.length ? { ...photoFields(ids), imageMode: 'original' as const } : {}
      const clear = (key: string, version?: string) => {
        validDraft(d, course, session, key, version)
        d.run('DELETE FROM lesson_drafts WHERE branch=? AND session=? AND key=?', c.branch, session, key)
      }
      const posted: LessonNode[] = []
      for (const v of answers) {
        clear('answer:' + v.question.id, v.version)
        posted.push(
          append(d, course, {
            ...common,
            kind: 'answer',
            parent: v.question.id,
            question: v.question.id,
            text: v.text,
            attempt: v.attempt,
            draftVersion: v.version || undefined,
            ...picture(v.images),
          }),
        )
      }
      if (!answers.length) {
        if (!automatic && !researchJob) clear('message:' + thread, a.version)
        posted.push(
          append(d, course, {
            ...common,
            kind: 'prompt',
            text: message,
            parent: last.id,
            ...picture(researchJob ? [] : images),
            status: researchJob ? 'research' : automatic ? 'automatic' : 'submitted',
          }),
        )
      }
      if (!side && !automatic && !researchJob)
        d.remember(course, {
          task,
          layer: '原始',
          role: 'user',
          agent,
          confirmed: true,
          text: answers.length
            ? answers.map((v) => v.question.exercise!.no + '：' + (v.text || '图片作答')).join('\n')
            : message,
          source: posted.map((n) => 'lesson:' + n.id),
        })
      d.set('turn:' + id, {
        delivery,
        workspace: {
          ...resourceMeta(workspace, permit, depth),
          originalQuestion: originalQuestion || undefined,
        },
        basis: course.head,
        basisHash: taskBasis(course),
        scheduleDay: info.schedule.today,
        sentMemory: info.memory.map((m) => m.id),
        pinned: info.priorityMemory,
        lesson: {
          session,
          thread,
          teacher,
          carry,
          pageGroups,
          ...photoFields(images),
          posted: posted.map((n) => n.id),
          remaining: researchJob ? 0 : automatic ? last.advance! - 1 : 2,
        },
        refs: refs.map((r, i) => ({
          cite: 'M' + (i + 1),
          version: r.version,
          name: r.name,
          loc: r.loc,
          ord: r.ord,
          start: r.start,
          end: r.end,
        })),
      })
      d.run(
        "INSERT INTO jobs(id,course,branch,task,agent,status,started,detail,native,parentJobId,question,newThread) VALUES(?,?,?,?,?,'submitting',?,'正在连接主讲老师',?,?,?,?)",
        id,
        c.id,
        c.branch,
        task,
        agent,
        now(),
        same ? previous?.native || null : null,
        parent,
        message,
        a.newThread ? 1 : 0,
      )
      d.run('INSERT INTO lesson_turns VALUES(?,?,?)', id, session, thread)
      const head = d.save(
        course,
        side ? '主讲 · 旁支追问' : answers.length ? '主讲 · 提交作答' : '主讲 · 课堂消息',
      )
      return { id, session, thread, head }
    })
    void this.host.submit(id, prompt, provider)
    return receipt
  }
  complete(c: Course, j: Turn, meta: Row, raw: string) {
    const { session, teacher } = meta.lesson
    const authorized = allow(this.d, c, session).includes(teacher.agent)
    finishLesson(this.d, c, j, meta, raw, authorized)
  }
}
