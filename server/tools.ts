import { z } from 'zod'
import { Readable } from 'node:stream'
import { Lab, check, Problem, uid, txt, now, hash, type Row } from './core.ts'
import { Library } from './library.ts'
import { readFlow, events } from './flow.ts'
import { changeCourse, scheduleContext, pinTrainingDays } from './scheduling.ts'
import { taskInput, taskUpdate, scheduleSlot } from './lesson-protocol.ts'
import { mainThread, questionBook, sessionStatus } from '../lesson.ts'
import {
  layers,
  dayKey,
  validateSlots,
  taskStatus,
  trainingDay,
  type Course,
  type Memory,
} from '../shared.ts'

const key = z.string().min(1).max(80),
  task = key.optional(),
  query = z.string().trim().min(1).max(240)
const slot = z.object({
  course: key,
  task: key,
  minutes: z.number().int().positive(),
  day: z.string().length(10),
  locked: z.boolean().default(false),
})
const common = { course: key, branch: key.optional() }
export const specs = {
  manage_training: {
    help: '提交有训练日期的新任务、已有任务完成状态、重开与排程建议。仅当前路线，需本人采纳；不是对历史用时的修改。',
    write: true,
    schema: z.object({
      ...common,
      tasks: z.array(taskInput).max(16).default([]),
      taskUpdates: z.array(taskUpdate).max(32).default([]),
      plan: z.array(scheduleSlot).max(600).optional(),
    }),
  },
  get_learning_flow: {
    help: '按活动路线读取课程学习流程图，包括有证据的追问、作答与批改边；chronology 仅代表时间顺序。可限定祖先存档、场次或线程。',
    schema: z.object({
      ...common,
      session: key.optional(),
      thread: key.optional(),
      node: key.optional(),
      checkpoint: key.optional(),
      query: query.optional(),
      offset: z.number().int().min(0).default(0),
      limit: z.number().int().min(1).max(100).default(30),
    }),
  },
  get_learning_context: {
    help: '获取当前课程、任务、相关记忆和教学接力摘要。',
    schema: z.object({
      ...common,
      task,
      query: query.optional(),
      taskOffset: z.number().int().min(0).default(0),
    }),
  },
  search_materials: {
    help: '在当前路线资料中混合搜索，返回可定位的版本、页码或时间。',
    schema: z.object({ ...common, query, limit: z.number().int().min(1).max(40).default(12) }),
  },
  read_material: {
    help: '按版本、片段序号、章节、页码或秒数范围读取资料原文。',
    schema: z.object({
      ...common,
      version: key,
      from: z.number().int().positive().default(1),
      limit: z.number().int().min(1).max(100).default(20),
      page: z.number().int().positive().optional(),
      section: query.optional(),
      start: z.number().nonnegative().optional(),
      end: z.number().nonnegative().optional(),
    }),
  },
  search_memory: {
    help: '搜索课程内共享的历史、纠正与学习偏好。',
    schema: z.object({
      ...common,
      task,
      query: query.optional(),
      layer: z.enum(layers).optional(),
      before: key.optional(),
      includeSuperseded: z.boolean().default(false),
    }),
  },
  append_memory: {
    help: '追加教学记录，只能写入未确认内容，原记录不被覆盖。',
    write: true,
    schema: z.object({
      ...common,
      task,
      layer: z.enum(layers),
      text: z.string().min(1).max(64000),
      source: z.array(z.string().max(256)).max(40).default([]),
    }),
  },
  update_progress: {
    help: '提交本次完成量、实际学习时间、掌握程度和说明，等待本人采纳。',
    write: true,
    schema: z.object({
      ...common,
      task: key,
      credit: z.number().int().min(0).max(60000),
      minutes: z.number().int().min(0).max(1440),
      mastery: z.number().int().min(0).max(100).optional(),
      detail: z.string().max(3000).optional(),
    }),
  },
  create_checkpoint: {
    help: '给当前进度创建命名存档。',
    write: true,
    schema: z.object({ ...common, label: z.string().min(1).max(120) }),
  },
  resume_learning: {
    help: '按当前分支存档恢复教学上下文（不改变活动进度）；可先取 checkpoints 查看历史。',
    schema: z.object({ ...common, task, checkpoint: key.optional() }),
  },
  add_material: {
    help: '新增一份资料或已有资料的新版本。提供 UTF-8 文本或 base64 内容，不接受本机路径。',
    write: true,
    schema: z.object({
      ...common,
      task,
      name: z.string().min(1).max(200),
      text: z.string().max(1000000).optional(),
      base64: z.string().max(5600000).optional(),
      id: key.optional(),
      previous: key.optional(),
    }),
  },
  update_plan: {
    help: '提交整门课的复习计划草案，保留其他课程，由本人预览确认。',
    write: true,
    schema: z.object({ ...common, slots: z.array(slot).max(10000) }),
  },
} satisfies Record<string, { help: string; write?: boolean; schema: z.ZodType }>
export type Name = keyof typeof specs
export function currentMemory(records: Memory[]) {
  const superseded = new Set(records.map((m) => m.supersedes).filter(Boolean))
  return records.filter((m) => !superseded.has(m.id))
}
export function visible(d: Lab, c: Course) {
  const all = d.checkpoints(c.id),
    idx = new Map(all.map((v) => [v.id, v])),
    list = []
  let id: string | null = c.head
  while (id && idx.has(id)) {
    const row: import('../shared.ts').Checkpoint = idx.get(id)!
    list.push(row)
    id = row.parent
  }
  return list
}
// Questions in Chinese usually have no whitespace. Prefer rare overlapping phrases to
// common particles and keep a window around the hit, even for very old long notes.
export function recall(records: Memory[], question: string) {
  const tokens = new Set<string>()
  const normalized = question.trim().toLowerCase().slice(0, 240)
  for (const word of normalized.match(/[\p{Script=Han}]+|[a-z0-9_]+/gu) || []) {
    if (word.length >= 2 || normalized.length === 1) tokens.add(word)
    if (/\p{Script=Han}/u.test(word))
      for (const width of [2, 3, 4]) {
        for (let i = 0; i + width <= word.length; i++) tokens.add(word.slice(i, i + width))
      }
    if (tokens.size >= 120) break
  }
  if (!tokens.size) return []
  const terms = [...tokens].slice(0, 120)
  const df = new Map<string, number>()
  const hits = records
    .map((m, index) => {
      const text = m.text.toLowerCase()
      const matches = terms.flatMap((t) => {
        const pos = text.indexOf(t)
        if (pos < 0) return []
        df.set(t, (df.get(t) || 0) + 1)
        return [{ t, pos }]
      })
      return { m, index, matches }
    })
    .filter((r) => r.matches.length)
  return hits
    .map(({ m, index, matches }) => {
      let score = 0,
        best = -1,
        at = 0
      for (const { t, pos } of matches) {
        const idf = Math.log((records.length + 1) / (df.get(t)! + 0.5))
        const weight = Math.min(10, t.length) ** 2 * (idf + 0.05)
        if (weight > best) {
          best = weight
          at = pos
        }
        score += weight
      }
      return { id: m.id, at, index, score: score * (m.confirmed ? 1.13 : 1) }
    })
    .sort((a, b) => b.score - a.score || b.index - a.index)
    .slice(0, 6)
}
export function context(d: Lab, c: Course, task?: string, q?: string, taskOffset = 0) {
  if (task) d.task(c, task)
  const history = d.memories(c)
  const valid = currentMemory(history)
  const matches = recall(valid, q || '')
  const relevant = new Map(matches.map((m, i) => [m.id, { ...m, order: i }]))
  const pins = new Set(c.pinned || [])
  const chosen = new Set<string>(pins)
  const pick = (list: Memory[], n: number) => list.slice(-n).forEach((m) => chosen.add(m.id))
  for (const layer of layers)
    pick(
      valid.filter((m) => m.layer === layer),
      3,
    )
  if (task)
    pick(
      valid.filter((m) => m.task === task),
      12,
    )
  for (const hit of matches) chosen.add(hit.id)
  pick(valid, 8)
  const rev = valid.filter((m) => chosen.has(m.id)).reverse()
  const priority = (m: Memory) =>
    pins.has(m.id)
      ? 6
      : m.layer === '接力' && m.task === (task || '')
        ? 5
        : relevant.has(m.id)
          ? 4 - relevant.get(m.id)!.order * 0.1
          : m.supersedes && m.confirmed
            ? 3
            : m.task === task && m.layer !== '原始'
              ? 2
              : m.layer === '偏好' || m.layer === '能力'
                ? 1
                : 0
  rev.sort((a, b) => priority(b) - priority(a))
  let remain = 20000
  const memory: Memory[] = []
  for (const m of rev) {
    if (remain < 1) break
    const cap = pins.has(m.id) ? 1200 : m.layer === '原始' ? 2400 : 1280
    const hit = relevant.get(m.id)
    const from = hit ? Math.max(0, Math.min(m.text.length - cap, hit.at - Math.floor(cap * 0.3))) : 0
    const text =
      m.text.length > cap
        ? hit
          ? (from ? '…' : '') + m.text.slice(from, from + cap - 2) + '…'
          : m.text.slice(0, Math.floor(cap * 0.52)) + '…' + m.text.slice(-Math.floor(cap * 0.45))
        : m.text
    memory.push({ ...m, text: text.slice(0, remain) })
    remain -= text.length
  }
  const order = new Map(c.entries.map((id, i) => [id, i]))
  memory.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
  const correct = new Map(history.filter((m) => m.supersedes).map((m) => [m.supersedes!, m]))
  const correctedLogs = new Map<string, string>()
  if (correct.size)
    for (const item of history) {
      const log = item.source.find((s) => s.startsWith('log:'))
      if (!log || !correct.has(item.id)) continue
      let updated = item
      const visited = new Set<string>()
      while (correct.has(updated.id) && !visited.has(updated.id)) {
        visited.add(updated.id)
        updated = correct.get(updated.id)!
      }
      correctedLogs.set(log.slice(4), updated.text)
    }
  const classroom = events(d, c).filter((n) => n.thread === mainThread)
  const recentRoom = classroom.findLast((n) => !task || n.task === task)?.session
  const lesson = classroom.filter((n) => n.session === recentRoom)
  return {
    course: c.id,
    title: c.title,
    ...(lesson.length
      ? {
          classroom: {
            session: recentRoom,
            goal: lesson[0].text.slice(0, 500),
            status: sessionStatus(lesson),
            latest: lesson.at(-1)!.id,
            next: lesson.findLast((n) => n.next)?.next?.slice(0, 600),
            pending: questionBook(lesson)
              .filter((q) => !q.grade)
              .slice(-16)
              .map((q) => ({
                node: q.question.id,
                no: q.question.exercise!.no,
                stage: q.question.exercise!.stage,
                submitted: !!q.answer,
              })),
          },
        }
      : {}),
    branch: c.branch,
    checkpoint: c.head,
    exam: c.exam,
    schedule: scheduleContext(d, c),
    today: dayKey(),
    focus: task ? d.task(c, task) : null,
    taskCount: c.tasks.length,
    nextTaskOffset: taskOffset + 100 < c.tasks.length ? taskOffset + 100 : null,
    tasks: c.tasks.slice(taskOffset, taskOffset + 100).map((t) => ({
      id: t.id,
      chapter: t.chapter,
      title: t.title,
      completed: t.done,
      status: taskStatus(t),
      due: t.date || null,
      training: trainingDay(c, t, dayKey()),
      estimated: t.minutes,
      mastery: t.mastery,
    })),
    nextSlots: c.slots.slice(0, 24),
    recentStudy: c.logs
      .slice(-8)
      .map((l) => ({ ...l, detail: (correctedLogs.get(l.id) ?? l.detail).slice(-600) })),
    priorityMemory: memory.filter((m) => pins.has(m.id)).map((m) => m.id),
    recalledMemory: memory.filter((m) => relevant.has(m.id)).map((m) => m.id),
    milestones: (c.bookmarks || []).filter((b) => !task || !b.task || b.task === task).slice(-10),
    materials: c.materials.map((m) => ({
      name: m.name,
      id: m.id,
      task: m.task,
      version: m.versions.at(-1),
      tags: m.tags,
      note: m.note.slice(0, 260),
    })),
    memory,
    recordCount: valid.length,
    shown: memory.length,
  }
}
export function proposal(d: Lab, c: Course, kind: string, body: Row, referenceDay = dayKey()) {
  const id = uid()
  const requested =
    kind === 'add_tasks' || kind === 'manage_training' ? pinTrainingDays(body, referenceDay) : body
  d.run(
    'INSERT INTO changesets VALUES(?,?,?,?,?,?,?)',
    id,
    c.id,
    c.branch,
    kind,
    JSON.stringify(requested),
    now(),
    c.head,
  )
  d.bump()
  return { pending: true, id, message: '草案待本人确认，原进度未改变' }
}
export function decide(d: Lab, a: Row) {
  return d.tx(() => {
    d.assertRev(a.revision)
    const r = d.get('SELECT * FROM changesets WHERE id=?', txt(a.id, 64, true))
    check(r, '未找到草案', 404)
    const c = d.course(r.course)
    check(c.branch === r.branch, '路线已切换', 409)
    if (a.accept === true) {
      const b = JSON.parse(r.body)
      check(r.head === c.head || a.reconfirmed === true, '生成草案后进度已改变，请重新核对后确认', 409)
      if (r.kind === 'update_progress') d.progress(c, b)
      else if (r.kind === 'update_plan') {
        validateSlots(d.courses(), d.budget(), dayKey(), [
          ...d
            .courses()
            .filter((x) => x.id !== c.id)
            .flatMap((x) => x.slots.filter((s) => s.day >= dayKey())),
          ...b.slots,
        ])
        c.slots = b.slots
      } else if (r.kind === 'add_tasks') {
        check(Array.isArray(b.tasks) && b.tasks.length > 0 && b.tasks.length <= 16, '没有可采纳的练习')
        const applied = changeCourse(
          d,
          c,
          { ...b, taskUpdates: b.taskUpdates || [], invalidSchedule: false },
          '',
          undefined,
          true,
        )
        check(applied.changes.length > 0, applied.errors[0] || '没有可新增或调整的任务')
        if (applied.errors.length)
          d.remember(c, {
            layer: '过程',
            role: 'system',
            confirmed: false,
            text: applied.notes.join('\n'),
            source: b.source ? [b.source] : [],
          })
      } else if (r.kind === 'manage_training') {
        const applied = changeCourse(d, c, { ...b, invalidSchedule: false }, '', undefined, true)
        check(!applied.errors.length, applied.errors[0] || '请核对训练建议')
        check(applied.changes.length > 0, '没有可执行的变更')
      } else throw new Problem('未支持的草案')
      d.save(c, '采用教学建议', true)
    } else d.bump()
    d.run('DELETE FROM changesets WHERE id=?', r.id)
    return { accepted: a.accept === true }
  })
}
export type Grant = {
  id: string
  label: string
  course: string
  branch: string
  scope: string
  expires: number
}
export async function invoke(d: Lab, lib: Library, g: Grant, name: Name, input: Row, request?: string) {
  check(Object.hasOwn(specs, name), '未识别的接口', 404)
  const spec = specs[name]
  const decoded = spec.schema.safeParse(input)
  check(decoded.success, '参数格式不符：' + (decoded.error?.issues[0]?.path.join('.') || name))
  const a = decoded.data as Row,
    c = d.course(a.course)
  check(
    g.expires > Date.now() &&
      !d.get('SELECT archived FROM courses WHERE id=?', c.id)?.archived &&
      g.course === c.id &&
      g.branch === c.branch &&
      (!a.branch || a.branch === c.branch),
    '该授权与活动课程路线不符或已过期',
    403,
  )
  const write = 'write' in spec
  if (write) {
    check(g.scope === 'write', '仅授予了读取权限', 403)
    check(request && /^[A-Za-z0-9._-]{8,100}$/.test(request), '写操作需要唯一的 Idempotency-Key')
    const digest = hash(JSON.stringify([name, a]))
    const prev = d.get('SELECT body,answer FROM invocations WHERE client=? AND request=?', g.id, request)
    if (prev) {
      check(prev.body === digest && prev.answer, '该请求已在处理或请求编号重复，请核对状态', 409)
      return JSON.parse(prev.answer)
    }
    d.run('INSERT INTO invocations VALUES(?,?,?,?)', g.id, request, digest, '')
  }
  const work = async () => {
    switch (name) {
      case 'manage_training': {
        check(a.tasks.length || a.taskUpdates.length || a.plan?.length, '请指定任务或计划')
        return proposal(d, c, name, a)
      }
      case 'get_learning_flow': {
        if (a.checkpoint) {
          check(
            visible(d, c).some((p) => p.id === a.checkpoint),
            '该节点不在当前路线',
            403,
          )
          Object.assign(c, d.body(a.checkpoint, c.id), { head: a.checkpoint })
        }
        return readFlow(d, c, a)
      }
      case 'get_learning_context':
        return context(d, c, a.task, a.query, a.taskOffset)
      case 'resume_learning': {
        const list = visible(d, c)
        if (a.checkpoint) {
          check(
            list.some((p) => p.id === a.checkpoint),
            '该节点不在当前路线',
            403,
          )
          Object.assign(c, d.body(a.checkpoint, c.id), { head: a.checkpoint })
        }
        return {
          ...context(d, c, a.task),
          checkpoints: a.checkpoint
            ? list.slice(
                list.findIndex((p) => p.id === a.checkpoint),
                list.findIndex((p) => p.id === a.checkpoint) + 60,
              )
            : list.slice(0, 60),
        }
      }
      case 'search_memory': {
        let mem = d.memories(c)
        if (!a.includeSuperseded) mem = currentMemory(mem)
        if (a.before) {
          const pos = mem.findIndex((m) => m.id === a.before)
          check(pos >= 0, '找不到该条记录')
          mem = mem.slice(0, pos)
        }
        return mem
          .filter(
            (m) =>
              (!a.task || m.task === a.task) &&
              (!a.query || m.text.toLowerCase().includes(a.query.toLowerCase())) &&
              (!a.layer || m.layer === a.layer),
          )
          .slice(-60)
      }
      case 'search_materials':
        return lib.search(c, a.query, a.limit)
      case 'read_material': {
        const m = d.resolve(c, a.version)
        const clauses = ['version=?', 'ord>=?'],
          params: any[] = [a.version, a.from]
        if (a.page) {
          clauses.push('(loc LIKE ? OR loc LIKE ?)')
          params.push('第 ' + a.page + ' 页%', '第 ' + a.page + ' 张%')
        }
        if (a.section) {
          clauses.push('instr(lower(loc),lower(?))>0')
          params.push(a.section)
        }
        if (a.start != null && a.end != null) check(a.end >= a.start, '时间范围结束点不得早于开始点')
        if (a.start != null) {
          clauses.push('end>=?')
          params.push(a.start)
        }
        if (a.end != null) {
          clauses.push('start<=?')
          params.push(a.end)
        }
        return {
          version: a.version,
          name: m.name,
          parts: d.all(
            'SELECT ord,loc,body,start,end FROM parts WHERE ' +
              clauses.join(' AND ') +
              ' ORDER BY ord LIMIT ?',
            ...params,
            a.limit,
          ),
        }
      }
      case 'append_memory':
        return d.tx(() => {
          const refs = []
          for (const source of a.source as string[]) {
            if (!source.startsWith('part:')) continue
            const pieces = source.split(':')
            check(pieces.length === 3 && /^\d{1,8}$/.test(pieces[2]), '请提供准确的片段引用')
            const version = pieces[1],
              ord = Number(pieces[2]),
              m = d.resolve(c, version)
            const part = d.get('SELECT loc,start FROM parts WHERE version=? AND ord=?', version, ord)
            check(part, '这份资料没有所引用的片段')
            refs.push({
              cite: 'M' + (refs.length + 1),
              version,
              ord,
              loc: part.loc,
              start: part.start,
              name: m.name,
            })
          }
          const m = d.remember(c, {
            layer: a.layer,
            task: a.task,
            source: a.source,
            text: a.text,
            agent: g.label,
            role: 'assistant',
            confirmed: false,
          })
          if (refs.length) d.set('citations:' + m.id, refs)
          return { id: m.id, head: d.save(c, '外部助手 · ' + m.layer + '记录', true) }
        })
      case 'create_checkpoint':
        return d.tx(() => ({ head: d.save(c, a.label, true) }))
      case 'update_progress': {
        const t = d.task(c, a.task)
        check(a.credit <= t.minutes - t.done, '建议完成量超过剩余量')
        return proposal(d, c, name, a)
      }
      case 'update_plan':
        check(
          a.slots.every((s: Row) => s.course === c.id && c.tasks.some((t) => t.id === s.task)),
          '不能修改未授权课程',
        )
        return proposal(d, c, name, a)
      case 'add_material': {
        check(!!a.text !== !!a.base64, '请选择一种内容形式')
        if (a.id) check(a.previous, '追加资料版本需要 previous 版本号')
        const b = a.text ? Buffer.from(a.text) : Buffer.from(a.base64, 'base64')
        return lib.importStream({ ...a, branch: c.branch }, a.name, Readable.from([b]), b.length)
      }
    }
  }
  try {
    const result = await work()
    if (write)
      d.run(
        'UPDATE invocations SET answer=? WHERE client=? AND request=?',
        JSON.stringify(result),
        g.id,
        request!,
      )
    return result
  } catch (e) {
    if (write) d.run("DELETE FROM invocations WHERE client=? AND request=? AND answer=''", g.id, request!)
    throw e
  }
}
