import { PickPicture } from './Picture.tsx'
import { MaterialPhoto } from './PhotoPages.tsx'
import { lazy, Suspense, useEffect, useLayoutEffect, useState, useRef } from 'react'
import {
  Upload,
  File,
  FileText,
  FileSpreadsheet,
  FileImage,
  FileAudio,
  FileVideo,
  Globe,
  Plus,
  ChevronRight,
  ChevronLeft,
  Pencil,
  FileCode,
  Search,
  Download,
  RotateCw,
  Pause,
  Play,
  FolderOpen,
  Trash2,
  Loader2,
  ScanText,
  BookmarkPlus,
  NotebookPen,
  Bookmark,
  Save,
} from 'lucide-react'
import { type Version, type Course, sizeLabel } from '../shared.ts'
import {
  useLab,
  api,
  useBusy,
  Modal,
  Submit,
  Heading,
  NoCourse,
  Empty,
  when,
  statusLabel,
  SelectCourse,
  SelectTask,
  urlFile,
  fileIconClass,
  type DialogState,
  type Item,
} from './ui.tsx'
import { CourseForm } from './Courses.tsx'
const RichText = lazy(() => import('./Markdown.tsx'))

const DocIcon = ({ kind }: { kind: string }) => {
  const Ic =
    (
      {
        image: FileImage,
        video: FileVideo,
        audio: FileAudio,
        web: Globe,
        code: FileCode,
        xls: FileSpreadsheet,
        xlsx: FileSpreadsheet,
        file: File,
      } as any
    )[kind] || FileText
  return (
    <span className={'docicon ' + fileIconClass(kind)}>
      <Ic />
    </span>
  )
}
const getStatus = (v: Version) => (
  <span className={'status ' + v.status}>
    {statusLabel(v.status)}
    {['processing', 'paused'].includes(v.status) ? ' ' + v.progress + '%' : ''}
  </span>
)
export function UploadForm({ x }: { x: DialogState }) {
  const { data, close, notice, refresh, go } = useLab()
  const [cid, setCid] = useState(x.course || data.courses[0]?.id || '')
  const c = data.courses.find((c) => c.id === cid)
  const existing = c?.materials.find((m) => m.id === x.id)
  const [task, setTask] = useState(x.task || existing?.task || ''),
    [mode, setMode] = useState(x.mode || '文件')
  const [files, setFiles] = useState<File[]>([])
  const [engine, chooseEngine] = useState('whisper')
  const [msg, setMsg] = useState(''),
    [drag, setDrag] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const [uploading, busy] = useState(false)
  const [processed, setProcessed] = useState(0)
  if (!c) return <CourseForm x={{ type: 'course' }} />
  const selectFiles = (files: File[]) => {
    setProcessed(0)
    setFiles(existing ? files.slice(0, 1) : files)
  }
  const sum = files.reduce((n, f) => n + f.size, 0)
  async function upload(file: File, i: number) {
    const q = new URLSearchParams({
      course: cid,
      branch: c!.branch,
      task,
      id: existing?.id || '',
      previous: x.previous || existing?.versions.at(-1) || '',
      size: String(file.size),
      engine,
    })
    const form = new FormData()
    form.append('file', file)
    return await new Promise<Item>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', '/api/upload?' + q)
      xhr.setRequestHeader('X-CML', '1')
      xhr.upload.onprogress = (e) =>
        setMsg(
          '正在保存 ' +
            (i + 1) +
            ' / ' +
            files.length +
            ' · ' +
            (e.lengthComputable ? Math.round((e.loaded / e.total) * 100) + '%' : sizeLabel(e.loaded)),
        )
      xhr.onload = () => {
        let o: Item
        try {
          o = JSON.parse(xhr.responseText)
        } catch {
          reject(Error('上传结果不明，请先检查资料库'))
          return
        }
        if (xhr.status >= 400) reject(Error(o.error || '上传失败'))
        else resolve(o)
      }
      xhr.onerror = () => reject(Error('上传中断，请检查主机连接并核对资料库'))
      xhr.send(form)
    })
  }
  return (
    <Modal
      title={existing ? '添加新版本' : '导入资料'}
      close={() => {
        if (!uploading) close()
      }}
    >
      <Submit
        submit={existing ? '保存新版本' : '保存到资料库'}
        disabled={mode === '文件' && (!files.length || sum + 268435456 > data.free)}
        onSave={async (fd) => {
          busy(true)
          try {
            const common = {
              course: cid,
              branch: c.branch,
              task,
              id: existing?.id,
              previous: x.previous || existing?.versions.at(-1),
            }
            let result: Item = {}
            if (mode === '文件') {
              for (let i = processed; i < files.length; i++) {
                result = await upload(files[i], i)
                setProcessed(i + 1)
              }
            } else if (mode === '网页')
              result = await api('web', {
                ...common,
                url: fd.get('url'),
                title: fd.get('title'),
                content: fd.get('content'),
                confirm: true,
              })
            else result = await api('text', { ...common, name: fd.get('title'), content: fd.get('content') })
            await refresh()
            close()
            notice(result.duplicate ? '该资料已是相同版本' : '原件已保存，解析在后台进行')
            if (existing || x.readAfter) go('reader', cid, result.version)
            else if (x.jump) go('library', cid)
          } finally {
            busy(false)
            setMsg('')
            if (mode === '文件' && files.length > 1) await refresh()
          }
        }}
      >
        {existing ? (
          <div className="info">
            {existing.name} · 当前版本 V{existing.versions.length}，旧版仍然保留。
          </div>
        ) : (
          <div className="two">
            <label>
              课程
              <SelectCourse
                id={cid}
                onChange={(id) => {
                  setCid(id)
                  setTask('')
                }}
              />
            </label>
            <label>
              关联任务
              <SelectTask course={c} id={task} onChange={setTask} />
            </label>
          </div>
        )}
        <div className="switches stretch">
          {['文件', '网页', '笔记'].map((s) => (
            <button
              disabled={uploading}
              type="button"
              key={s}
              className={s === mode ? 'chosen' : ''}
              onClick={() => setMode(s)}
            >
              {s}
            </button>
          ))}
        </div>
        {mode === '文件' ? (
          <>
            <input
              hidden
              ref={input}
              type="file"
              multiple={!existing}
              aria-label="选择资料文件"
              disabled={uploading}
              onChange={(e) => selectFiles(Array.from(e.target.files || []))}
            />
            {!uploading && (
              <div className="camera-strip">
                <PickPicture
                  camera
                  label="资料库拍照"
                  attach={(file) => {
                    const ext =
                      file.name.match(/\.(jpe?g|heic|heif|webp|png)$/i)?.[0] ||
                      ({ 'image/heic': '.heic', 'image/png': '.png' } as Record<string, string>)[file.type] ||
                      '.jpg'
                    const item = new window.File([file], '课堂照片-' + Date.now() + ext, {
                      type: file.type,
                      lastModified: file.lastModified,
                    })
                    selectFiles(existing ? [item] : [...files.slice(processed), item])
                  }}
                />
                <small>{files.length && !existing ? '继续拍照添加资料' : '拍照保存到资料库'}</small>
              </div>
            )}
            <button
              className={'dropzone ' + (drag ? 'over' : '')}
              type="button"
              disabled={uploading}
              onClick={() => input.current?.click()}
              onDrop={(e) => {
                e.preventDefault()
                setDrag(false)
                if (!uploading) selectFiles(Array.from(e.dataTransfer.files))
              }}
              onDragOver={(e) => {
                e.preventDefault()
                setDrag(true)
              }}
              onDragLeave={() => setDrag(false)}
            >
              <Upload />
              <b>
                {files.length
                  ? '已选择 ' + files.length + ' 份文件 · ' + sizeLabel(sum)
                  : '拖放文件，或点击选择'}
              </b>
              <small>支持 PDF、Office、照片、音视频、笔记及其他附件</small>
            </button>
            {files.length > 0 && (
              <div className="boxlist">
                {files.map((f, i) => (
                  <div key={i}>
                    {f.type.startsWith('image/') && i >= processed && (
                      <MaterialPhoto
                        file={f}
                        disabled={uploading}
                        remove={() =>
                          selectFiles(files.slice(processed).filter((_, j) => j !== i - processed))
                        }
                      />
                    )}
                    <div className="row">
                      <span>{f.name}</span>
                      <small>{i < processed ? '已保存' : sizeLabel(f.size)}</small>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {files.some((f) =>
              /\.(wav|mp3|mp4|mov|webm|m4a|mkv|aac|flac|avi|ogg|opus|m4v|wma)$/i.test(f.name),
            ) && (
              <label>
                本地转写方式
                <select value={engine} onChange={(e) => chooseEngine(e.target.value)} disabled={uploading}>
                  <option value="whisper">Whisper · 多语种课堂</option>
                  <option value="sense">SenseVoice · 中英日粤韩语快速转写</option>
                </select>
                <small>课程术语将用于标记可能的同音误识别，原文不自动改写。</small>
              </label>
            )}
            {msg && <b>{msg}</b>}
            {sum + 268435456 > data.free ? (
              <div className="warning">主库可用空间不足，已暂停本次导入。</div>
            ) : (
              <small>原件将独立复制并去重。主库可用 {sizeLabel(data.free)}，单文件上限 32 GB。</small>
            )}
          </>
        ) : (
          <>
            {mode === '网页' && (
              <label>
                公开网页地址
                <input type="url" name="url" required placeholder="https://" />
              </label>
            )}
            <label>
              标题
              <input
                name="title"
                required={mode === '笔记'}
                maxLength={180}
                defaultValue={x.title || ''}
                placeholder={mode === '笔记' ? '例如：本周错题整理' : '留空则尝试读取网页标题'}
              />
            </label>
            <label>
              正文 {mode === '网页' && <small>选填</small>}
              <textarea
                name="content"
                rows={7}
                defaultValue={x.content || ''}
                required={mode === '笔记'}
                placeholder={
                  mode === '网页'
                    ? '留空时将请求该公开网页并保存快照。也可以粘贴指定正文，不再请求网页。'
                    : '支持 Markdown、公式和代码块'
                }
              />
            </label>
            {mode === '网页' && (
              <small>动态内容或需要登录的页面请手动粘贴正文。不会使用浏览器的登录状态。</small>
            )}
          </>
        )}
      </Submit>
    </Modal>
  )
}

export function MaterialForm({ x }: { x: DialogState }) {
  const { data, close, act } = useLab(),
    c = data.courses.find((c) => c.id === x.course),
    m = c?.materials.find((m) => m.id === x.id)
  const [task, setTask] = useState(m?.task || '')
  if (!m || !c) return null
  return (
    <Modal close={close} title="整理资料">
      <Submit
        onSave={async (fd) => {
          await act(
            {
              op: 'material.update',
              id: m.id,
              course: c.id,
              task,
              name: fd.get('name'),
              tags: fd.get('tags'),
              note: fd.get('note'),
            },
            '资料信息已更新',
          )
          close()
        }}
      >
        <label>
          资料名称
          <input name="name" maxLength={240} required defaultValue={m.name} />
        </label>
        <label>
          关联任务
          <SelectTask course={c} id={task} onChange={setTask} />
        </label>
        <label>
          标签
          <input name="tags" defaultValue={m.tags} maxLength={300} placeholder="期末 · 重点 · 第二章" />
        </label>
        <label>
          备注
          <textarea name="note" rows={5} defaultValue={m.note} />
        </label>
      </Submit>
    </Modal>
  )
}
export function CorrectForm({ x }: { x: DialogState }) {
  const { data, close, refresh, go, notice } = useLab()
  return (
    <Modal title="校订提取内容" close={close}>
      <Submit
        submit="存为校订版"
        onSave={async (fd) => {
          const r = await api('correct', {
            course: x.course,
            version: x.version,
            ord: x.row?.ord || 1,
            body: fd.get('body'),
            revision: data.revision,
          })
          await refresh()
          close()
          go('reader', x.course!, r.version, String(x.row?.ord || 1))
          notice('已保留上一版本和原件')
        }}
      >
        <p>{x.row?.loc || '手动补录'} · 修改仅影响新版本，原始文件不会被改动。</p>
        {x.row?.suggestion && (
          <div className="info">
            课程术语匹配建议（请核对）：{x.row.suggestion}
            <button
              className="quiet"
              type="button"
              onClick={(e) => {
                const field = e.currentTarget.form?.elements.namedItem('body') as HTMLTextAreaElement
                if (field) field.value = x.row.suggestion
              }}
            >
              采用建议
            </button>
          </div>
        )}
        <label>
          校订文字
          <textarea name="body" rows={10} defaultValue={x.row?.body} required maxLength={20000} />
        </label>
      </Submit>
    </Modal>
  )
}
function Queue({ v, c }: { v: Version; c: Course }) {
  const { refresh } = useLab(),
    { busy, run } = useBusy()
  const action = ['queued', 'processing'].includes(v.status)
    ? 'pause'
    : v.status === 'paused'
      ? 'resume'
      : ['partial', 'error', 'empty'].includes(v.status)
        ? 'retry'
        : ''
  if (!action) return null
  return (
    <button
      className="quiet"
      disabled={busy}
      onClick={() =>
        run(async () => {
          await api('queue', { course: c.id, version: v.id, action })
          await refresh()
        })
      }
    >
      {action === 'pause' ? <Pause /> : action === 'resume' ? <Play /> : <RotateCw />}
      {{ pause: '暂停', resume: '继续', retry: '重试' }[action]}
    </button>
  )
}
export function LibraryPage() {
  const { data, route, open, go, notice } = useLab()
  const filter = route[1] || '',
    courses = data.courses.filter((c) => !filter || c.id === filter)
  const [q, query] = useState(''),
    [kind, setKind] = useState('全部'),
    [hits, results] = useState<Item[] | null>(null),
    [busy, setBusy] = useState(false)
  const [task, selectTask] = useState(''),
    [semantic, semantics] = useState(true)
  const searchVersion = useRef(0)
  const active = filter ? courses[0] : undefined
  const routeKey = courses.map((c) => c.branch).join(':')
  const queue = courses
    .flatMap((c) =>
      c.materials.flatMap((m) => m.versions.map((id, i) => ({ v: data.versions[id], c, m, i }))),
    )
    .filter((x) => !['ready', 'stored'].includes(x.v.status))
  const [showQueue, queueOpen] = useState(false)
  const all = courses.flatMap((c) => c.materials.map((m) => ({ c, m, v: data.versions[m.versions.at(-1)!] })))
  const files = all
    .filter(
      ({ m, v }) =>
        (kind === '全部' ||
          (kind === '文档' &&
            ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'text', 'code'].includes(v.kind)) ||
          (kind === '图片' && v.kind === 'image') ||
          (kind === '音视频' && ['audio', 'video', 'subtitle'].includes(v.kind)) ||
          (kind === '其他' && ['file', 'web'].includes(v.kind))) &&
        (!task || m.task === task) &&
        [m.name, m.note, m.tags].join(' ').toLowerCase().includes(q.toLowerCase()),
    )
    .sort((a, b) => b.v.at.localeCompare(a.v.at))
  useEffect(() => {
    results(null)
    query('')
    selectTask('')
  }, [filter, routeKey])
  useLayoutEffect(() => {
    searchVersion.current++
    results(null)
    setBusy(false)
  }, [q, kind, task, filter, semantic, routeKey])
  async function search() {
    if (!q.trim()) {
      results(null)
      return
    }
    setBusy(true)
    const request = ++searchVersion.current
    // A cold vector model must not hold literal hits hostage. Do not pay for a
    // second round trip on the common fast path or replace newer search results.
    let settled = false
    const args = { course: filter, kind, q, task }
    const interim = semantic
      ? window.setTimeout(() => {
          if (settled || request !== searchVersion.current) return
          void api('library/search', { ...args, semantic: false })
            .then((response) => {
              if (!settled && request === searchVersion.current && response.hits.length)
                results(response.hits)
            })
            .catch(() => {})
        }, 450)
      : 0
    try {
      const response = await api('library/search', { ...args, semantic })
      if (request === searchVersion.current) results(response.hits)
    } catch (e) {
      if (request === searchVersion.current) notice((e as Error).message)
    } finally {
      settled = true
      clearTimeout(interim)
      if (request === searchVersion.current) setBusy(false)
    }
  }
  return (
    <>
      <Heading title="资料库" subtitle={'共 ' + all.length + ' 份资料 · 原件独立保存，更新保留历史版本'}>
        {!!data.courses.length && (
          <>
            <button className="secondary" onClick={() => queueOpen(!showQueue)} aria-expanded={showQueue}>
              解析队列 · {queue.length}
            </button>
            <button className="secondary" onClick={() => open('upload', { course: filter, mode: '笔记' })}>
              <Pencil />
              新建笔记
            </button>
            <button className="primary" onClick={() => open('upload', { course: filter })}>
              <Upload />
              导入资料
            </button>
          </>
        )}
      </Heading>
      {showQueue && (
        <section className="panel queuepanel">
          <div className="row">
            <h3>后台解析</h3>
            <button className="quiet" onClick={() => queueOpen(false)}>
              收起
            </button>
          </div>
          {!queue.length ? (
            <p>当前没有待处理的资料。关闭此页不会中断解析。</p>
          ) : (
            queue.map(({ v, c, m, i }) => (
              <div key={v.id} className="line row wrap">
                <button className="grow filetext" onClick={() => go('reader', c.id, v.id)}>
                  <b>
                    {m.name} · V{i + 1}
                  </b>
                  <small>
                    {c.title} · {v.message}
                  </small>
                </button>
                {getStatus(v)}
                <Queue c={c} v={v} />
              </div>
            ))
          )}
        </section>
      )}
      {!data.courses.length ? (
        <NoCourse />
      ) : (
        <section className="panel">
          <div className="row wrap searchrow">
            <div className="searchinput">
              <Search />
              <input
                value={q}
                onChange={(e) => {
                  query(e.target.value)
                  results(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void search()
                }}
                placeholder="搜索名称、标签，按回车检索正文"
                aria-label="检索资料"
              />
            </div>
            <button className="secondary" onClick={search} disabled={!q.trim() || busy}>
              {busy ? <Loader2 className="spin" /> : <ScanText />}全文检索
            </button>
            <SelectCourse all id={filter} onChange={(s) => go('library', s)} />
          </div>
          <div className="row wrap mt12">
            <label className="checkbox">
              <input type="checkbox" checked={semantic} onChange={(e) => semantics(e.target.checked)} />
              同时查找语义相关内容
            </label>
            {active && <SelectTask course={active} id={task} onChange={selectTask} />}
          </div>
          <div className="tabs">
            {['全部', '文档', '图片', '音视频', '其他'].map((s) => (
              <button key={s} className={kind === s ? 'active' : ''} onClick={() => setKind(s)}>
                {s}
              </button>
            ))}
          </div>
          {hits && (
            <div className="results">
              <div className="row">
                <b>
                  正文匹配 · {hits.length} 条{busy ? ' · 正在补充语义结果…' : ''}
                </b>
                <button
                  className="quiet"
                  onClick={() => {
                    searchVersion.current++
                    setBusy(false)
                    results(null)
                  }}
                >
                  收起
                </button>
              </div>
              {hits.map((r, i) => (
                <button
                  className="hit"
                  key={i}
                  onClick={() => go('reader', r.course, r.version, String(r.ord))}
                >
                  <div className="row wrap">
                    <b>{r.name}</b>
                    <small>
                      {r.title} · {r.loc} · {r.score > 1 ? '原文匹配' : '语义相关'}
                    </small>
                  </div>
                  <p>
                    {r.body.slice(
                      Math.max(0, r.body.indexOf(q) - 75),
                      Math.max(0, r.body.indexOf(q) - 75) + 250,
                    )}
                  </p>
                </button>
              ))}
              {!hits.length && <p className="mt12">没有匹配的正文，试试更短的词，或检查资料是否已解析。</p>}
            </div>
          )}
          {files.length
            ? files.map(({ c, m, v }) => (
                <div key={m.id} className="materialrow">
                  <button className="doclink" onClick={() => go('reader', c.id, v.id)}>
                    <DocIcon kind={v.kind} />
                    <span className="filetext">
                      <b>{m.name}</b>
                      <small>
                        {c.title} · {statusLabel(v.kind)} · {sizeLabel(v.size)} · V{m.versions.length}
                        {m.tags ? ' · ' + m.tags : ''}
                      </small>
                    </span>
                  </button>
                  {getStatus(v)}
                  <Queue c={c} v={v} />
                  <button
                    className="icon"
                    aria-label={'整理 ' + m.name}
                    onClick={() => open('material', { course: c.id, id: m.id })}
                  >
                    <Pencil />
                  </button>
                  <button
                    className="icon"
                    aria-label={'阅读 ' + m.name}
                    onClick={() => go('reader', c.id, v.id)}
                  >
                    <ChevronRight />
                  </button>
                </div>
              ))
            : !hits && (
                <Empty
                  title={q ? '名称和标签没有匹配' : '还没有这类资料'}
                  detail={q ? '按回车搜索全文和语义相关内容。' : '上传文件、粘贴笔记或收藏一篇网页。'}
                  icon={<FolderOpen size={34} />}
                  action={
                    !q && (
                      <button className="secondary" onClick={() => open('upload', { course: filter })}>
                        <Plus />
                        添加资料
                      </button>
                    )
                  }
                />
              )}
        </section>
      )}
    </>
  )
}
export function BookmarkForm({ x }: { x: DialogState }) {
  const { data, act, close } = useLab()
  const course = data.courses.find((c) => c.id === x.course)
  const [task, select] = useState(x.task || '')
  if (!course) return null
  return (
    <Modal title="添加阅读书签" close={close}>
      <Submit
        submit="保存书签"
        onSave={async (fd) => {
          await act(
            {
              op: 'bookmark.add',
              course: course.id,
              task,
              branch: course.branch,
              version: x.version,
              ord: x.ord,
              page: x.page,
              second: x.second,
              label: fd.get('label'),
            },
            '书签已保存到本路线',
          )
          close()
        }}
      >
        <div className="info">
          {x.file} · {x.loc}
        </div>
        <label>
          书签名称
          <input name="label" data-first required maxLength={180} defaultValue={x.label} />
        </label>
        <label>
          关联任务
          <SelectTask course={course} id={task} onChange={select} />
        </label>
      </Submit>
    </Modal>
  )
}
export function Reader() {
  const { course: c, data, route, reading, open, go, notice } = useLab()
  const id = route[2],
    v = data.versions[id],
    m = c?.materials.find((m) => m.versions.includes(id))
  const selectedMark = c?.bookmarks?.find((b) => b.id === route[5] && b.version === id)
  const start = Number.isSafeInteger(Number(route[3])) && Number(route[3]) >= 1 ? Number(route[3]) : 1
  const taskId =
    route[4] && route[4] !== 'course' && c?.tasks.some((t) => t.id === route[4]) ? route[4] : m?.task || ''
  const [parts, setParts] = useState<Item[]>([]),
    [page, setPage] = useState(1),
    [units, unitCount] = useState(1),
    [ord, focus] = useState(start),
    [offset, move] = useState(start),
    [ready, setReady] = useState(false)
  const [second, seekTo] = useState(0),
    media = useRef<HTMLMediaElement | null>(null),
    [q, setQ] = useState(''),
    [hits, results] = useState<Item[] | null>(null)
  const [sourceMode, showSource] = useState(false)
  const [sourceInfo, sourceSet] = useState<Item>({})
  const formatted = /\.(md|markdown)$/i.test(v?.name || '')
  const { run } = useBusy()
  const init = useRef(true)
  useEffect(() => {
    if (!v || !c) return
    let valid = true
    api('parts/' + c.id + '/' + id + '?from=' + offset)
      .then((resp) => {
        if (!valid) return
        unitCount(resp.units || 1)
        sourceSet({ url: resp.originalURL, restoredFrom: resp.restoredFrom })
        if (init.current) {
          init.current = false
          const prev = selectedMark || (!route[3] || route[3] === 'resume' ? resp.position : null)
          if (prev) {
            focus(prev.ord)
            setPage(prev.page)
            seekTo(prev.second)
            if (prev.ord !== offset) move(prev.ord)
          } else {
            const first = resp.rows[0]
            if (first) {
              setPage(Number(first.loc.match(/^第 (\d+) 页/)?.[1]) || 1)
              seekTo(first.start || 0)
            }
          }
        }
        setParts(resp.rows)
        setReady(true)
      })
      .catch((e) => notice(e.message))
    return () => {
      valid = false
    }
  }, [id, offset, v?.parts, v?.status])
  useEffect(() => {
    if (
      media.current &&
      ready &&
      media.current.readyState > 0 &&
      Math.abs(media.current.currentTime - second) > 0.5
    )
      media.current.currentTime = second
  }, [second, ready])
  const [positionError, markError] = useState(false)
  useEffect(() => {
    if (!c || !v || !ready) return
    reading.current = {
      course: c.id,
      branch: c.branch,
      task: taskId,
      id,
      ord,
      page,
      second: Math.floor(media.current?.currentTime ?? second),
    }
  }, [c?.id, c?.branch, taskId, id, ord, page, second, ready])
  useEffect(() => {
    if (!c || !v || !ready) return
    let last = '',
      pending = false,
      live = true
    const save = (leaving = false) => {
      const pos = reading.current
      if (!pos || pos.id !== id || pos.branch !== c.branch || (!leaving && pending)) return
      const body = JSON.stringify({ ...pos, second: Math.floor(media.current?.currentTime ?? pos.second) })
      if (last === body) return
      pending = true
      void fetch('/api/position', {
        method: 'POST',
        keepalive: leaving,
        headers: { 'x-cml': '1', 'content-type': 'application/json' },
        body,
      })
        .then((r) => {
          if (!r.ok) throw Error()
          last = body
          if (live) markError(false)
        })
        .catch(() => {
          if (live) markError(true)
        })
        .finally(() => {
          pending = false
        })
    }
    const t = setTimeout(() => save(), 600)
    const h = setInterval(() => save(), 7000)
    const flush = () => {
      if (document.visibilityState === 'hidden') save(true)
    }
    document.addEventListener('visibilitychange', flush)
    return () => {
      live = false
      save(true)
      if (reading.current?.id === id) reading.current = null
      document.removeEventListener('visibilitychange', flush)
      clearTimeout(t)
      clearInterval(h)
    }
  }, [id, ready, c?.branch])
  if (!v || !c || !m)
    return (
      <Empty
        title="当前路线找不到此版本"
        action={
          <button className="quiet" onClick={() => go('library')}>
            返回资料库
          </button>
        }
      />
    )
  const url = urlFile(c.id, v.id),
    latest = m.versions.at(-1) === v.id,
    hasMedia = ['audio', 'video'].includes(v.kind)
  const tracking = {
    onTimeUpdate: (e: any) => {
      if (reading.current?.id === id) reading.current!.second = Math.floor(e.currentTarget.currentTime)
    },
    onLoadedMetadata: (e: any) => {
      if (second) e.currentTarget.currentTime = second
    },
    onPause: (e: any) => seekTo(e.currentTarget.currentTime),
  }
  const jump = (p: Item) => {
    focus(p.ord)
    setPage(Number(p.loc.match(/^第 (\d+) 页/)?.[1]) || page)
    if (p.start != null) {
      seekTo(p.start)
      if (media.current) media.current.currentTime = p.start
    }
    if (hits || !parts.some((t) => t.ord === p.ord)) {
      move(p.ord)
      results(null)
      setQ('')
    }
  }
  const bookmarks = (c.bookmarks || []).filter((b) => b.version === id)
  const mark = () => {
    const sec = Math.floor(media.current?.currentTime ?? second)
    const row = hasMedia
      ? parts.find((p) => p.start != null && p.start <= sec && p.end >= sec)
      : v.kind === 'pdf'
        ? parts.find((p) => p.loc.startsWith('第 ' + page + ' 页'))
        : parts.find((p) => p.ord === ord)
    const loc = hasMedia
      ? Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0')
      : v.kind === 'pdf'
        ? '第 ' + page + ' 页'
        : row?.loc || '片段 ' + ord
    open('bookmark', {
      course: c.id,
      version: id,
      file: m.name,
      ord: row?.ord || ord,
      page,
      second: sec,
      task: taskId,
      loc,
      label: (loc + ' · ' + (row?.body?.slice(0, 35) || m.name)).slice(0, 170),
    })
  }
  return (
    <>
      <Heading
        title={m.name}
        subtitle={c.title + ' · ' + sizeLabel(v.size) + ' · ' + when(v.at)}
        back={() => (route[4] && taskId ? go('task', c.id, taskId) : go('library', c.id))}
      >
        <select aria-label="版本" value={id} onChange={(e) => go('reader', c.id, e.target.value)}>
          {m.versions.map((id, i) => (
            <option key={id} value={id}>
              版本 {i + 1}
              {i === m.versions.length - 1 ? ' · 最新' : ''}
            </option>
          ))}
        </select>
        <a className="secondary" href={url + '?download=1'}>
          <Download />
          原件
        </a>
        {formatted && latest && (
          <button
            className="secondary"
            onClick={() =>
              run(async () => {
                const r = await api('note/' + c.id + '/' + v.id)
                open('upload', {
                  mode: '笔记',
                  course: c.id,
                  id: m.id,
                  previous: v.id,
                  title: m.name.replace(/\.(md|markdown)$/i, ''),
                  content: r.content,
                })
              })
            }
          >
            <NotebookPen />
            编辑笔记
          </button>
        )}
        <button className="primary" onClick={() => open('upload', { course: c.id, id: m.id })}>
          <Plus />
          新版本
        </button>
      </Heading>
      <section className="panel readerbar">
        <div className="row wrap">
          <div className="inline wrap">
            {getStatus(v)}
            <small>
              {v.message} · {v.parts} 个片段
            </small>
            <Queue c={c} v={v} />
          </div>
          <div className="inline wrap">
            {v.parts > 0 && ['ready', 'partial'].includes(v.status) && (
              <>
                {['md', 'json', ...(['audio', 'video', 'subtitle'].includes(v.kind) ? ['vtt'] : [])].map(
                  (ext) => (
                    <a className="textbtn" key={ext} href={url + '?download=1&format=' + ext}>
                      {ext.toUpperCase()}
                      <Download />
                    </a>
                  ),
                )}
              </>
            )}
            <button className="quiet" onClick={() => open('material', { course: c.id, id: m.id })}>
              <Pencil />
              整理
            </button>
          </div>
        </div>
        <div className="row wrap mt12">
          <button className="textbtn" onClick={mark} disabled={!ready}>
            <BookmarkPlus />
            在这里加书签
          </button>
          {m.versions.length > 1 && (
            <button
              className="textbtn"
              onClick={() => open('versions', { course: c.id, id: m.id, version: id })}
            >
              对比与恢复
            </button>
          )}
          <small>
            {positionError ? '位置同步失败，联网后重试' : '阅读位置随路线保存'} · {bookmarks.length} 个书签
          </small>
        </div>
        {sourceInfo.restoredFrom && (
          <small>本版从 V{m.versions.indexOf(sourceInfo.restoredFrom) + 1} 恢复，历史仍可查看。</small>
        )}
        {!!bookmarks.length && (
          <div className="bookmarks">
            {bookmarks.map((b) => (
              <div className="row" key={b.id}>
                <button
                  className="quiet"
                  onClick={() => go('reader', c.id, id, String(b.ord), b.task || 'course', b.id)}
                >
                  <Bookmark />
                  {b.label}
                </button>
                <button
                  className="icon"
                  aria-label={'移除书签 ' + b.label}
                  onClick={() =>
                    open('confirm', {
                      title: '移除这个书签？',
                      message: b.label,
                      a: { op: 'bookmark.remove', course: c.id, id: b.id },
                    })
                  }
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          </div>
        )}
        {m.note && <div className="note">{m.note}</div>}
        {(sourceInfo.url || (latest && m.url)) && (
          <a href={sourceInfo.url || m.url} className="link mt8" target="_blank" rel="noreferrer">
            <Globe />
            查看原始网页
          </a>
        )}
      </section>
      <div className={'reading mt ' + (!hasMedia && !['image', 'pdf'].includes(v.kind) ? 'single' : '')}>
        {(hasMedia || ['image', 'pdf'].includes(v.kind)) && (
          <section className="panel mediapanel">
            {v.kind === 'pdf' ? (
              <>
                <div className="row">
                  <button
                    className="icon"
                    aria-label="上一页"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    <ChevronLeft />
                  </button>
                  <span>
                    第 {page} / {units} 页
                  </span>
                  <button
                    className="icon"
                    aria-label="下一页"
                    disabled={page >= units}
                    onClick={() => setPage(page + 1)}
                  >
                    <ChevronRight />
                  </button>
                </div>
                <a href={url + '#page=' + page} target="_blank" rel="noreferrer">
                  <img
                    alt={'PDF 第 ' + page + ' 页'}
                    src={'/api/preview/' + c.id + '/' + v.id + '/' + page}
                  />
                </a>
              </>
            ) : v.kind === 'image' ? (
              <a href={url} target="_blank" rel="noreferrer">
                <img src={url} alt={m.name} />
              </a>
            ) : v.kind === 'video' ? (
              <video
                controls
                preload="metadata"
                playsInline
                ref={(el) => {
                  media.current = el
                }}
                src={url}
                {...tracking}
              >
                {v.parts > 0 && (
                  <track kind="captions" src={url + '?format=vtt'} srcLang="zh" label="课堂转写" />
                )}
              </video>
            ) : (
              <audio
                controls
                preload="metadata"
                ref={(el) => {
                  media.current = el
                }}
                src={url}
                {...tracking}
              />
            )}
            {hasMedia && <p className="mt12">点击转写时间可跳转。机器转写可能有误，校订后会保留新旧两版。</p>}
          </section>
        )}
        <section className="panel parts">
          <div className="row wrap">
            <h2>{hasMedia ? '课堂转写' : '提取正文'}</h2>
            <div className="searchinput">
              <Search />
              <input
                placeholder="查找原文并回车"
                aria-label="在文档里查找"
                value={q}
                onChange={(e) => {
                  setQ(e.target.value)
                  results(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && q.trim())
                    void run(async () =>
                      results((await api('search', { course: c.id, q, version: v.id })).hits),
                    )
                }}
              />
            </div>
          </div>
          {formatted && (
            <button className="textbtn mt8" onClick={() => showSource(!sourceMode)}>
              {sourceMode ? '阅读排版' : '查看 Markdown 源文'}
            </button>
          )}
          {hits && (
            <button
              className="quiet"
              onClick={() => {
                results(null)
                setQ('')
              }}
            >
              返回正文（找到 {hits.length} 项）
            </button>
          )}
          <div className="scrollparts">
            {(hits || parts).map((r) => (
              <div key={r.ord} className={'part ' + (ord === r.ord ? 'chosen' : '')}>
                <div className="row">
                  <button className="textbtn" onClick={() => jump(r)}>
                    {r.start != null && <Play />}
                    {r.loc}
                  </button>
                  <div className="inline">
                    <button
                      className="icon"
                      title="摘记到学习档案"
                      aria-label={'摘记片段 ' + r.ord}
                      onClick={() =>
                        open('memory', {
                          course: c.id,
                          task: taskId,
                          version: id,
                          ord: r.ord,
                          file: m.name,
                          loc: r.loc,
                          excerpt: r.body,
                          content: r.body,
                        })
                      }
                    >
                      <Save />
                    </button>
                    {latest && ['ready', 'partial'].includes(v.status) && (
                      <button
                        className="icon"
                        aria-label="校订"
                        onClick={() => open('correct', { course: c.id, version: v.id, row: r })}
                      >
                        <Pencil />
                      </button>
                    )}
                  </div>
                </div>
                <div
                  className={
                    formatted && !sourceMode ? 'rich-note' : 'pre ' + (v.kind === 'code' ? 'code' : '')
                  }
                  onClick={() => jump(r)}
                >
                  {formatted && !sourceMode ? (
                    <Suspense fallback={r.body}>
                      <RichText text={r.body} />
                    </Suspense>
                  ) : (
                    r.body
                  )}
                </div>
                {r.suggestion && latest && (
                  <button
                    className="textbtn"
                    onClick={() => open('correct', { course: c.id, version: v.id, row: r })}
                  >
                    发现可能的同音术语，点击核对
                  </button>
                )}
              </div>
            ))}
            {!parts.length && (
              <Empty
                icon={<FileText />}
                title={v.message}
                detail="原件仍可独立下载。"
                action={
                  latest &&
                  v.status === 'empty' && (
                    <button
                      className="quiet"
                      onClick={() => open('correct', { course: c.id, version: v.id })}
                    >
                      补录正文
                    </button>
                  )
                }
              />
            )}
          </div>
          {!hits && v.parts > 60 && (
            <div className="row">
              <button
                className="quiet"
                disabled={offset <= 1}
                onClick={() => {
                  const n = Math.max(1, offset - 60)
                  move(n)
                  focus(n)
                }}
              >
                上一组
              </button>
              <small>
                {offset} – {offset + parts.length - 1} / {v.parts}
              </small>
              <button
                className="quiet"
                disabled={offset + parts.length > v.parts}
                onClick={() => {
                  move(offset + parts.length)
                  focus(offset + parts.length)
                }}
              >
                下一组
              </button>
            </div>
          )}
        </section>
      </div>
      <div className="row wrap mt">
        <small className="hash">SHA-256 · {v.hash}</small>
        <button
          className="quiet red"
          onClick={() =>
            open('confirm', {
              title: '从此路线移除资料？',
              message: '历史存档和已有版本不受影响，可从移除前的存档恢复。',
              a: { op: 'material.unlink', course: c.id, id: m.id },
              to: ['library', c.id],
            })
          }
        >
          <Trash2 />
          移除资料
        </button>
      </div>
    </>
  )
}
