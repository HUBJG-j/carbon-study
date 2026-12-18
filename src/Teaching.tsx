import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  Sparkles,
  X,
  ChevronRight,
  Send,
  BookOpen,
  Paperclip,
  Loader2,
  Copy,
  History,
  CornerDownRight,
  FileText,
  RotateCw,
  NotebookPen,
  ClipboardList,
} from 'lucide-react'
import {
  useLab,
  useBusy,
  useHistory,
  api,
  SelectCourse,
  SelectTask,
  Empty,
  Modal,
  Submit,
  when,
  type Item,
} from './ui.tsx'
import { teacherName } from './Archive.tsx'
import { AccessPicker, ResourcePanel, lookupEvidence, jumpEvidence } from './Research.tsx'
import { createPortal } from 'react-dom'
import { PageGallery, PageTray } from './PhotoPages.tsx'
import { PickPicture, type PictureTarget, pastePhoto } from './Picture.tsx'
import { maxPages, type Endpoint } from '../lesson.ts'
import { noAccess } from '../ai-access.ts'
const Picture = lazy(() => import('./Picture.tsx'))
const Rich = lazy(() => import('./Markdown.tsx'))
const tools = [
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'dsh', label: 'DSH' },
]
export function Teaching({ close }: { close: () => void }) {
  const { data, course, route, go, open, reading, refresh, notice } = useLab()
  const [cid, select] = useState(course?.id || '')
  const c = data.courses.find((c) => c.id === cid) || data.courses[0]
  const [task, setTask] = useState(
    route[0] === 'task'
      ? route[2]
      : route[0] === 'reader'
        ? (route[4] && route[4] !== 'course'
            ? route[4]
            : c?.materials.find((m) => m.versions.includes(route[2]))?.task) || ''
        : '',
  )
  const [agent, choose] = useState(''),
    [input, set] = useState(''),
    [fresh, reset] = useState(false),
    [check, review] = useState<Item | null>(null)
  const [health, healthSet] = useState<Item>({})
  const [pages, setPages] = useState<string[]>([])
  const [target, crop] = useState<PictureTarget>()
  const [available, setEndpoints] = useState<Endpoint[]>([])
  const [model, setModel] = useState('')
  const pictures = available.find((v) => v.id === agent)?.models.filter((v) => v.image) || []
  const attach = (file: File) => crop({ file })
  useEffect(() => {
    setPages([])
    crop(undefined)
    review(null)
  }, [c?.id, c?.branch])
  useEffect(() => {
    setModel('')
  }, [agent])
  useEffect(() => {
    if (!pages.length) return
    let current = true
    void api<Endpoint[]>('classroom/options')
      .then((rows) => {
        if (current) setEndpoints(rows)
      })
      .catch(() => {})
    return () => {
      current = false
    }
  }, [!!pages.length, agent])
  const [manual, setManual] = useState(false)
  const [access, grant] = useState(noAccess)
  useEffect(() => {
    grant(noAccess())
  }, [c?.id, c?.branch, agent])
  const [picked, pick] = useState<string[]>(route[0] === 'reader' ? [route[2]] : [])
  const [details, expand] = useState(false),
    { busy, run } = useBusy(),
    h = useHistory(c)
  const scroll = useRef<HTMLDivElement>(null)
  const agents = [...tools, ...data.providers]
  const name = (s: string) =>
    s === 'manual' ? '手动导入' : agents.find((a) => a.id === s)?.label || teacherName(s)
  const chats = h.memories.filter((m) => m.layer === '原始' && (!task || m.task === task))
  const recent = data.jobs.find((j) => j.branch === c?.branch && !j.session)
  const isWorking = ['running', 'submitting'].includes(recent?.status)
  const missing = !!task && !c?.tasks.some((t) => t.id === task)
  const drafts = data.proposals.filter((p) => p.branch === c?.branch)
  function toSource(message: string, marker: string) {
    if (jumpEvidence(h.workspaces?.[message], marker)) return
    const source = h.citations[message]?.find((r) => r.cite === marker)
    if (!c || !source || !data.versions[source.version]) {
      notice('本路线找不到该版资料，请从历史存档查看')
      return
    }
    go('reader', c.id, source.version, String(source.ord), task)
    if (innerWidth <= 900) close()
  }
  useEffect(() => {
    let valid = true
    void api('teach/health')
      .then((s) => {
        if (valid) healthSet(s)
      })
      .catch(() => {})
    return () => {
      valid = false
    }
  }, [])
  useEffect(() => {
    const div = scroll.current
    if (div) div.scrollTop = div.scrollHeight
  }, [chats.length, task, details, isWorking, cid])
  useEffect(() => {
    function onEsc(e: KeyboardEvent) {
      if (e.key === 'Escape' && !check && !manual && !document.querySelector('.dialog')) close()
    }
    window.addEventListener('keydown', onEsc)
    return () => window.removeEventListener('keydown', onEsc)
  }, [check, manual])
  useEffect(() => {
    if (missing) setTask('')
    pick((prev) => prev.filter((v) => c?.materials.some((m) => m.versions.includes(v))))
  }, [c?.branch, c?.head])
  async function prepare(copy = false) {
    if (!c) return
    if (copy && pages.length) throw Error('复制文字不会包含附图，请先移除照片或选择老师预览发送。')
    if (pages.length && agent === 'codex' && !model) throw Error('请在照片上方选择本轮看图模型。')
    const question =
      input.trim() || (pages.length ? '请按页序讲解这些图片。' : '请从上次学习结束的地方继续。')
    const anchor =
      reading.current?.course === c.id &&
      reading.current?.branch === c.branch &&
      picked.includes(reading.current.id)
        ? { ...reading.current }
        : undefined
    const ctx = await api('teach/preview', {
      course: c.id,
      task,
      question,
      materials: picked,
      anchor,
      agent,
      images: pages,
      branch: c.branch,
      model: agent === 'dsh' ? '' : model || pictures[0]?.model || '',
      access,
    })
    if (copy) {
      await navigator.clipboard.writeText(
        '请根据以下档案继续教学：\n' + JSON.stringify(ctx, null, 2) + '\n学生问题：' + question,
      )
      notice('问题与上下文已复制，未调用任何助手')
      return
    }
    review({
      ...ctx,
      question,
      head: c.head,
      branch: c.branch,
      course: c.id,
      materials: [...picked],
      task,
      agent,
      anchor,
      newThread: fresh,
    })
  }
  function research(message: string) {
    if (!c) return
    const work = h.workspaces?.[message],
      prior = work?.request
    if (!prior || !work) return
    if (agent !== prior.agent || JSON.stringify(prior.access) !== JSON.stringify(access)) {
      notice('访问范围已变化。请核对资料权限后重新发送问题。')
      return
    }
    void run(async () => {
      const options = { ...prior, course: c.id, branch: c.branch, head: c.head }
      const ctx = await api('teach/preview', options)
      await api('teach', {
        ...options,
        confirm: true,
        confirmTools: true,
        researchJob: work.job,
        proof: ctx.proof,
      })
      await refresh()
    })
  }
  return (
    <aside className="tutor" role="complementary" aria-label="教学助手">
      <div className="tutorhead row">
        <h2>
          <Sparkles />
          教学助手
        </h2>
        <button className="icon" aria-label="收起教学助手" onClick={close}>
          <X />
        </button>
      </div>
      {!c ? (
        <Empty
          title="先建一门课程"
          detail="教学进度和记忆会跟着课程保存。"
          action={
            <button
              className="primary"
              onClick={() => {
                close()
                open('course')
              }}
            >
              新建课程
            </button>
          }
        />
      ) : (
        <>
          <div className="tutorpicker">
            <div className="two">
              <SelectCourse
                id={c.id}
                onChange={(id) => {
                  select(id)
                  setTask('')
                  pick([])
                  review(null)
                }}
              />
              <SelectTask course={c} id={task} onChange={setTask} />
            </div>
            <div className="row">
              <select value={agent} aria-label="选择教学助手" onChange={(e) => choose(e.target.value)}>
                <option value="">选择教学助手</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                    {health[a.id]?.disabled ? ' · 服务停用' : ''}
                  </option>
                ))}
              </select>
              <button
                className="textbtn"
                onClick={() => {
                  close()
                  go('archive', c.id)
                }}
              >
                <History />
                {c.branches.find((b) => b.id === c.branch)?.label}
              </button>
            </div>
            {health[agent] && !health[agent].ready && (
              <div className="row">
                <small>{health[agent].label}</small>
                <button
                  className="textbtn"
                  onClick={() => run(async () => healthSet(await api('teach/health')))}
                >
                  重新检查
                </button>
              </div>
            )}
          </div>
          <div ref={scroll} className="chatstream">
            {!chats.length && (
              <Empty
                icon={<BookOpen size={32} />}
                title="想从哪里开始？"
                detail="选择一位助手，接着这门课的进度学习。只有确认发送时才会调用。"
                action={
                  <div className="stack">
                    <button
                      className="secondary"
                      onClick={() => set('请根据我最近的记录，从上次没弄懂的地方接着讲。')}
                    >
                      从上次继续
                    </button>
                    <button
                      className="secondary"
                      onClick={() =>
                        set(
                          '根据我的学习进度，给我整理 3 项适合下一步的训练任务，包含章节和预计分钟，作为待确认的练习清单。',
                        )
                      }
                    >
                      <ClipboardList />
                      安排下一轮练习
                    </button>
                  </div>
                }
              />
            )}
            {chats.map((m) => (
              <article key={m.id} className={'chat ' + m.role}>
                <div className="row">
                  <b>{m.role === 'user' ? '我' : name(m.agent || '')}</b>
                  <small>{when(m.at)}</small>
                </div>
                {m.role === 'user' ? (
                  <>
                    <div className="pre">{m.text}</div>
                    <PageGallery course={c} session="assist" ids={m.images || []} />
                  </>
                ) : (
                  <Suspense fallback={<div className="pre">{m.text}</div>}>
                    <Rich
                      text={m.text}
                      sources={{
                        ...Object.fromEntries(
                          (h.citations[m.id] || []).map((r) => [r.cite, r.name + ' · ' + r.loc]),
                        ),
                        ...lookupEvidence(h.workspaces?.[m.id]),
                      }}
                      jump={(id) => toSource(m.id, id)}
                    />
                  </Suspense>
                )}
                {h.workspaces?.[m.id] && (
                  <ResourcePanel
                    course={c}
                    record={h.workspaces[m.id]}
                    busy={busy || isWorking}
                    proceed={
                      h.workspaces[m.id].job === recent?.id && m.agent === agent
                        ? () => research(m.id)
                        : undefined
                    }
                  />
                )}
                {m.role === 'assistant' && (
                  <div className="inline wrap mt8">
                    <button
                      className="quiet"
                      onClick={() =>
                        open('upload', {
                          course: c.id,
                          task: m.task,
                          mode: '笔记',
                          title: (c.tasks.find((t) => t.id === m.task)?.title || c.title) + ' · 教学笔记',
                          content: m.text,
                          readAfter: false,
                        })
                      }
                    >
                      <NotebookPen />
                      存为笔记
                    </button>
                    <button
                      className="quiet"
                      onClick={() =>
                        open('memory', {
                          course: c.id,
                          task: m.task,
                          layer: '知识',
                          content: m.text,
                          fromAnswer: m.id,
                        })
                      }
                    >
                      摘到记忆
                    </button>
                  </div>
                )}
                {h.citations[m.id]?.length > 0 && (
                  <div className="citations">
                    <small>本轮提供的原文</small>
                    {h.citations[m.id].map((r) => (
                      <button
                        className="textbtn"
                        key={r.cite}
                        disabled={!data.versions[r.version]}
                        onClick={() => toSource(m.id, r.cite)}
                      >
                        <FileText />
                        {r.cite} · {r.name} · {r.loc}
                      </button>
                    ))}
                  </div>
                )}
              </article>
            ))}
            {isWorking && (
              <div className="info inline">
                <Loader2 className="spin" />
                {name(recent!.agent)} · {recent!.detail}
              </div>
            )}
            {recent?.status === 'review' && (
              <div className="warning">
                <b>{name(recent.agent)} · 请核对原端</b>
                <p>{recent.detail}</p>
                <button
                  className="quiet"
                  onClick={() =>
                    run(async () => {
                      await api('teach/status', { id: recent.id })
                      await refresh()
                    })
                  }
                >
                  <RotateCw />
                  仅查询原任务
                </button>
              </div>
            )}
            {drafts.map((p) => (
              <div className="note" key={p.id}>
                一份待确认的
                {p.kind === 'update_plan'
                  ? '排程'
                  : p.kind === 'add_tasks'
                    ? '练习清单'
                    : p.kind === 'manage_training'
                      ? '任务与排程'
                      : '进度'}
                建议
                <button
                  className="quiet"
                  onClick={() => {
                    close()
                    open('proposal', { p })
                  }}
                >
                  查看
                  <ChevronRight />
                </button>
              </div>
            ))}
          </div>
          <div className="composer">
            {details && (
              <div className="materials-select">
                <AccessPicker course={c} value={access} apply={grant} />
                <label className="checkbox">
                  <input type="checkbox" checked={fresh} onChange={(e) => reset(e.target.checked)} />
                  新开会话，仍使用当前课程档案
                </label>
                <div className="mt12">
                  <small>本轮附带的资料片段（最多 6 份）</small>
                </div>
                {!c.materials.length && <p>课程还没有资料。</p>}
                {c.materials.map((m) => {
                  const v = picked.find((id) => m.versions.includes(id)) || m.versions.at(-1)!
                  return (
                    <label className="checkbox" key={m.id}>
                      <input
                        type="checkbox"
                        checked={picked.includes(v)}
                        disabled={!picked.includes(v) && picked.length >= 6}
                        onChange={(e) =>
                          pick(e.target.checked ? [...picked, v] : picked.filter((id) => id !== v))
                        }
                      />
                      {m.name} · V{m.versions.indexOf(v) + 1}
                    </label>
                  )
                })}
              </div>
            )}
            <div className="camera-strip">
              <PickPicture attach={attach} camera label="辅助拍照" />
              <PickPicture attach={attach} label="辅助附图" />
              {pages.length && pictures.length && agent !== 'dsh' ? (
                <select value={model} aria-label="辅助看图模型" onChange={(e) => setModel(e.target.value)}>
                  {agent === 'codex' && <option value="">选择看图模型</option>}
                  {pictures.map((m) => (
                    <option key={m.model} value={m.model}>
                      {m.model || '跟随原端'}
                    </option>
                  ))}
                </select>
              ) : (
                <small>{pages.length ? '请核对老师和图片' : '拍照或附图'}</small>
              )}
            </div>
            <PageTray
              ids={pages}
              course={c}
              session="assist"
              change={setPages}
              replace={(file, i) => crop({ file, replace: i, original: pages[i] })}
              disabled={busy || isWorking}
            />
            {target &&
              createPortal(
                <Suspense fallback={null}>
                  <Picture
                    target={target}
                    close={() => crop(undefined)}
                    session="assist"
                    course={c.id}
                    branch={c.branch}
                    vision
                    save={async (id) => {
                      const next = [...pages]
                      if (target.replace != null) next[target.replace] = id
                      else {
                        if (next.length >= maxPages) throw Error('一次最多添加 12 张照片')
                        next.push(id)
                      }
                      setPages(next)
                    }}
                  />
                </Suspense>,
                document.body,
              )}
            <textarea
              onPaste={(e) => pastePhoto(e, attach)}
              aria-label="向助手提问"
              rows={3}
              value={input}
              onChange={(e) => set(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && input.trim() && agent && !isWorking)
                  void run(() => prepare())
              }}
              placeholder="写下问题，或让助手从上次继续…"
            />
            <div className="row">
              <div className="inline">
                <button className="quiet" onClick={() => expand(!details)}>
                  <Paperclip />
                  资料与权限 {picked.length || ''}
                </button>
                <button
                  className="icon"
                  title="手动复制当前上下文"
                  aria-label="手动复制上下文"
                  onClick={() => run(() => prepare(true))}
                >
                  <Copy />
                </button>
                <button
                  className="icon"
                  title="粘贴外部答复"
                  aria-label="粘贴外部答复"
                  onClick={() => setManual(true)}
                >
                  <CornerDownRight />
                </button>
              </div>
              <button
                className="primary"
                disabled={
                  !agent || busy || isWorking || (!input.trim() && !pages.length) || health[agent]?.disabled
                }
                onClick={() => run(() => prepare())}
              >
                <Send />
                预览发送
              </button>
            </div>
          </div>
          {manual && (
            <Modal title="保存外部教学记录" close={() => setManual(false)}>
              <Submit
                submit="保存到当前路线"
                cancel={() => setManual(false)}
                onSave={async (fd) => {
                  await api('teach/manual', {
                    course: c.id,
                    branch: c.branch,
                    head: c.head,
                    task,
                    agent: 'manual',
                    question: fd.get('question'),
                    response: fd.get('response'),
                    next: fd.get('next'),
                  })
                  await refresh()
                  setManual(false)
                  set('')
                  notice('已保存教学记录，未调用模型')
                }}
              >
                <label>
                  我的问题
                  <textarea required name="question" rows={2} defaultValue={input} />
                </label>
                <label>
                  助手答复
                  <textarea required name="response" rows={6} placeholder="粘贴你从其他助手获得的答复" />
                </label>
                <label>
                  下次怎么继续 <small>可选</small>
                  <textarea name="next" rows={2} />
                </label>
              </Submit>
            </Modal>
          )}
          {check && (
            <Modal title={'发送给 ' + name(check.agent) + '？'} close={() => review(null)}>
              <div className="fields">
                <p>
                  将提交本课档案和所选资料片段。
                  {check.access?.files ? '另附共享目录和已选文件夹的文件清单。' : ''}
                  {check.access?.network ? '联网请求需再核对网址或关键词。' : ''}不自动切换助手。
                </p>
                <div className="note">{check.question}</div>
                {!!check.images?.length && (
                  <>
                    <b>
                      将按顺序发送 {check.images.length} 张照片 {check.model ? ' · ' + check.model : ''}
                    </b>
                    <PageGallery course={c} session="assist" ids={check.images} />
                  </>
                )}
                <div className="inline wrap">
                  <span className="tag">{check.info.shown} 条记忆</span>
                  {check.info.priorityMemory?.length > 0 && (
                    <span className="tag">含 {check.info.priorityMemory.length} 条置顶</span>
                  )}
                  {check.info.recalledMemory?.length > 0 && (
                    <span className="tag">关联 {check.info.recalledMemory.length} 条旧记录</span>
                  )}
                  <span className="tag">{check.refs.length} 个原文片段</span>
                  <span className="tag">{check.newThread ? '新会话' : '优先接续'}</span>
                </div>
                {check.refs.length > 0 && (
                  <div className="boxlist">
                    {check.refs.map((r: Item, i: number) => (
                      <div key={i} className="lineblock">
                        <b>
                          M{i + 1} · {r.name} · {r.loc}
                        </b>
                        <p>{r.body.slice(0, 160)}</p>
                      </div>
                    ))}
                  </div>
                )}
                {check.materials?.some((id: string) => !check.refs.some((r: Item) => r.version === id)) && (
                  <div className="warning">
                    部分资料还没有可用正文，只会带入文件名称和备注，不会发送原件。可等解析完成再试。
                  </div>
                )}
                <details>
                  <summary>查看即将分享的课程数据</summary>
                  <pre className="payload">
                    {JSON.stringify({ archive: check.info, refs: check.refs }, null, 2)}
                  </pre>
                </details>
                {check.head !== c.head && <div className="warning">课程进度发生变化，请返回重新预览。</div>}
              </div>
              <div className="dialog-buttons">
                <div className="spacer" />
                <button className="secondary" onClick={() => review(null)}>
                  取消
                </button>
                <button
                  className="primary"
                  disabled={busy || check.head !== c.head}
                  onClick={() =>
                    run(async () => {
                      const { info, refs, ...send } = check
                      await api('teach', { ...send, confirm: true })
                      setPages([])
                      review(null)
                      set('')
                      reset(false)
                      expand(false)
                      await refresh()
                    })
                  }
                >
                  确认发送
                </button>
              </div>
            </Modal>
          )}
        </>
      )}
    </aside>
  )
}
