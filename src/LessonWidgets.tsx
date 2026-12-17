import { memo, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Lightbulb,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  FlaskConical,
} from 'lucide-react'
import { report, type LessonNode, type Metric, type Widget } from '../lesson.ts'
import Rich from './Markdown.tsx'

export function Bars({ rows }: { rows: Metric[] }) {
  return (
    <div className="lesson-bars">
      {rows.map((m, i) => (
        <div key={i} className="metric-row">
          <div className="row">
            <span>{m.label}</span>
            <div className="inline">
              {m.change !== undefined && m.change !== 0 && (
                <span className={'metric-change ' + (m.change < 0 ? 'negative' : '')}>
                  {m.change > 0 ? '+' : ''}
                  {m.change}
                </span>
              )}
              <b>{m.percent}%</b>
            </div>
          </div>
          <div
            role="progressbar"
            aria-label={m.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={m.percent}
          >
            <i
              style={{
                width: m.percent + '%',
                background: m.color === 'blue' || m.category === 'ability' ? '#3984d8' : '#29966b',
              }}
            />
          </div>
          {m.evidence && <small>{m.evidence}</small>}
        </div>
      ))}
    </div>
  )
}
export function Scorecard({ nodes, prior = [] }: { nodes: LessonNode[]; prior?: Metric[] }) {
  const r = report(nodes)
  const score = (count: number, total: number) =>
    total ? Math.round((count * 100) / total) + '%' : '尚无记录'
  const values = [
    ['独立验证通过率', r.passed, r.graded],
    ['练习完成率', r.practice.done, r.practice.total],
    ['综合考试完成率', r.exam.done, r.exam.total],
    ['得分率', r.earned, r.total],
    ['补测完成率', r.retest.done, r.retest.total],
  ] as const
  const abilities = r.metrics.filter((m) => m.category === 'ability'),
    coverage = r.metrics.filter((m) => m.category === 'coverage')
  const carried = prior.filter((p) => !abilities.some((m) => m.label === p.label))
  return (
    <div className="lesson-report">
      <h3>本节学习进度</h3>
      <p>
        作答 {r.submitted} / {r.book.length} 题 · 已批改 {r.graded} 题
      </p>
      {coverage.length ? <Bars rows={coverage} /> : <small>尚无有据可查的讲授覆盖估计。</small>}
      <div className="lesson-ratios">
        {values.map(([name, n, d]) => (
          <div key={name} className="row">
            <span>{name}</span>
            <small>{d ? n + ' / ' + d : '—'}</small>
            <b>{score(n, d)}</b>
          </div>
        ))}
      </div>
      <small>通过率与得分率按每题最近一次已批改作答统计，重做记录仍保留。不以计划时长代替成绩。</small>
      <h3>能力观察</h3>
      {abilities.length ? (
        <>
          <Bars rows={abilities} />
          <small>来自老师的推断。每次更新都要有批改依据；未复测的维度保持原值。</small>
        </>
      ) : (
        !carried.length && <p>完成有明确评分依据的练习后，老师可记录对具体能力的判断。</p>
      )}
      {!!carried.length && (
        <>
          <h3>沿用上节 · 本节未复测</h3>
          <Bars rows={carried.map((r) => ({ ...r, change: undefined }))} />
        </>
      )}
      {r.book.some((q) => q.grade && !q.grade.grade?.correct) && (
        <>
          <h3>下次优先练</h3>
          {r.book
            .filter((q) => q.grade && !q.grade.grade?.correct)
            .map((q) => (
              <div className="weak-row" key={q.question.id}>
                <b>
                  {q.question.exercise?.no} · {q.question.exercise?.concepts.join('、') || '待巩固'}
                </b>
                <p>{q.grade!.grade?.cause || q.grade!.text}</p>
              </div>
            ))}
        </>
      )}
    </div>
  )
}
function Experiment({ widget: w }: { widget: Widget }) {
  const defaults = () => Object.fromEntries((w.controls || []).map((k) => [k.key, k.value]))
  const [values, change] = useState<Record<string, number>>(defaults),
    [html, render] = useState(''),
    [error, fail] = useState(false)
  const worker = useRef<Worker | null>(null),
    seq = useRef(0),
    inside = useRef<HTMLDivElement>(null)
  const [active, activate] = useState(false)
  useEffect(() => {
    if (!inside.current) return
    const io = new IntersectionObserver(
      (items) => {
        if (items[0].isIntersecting) activate(true)
      },
      { rootMargin: '300px' },
    )
    io.observe(inside.current)
    return () => io.disconnect()
  }, [])
  useEffect(() => {
    if (!active || error) return
    const id = ++seq.current
    const timer = setTimeout(() => {
      const client =
        worker.current || new Worker(new URL('./experiment.worker.ts', import.meta.url), { type: 'module' })
      worker.current = client
      client.onmessage = (e) => {
        if (e.data.serial !== seq.current) return
        clearTimeout(limit)
        if (e.data.error || typeof e.data.content !== 'string') fail(true)
        else render(e.data.content)
        clearTimeout(release)
        release = window.setTimeout(() => {
          client.terminate()
          worker.current = null
        }, 5000)
      }
      client.onerror = () => fail(true)
      client.postMessage({ widget: w, values, serial: id })
    }, 45)
    const limit = window.setTimeout(() => {
      worker.current?.terminate()
      worker.current = null
      fail(true)
    }, 5000)
    let release = 0
    return () => {
      clearTimeout(timer)
      clearTimeout(limit)
      clearTimeout(release)
    }
  }, [active, values, error])
  useEffect(
    () => () => {
      worker.current?.terminate()
    },
    [],
  )
  return (
    <section className="lesson-widget experiment" ref={inside}>
      <div className="row">
        <b className="inline">
          <FlaskConical />
          {w.title}
        </b>
        <button
          className="quiet"
          onClick={() => {
            change(defaults())
            fail(false)
          }}
        >
          <RotateCcw />
          重置
        </button>
      </div>
      {error ? (
        <p className="warning">演示超时或含有不支持的语法，已停止。可请老师改用基础算式与静态图形。</p>
      ) : (
        <>
          {html ? (
            <div className="demo-frame">
              <iframe
                data-no-capture=""
                title={w.title}
                sandbox=""
                referrerPolicy="no-referrer"
                srcDoc={html}
              />
            </div>
          ) : (
            <p>正在准备离线演示…</p>
          )}
          {(w.controls || []).map((k) => (
            <label key={k.key} className="lab-range">
              <span>{k.label}</span>
              <input
                type="range"
                aria-label={k.label}
                min={k.min}
                max={k.max}
                value={values[k.key]}
                step={k.step}
                onChange={(e) => change({ ...values, [k.key]: Number(e.target.value) })}
              />
              <output>{values[k.key]}</output>
            </label>
          ))}
        </>
      )}
      <small>本地交互演示 · 不改变成绩</small>
    </section>
  )
}
function Steps({ widget: w }: { widget: Widget }) {
  const [index, step] = useState(0)
  return (
    <section className="lesson-widget">
      <div className="row">
        <b>{w.title}</b>
        <small>
          {index + 1} / {w.items!.length}
        </small>
      </div>
      <Rich text={w.items![index]} />
      <div className="row">
        <button className="quiet" disabled={!index} onClick={() => step(index - 1)}>
          <ChevronLeft />
          上一步
        </button>
        <button className="quiet" disabled={index + 1 >= w.items!.length} onClick={() => step(index + 1)}>
          下一步
          <ChevronRight />
        </button>
      </div>
    </section>
  )
}
function Visual({ widget: w }: { widget: Widget }) {
  if (w.type === 'experiment') return <Experiment widget={w} />
  if (w.type === 'steps') return <Steps widget={w} />
  const Icon = { check: CheckCircle2, tip: Lightbulb, alert: AlertTriangle, book: BookOpen }[w.icon || 'tip']
  return (
    <section className={'lesson-widget type-' + w.type}>
      <b className="inline">
        <Icon />
        {w.title}
      </b>
      {w.type === 'bars' && <Bars rows={w.rows!} />}
      {w.type === 'chart' && (
        <div className="lesson-chart">
          {w.rows!.map((r, i) => (
            <div key={i} title={r.evidence}>
              <b>{r.percent}%</b>
              <i
                style={{ height: 1.15 * r.percent, background: r.color === 'blue' ? '#3984d8' : '#29966b' }}
              />
              <small>{r.label}</small>
            </div>
          ))}
        </div>
      )}
      {w.type === 'callout' && w.items?.map((v, i) => <Rich key={i} text={v} />)}
      {w.type !== 'callout' && <small>教学示意 · 不计入成绩</small>}
    </section>
  )
}
export const Widgets = memo(
  function Widgets({ node: n }: { node: LessonNode }) {
    return (
      <>
        {n.widgets?.map((w, i) => (
          <Visual key={i} widget={w} />
        ))}
        {!!n.metrics?.length && (
          <section className="lesson-widget">
            <b>本轮进展</b>
            <Bars rows={n.metrics} />
            <small>老师的阶段性观察 · 以题目与原文为依据</small>
          </section>
        )}
      </>
    )
  },
  (a, b) => a.node.id === b.node.id,
)
