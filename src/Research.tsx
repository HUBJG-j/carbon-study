import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  BookCopy,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  Loader2,
  Plus,
  ShieldCheck,
  Unplug,
} from 'lucide-react'
import { api, Modal, useLab, when, type Item } from './ui.tsx'
import { operationName, hasAccess, type Access, type SourceList, type WorkspaceRecord } from '../ai-access.ts'
import { sizeLabel, type Course } from '../shared.ts'
import './research.css'
export function lookupEvidence(record: WorkspaceRecord | undefined) {
  return Object.fromEntries((record?.sources || []).filter((s) => !s.error).map((s) => [s.cite, s.label]))
}
export function jumpEvidence(record: WorkspaceRecord | undefined, cite: string) {
  if (!record || !record.sources.some((s) => s.cite === cite && !s.error)) return false
  const element = document.getElementById('reference-' + record.job + '-' + cite) as HTMLDetailsElement | null
  if (!element) return false
  element.open = true
  element.scrollIntoView({ block: 'center' })
  return true
}

export function AccessPicker({
  course,
  value,
  apply,
}: {
  course: Course
  value: Access
  apply: (a: Access) => void
}) {
  const { data } = useLab()
  const [resources, set] = useState<SourceList>(),
    [error, fail] = useState('')
  useEffect(() => {
    let live = true
    if (value.files)
      void api<SourceList>('research')
        .then((v) => {
          if (live) set(v)
        })
        .catch((e) => {
          if (live) fail(e.message)
        })
    return () => {
      live = false
    }
  }, [value.files])
  function toggle(key: 'courses' | 'folders', id: string) {
    const v = value[key]
    apply({ ...value, [key]: v.includes(id) ? v.filter((s) => s !== id) : [...v, id] })
  }
  const others = data.courses.filter((x) => x.id !== course.id)
  return (
    <section className="research-pick">
      <div className="row wrap">
        <b className="inline">
          <ShieldCheck />
          课外资料与工具
        </b>
        {hasAccess(value) && (
          <button
            className="textbtn"
            type="button"
            onClick={() => apply({ files: false, network: false, folders: [], courses: [] })}
          >
            全部关闭
          </button>
        )}
      </div>
      <label className="choice-research">
        <input
          type="checkbox"
          checked={value.files}
          onChange={(e) =>
            apply({ ...value, files: e.target.checked, folders: e.target.checked ? value.folders : [] })
          }
        />
        <span>
          <b className="inline">
            <FolderOpen />
            本地文件
          </b>
          <small>浏览共享资料及所选目录，在本次工作区新增笔记、题单或数据表。</small>
        </span>
      </label>
      {value.files && (
        <div className="access-list">
          <span className="inline">
            <Check />
            共享资料
          </span>
          {resources?.shared && <code>{resources.shared}</code>}
          {error && <small className="red">{error}</small>}
          {resources?.roots.map((r) => (
            <label className="choice-research" key={r.id}>
              <input
                type="checkbox"
                checked={value.folders.includes(r.id)}
                onChange={() => toggle('folders', r.id)}
              />
              <span>
                {r.label}
                {r.directory && <code>{r.directory}</code>}
              </span>
            </label>
          ))}
          <small>在电脑「设置 → AI 资料访问」添加其他目录。只读原资料，不能修改或删除源文件。</small>
        </div>
      )}
      <label className="choice-research">
        <input
          type="checkbox"
          checked={value.network}
          onChange={(e) => apply({ ...value, network: e.target.checked })}
        />
        <span>
          <b className="inline">
            <Globe />
            联网查证
          </b>
          <small>
            查询 Crossref 论文，打开公开 HTTPS 网页或 PDF。请求会列出实际网址或关键词，确认后访问。
          </small>
        </span>
      </label>
      {!!others.length && (
        <details className="other-courses">
          <summary>
            <BookCopy />
            跨课程参考 · 已选 {value.courses.length} 门
          </summary>
          <small>只取其他课程当前路线的资料，不读取答题记录，不调整其他课程。</small>
          {others.map((c) => (
            <label className="choice-research" key={c.id}>
              <input
                type="checkbox"
                checked={value.courses.includes(c.id)}
                onChange={() => toggle('courses', c.id)}
              />
              <span>
                {c.title}
                <small>{c.materials.length} 份资料</small>
              </span>
            </label>
          ))}
        </details>
      )}
      <p className="research-hint">
        {hasAccess(value)
          ? '授权后，目录清单会随问题交给当前老师。每批具体读取另行核对，请勿选含密码或个人隐私的目录。'
          : '未开放额外来源。可以按需开启，不影响课内教学。'}
      </p>
    </section>
  )
}
export function ResearchSettings({
  resources,
  reload,
}: {
  resources: SourceList
  reload: () => Promise<void>
}) {
  const { open, notice } = useLab()
  const [working, work] = useState(false)
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      notice('目录地址已复制')
    } catch {
      notice('请选中目录手动复制')
    }
  }
  return (
    <section className="panel spanall research-settings">
      <h2 className="sectionheading">
        <FolderOpen />
        AI 资料访问
      </h2>
      <p className="mt12">
        把课外学习文件放进共享资料，或在这里授权一个已有文件夹。开课或提问时选择允许老师使用哪些来源，未选择的目录不会出现在发送内容里。
      </p>
      <div className="pathbox row wrap">
        <code>{resources.shared}</code>
        <button className="textbtn" onClick={() => copy(resources.shared!)}>
          <Copy />
          复制共享路径
        </button>
      </div>
      {resources.roots.map((r) => (
        <div className="line row wrap" key={r.id}>
          <div>
            <b>{r.label}</b>
            <small>{r.directory}</small>
          </div>
          <button
            className="quiet red"
            onClick={() =>
              open('confirm', {
                title: '撤销这个目录的授权？',
                message: '不删除本机文件。后续不再提供该目录，已经交给老师的内容和历史记录仍保留。',
                cb: async () => {
                  await api('settings/research', { remove: r.id, confirm: true })
                  await reload()
                  notice('目录授权已撤销')
                },
              })
            }
          >
            <Unplug />
            撤销目录
          </button>
        </div>
      ))}
      <form
        className="research-root"
        onSubmit={async (e) => {
          e.preventDefault()
          if (working) return
          const form = e.currentTarget
          const fd = new FormData(form)
          work(true)
          try {
            await api('settings/research', {
              label: fd.get('rootName'),
              directory: fd.get('directory'),
              confirm: true,
            })
            form.reset()
            await reload()
            notice('已添加只读目录，开课时可选择。')
          } catch (e) {
            notice((e as Error).message)
          } finally {
            work(false)
          }
        }}
      >
        <label>
          显示名称
          <input name="rootName" maxLength={40} required placeholder="例如：课外阅读" />
        </label>
        <label>
          电脑上的资料文件夹
          <input
            name="directory"
            maxLength={1024}
            autoComplete="off"
            required
            placeholder="粘贴本地绝对路径，不要选整盘或用户目录"
          />
        </label>
        <button disabled={working} className="secondary">
          {working ? <Loader2 className="spin" /> : <Plus />}授权只读目录
        </button>
      </form>
      <small>
        联网只请求公开内容，不提交表单。电脑端管理目录；已配对设备可在课内选择已登记目录，不能自行添加路径。
      </small>
      <small>
        共享文件夹和外部目录不是资料库原件，不随课程备份。长期保存请从「资料库」导入，课堂产物和引用摘录随主库备份。
      </small>
    </section>
  )
}
type Data = WorkspaceRecord & { request?: Item }
export function ResourcePanel({
  course,
  record,
  proceed,
  busy = false,
}: {
  course: Course
  record?: Data
  proceed?: () => void
  busy?: boolean
}) {
  const { data, notice } = useLab()
  const [folder, set] = useState(''),
    [confirm, ask] = useState(false)
  if (
    !record ||
    (!record.mirrored &&
      !record.requests?.length &&
      !record.files.length &&
      !record.sources.length &&
      !record.notes?.length)
  )
    return null
  async function locate() {
    try {
      const result = await api('research/location', {
        course: course.id,
        branch: course.branch,
        job: record!.job,
      })
      set(result.directory)
      await navigator.clipboard.writeText(result.directory)
      notice('工作区目录已复制')
    } catch (e) {
      notice((e as Error).message)
    }
  }
  const requests = record.requests || []
  const rows = requests.map((item, i) => {
    const key = item.root || item.course || item.file
    const source = key
      ? record.labels?.[key] || key
      : item.op.endsWith('_file') || item.op === 'list_files'
        ? '共享资料'
        : ''
    const readable = {
      ...item,
      root: source,
      course: source,
      file: source,
      version: item.version ? record.labels?.[item.version] || item.version : undefined,
    }
    return (
      <div key={i} className="research-line">
        <span>{operationName(readable)}</span>
        {!!source && (item.path || item.version) && <small>来自：{source}</small>}
        {item.op === 'web_search' && <small>查询服务：Crossref</small>}
        {item.from && <small>从第 {item.from} 段起</small>}
      </div>
    )
  })
  return (
    <div className="research-panel">
      {requests.length > 0 && (
        <>
          <b className="inline">
            <Globe />
            老师申请查阅 {requests.length} 项资料
          </b>
          {rows}
          {proceed ? (
            <button className="secondary" disabled={busy} onClick={() => ask(true)}>
              {busy ? <Loader2 className="spin" /> : <ShieldCheck />}核对访问请求
            </button>
          ) : (
            <small>已留下请求记录。只有当前对话最新、授权一致的请求可继续。</small>
          )}
        </>
      )}
      {confirm &&
        createPortal(
          <Modal title="确认访问并继续教学" close={() => ask(false)}>
            <div className="fields">
              {rows}
              <p>
                确认后电脑会执行以上读取，把结果发给本次老师并继续一轮。网页和论文查询会向对应站点发送列出的网址或关键词。请核对没有夹带隐私或敏感信息。
              </p>
              <div className="row">
                <button className="quiet" onClick={() => ask(false)}>
                  取消
                </button>
                <button
                  className="primary"
                  disabled={busy}
                  onClick={() => {
                    ask(false)
                    proceed?.()
                  }}
                >
                  允许本批并继续
                </button>
              </div>
            </div>
          </Modal>,
          document.body,
        )}
      {record.sources.map((s) => (
        <details key={s.cite} className="research-proof" id={'reference-' + record.job + '-' + s.cite}>
          <summary className={s.error ? 'red' : ''}>
            [{s.cite}] {s.label} · {s.error ? '未取得' : '已读取'}
          </summary>
          <div className="research-content">{s.body}</div>
          <small>
            {when(s.at)} {s.more ? ' · 还有后续片段' : ''}
          </small>
          {s.link && /^https:\/\//i.test(s.link) && (
            <a className="quiet" target="_blank" rel="noopener noreferrer" href={s.link}>
              <ExternalLink />
              查看原始来源
            </a>
          )}
        </details>
      ))}
      {record.files.map((file) => (
        <a
          key={file.id}
          className="research-download"
          href={'/api/file/' + course.id + '/output/' + file.id + '?branch=' + course.branch}
          download={file.name}
        >
          <FileText />
          <span>{file.name}</span>
          <small>{sizeLabel(file.size)}</small>
          <Download />
        </a>
      ))}
      {record.notes?.map((s, i) => (
        <p className="red" key={i}>
          {s}
        </p>
      ))}
      {record.mirrored && (
        <details className="research-proof">
          <summary>本轮工作区 · 查看保存位置</summary>
          <code>{folder || '主库 / workspaces/' + record.ref + '/' + record.job}</code>
          <small>INDEX.json：本轮结构　sources.json：资料来源　outputs/：生成的文件</small>
          {data.local && (
            <button className="quiet" onClick={locate}>
              <Copy />
              核对并复制完整路径
            </button>
          )}
        </details>
      )}
    </div>
  )
}
