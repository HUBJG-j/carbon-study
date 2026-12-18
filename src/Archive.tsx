import { PageGallery } from './PhotoPages.tsx'
import { useEffect, useState } from 'react'
import { ResourcePanel } from './Research.tsx'
import {
  Pencil,
  Plus,
  GitBranch,
  GitCompare,
  ArchiveRestore,
  CheckCircle2,
  Search,
  NotebookPen,
  ArrowRight,
  Save,
  FileText,
  Pin,
  PinOff,
  Bookmark,
  Workflow,
} from 'lucide-react'
import { type State, type Memory, layers, progress, total } from '../shared.ts'
import {
  useLab,
  useHistory,
  api,
  Heading,
  Modal,
  Submit,
  Empty,
  SelectCourse,
  SelectTask,
  NoCourse,
  when,
  type Item,
  type DialogState,
} from './ui.tsx'
export const teacherName = (id?: string) =>
  (({ codex: 'Codex', dsh: 'DSH', antigravity: 'Antigravity', manual: '手动导入' }) as Item)[id || ''] ||
  '自定义助手'
export function ArchivePage() {
  const { data, course: c, open, go, notice, act, route, lead } = useLab()
  const [view, setView] = useState('学习记忆'),
    [filter, filterBy] = useState('全部'),
    [q, setQ] = useState(''),
    [task, selectTask] = useState(''),
    [showHistory, show] = useState(false)
  const h = useHistory(c)
  useEffect(() => {
    setQ('')
    filterBy('全部')
    selectTask(c?.tasks.some((t) => t.id === route[2]) ? route[2] : '')
  }, [c?.id, c?.branch, route[2]])
  if (!c)
    return (
      <>
        <Heading title="训练档案" />
        <NoCourse />
      </>
    )
  const branch = c.branches.find((b) => b.id === c.branch)!
  const replaced = new Set(h.memories.map((m) => m.supersedes).filter(Boolean))
  const list = h.memories
    .filter(
      (m) =>
        (showHistory || !replaced.has(m.id)) &&
        (filter === '全部' || m.layer === filter) &&
        (!task || m.task === task) &&
        m.text.toLowerCase().includes(q.toLowerCase()),
    )
    .reverse()
    .sort((a, b) => Number(c.pinned?.includes(b.id) ?? false) - Number(c.pinned?.includes(a.id) ?? false))
  const index = new Map(h.checkpoints.map((cp) => [cp.id, cp]))
  const visible = new Set<string>()
  for (let id: string | null = c.head; id; id = index.get(id)?.parent || null) {
    if (visible.has(id)) break
    visible.add(id)
  }
  return (
    <>
      <Heading title="训练档案" subtitle="每次学习都有记录，旧存档可以另开一条学习路线。">
        <SelectCourse id={c.id} onChange={(id) => go('archive', id)} />
        <button className="secondary" onClick={() => go('flow', c.id)}>
          <Workflow />
          课程流程图
        </button>
        <button className="primary" onClick={() => open('savepoint', { course: c.id })}>
          <Save />
          手动存档
        </button>
      </Heading>
      <div className="panel routecard">
        <div className="row wrap">
          <div className="inline gap12">
            <span className="pastel">
              <GitBranch />
            </span>
            <div>
              <h3>{branch.label}</h3>
              <p>
                {h.memories.length} 条记忆 · {visible.size} 个历史节点 · {c.branches.length} 条路线
              </p>
            </div>
          </div>
          <div className="actions">
            <select
              aria-label="切换学习路线"
              value={c.branch}
              onChange={(e) =>
                open('confirm', {
                  title: '切换学习路线？',
                  message: '当前路线会完整保留。切换后，课程任务、资料和教学上下文将使用所选路线的进度。',
                  a: { op: 'switch', course: c.id, target: e.target.value },
                })
              }
            >
              {c.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.label}
                </option>
              ))}
            </select>
            <button className="secondary" onClick={() => open('fork', { course: c.id, checkpoint: c.head })}>
              <GitBranch />
              新建路线
            </button>
          </div>
        </div>
        <details>
          <summary>导出本路线的学习档案</summary>
          <p className="mt8">
            只导出当前路线及其祖先节点。JSON 含各版学习状态、纠正记录和资料指纹，Markdown
            只含当前有效内容。原件另存于资料库，导出文件未加密。
          </p>
          <div className="actions mt12">
            <a className="secondary" href={'/api/export/' + c.id + '/md?head=' + c.head}>
              下载 Markdown
            </a>
            <a className="secondary" href={'/api/export/' + c.id + '/json?head=' + c.head}>
              下载 JSON
            </a>
            {data.local && (
              <button
                className="quiet"
                onClick={() =>
                  open('confirm', {
                    title: '在主库留存可读副本？',
                    message:
                      '本节点的 Markdown 和 JSON 分别保存在 memory 和 checkpoints，文件名称使用课程和节点编号。不会上传到云端。',
                    cb: async () => {
                      await api('settings/save-route', { course: c.id, head: c.head })
                      notice('可读副本已存入主库')
                    },
                  })
                }
              >
                保留本机副本
              </button>
            )}
          </div>
        </details>
      </div>
      <section className="panel mt">
        <div className="row wrap">
          <div className="switches">
            {['学习记忆', '历史存档', '学习路线'].map((s) => (
              <button key={s} className={view === s ? 'chosen' : ''} onClick={() => setView(s)}>
                {s}
              </button>
            ))}
          </div>
          {view === '学习记忆' && (
            <button className="quiet" onClick={() => open('memory', { course: c.id, task })}>
              <Plus />
              添加记忆
            </button>
          )}
        </div>
        {view === '学习记忆' ? (
          <>
            <div className="row wrap mt">
              <div className="searchinput">
                <Search />
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="检索课程记忆与教学对话"
                />
              </div>
              <SelectTask course={c} id={task} onChange={selectTask} />
              <select aria-label="记忆层" value={filter} onChange={(e) => filterBy(e.target.value)}>
                {['全部', ...layers].map((layer) => (
                  <option value={layer} key={layer}>
                    {layer === '全部' ? '全部记忆' : layer + '记忆'}
                  </option>
                ))}
              </select>
            </div>
            <label className="checkbox mt12">
              <input type="checkbox" checked={showHistory} onChange={(e) => show(e.target.checked)} />
              包含已纠正的原记录
            </label>
            {list.length ? (
              list.map((m) => {
                const refs = m.source
                  .map((ref) => h.memories.find((item) => item.id === ref))
                  .filter(Boolean) as Memory[]
                const cites = h.citations[m.id] || refs.flatMap((ref) => h.citations[ref.id] || [])
                const pinned = c.pinned?.includes(m.id)
                const log = c.logs.find((l) => m.source.includes('log:' + l.id))
                const lesson = m.source.find((s) => s.startsWith('lesson:'))?.slice(7)
                const src = c.materials.filter((x) => x.versions.some((v) => m.source.includes('file:' + v)))
                return (
                  <article className={'record ' + (pinned ? 'pinned' : '')} key={m.id}>
                    <div className="row wrap">
                      <div className="inline wrap">
                        <span className="tag">{m.layer}</span>
                        <b>
                          {m.role === 'user' ? '我' : m.role === 'system' ? '训练台' : teacherName(m.agent)}
                        </b>
                        <small>
                          {when(m.at)} ·{' '}
                          {replaced.has(m.id) ? '已有纠正' : m.confirmed ? '本人记录' : '待确认'}{' '}
                          {m.task ? ' · ' + (c.tasks.find((t) => t.id === m.task)?.title || '历史任务') : ''}
                        </small>
                      </div>
                      {!replaced.has(m.id) && (
                        <div className="actions">
                          <button
                            className="quiet"
                            aria-pressed={!!pinned}
                            onClick={() =>
                              act(
                                { op: 'memory.pin', id: m.id, course: c.id, pin: !pinned },
                                pinned ? '已取消置顶' : '已加入每次教学的重点记忆',
                              )
                            }
                          >
                            {pinned ? <PinOff /> : <Pin />}
                            {pinned ? '取消置顶' : '置顶'}
                          </button>
                          <button
                            className="quiet"
                            onClick={() => open('memory', { course: c.id, task: m.task, m })}
                          >
                            {m.confirmed ? <Pencil /> : <CheckCircle2 />}
                            {m.confirmed ? '纠正' : '核对'}
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="pre mt12">{m.text}</div>
                    {!!m.images?.length && <PageGallery course={c} session="assist" ids={m.images} />}
                    {h.workspaces?.[m.id] && <ResourcePanel course={c} record={h.workspaces[m.id]} />}
                    {lesson && (
                      <button
                        className="textbtn mt8"
                        onClick={async () => {
                          const scope = { course: c.id, branch: c.branch }
                          const target = await api('classroom/locate', { ...scope, node: lesson })
                          lead({ ...scope, session: target.session, focus: target.focus })
                        }}
                      >
                        <Workflow />
                        定位课堂原文
                      </button>
                    )}
                    {(refs.length > 0 || cites.length > 0 || !!log || src.length > 0 || m.supersedes) && (
                      <details>
                        <summary>查看依据与来源</summary>
                        {m.supersedes && (
                          <div className="note">
                            原记录：{h.memories.find((x) => x.id === m.supersedes)?.text}
                          </div>
                        )}
                        {log && (
                          <p>
                            来自 {when(log.at)} 的学习记录 · {log.minutes} 分钟
                          </p>
                        )}
                        {refs.map((r) => (
                          <p key={r.id}>
                            {when(r.at)} · {r.text.slice(0, 800)}
                          </p>
                        ))}
                        {src.map((i) => (
                          <button
                            className="quiet"
                            key={i.id}
                            onClick={() =>
                              go(
                                'reader',
                                c.id,
                                i.versions.find((v) => m.source.includes('file:' + v))!,
                              )
                            }
                          >
                            <FileText />
                            {i.name}
                          </button>
                        ))}
                        {cites.map((ref) => (
                          <button
                            key={ref.cite}
                            className="quiet"
                            disabled={!data.versions[ref.version]}
                            onClick={() => go('reader', c.id, ref.version, String(ref.ord))}
                          >
                            {ref.cite} · {ref.name} · {ref.loc}
                          </button>
                        ))}
                      </details>
                    )}
                  </article>
                )
              })
            ) : (
              <Empty
                title="这里还没有匹配的记忆"
                icon={<NotebookPen />}
                detail="自己写下的学习记录和助手的教学内容会分别留存。"
              />
            )}
          </>
        ) : view === '历史存档' ? (
          <div className="timeline">
            {h.checkpoints
              .filter((cp) => visible.has(cp.id))
              .map((cp) => (
                <article className="record" key={cp.id}>
                  <div className="row wrap">
                    <div>
                      <div className="inline">
                        <span className="tag">{cp.id === c.head ? '当前' : cp.manual ? '重要' : '自动'}</span>
                        <b>{cp.label}</b>
                      </div>
                      <small>
                        {when(cp.at)} · {c.branches.find((b) => b.id === cp.branch)?.label}
                      </small>
                    </div>
                    <div className="actions">
                      <button className="quiet" onClick={() => open('compare', { course: c.id, cp })}>
                        <GitCompare />
                        对比
                      </button>
                      <button
                        className="secondary"
                        onClick={() => open('fork', { course: c.id, checkpoint: cp.id })}
                      >
                        <ArchiveRestore />
                        从这里继续
                      </button>
                    </div>
                  </div>
                </article>
              ))}
          </div>
        ) : (
          c.branches.map((b) => (
            <div className="record row wrap" key={b.id}>
              <div>
                <h3>{b.label}</h3>
                <small>
                  {b.fork ? '源自：' + (index.get(b.fork)?.label || '历史节点') : '最初的学习路线'}
                </small>
              </div>
              {b.id === c.branch ? (
                <span className="tag">当前路线</span>
              ) : (
                <button
                  className="secondary"
                  onClick={() =>
                    open('confirm', {
                      title: '切换到「' + b.label + '」？',
                      message: '保留当前路线。切换后会加载目标路线的完整学习档案。',
                      a: { op: 'switch', course: c.id, target: b.id },
                    })
                  }
                >
                  切换到此路线
                  <ArrowRight />
                </button>
              )}
            </div>
          ))
        )}
      </section>
    </>
  )
}
export function ArchiveForm({ x }: { x: DialogState }) {
  const { data, close, act, open, notice } = useLab()
  const c = data.courses.find((c) => c.id === x.course)
  const [task, setTask] = useState(c?.tasks.some((t) => t.id === x.task) ? x.task || '' : '')
  const [snapshot, set] = useState<{ state: State; memories: Memory[] }>()
  useEffect(() => {
    if (x.type === 'compare')
      api<any>('checkpoint/' + x.course + '/' + x.cp.id)
        .then(set)
        .catch((e) => notice(e.message))
  }, [x.type])
  if (!c) return null
  if (x.type === 'compare') {
    const render = (s: State, caption: string) => (
      <div className="note">
        <b>{caption}</b>
        <p>
          任务 {s.tasks.length} · 进度 {progress(s.tasks)}%
        </p>
        <p>已学习 {total(s.logs.map((l) => l.minutes))} 分钟</p>
        <p>
          资料 {s.materials.length} · 记忆 {s.entries.length}
        </p>
      </div>
    )
    return (
      <Modal title="与当前进度对比" close={close} size="wide">
        {snapshot ? (
          <>
            <div className="two">
              {render(snapshot.state, x.cp.label)}
              {render(c, '当前进度')}
            </div>
            <h3 className="mt">任务变化</h3>
            {[...new Set([...c.tasks, ...snapshot.state.tasks].map((t) => t.id))].map((id) => {
              const a = snapshot.state.tasks.find((t) => t.id === id),
                b = c.tasks.find((t) => t.id === id)
              return (
                <div key={id} className="line row">
                  <span>{b?.title || a?.title}</span>
                  <small>
                    {a ? a.done + '/' + a.minutes : '未添加'} → {b ? b.done + '/' + b.minutes : '已移除'}
                  </small>
                </div>
              )
            })}
            <h3 className="mt">资料版本变化</h3>
            {[...new Set([...snapshot.state.materials, ...c.materials].map((m) => m.id))].map((id) => {
              const a = snapshot.state.materials.find((m) => m.id === id),
                b = c.materials.find((m) => m.id === id)
              return (
                <div className="line row" key={id}>
                  <span>{b?.name || a?.name}</span>
                  <small>
                    {a ? 'V' + a.versions.length : '未添加'} → {b ? 'V' + b.versions.length : '已移除'}
                    {a && b && a.versions.at(-1) !== b.versions.at(-1) ? ' · 内容有更新' : ''}
                  </small>
                </div>
              )
            })}
            {!c.materials.length && !snapshot.state.materials.length && <small>这两个节点都没有资料。</small>}
            <h3 className="mt">记忆与书签</h3>
            <p>
              置顶 {snapshot.state.pinned?.length || 0} → {c.pinned?.length || 0} 条 · 书签{' '}
              {snapshot.state.bookmarks?.length || 0} → {c.bookmarks?.length || 0} 个
            </p>
            <div className="note">
              存档时的最近记忆：{snapshot.memories.at(-1)?.text.slice(0, 500) || '暂无'}
            </div>
          </>
        ) : (
          <p>读取存档…</p>
        )}
        <div className="dialog-buttons">
          <div className="spacer" />
          <button className="primary" onClick={() => open('fork', { course: c.id, checkpoint: x.cp.id })}>
            从这里新建路线
          </button>
        </div>
      </Modal>
    )
  }
  if (x.type === 'memory')
    return (
      <Modal title={x.m ? '核对与纠正' : '添加记忆'} close={close}>
        <Submit
          submit={x.m ? '确认并保留原记录' : '保存记忆'}
          onSave={async (fd) => {
            await act(
              {
                op: 'memory.add',
                course: c.id,
                task,
                layer: fd.get('layer'),
                text: fd.get('text'),
                supersedes: x.m?.id,
                source: x.m ? [x.m.id] : x.fromAnswer ? [x.fromAnswer] : [],
                version: x.version,
                ord: x.ord,
                pin: fd.get('pin') === 'on',
              },
              '记忆已保存',
            )
            close()
          }}
        >
          <div className="two">
            <label>
              记忆层
              <select name="layer" defaultValue={x.m?.layer || x.layer || '知识'}>
                {layers.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            </label>
            <label>
              关联任务
              <SelectTask course={c} id={task} onChange={setTask} />
            </label>
          </div>
          {x.version && (
            <div className="note">
              <Bookmark /> 来自 {x.file} · {x.loc}
              <p>{String(x.excerpt || '').slice(0, 300)}</p>
            </div>
          )}
          <label>
            内容
            <textarea
              required
              name="text"
              rows={7}
              defaultValue={x.m?.text || x.content}
              placeholder="例如：喜欢先看一个具体例子，再从例子归纳定义。"
            />
          </label>
          {!x.m && (
            <label className="checkbox">
              <input type="checkbox" name="pin" />
              置顶，下一次跨助手接力也会带上这条记录
            </label>
          )}
          {x.m && <small>将以本人确认的记录为准。旧值保留在历史中，不再作为当前记忆。</small>}
        </Submit>
      </Modal>
    )
  const fork = x.type === 'fork'
  return (
    <Modal title={fork ? '新建学习路线' : '命名存档'} close={close}>
      <Submit
        submit={fork ? '创建并切换' : '保存节点'}
        onSave={async (fd) => {
          await act(
            {
              op: fork ? 'fork' : 'checkpoint',
              course: c.id,
              checkpoint: x.checkpoint,
              label: fd.get('label'),
            },
            fork ? '已切到新路线，原路线完整保留' : '存档已保存',
          )
          close()
        }}
      >
        <p>
          {fork
            ? '从所选节点复制当时的课程资料、进度和记忆。节点之后的内容不会进入新路线。'
            : '保留整门课程当前的任务、排程、资料版本与教学记忆。'}
        </p>
        <label>
          {fork ? '路线名称' : '存档名称'}
          <input
            name="label"
            maxLength={fork ? 60 : 120}
            required
            placeholder={fork ? '例如：考前冲刺' : '例如：第一轮复习结束'}
          />
        </label>
      </Submit>
    </Modal>
  )
}
