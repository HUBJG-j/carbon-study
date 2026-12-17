import { z } from 'zod'
import { Readable } from 'node:stream'
import { Lab, check, Problem, uid, txt, now, hash, type Row } from './core.ts'
import { Library } from './library.ts'
import { layers, dayKey, validateSlots, type Course, type Memory } from '../shared.ts'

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
  get_learning_context: {
    help: '获取当前课程、任务、相关记忆和教学接力摘要。',
    schema: z.object({ ...common, task, query: query.optional() }),
  },
  search_materials: {
    help: '在当前路线资料中混合搜索，返回可定位的版本、页码或时间。',
    schema: z.object({ ...common, query, limit: z.number().int().min(1).max(40).default(12) }),
  },
  read_material: {
    help: '按版本、片段序号、页码或秒数范围读取资料原文。',
    schema: z.object({
      ...common,
      version: key,
      from: z.number().int().positive().default(1),
      limit: z.number().int().min(1).max(100).default(20),
      page: z.number().int().positive().optional(),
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
export function context(d: Lab, c: Course, task?: string, q?: string) {
  if (task) d.task(c, task)
  const valid = currentMemory(d.memories(c)),
    terms = (q || '')
      .toLowerCase()
      .split(/[\s，。！？]+/)
      .filter(Boolean)
  const chosen = new Set<string>()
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
  if (terms.length)
    pick(
      valid.filter((m) => terms.some((t) => m.text.toLowerCase().includes(t))),
      6,
    )
  pick(valid, 8)
  const rev = valid.filter((m) => chosen.has(m.id)).reverse()
  let remain = 20000
  const memory: Memory[] = []
  for (const m of rev) {
    if (remain < 1) break
    const text = m.text.length > 3200 ? m.text.slice(0, 1600) + '…' + m.text.slice(-1400) : m.text
    memory.unshift({ ...m, text: text.slice(0, remain) })
    remain -= text.length
  }
  return {
    course: c.id,
    title: c.title,
    branch: c.branch,
    checkpoint: c.head,
    exam: c.exam,
    today: dayKey(),
    focus: task ? d.task(c, task) : null,
    tasks: c.tasks
      .slice(0, 100)
      .map((t) => ({
        id: t.id,
        chapter: t.chapter,
        title: t.title,
        completed: t.done,
        estimated: t.minutes,
        mastery: t.mastery,
      })),
    nextSlots: c.slots.slice(0, 24),
    recentStudy: c.logs.slice(-8).map((l) => ({ ...l, detail: l.detail.slice(-600) })),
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
export function proposal(d: Lab, c: Course, kind: string, body: Row) {
  const id = uid()
  d.run(
    'INSERT INTO changesets VALUES(?,?,?,?,?,?,?)',
    id,
    c.id,
    c.branch,
    kind,
    JSON.stringify(body),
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
      case 'get_learning_context':
        return context(d, c, a.task, a.query)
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
          const m = d.remember(c, {
            layer: a.layer,
            task: a.task,
            source: a.source,
            text: a.text,
            agent: g.label,
            role: 'assistant',
            confirmed: false,
          })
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
