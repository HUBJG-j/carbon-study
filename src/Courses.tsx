import { useState } from 'react'
import { BeginStudy, StudyResume, formatSeconds } from './Study.tsx'
import {
  Plus,
  ArrowUpRight,
  ChevronRight,
  Check,
  CalendarDays,
  FileText,
  PencilLine,
  NotebookPen,
  ListPlus,
  Trash2,
  History,
  Archive,
  FolderOpen,
  Workflow,
  ArrowRight,
} from 'lucide-react'
import { dayAdd, progress, ratio, colors, total, minutesLabel, trainingDay } from '../shared.ts'
import {
  useLab,
  Modal,
  Submit,
  fmtDay,
  when,
  TaskRow,
  CourseCard,
  Progress,
  Tag,
  Heading,
  SelectCourse,
  Empty,
  NoCourse,
  parseBatch,
  countdown,
  type DialogState,
} from './ui.tsx'

export function CourseForm({ x }: { x: DialogState }) {
  const { data, act, go, close, open } = useLab(),
    old = data.courses.find((c) => c.id === x.course)
  const [color, setColor] = useState(old?.color || colors[data.courses.length % colors.length])
  const [lines, setLines] = useState(
    x.sample
      ? '第一章 | 行列式展开 | 30\n第二章 | 矩阵的秩 | 45\n第二章 | 初等行变换 | 40\n第三章 | 向量组线性相关性 | 60'
      : '',
  )
  const tasks = parseBatch(lines)
  return (
    <Modal title={old ? '编辑课程' : x.sample ? '试用示例课程' : '新建课程'} close={close}>
      <Submit
        submit={old ? '保存修改' : x.thenUpload ? '创建并导入资料' : '创建课程'}
        onSave={async (fd) => {
          const r = await act(
            {
              op: old ? 'course.update' : 'course.create',
              course: old?.id,
              title: fd.get('title'),
              color,
              exam: fd.get('exam'),
              tasks,
            },
            old ? '课程已更新' : '课程已创建',
          )
          if (x.thenUpload) {
            open('upload', { course: r.id, jump: true })
            return
          }
          close()
          if (!old) go('courses', r.id)
        }}
      >
        {x.thenUpload && <div className="info">先给这批资料建一门课，然后选择要保存的文件。</div>}
        <label>
          课程名称
          <input
            name="title"
            data-first
            required
            maxLength={60}
            placeholder="例如：线性代数"
            defaultValue={old?.title || (x.sample ? '线性代数 · 示例' : '')}
          />
        </label>
        <div className="two">
          <label>
            考试日期 <small>选填</small>
            <input
              type="date"
              name="exam"
              defaultValue={old?.exam || (x.sample ? dayAdd(data.today, 7) : '')}
            />
          </label>
          <div>
            <span className="label">课程色签</span>
            <div className="palette">
              {colors.map((v, i) => (
                <button
                  type="button"
                  key={v}
                  aria-label={'色签 ' + (i + 1)}
                  aria-pressed={color === v}
                  style={{ background: v }}
                  onClick={() => setColor(v)}
                >
                  {color === v && <Check />}
                </button>
              ))}
            </div>
          </div>
        </div>
        {!old && (
          <label>
            训练任务 <small>可稍后添加 · 每行一项</small>
            <textarea
              rows={5}
              value={lines}
              onChange={(e) => setLines(e.target.value)}
              placeholder={'第一章 | 行列式的性质 | 30\n第二章 | 矩阵乘法练习 | 45'}
            />
            <small>
              {tasks.length
                ? tasks.length + ' 项任务，共 ' + total(tasks.map((t) => t.minutes)) + ' 分钟'
                : '章节 | 任务 | 分钟。只写任务名时默认 30 分钟。'}
            </small>
          </label>
        )}
        {x.sample && (
          <div className="info">确认后会在你的主库建立这门示例课，可随时归档。不会自动调用助手。</div>
        )}
      </Submit>
    </Modal>
  )
}
export function TaskForm({ x }: { x: DialogState }) {
  const { close, data, act, go } = useLab()
  const [course, setCourse] = useState(x.course || data.courses[0]?.id || '')
  const c = data.courses.find((i) => i.id === course),
    t = c?.tasks.find((i) => i.id === x.task)
  const [lines, setLines] = useState(''),
    rows = parseBatch(lines)
  const [batch, setBatch] = useState(!!x.batch)
  const [assign, doAssign] = useState(Boolean(x.assignDay))
  if (!c) return <CourseForm x={{ type: 'course' }} />
  return (
    <Modal title={t ? '编辑任务' : '添加训练任务'} close={close}>
      <Submit
        submit={t ? '保存修改' : batch ? '导入 ' + rows.length + ' 项' : '添加任务'}
        disabled={batch && !rows.length}
        onSave={async (fd) => {
          if (batch)
            await act(
              { op: 'task.batch', course, tasks: rows, assignDay: assign ? x.assignDay : undefined },
              assign ? '已添加到当天的计划' : '已批量导入，前往训练计划可自动排程',
            )
          else
            await act(
              {
                op: t ? 'task.update' : 'task.add',
                course,
                task: t?.id,
                assignDay: assign ? x.assignDay : undefined,
                title: fd.get('title'),
                chapter: fd.get('chapter'),
                minutes: Number(fd.get('minutes')),
                date: fd.get('date'),
                note: fd.get('note'),
                link: fd.get('link'),
              },
              t ? '任务已保存' : '已添加训练任务',
            )
          close()
          if (x.jump) go('courses', course)
        }}
      >
        {!t && (
          <div className="row">
            <SelectCourse id={course} onChange={setCourse} />
            <div className="switches">
              <button type="button" className={!batch ? 'chosen' : ''} onClick={() => setBatch(false)}>
                单项
              </button>
              <button type="button" className={batch ? 'chosen' : ''} onClick={() => setBatch(true)}>
                批量
              </button>
            </div>
          </div>
        )}
        {x.assignDay && !t && (
          <label className="checkbox">
            <input type="checkbox" checked={assign} onChange={(e) => doAssign(e.target.checked)} />
            安排在当天（{fmtDay(x.assignDay)}），自动倒排时保留
          </label>
        )}
        {batch ? (
          <>
            <label>
              每行一项
              <textarea
                rows={7}
                data-first
                value={lines}
                onChange={(e) => setLines(e.target.value)}
                placeholder={'章节 | 任务 | 分钟\n第一章 | 行列式展开 | 30\n第二章 | 矩阵乘法 | 45'}
              />
            </label>
            <small>可直接粘贴表格或助手整理的清单。仅写标题时默认 30 分钟。</small>
            {rows.length > 0 && (
              <div className="boxlist">
                {rows.map((t, i) => (
                  <div key={i} className="row">
                    <span>
                      {t.chapter} {t.title}
                    </span>
                    <small>{t.minutes} 分钟</small>
                  </div>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <label>
              任务名称
              <input
                data-first
                required
                name="title"
                defaultValue={t?.title}
                maxLength={140}
                placeholder="例如：矩阵的秩"
              />
            </label>
            <label>
              所属章节 <small>选填</small>
              <input
                name="chapter"
                defaultValue={t?.chapter || x.chapter}
                list="chapters"
                placeholder="输入或选择章节"
              />
              <datalist id="chapters">
                {[...new Set(c.tasks.map((t) => t.chapter))].filter(Boolean).map((v) => (
                  <option key={v} value={v} />
                ))}
              </datalist>
            </label>
            <div className="two">
              <label>
                预计用时（分钟）
                <input
                  name="minutes"
                  type="number"
                  min={Math.max(1, t?.done || 0)}
                  max="60000"
                  defaultValue={t?.minutes || 30}
                  required
                />
              </label>
              <label>
                截止日期 <small>选填</small>
                <input name="date" type="date" defaultValue={t?.date || x.date} />
              </label>
            </div>
            <label>
              学习要点
              <textarea
                name="note"
                rows={3}
                defaultValue={t?.note}
                placeholder="目标、想解决的问题、做题思路…"
              />
            </label>
            <label>
              外部链接 <small>选填</small>
              <input type="url" name="link" placeholder="https://" defaultValue={t?.link} />
            </label>
          </>
        )}
      </Submit>
    </Modal>
  )
}
export function LogForm({ x }: { x: DialogState }) {
  const { close, data, act } = useLab(),
    c = data.courses.find((i) => i.id === x.course),
    t = c?.tasks.find((i) => i.id === x.task)
  if (!t || !c) return null
  const left = t.minutes - t.done,
    n = Math.min(x.amount ?? left, left)
  return (
    <Modal title="记录本次学习" close={close}>
      <Submit
        submit="保存学习记录"
        onSave={async (fd) => {
          await act(
            {
              op: 'task.log',
              timerId: x.timerId,
              branch: x.branch,
              task: t.id,
              course: c.id,
              credit: Number(fd.get('credit')),
              minutes: Number(fd.get('minutes')),
              detail: fd.get('detail'),
              mastery: Number(fd.get('mastery')),
            },
            '已记录本次学习，并自动存档',
          )
          close()
        }}
      >
        <div>
          <Tag c={c} />
          <h3 className="mt8">{t.title}</h3>
          <p>
            已完成 {t.done} / {t.minutes} 分钟的计划量
          </p>
        </div>
        {x.timerId && (
          <div className="info">
            本次已计时 {formatSeconds(x.elapsed)}。下方用时可手动调整；取消后继续保留暂停状态。
          </div>
        )}
        <div className="two">
          <label>
            本次完成量（分钟）
            <input name="credit" type="number" required min="0" max={left} defaultValue={n} />
          </label>
          <label>
            实际学习（分钟）
            <input
              name="minutes"
              type="number"
              required
              min="0"
              max="1440"
              defaultValue={x.actual ?? (n || 20)}
            />
          </label>
        </div>
        <small>完成量用于计算计划进度，实际用时用于学习统计。提前学完时，两者可以不同。</small>
        <label>
          自评掌握程度
          <select name="mastery" defaultValue={t.mastery}>
            <option value="0">尚未评估</option>
            <option value="25">不太理解 · 25%</option>
            <option value="50">基本理解 · 50%</option>
            <option value="75">能够独立完成 · 75%</option>
            <option value="100">可以讲给别人 · 100%</option>
            {![0, 25, 50, 75, 100].includes(t.mastery) && <option value={t.mastery}>{t.mastery}%</option>}
          </select>
        </label>
        <label>
          学习记录
          <textarea name="detail" rows={4} placeholder="今天学到了什么？下一次从哪里继续？" />
        </label>
      </Submit>
    </Modal>
  )
}
export function CourseAction({ x }: { x: DialogState }) {
  const { data, close, act, notice, go } = useLab()
  const [typed, type] = useState(''),
    [ack, acknowledge] = useState(false)
  const purge = x.type === 'coursePurge'
  const c = purge
    ? data.trash?.find((v) => v.id === x.course)
    : [...data.courses, ...data.archived].find((v) => v.id === x.course)
  return (
    <Modal title={purge ? '彻底删除课程' : '将课程移到回收站？'} close={close}>
      {!c ? (
        <p>此课程已变化，请关闭后重试。</p>
      ) : (
        <Submit
          submit={purge ? '永久删除' : '移到回收站'}
          danger
          disabled={purge && (!ack || typed !== c.title || !data.local)}
          onSave={async () => {
            const result = await act({
              op: purge ? 'course.purge' : 'course.delete',
              course: c.id,
              confirm: true,
              title: typed,
              acknowledge: ack ? 'purge' : undefined,
            })
            notice(
              purge
                ? result.retained
                  ? '课程已移除，有 ' + result.retained + ' 个文件因占用或路径保护未清理。'
                  : '已彻底删除本机课程记录。'
                : '已移到课程回收站，可随时恢复。',
            )
            close()
            go('courses')
          }}
        >
          <h3>{c.title}</h3>
          {purge ? (
            <>
              <p className="warning">
                将删除本机该课程的所有路线、教学与练习记录、专属资料版本和课内图片。其他课程共用的原件不会删除。旧备份、已导出的文件和外部助手的原生会话不受影响。
              </p>
              <label>
                输入完整课程名确认
                <input required autoComplete="off" value={typed} onChange={(e) => type(e.target.value)} />
              </label>
              <label className="checkbox">
                <input type="checkbox" checked={ack} onChange={(e) => acknowledge(e.target.checked)} />
                我知道此操作无法从回收站撤销
              </label>
            </>
          ) : (
            <>
              <p>从课程中心、今日训练和排程中移除，回收站内保留资料和全部路线。不会自动清空。</p>
              <p>本课的外部访问授权和待批建议会立即失效。只想暂时停止学习，建议选「归档课程」。</p>
            </>
          )}
        </Submit>
      )}
    </Modal>
  )
}
export function TrainingForm({ x }: { x: DialogState }) {
  const { data, act, close } = useLab()
  const c = data.courses.find((v) => v.id === x.course),
    t = c?.tasks.find((v) => v.id === x.task)
  const [kind, pick] = useState('date')
  if (!c || !t)
    return (
      <Modal title="调整训练" close={close}>
        <p>当前任务不可用。</p>
      </Modal>
    )
  const plan = trainingDay(c, t, data.today)
  return (
    <Modal title="调整训练日期" close={close}>
      <Submit
        submit="保存安排"
        onSave={async (fd) => {
          await act(
            {
              op: 'task.manage',
              course: c.id,
              branch: c.branch,
              task: t.id,
              day: kind === 'date' ? fd.get('day') : kind,
            },
            '训练安排已更新',
          )
          close()
        }}
      >
        <h3>{t.title}</h3>
        <label>
          排程方式
          <select aria-label="排程方式" value={kind} onChange={(e) => pick(e.target.value)}>
            <option value="date">安排到指定日期</option>
            <option value="today">今日训练</option>
            <option value="auto">按剩余时间自动分配</option>
            <option value="backlog">暂不安排</option>
          </select>
        </label>
        {kind === 'date' && (
          <label>
            训练日
            <input
              type="date"
              name="day"
              min={data.today}
              required
              defaultValue={plan.day && plan.day >= data.today ? plan.day : data.today}
            />
          </label>
        )}
        <small>只调整未锁定的剩余部分。训练日不是截止日期；实际用时和成绩不会改变。</small>
      </Submit>
    </Modal>
  )
}
export function Courses() {
  const { data, course: c, open, route, go } = useLab()
  const [filter, setFilter] = useState('全部')
  if (!route[1] || !c)
    return (
      <>
        <Heading
          title="课程中心"
          subtitle={
            data.courses.length ? '正在学习 ' + data.courses.length + ' 门课程' : '从一门感兴趣的课程开始。'
          }
        >
          <button className="primary" onClick={() => open('course')}>
            <Plus />
            新建课程
          </button>
        </Heading>
        {data.courses.length ? (
          <div className="cardgrid">
            {data.courses.map((c) => (
              <CourseCard key={c.id} c={c} />
            ))}
          </div>
        ) : (
          <NoCourse />
        )}
        {!!data.archived.length && (
          <section className="panel mt">
            <h3>已归档</h3>
            {data.archived.map((c) => (
              <div className="line row" key={c.id}>
                <span>{c.title}</span>
                <div className="inline">
                  <button
                    className="quiet"
                    onClick={() =>
                      open('confirm', {
                        title: '恢复这门课程？',
                        message: '它会重新出现在课程中心。',
                        a: { op: 'course.unarchive', course: c.id },
                      })
                    }
                  >
                    恢复
                  </button>
                  <button className="quiet red" onClick={() => open('courseDelete', { course: c.id })}>
                    <Trash2 />
                    删除课程
                  </button>
                </div>
              </div>
            ))}
          </section>
        )}
        {!!data.trash?.length && (
          <section className="panel mt">
            <h3 className="inline">
              <Trash2 />
              课程回收站 <small>{data.trash.length} 门</small>
            </h3>
            <p>不会自动清空。恢复后需要重新授权外部助手。{!data.local && '彻底删除仅限电脑端。'}</p>
            {data.trash.map((v) => (
              <div className="line row wrap" key={v.id}>
                <div>
                  <b>{v.title}</b>
                  <small>
                    {when(v.at)} · 原来{v.wasArchived ? '已归档' : '在学习中'}
                  </small>
                </div>
                <div className="inline">
                  <button
                    className="quiet"
                    onClick={() =>
                      open('confirm', {
                        title: '恢复「' + v.title + '」？',
                        message: v.wasArchived
                          ? '将恢复到已归档列表。'
                          : '将恢复本门课程和原有排程，请核对每日预算。',
                        a: { op: 'course.restore', course: v.id },
                      })
                    }
                  >
                    恢复课程
                  </button>
                  {data.local && (
                    <button className="quiet red" onClick={() => open('coursePurge', { course: v.id })}>
                      彻底删除
                    </button>
                  )}
                </div>
              </div>
            ))}
          </section>
        )}
      </>
    )
  const n = progress(c.tasks),
    done = c.tasks.filter((t) => t.done === t.minutes).length
  const tasks = c.tasks.filter((t) => {
    const { kind } = trainingDay(c, t, data.today)
    return (
      filter === '全部' ||
      (filter === '今日训练' && ['today', 'overdue'].includes(kind)) ||
      (filter === '其他日期' && kind === 'future') ||
      (filter === '待排程' && kind === 'backlog') ||
      (filter === '已完成' && kind === 'completed') ||
      (filter === '未完成' && kind !== 'completed')
    )
  })
  return (
    <>
      <Heading
        title={c.title}
        subtitle={
          c.branches.find((b) => b.id === c.branch)?.label +
          ' · ' +
          (c.exam ? fmtDay(c.exam) + ' 考试 · ' + countdown(c.exam, data.today) : '未设置考试日期')
        }
        back={() => go('courses')}
      >
        <button className="secondary" onClick={() => open('course', { course: c.id })}>
          <PencilLine />
          编辑课程
        </button>
        <button className="primary" onClick={() => open('task', { course: c.id })}>
          <Plus />
          添加任务
        </button>
      </Heading>
      <div className="panel courseIntro" style={{ '--accent': c.color } as React.CSSProperties}>
        <div>
          <div className="row">
            <h3>课程进度</h3>
            <b>{n}%</b>
          </div>
          <Progress n={n} color={c.color} />
          <p>
            {done} / {c.tasks.length} 项训练完成　·　实际学习{' '}
            {minutesLabel(total(c.logs.map((l) => l.minutes)))}
          </p>
        </div>
        <div className="courseLinks">
          <button onClick={() => go('flow', c.id)}>
            <Workflow />
            课程流程图
          </button>
          <button onClick={() => go('library', c.id)}>
            <FolderOpen />
            资料 {c.materials.length}
          </button>
          <button onClick={() => go('archive', c.id)}>
            <History />
            档案 {c.entries.length}
          </button>
          <button onClick={() => go('plan')}>
            <CalendarDays />
            去排程
          </button>
        </div>
      </div>
      <div className="panel mt">
        <div className="row wrap">
          <h2>
            训练任务 <small>{c.tasks.length}</small>
          </h2>
          <div className="switches training-filters">
            {['全部', '今日训练', '其他日期', '待排程', '未完成', '已完成'].map((f) => (
              <button key={f} onClick={() => setFilter(f)} className={filter === f ? 'chosen' : ''}>
                {f}
              </button>
            ))}
          </div>
        </div>
        {filter === '待排程' && !!tasks.length && (
          <div className="backlog-notice">
            <div>
              <b>为本课安排训练日</b>
              <small>先预览，不影响其他课程。</small>
            </div>
            <button className="quiet" onClick={() => open('backlog', { course: c.id })}>
              预览排程
              <ArrowRight />
            </button>
          </div>
        )}
        {tasks.length ? (
          [...new Set(tasks.map((t) => t.chapter))].map((ch) => (
            <section key={ch}>
              <div className="section-title">{ch || '未分章'}</div>
              {tasks
                .filter((t) => t.chapter === ch)
                .map((t) => (
                  <TaskRow key={t.id} c={c} t={t} />
                ))}
            </section>
          ))
        ) : (
          <Empty
            title={c.tasks.length ? '没有符合条件的任务' : '还没有训练任务'}
            detail="可单项添加，也可按章节批量录入。"
            action={
              <button className="secondary" onClick={() => open('task', { course: c.id, batch: true })}>
                <ListPlus />
                批量录入
              </button>
            }
          />
        )}
      </div>
      <div className="row mt">
        <button className="quiet" onClick={() => open('task', { course: c.id, batch: true })}>
          <ListPlus />
          批量导入
        </button>
        <div className="actions wrap">
          <button
            className="quiet muted"
            onClick={() =>
              open('confirm', {
                title: '归档「' + c.title + '」？',
                message: '课程将不再参与排程。资料与学习历史保留，可在课程中心恢复。',
                a: { op: 'course.archive', course: c.id },
                to: ['courses'],
              })
            }
          >
            <Archive />
            归档课程
          </button>
          <button className="quiet red" onClick={() => open('courseDelete', { course: c.id })}>
            <Trash2 />
            删除课程
          </button>
        </div>
      </div>
    </>
  )
}
export function Lesson() {
  const { course: c, route, go, open, data } = useLab(),
    t = c?.tasks.find((t) => t.id === route[2])
  if (!c || !t)
    return (
      <Empty
        title="当前路线没有这项任务"
        action={
          <button className="secondary" onClick={() => go('courses')}>
            返回课程中心
          </button>
        }
      />
    )
  const logs = c.logs.filter((x) => x.task === t.id).reverse(),
    materials = c.materials.filter((m) => m.task === t.id || !m.task)
  const left = t.minutes - t.done
  const assigned = trainingDay(c, t, data.today)
  return (
    <>
      <button className="crumb" onClick={() => go('courses', c.id)}>
        {c.title}
        <ChevronRight />
        {t.chapter || '训练任务'}
      </button>
      <Heading
        title={t.title}
        subtitle={t.date ? '截止 ' + fmtDay(t.date, true) : '预计 ' + t.minutes + ' 分钟'}
      >
        <button className="secondary" onClick={() => open('task', { task: t.id, course: c.id })}>
          <PencilLine />
          编辑
        </button>
        <BeginStudy c={c} t={t} />
        {data.timer?.task !== t.id && (
          <button className="primary" onClick={() => open('log', { task: t.id, course: c.id, amount: left })}>
            <Check />
            {left ? '记录本次学习' : '追加学习记录'}
          </button>
        )}
      </Heading>
      <div className="panel">
        <div className="row">
          <h3>计划进度</h3>
          <b>{ratio(t.done, t.minutes)}%</b>
        </div>
        <div className="mt12">
          <Progress color={c.color} n={ratio(t.done, t.minutes)} />
        </div>
        <div className="splitmeta">
          <span>
            {t.done} / {t.minutes} 分钟
          </span>
          <span>已学习 {total(logs.map((l) => l.minutes))} 分钟</span>
          <span>{t.mastery ? '掌握程度 ' + t.mastery + '%' : '尚未自评'}</span>
        </div>
        <div className="training-calendar">
          <div className="row wrap">
            <b className="inline">
              <CalendarDays />
              {assigned.label}
            </b>
            <div className="actions">
              {left > 0 && (
                <button className="quiet" onClick={() => open('training', { course: c.id, task: t.id })}>
                  调整训练日期
                </button>
              )}
              {data.timer?.task !== t.id && (
                <button
                  className="quiet"
                  onClick={() =>
                    open('confirm', {
                      title: left ? '标为已完成？' : '重新打开任务？',
                      message: '只调整计划完成量，保留之前的学习记录、实际用时与自评。已锁定安排不会被覆盖。',
                      a: {
                        op: 'task.manage',
                        course: c.id,
                        branch: c.branch,
                        task: t.id,
                        status: left ? 'completed' : 'reopen',
                      },
                    })
                  }
                >
                  {left ? '标为已完成' : '重新打开任务'}
                </button>
              )}
            </div>
          </div>
          {assigned.slots.map((s, i) => (
            <div className="row" key={i}>
              <span>
                {fmtDay(s.day, true)}
                {s.locked ? ' · 已锁定' : ''}
              </span>
              <small>{s.minutes} 分钟</small>
            </div>
          ))}
          {!!left && t.scheduleNote && <small>{t.scheduleNote}</small>}
        </div>
        {t.note && <div className="note">{t.note}</div>}
        {t.link && (
          <a className="link" href={t.link} target="_blank" rel="noreferrer">
            <ArrowUpRight />
            打开外部链接
          </a>
        )}
      </div>
      <StudyResume c={c} t={t} />
      <div className="dual mt">
        <div className="panel">
          <div className="row">
            <h2>关联资料</h2>
            <button className="quiet" onClick={() => open('upload', { course: c.id, task: t.id })}>
              <Plus />
              导入
            </button>
          </div>
          {materials.length ? (
            materials.map((m) => (
              <button
                key={m.id}
                className="line full"
                onClick={() => go('reader', c.id, m.versions.at(-1)!, 'resume', t.id)}
              >
                <FileText />
                <span className="grow">{m.name}</span>
                <ChevronRight />
              </button>
            ))
          ) : (
            <Empty icon={<FolderOpen />} title="暂无关联资料" detail="可从电脑或手机导入，或在资料库关联。" />
          )}
          <button className="textbtn" onClick={() => go('library', c.id)}>
            全部课程资料
            <ArrowRight />
          </button>
        </div>
        <div className="panel">
          <div className="row">
            <h2>学习记录</h2>
            <button className="quiet" onClick={() => go('archive', c.id)}>
              <History />
              训练档案
            </button>
          </div>
          {logs.length ? (
            logs.map((l) => (
              <div className="lineblock" key={l.id}>
                <small>
                  {when(l.at)} ·{' '}
                  {l.adjustment
                    ? (l.adjustment.by === 'teacher' ? '老师' : '本人') +
                      '调整计划量 ' +
                      l.adjustment.before +
                      ' → ' +
                      l.adjustment.after +
                      ' 分钟'
                    : l.minutes + ' 分钟'}
                  {l.elapsedSeconds != null ? ' · 计时 ' + formatSeconds(l.elapsedSeconds) : ''}
                </small>
                <div className="pre">{l.detail || '完成 ' + l.credit + ' 分钟计划量'}</div>
              </div>
            ))
          ) : (
            <Empty
              icon={<NotebookPen />}
              title="留下第一条学习记录"
              detail="记录掌握程度、卡住的步骤和下次目标。"
            />
          )}
        </div>
      </div>
      <button
        className="quiet muted mt"
        onClick={() =>
          open('confirm', {
            title: '从本路线移除任务？',
            message: '原有存档和学习记录将保留，关联资料会转为课程共用。',
            a: { op: 'task.remove', course: c.id, task: t.id },
            to: ['courses', c.id],
          })
        }
      >
        <Trash2 />
        移除任务
      </button>
    </>
  )
}
