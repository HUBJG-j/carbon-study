import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  GitBranch,
  Loader2,
  MessageCircleQuestion,
  Redo2,
  RotateCcw,
  Scan,
  Send,
  Sparkles,
  X,
} from 'lucide-react'
import {
  mainThread,
  pageList,
  photoFields,
  kindTitles,
  teacherTag,
  questionBook,
  stages,
  type Anchor,
  type Cite,
  type LessonNode,
  type LessonView,
  type Teacher,
} from '../lesson.ts'
import type { Course } from '../shared.ts'
import type { DraftBank } from './lesson-drafts.ts'
import { when } from './ui.tsx'
import { Widgets } from './LessonWidgets.tsx'
import { PageGallery, PageTray } from './PhotoPages.tsx'
import { PickPicture, pastePhoto, type PictureTarget } from './Picture.tsx'
import Rich from './Markdown.tsx'
import { ResourcePanel, lookupEvidence, jumpEvidence } from './Research.tsx'
import { dayAdd } from '../shared.ts'

export type StreamProps = {
  today: string
  course: Course
  view: LessonView
  teacher: Teacher
  thread: string
  drafts: DraftBank
  enabled: boolean
  busy: boolean
  sending: boolean
  pausedForAside?: boolean
  ask: (anchor: Anchor) => void
  picture: (t: PictureTarget) => void
  choose: (thread: string, focus?: string) => void
  post: (keys: string[], text?: string) => void
  research: (job: string) => void
  focus?: { id: string; nonce: number }
  peek: (r: Cite) => void
  checkJob: (id: string) => void
  header?: ReactNode
  history: (key: string, posted?: string) => void
  source?: Cite
  clearSource?: () => void
}
const RichText = memo(
  Rich,
  (a, b) => a.text === b.text && JSON.stringify(a.sources) === JSON.stringify(b.sources),
)
function selectionIn(root: HTMLElement) {
  const s = window.getSelection()
  if (!s || s.isCollapsed || s.rangeCount !== 1) return
  const range = s.getRangeAt(0)
  const origin =
    range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement
  const container = origin?.closest<HTMLElement>('[data-lecture-content]')
  const node = container?.closest<HTMLElement>('[data-event]')?.dataset.event
  if (
    !node ||
    !container ||
    !container.contains(range.endContainer) ||
    !root.contains(container) ||
    origin?.closest('textarea,input,button')
  )
    return
  const expression = Array.from(container.querySelectorAll('.katex')).find((k) => range.intersectsNode(k))
  const formula =
    expression?.querySelector('annotation[encoding="application/x-tex"]')?.textContent || undefined
  const quote = (s.toString().trim() || formula || '').slice(0, 3500)
  if (!quote) return
  const before = range.cloneRange()
  before.selectNodeContents(container)
  before.setEnd(range.startContainer, range.startOffset)
  const start = before.toString().length
  const anchor: Anchor = {
    node,
    quote,
    start,
    end: start + range.toString().length,
    formula: formula?.slice(0, 5000),
  }
  const rect = range.getBoundingClientRect()
  const visible = root.getBoundingClientRect()
  if (rect.bottom < visible.top || rect.top > visible.bottom) return
  return {
    anchor,
    x: Math.min(innerWidth - 146, Math.max(10, rect.left + rect.width / 2 - 68)),
    y: Math.max(9, rect.top - 47),
  }
}
function Attachment({ p, draftKey }: { p: StreamProps; draftKey: string }) {
  const draft = p.drafts.get(draftKey)
  const ids = pageList(draft)
  return (
    <PageTray
      ids={ids}
      course={p.course}
      session={p.view.session}
      disabled={!p.enabled || p.sending}
      change={(next) => p.drafts.change(draftKey, photoFields(next))}
      replace={(file, i) => p.picture({ key: draftKey, file, replace: i, original: ids[i] })}
    />
  )
}
function Question({ p, n, book }: { p: StreamProps; n: LessonNode; book: ReturnType<typeof questionBook> }) {
  const entry = book.find((v) => v.question.id === n.id)!
  const [redo, again] = useState(false)
  const q = n.exercise!,
    key = 'answer:' + n.id,
    draft = p.drafts.get(key)
  const answered = !!entry.answer
  const ids = book.filter((v) => !v.answer || v.question.id === n.id).map((v) => 'answer:' + v.question.id)
  const chosen = ids.filter((k) => {
    const v = p.drafts.get(k)
    return !!(v.text.trim() || v.image)
  })
  const set = (text: string) => p.drafts.change(key, { text })
  const attach = (file: File) => p.picture({ file, key })
  const disabled = !p.enabled || p.busy
  const options = q.kind === 'single' || q.kind === 'multiple'
  const selection = draft.text.split('\n')
  const ready = !!(draft.text.trim() || draft.image)
  const answeredId = entry.answer?.id
  useEffect(() => {
    again(false)
  }, [answeredId])
  const editing = !answered || redo || ready
  return (
    <>
      <div className="exercise-heading">
        <b>
          {stages[q.stage]} {q.no}
        </b>
        <span>
          {
            {
              single: '单选',
              multiple: '多选',
              fill: '填空',
              latex: '公式题',
              text: '简答',
              photo: '拍照作答',
            }[q.kind]
          }{' '}
          · {q.points} 分
        </span>
      </div>
      <RichText
        text={n.text}
        sources={Object.fromEntries((n.refs || []).map((r) => [r.cite, r.name + ' · ' + r.loc]))}
        jump={(id) => {
          const ref = n.refs?.find((r) => r.cite === id)
          if (ref) p.peek(ref)
        }}
      />
      <div className="exercise-body">
        {options && (
          <div className="exercise-choices">
            {q.choices.map((v, i) => {
              const letter = String.fromCharCode(65 + i)
              const selected = editing
                ? selection.includes(letter)
                : (entry.answer?.text || '').split('\n').includes(letter)
              return (
                <button
                  type="button"
                  disabled={!editing || disabled}
                  className={selected ? 'selected' : ''}
                  aria-pressed={selected}
                  key={i}
                  onClick={() =>
                    set(
                      q.kind === 'single'
                        ? letter
                        : selection.filter(Boolean).includes(letter)
                          ? selection.filter((v) => v !== letter).join('\n')
                          : [...selection.filter(Boolean), letter].sort().join('\n'),
                    )
                  }
                >
                  <span>{letter}</span>
                  <RichText text={v} />
                  {selected && <Check />}
                </button>
              )
            })}
          </div>
        )}
        {editing ? (
          <div className="exercise-input" data-no-capture="" onPaste={(e) => pastePhoto(e, attach)}>
            {!options && (
              <textarea
                rows={q.kind === 'fill' ? 1 : 3}
                aria-label={'作答 ' + q.no}
                value={draft.text}
                maxLength={16000}
                disabled={disabled}
                placeholder={
                  q.kind === 'latex'
                    ? '输入 LaTeX，或粘贴解题照片…'
                    : q.kind === 'fill'
                      ? '在这里填入答案'
                      : '写下你的思路，也可以粘贴或拍照…'
                }
                onChange={(e) => set(e.target.value)}
              />
            )}
            {draft.text && q.kind === 'latex' && (
              <div className="math-preview">
                <RichText text={draft.text.includes('$') ? draft.text : '$$' + draft.text + '$$'} />
              </div>
            )}
            <Attachment p={p} draftKey={key} />
            <div className="row wrap">
              <div className="inline">
                {!disabled && (
                  <>
                    <PickPicture attach={attach} label={'附图 ' + q.no} />
                    <PickPicture attach={attach} camera label={'拍照 ' + q.no} />
                  </>
                )}
                <small>
                  {draft.error
                    ? '未保存'
                    : draft.dirty
                      ? '保存中…'
                      : draft.version
                        ? '草稿已存'
                        : '可附解题照片'}
                </small>
                {draft.version && (
                  <button className="textbtn" onClick={() => p.history(key)}>
                    历史
                  </button>
                )}
              </div>
              <div className="inline wrap">
                {redo && !ready && (
                  <button className="quiet" onClick={() => again(false)}>
                    取消重做
                  </button>
                )}
                <button className="secondary" disabled={disabled || !ready} onClick={() => p.post([key])}>
                  {answered ? '提交重做' : '提交本题'}
                </button>
                {!answered && chosen.length > 1 && (
                  <button className="primary" disabled={disabled} onClick={() => p.post(chosen)}>
                    一起提交 {chosen.length} 题
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="row wrap">
            <div>
              {entry.answer?.image && (
                <PageGallery
                  course={p.course}
                  session={p.view.session}
                  ids={pageList(entry.answer)}
                  caption="已交作答"
                />
              )}
              <small>
                已作答 {entry.answers.length} 次 ·{' '}
                {entry.grade
                  ? entry.grade.grade!.score + ' / ' + q.points + ' 分'
                  : p.busy
                    ? '等待批改'
                    : '尚未收到有效评分'}
              </small>
            </div>
            {p.enabled && (
              <button
                className="quiet"
                disabled={p.busy}
                onClick={() => {
                  if (!entry.grade && entry.answer && !draft.text && !draft.image) {
                    p.drafts.change(key, { text: entry.answer.text, ...photoFields(pageList(entry.answer)) })
                  }
                  again(true)
                }}
              >
                <Redo2 />
                {entry.grade ? '重做' : '核对并重交'}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  )
}
function GradeTable({ list, grades }: { list: LessonNode[]; grades: LessonNode[] }) {
  const cells = grades.map((n) => ({
    n,
    q: list.find((t) => t.id === n.question),
    a: list.find((t) => t.id === n.parent),
  }))
  return (
    <section className="grade-sheet">
      <div className="row wrap">
        <b>本轮批改</b>
        <span className="grade-sum">
          {grades.reduce((s, g) => s + g.grade!.score, 0)}{' '}
          <small>/ {grades.reduce((s, g) => s + g.grade!.max, 0)} 分</small>
        </span>
      </div>
      <div className="grade-scroll">
        <table>
          <thead>
            <tr>
              {['题号', '你的作答', '参考答案', '得分', '结论与错因'].map((t) => (
                <th key={t}>{t}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {cells.map(({ n, q, a }) => (
              <tr key={n.id}>
                <th>{q?.exercise?.no}</th>
                <td>
                  <RichText
                    text={
                      a?.text
                        ?.split('\n')
                        .map((v) => {
                          const choice = /^[A-L]$/.test(v) && q?.exercise?.choices[v.charCodeAt(0) - 65]
                          return choice ? v + ' · ' + choice : v
                        })
                        .join('\n\n') || '图片作答'
                    }
                  />
                </td>
                <td>
                  <RichText text={n.grade!.expected || '见反馈'} />
                </td>
                <td>
                  {n.grade!.score}/{n.grade!.max}
                </td>
                <td className={n.grade!.correct ? 'pass' : 'needs-work'}>
                  {n.grade!.correct ? '通过' : n.grade!.cause || '待巩固'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
function Article({
  p,
  n,
  list,
  book,
}: {
  p: StreamProps
  n: LessonNode
  list: LessonNode[]
  book: ReturnType<typeof questionBook>
}) {
  const content = useRef<HTMLDivElement>(null)
  const self = n.kind === 'answer' || n.kind === 'prompt',
    askable = ['lecture', 'prompt', 'exercise', 'answer', 'grade', 'branch', 'conclusion'].includes(n.kind)
  const branchList = p.view.nodes.filter((v) => v.kind === 'branch' && v.parent === n.id)
  const question = book.find((q) => q.question.id === n.question)
  const grades = n.kind === 'grade' ? list.filter((v) => v.kind === 'grade' && v.job === n.job) : []
  const refs = n.refs || []
  const jump = (id: string) => {
    if (jumpEvidence(n.workspace, id)) return
    const r = refs.find((v) => v.cite === id)
    if (r) p.peek(r)
  }
  const title =
    n.kind === 'lecture'
      ? teacherTag(n.teacher)
      : n.kind === 'answer'
        ? '我的作答 · ' + question?.question.exercise?.no + ' · 第 ' + n.attempt + ' 次'
        : n.kind === 'prompt'
          ? n.status === 'research'
            ? '工具回执'
            : n.status === 'automatic'
              ? '自动推进'
              : '我'
          : n.kind === 'grade'
            ? '第 ' + question?.question.exercise?.no + ' 题反馈'
            : kindTitles[n.kind]
  return (
    <article data-event={n.id} className={'lesson-article node-' + n.kind + (self ? ' self-message' : '')}>
      {n.kind === 'open' ? (
        <div className="lesson-intro">
          <span>本节目标</span>
          <h2>{n.text}</h2>
          <small>
            {when(n.at)} · {teacherTag(n.teacher)} · 课堂记录保存在当前路线
          </small>
        </div>
      ) : !askable ? (
        n.training?.length ? (
          <div className="training-events">
            {n.training.map((t) => (
              <div key={t.task}>
                <div className="row wrap">
                  <b>
                    {t.created ? '新增训练' : '任务调整'} · {t.title}
                  </b>
                  <small>
                    {t.status === 'completed' ? '已完成' : t.status === 'in_progress' ? '进行中' : '待完成'} ·{' '}
                    {t.after}/{t.minutes} 分钟
                  </small>
                </div>
                <div className="training-chips">
                  {t.days.map((s, i) => (
                    <span key={i} className={s.day === p.today ? 'current' : ''}>
                      {s.day === p.today ? '今日训练 · ' : s.day === dayAdd(p.today, 1) ? '明日训练 · ' : ''}
                      {s.day} · {s.minutes} 分钟
                    </span>
                  ))}
                  {!t.days.length && t.status !== 'completed' && <span>待排程</span>}
                </div>
                {t.reason && <small>{t.reason}</small>}
                {t.problem && <small className="red">{t.problem}</small>}
              </div>
            ))}
            {n.text
              .split('\n')
              .filter((l) => l.startsWith('未') || l.startsWith('部分'))
              .map((l, i) => (
                <small key={i} className="red">
                  {l}
                </small>
              ))}
          </div>
        ) : (
          <div className="class-note">
            <span>{n.text}</span>
          </div>
        )
      ) : (
        <>
          <div className="message-label">
            <span>
              {n.kind === 'lecture' ? <Sparkles /> : n.kind === 'branch' ? <GitBranch /> : null}
              {title}
            </span>
            <time title={n.at}>{when(n.at).split(' ').at(-1)}</time>
          </div>
          <div className="lecture-body" data-lecture-content="" ref={content}>
            {grades.length > 0 && grades[0] === n && <GradeTable list={list} grades={grades} />}
            {n.kind === 'exercise' ? (
              <Question p={p} n={n} book={book} />
            ) : (
              <>
                {n.kind === 'branch' && n.anchor?.formula ? (
                  <RichText text={'$$' + n.anchor.formula + '$$'} />
                ) : (
                  <RichText
                    text={n.text}
                    sources={{
                      ...Object.fromEntries(refs.map((r) => [r.cite, r.name + ' · ' + r.loc])),
                      ...lookupEvidence(n.workspace),
                    }}
                    jump={jump}
                  />
                )}
                {n.image && (
                  <figure className="lesson-photo">
                    <PageGallery course={p.course} session={p.view.session} ids={pageList(n)} />
                    {n.imageMode === 'ocr' ? (
                      <details>
                        <summary>只发送了本机 OCR，未发送原图</summary>
                        <p>{n.ocr}</p>
                      </details>
                    ) : (
                      n.imageMode === 'original' && <small>本轮包含原图</small>
                    )}
                  </figure>
                )}
                <Widgets node={n} />
                <ResourcePanel
                  course={p.course}
                  record={n.workspace}
                  busy={p.busy}
                  proceed={
                    p.enabled && n.id === list.at(-1)?.id && n.job ? () => p.research(n.job!) : undefined
                  }
                />
                {n.note && (
                  <details className="lesson-notes">
                    <summary>随堂笔记 · 已存入知识记忆</summary>
                    <RichText text={n.note} />
                  </details>
                )}
                {n.kind === 'lecture' && n.next && (
                  <div className="next-lesson">
                    <CornerDownRight />
                    <span>{n.next}</span>
                  </div>
                )}
                {n.kind === 'lecture' && n.status === 'plain' && (
                  <small>已保留老师的原文。未收到结构化数据，没有自动计分或改课。</small>
                )}
              </>
            )}
          </div>
          <div className="message-tools">
            {p.enabled && (
              <>
                <button className="quiet" onClick={() => p.ask({ node: n.id, quote: n.text.slice(0, 380) })}>
                  <MessageCircleQuestion />
                  追问
                </button>
                <button
                  className="quiet"
                  onClick={() => p.picture({ node: n.id, capture: content.current! })}
                >
                  <Scan />
                  框选截图
                </button>
                <PickPicture label="上传截图追问" attach={(file) => p.picture({ node: n.id, file })} />
                <PickPicture camera label="拍照另开追问" attach={(file) => p.picture({ node: n.id, file })} />
              </>
            )}
            {n.kind === 'lecture' && (
              <details className="lesson-sources">
                <summary>
                  <BookOpen />
                  {refs.length ? '资料依据 ' + refs.length : '本轮未附原文'}
                  <ChevronDown />
                </summary>
                <div>
                  {!refs.length ? (
                    <p>本轮没有提供资料片段。老师可沿用已有的学习记录。</p>
                  ) : (
                    refs.map((r) => (
                      <button key={r.cite} onClick={() => p.peek(r)}>
                        [{r.cite}] {r.name} · {r.loc}{' '}
                        <small>{n.used?.includes(r.cite) ? '正文引用' : '已提供'}</small>
                      </button>
                    ))
                  )}
                </div>
              </details>
            )}
            {n.kind === 'answer' && n.draftVersion && (
              <button className="quiet" onClick={() => p.history('answer:' + n.question, n.id)}>
                作答草稿
              </button>
            )}
          </div>
          {!!branchList.length && (
            <div className="linked-branches">
              {branchList.map((b) => (
                <button key={b.id} onClick={() => p.choose(b.id)}>
                  <GitBranch />
                  <span>{b.anchor?.formula || b.text || '截图追问'}</span>
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </article>
  )
}
function Composer({ p, side }: { p: StreamProps; side: boolean }) {
  const key = 'message:' + p.thread,
    draft = p.drafts.get(key)
  const lane = p.view.nodes.filter((n) => n.thread === p.thread)
  const firstImage = side && lane.length === 1 && lane[0].image
  function attach(file: File, chooseDestination = false) {
    if (side) {
      p.picture({ file, key })
      return
    }
    const candidates = [...document.querySelectorAll<HTMLElement>('.main-stream [data-event]')]
    const pane = document.querySelector('.main-stream .lecture-scroll')?.getBoundingClientRect()
    const visible = candidates.findLast((el) => {
      const rect = el.getBoundingClientRect()
      return (
        !!pane &&
        rect.bottom > pane.top + 24 &&
        rect.top < pane.bottom - 24 &&
        !!el.querySelector('[data-lecture-content]')
      )
    })
    const node = visible?.dataset.event || p.view.nodes.findLast((n) => n.thread === mainThread)?.id
    if (chooseDestination) p.picture({ file, key, allowBranch: node })
    else if (node) p.picture({ file, node })
  }
  const suitable = !!(draft.text.trim() || draft.image || firstImage) && !p.busy && p.enabled
  const send = () => {
    if (suitable) p.post([key])
  }
  return (
    <div className="class-compose">
      {firstImage && !draft.image && (
        <small className="picture-mode">本轮将发送选区原图。还可拍照补充。</small>
      )}
      {p.source && !side && (
        <div className="source-pin">
          <span>
            本轮优先 · {p.source.name} · {p.source.loc}
          </span>
          <button className="icon" onClick={p.clearSource}>
            <X />
          </button>
        </div>
      )}
      <Attachment p={p} draftKey={key} />
      <div className="class-write">
        <PickPicture camera attach={(file) => attach(file, true)} label={side ? '追问拍照' : '主课拍照'} />
        <PickPicture attach={(file) => attach(file, true)} label={side ? '追问附图' : '主课附图'} />
        <textarea
          rows={1}
          maxLength={16000}
          aria-label={side ? '旁支追问' : '主课消息'}
          disabled={!p.enabled || p.sending}
          placeholder={side ? '只在这里问，主课原位保留…' : '和主讲老师交流，或在题目下方作答…'}
          value={draft.text}
          onChange={(e) => {
            p.drafts.change(key, { text: e.target.value })
            e.target.style.height = 'auto'
            e.target.style.height = Math.min(158, e.target.scrollHeight) + 'px'
          }}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              window.matchMedia('(pointer:fine)').matches
            ) {
              e.preventDefault()
              send()
            }
          }}
          onPaste={(e) => pastePhoto(e, attach)}
        />
        <button
          aria-label={side ? '发送追问' : '发送主课消息'}
          className="send-lesson"
          disabled={!suitable}
          onClick={send}
        >
          <Send />
        </button>
      </div>
      <div className="compose-foot">
        <small>
          {draft.error
            ? '草稿有冲突'
            : draft.dirty
              ? '草稿保存中…'
              : draft.version
                ? '草稿已保存'
                : side
                  ? '只回传卡点、解决状态与建议'
                  : '划词、框选或粘贴截图，另开追问'}
        </small>
        {!side && (
          <button
            className="textbtn"
            disabled={
              p.busy ||
              !!draft.text ||
              !!draft.image ||
              questionBook(p.view.nodes).some((q) => !q.grade) ||
              p.sending
            }
            onClick={() => p.post([], '请继续下一步教学。')}
          >
            继续讲 <ChevronRight />
          </button>
        )}
      </div>
    </div>
  )
}
export function LessonStream(p: StreamProps) {
  const { view, thread, focus } = p,
    side = thread !== mainThread
  const list = view.nodes.filter((n) => n.thread === thread),
    book = questionBook(list)
  const job = view.jobs.find((j) => j.thread === thread)
  const scroll = useRef<HTMLDivElement>(null),
    near = useRef(true),
    seen = useRef(''),
    focused = useRef(0)
  const [selection, set] = useState<ReturnType<typeof selectionIn>>(),
    [down, setDown] = useState(false)
  const last = list.at(-1)
  const position = useRef<{ node: string; offset: number; fallback: number } | undefined>(undefined)
  const readingKey = 'cml-pos:' + p.course.branch + ':' + view.session + ':' + thread
  function remember(el: HTMLElement) {
    const top = el.getBoundingClientRect().top
    const article = [...el.querySelectorAll<HTMLElement>('[data-event]')].find(
      (v) => v.getBoundingClientRect().bottom > top,
    )
    if (!article) return
    position.current = {
      node: article.dataset.event!,
      offset: article.getBoundingClientRect().top - top,
      fallback: el.scrollTop,
    }
  }
  const restore = (el: HTMLElement) => {
    const mark = position.current
    if (!mark) return false
    const node = el.querySelector<HTMLElement>('[data-event="' + CSS.escape(mark.node) + '"]')
    if (node) el.scrollTop += node.getBoundingClientRect().top - el.getBoundingClientRect().top - mark.offset
    else el.scrollTop = mark.fallback
    return true
  }
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el) return
    try {
      position.current = JSON.parse(sessionStorage.getItem(readingKey) || 'null') || undefined
    } catch {}
    const save = () => {
      if (!p.pausedForAside && el.clientHeight) remember(el)
      if (position.current)
        try {
          sessionStorage.setItem(readingKey, JSON.stringify(position.current))
        } catch {}
    }
    window.addEventListener('pagehide', save)
    return () => {
      window.removeEventListener('pagehide', save)
      save()
    }
  }, [readingKey])
  useLayoutEffect(() => {
    if (scroll.current && seen.current && !p.pausedForAside) restore(scroll.current)
  }, [p.pausedForAside])
  const scrollEnd = () => {
    const el = scroll.current
    if (el) el.scrollTop = el.scrollHeight
  }
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el || !last) return
    if (focus && focus.nonce !== focused.current && list.some((n) => n.id === focus.id)) {
      const node = el.querySelector<HTMLElement>('[data-event="' + CSS.escape(focus.id) + '"]')
      if (node) {
        focused.current = focus.nonce
        node.scrollIntoView({ block: 'center' })
        node.animate([{ background: '#f2e5ba' }, { background: 'transparent' }], { duration: 1600 })
        near.current = false
      }
    } else if (!seen.current && restore(el)) {
      near.current = el.scrollHeight - el.scrollTop - el.clientHeight < 110
    } else if (seen.current !== last.id && !p.pausedForAside) {
      const first = !seen.current
      if (first || near.current || last.kind === 'prompt' || last.kind === 'answer') {
        const head = last.job && list.find((n) => n.job === last.job && ['grade', 'lecture'].includes(n.kind))
        if (
          first &&
          list.filter((n) => n.kind === 'lecture').length === 1 &&
          !side &&
          !list.some((n) => n.kind === 'answer' || n.kind === 'resume')
        )
          el.scrollTop = 0
        else if (head && !first)
          el.querySelector<HTMLElement>('[data-event="' + head.id + '"]')?.scrollIntoView({ block: 'start' })
        else scrollEnd()
      }
    }
    seen.current = last.id
  }, [last?.id, focus?.nonce])
  useEffect(() => {
    const changed = () => {
      if (!p.enabled || !scroll.current) {
        set(undefined)
        return
      }
      set(selectionIn(scroll.current))
    }
    document.addEventListener('selectionchange', changed)
    return () => document.removeEventListener('selectionchange', changed)
  }, [p.enabled])
  return (
    <section
      className={side ? 'lesson-stream side-stream' : 'lesson-stream main-stream'}
      aria-label={side ? '追问对话' : '主讲课堂'}
    >
      {p.header}
      <div
        ref={scroll}
        className="lecture-scroll"
        onScroll={(e) => {
          const el = e.currentTarget
          near.current = el.scrollHeight - el.scrollTop - el.clientHeight < 110
          if (!p.pausedForAside) remember(el)
          setDown(!near.current)
          set(selectionIn(el))
        }}
      >
        <div className="lecture-column">
          {list.map((n) => (
            <Article p={p} key={n.id} n={n} list={list} book={book} />
          ))}
          {p.busy && (
            <div className="lesson-thinking" role="status">
              <Loader2 className="spin" />
              <span>{job?.detail || '正在保存并连接老师…'}</span>
            </div>
          )}
          {job?.status === 'review' && (
            <div className="warning">
              {job.detail} <small>未自动重发。</small>
              {job.jobId && (
                <button className="quiet" onClick={() => p.checkJob(job.id)}>
                  <RotateCcw />
                  核对原任务
                </button>
              )}
            </div>
          )}
          {job?.jobId && (
            <details className="turn-receipt">
              <summary>最近一轮回执</summary>
              <div>
                任务 {job.jobId}
                <br />
                原生会话 {job.native || '尚未收到'}
                <br />
                {job.detail}
              </div>
            </details>
          )}
          {down && (
            <button className="jump-new" aria-label="回到最新消息" onClick={scrollEnd}>
              <ArrowDown />
            </button>
          )}
          {!down && list.length > 8 && (
            <button
              className="jump-new"
              aria-label="回到顶部"
              onClick={() => {
                if (scroll.current) scroll.current.scrollTop = 0
              }}
            >
              <ArrowUp />
            </button>
          )}
        </div>
      </div>
      {selection && (
        <button
          className="selection-ask"
          style={{ top: selection.y, left: selection.x }}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            p.ask(selection.anchor)
            window.getSelection()?.removeAllRanges()
            set(undefined)
          }}
        >
          <MessageCircleQuestion />
          划词追问
        </button>
      )}
      {p.enabled && <Composer p={p} side={side} />}
    </section>
  )
}
