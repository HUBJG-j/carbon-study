import type { Teaching } from '../server/teaching.ts'
import { uid, type Row } from '../server/core.ts'
export const catalog = {
  codexModels: [{ model: 'class-math', efforts: ['low', 'high'], image: true }],
  inspection: {
    clients: {
      codex: { available: true },
      dsh: { available: true },
      antigravity: { available: false, level: 'service_disabled' },
    },
  },
}
export const sample = {
  answer: String.raw`## 看懂一个线性函数
每向右走一个单位，函数值增加 **两个单位**。图上的斜率就是 \(k=2\)。[M1]

\[
\begin{aligned}
y &= 2x + 1 \\
y(1) &= 3
\end{aligned}
\]

| 横坐标 | 纵坐标 |
| --- | --- |
| $0$ | $1$ |
| $1$ | $3$ |

试着告诉我，当横坐标再次增加时会怎样。`,
  questions: [
    {
      no: '2.1',
      kind: 'single',
      text: '直线 $y=2x+1$ 的斜率是多少？',
      choices: ['1', '2', '3'],
      points: 4,
      concepts: ['斜率'],
    },
    { no: '2.2', kind: 'fill', text: '若 $x=3$，填入 $y$ 的值。', points: 6, concepts: ['代入'] },
  ],
  tasks: [{ title: '斜率专项', chapter: '一次函数', minutes: 25 }],
  metrics: [
    { label: '讲授覆盖率', percent: 60, category: 'coverage', evidence: '已讲授斜率与截距' },
    { label: '尚未验证', percent: 99, category: 'ability', evidence: '没有依据' },
  ],
  widgets: [
    {
      type: 'experiment',
      title: '移动点 P',
      html: '<svg viewBox="0 0 340 145"><path d="M15 125 L315 15" stroke="#29785b" stroke-width="3"/><circle cx="{{cx}}" cy="{{cy}}" r="6" fill="#cd7948"/><text x="28" y="28">P · {{x}}</text></svg>',
      css: 'text { fill: #376050; font-size: 15px }',
      script: 'const cx = 15 + 30*x; const cy = 125 - 11*x; return {cx, cy};',
      controls: [{ key: 'x', label: '横坐标', min: 0, max: 10, step: 1, value: 4 }],
    },
    { type: 'callout', title: '观察提示', items: ['截距变化时，斜率会改变吗？'], icon: 'tip' },
  ],
  advance: true,
  next: '完成两道随堂题',
}
export const feedback = {
  answer: '### 逐题回看\n你已经找到了斜率。代入时记得加上截距，先不要急着进入下一章。',
  grades: [
    { no: '2.1', score: 4, expected: '2', feedback: '正确，找到了 $x$ 的系数。' },
    { no: '2.2', score: 3, expected: '7', feedback: '代入后还要加上截距。', cause: '计算时漏掉常数项' },
  ],
  metrics: [
    { label: '代入计算', percent: 70, change: 11, category: 'ability', evidence: '第 2.2 题漏加常数项' },
  ],
  questions: [
    { no: '2.3', text: '补测：当 $x=4$ 时，$y=2x+1$ 是多少？', kind: 'latex', points: 5, stage: 'retest' },
  ],
  note: '一次函数：先乘后加，再检查常数项。',
  progress: { credit: 5, detail: '完成两道斜率练习' },
  next: '补测：代入运算',
}
export function mockHost(teach: Teaching, auto = false) {
  const calls: { name: string; args: Row; id: string }[] = []
  teach.mesh.call = async (name, args) => {
    if (name === 'mesh_status') return catalog
    if (name === 'mesh_job') return { status: 'running', jobId: args.jobId }
    const id = uid()
    calls.push({ name, args, id })
    if (!auto) return { status: 'running', jobId: id }
    const state = JSON.parse(args.prompt.split('教学状态与本轮输入：').at(-1))
    const received = args.lessonImages
      ? teach.d.kv<Row>('turn:' + teach.d.get('SELECT id FROM jobs ORDER BY rowid DESC LIMIT 1')!.id, {})
          .delivery?.codes
      : undefined
    const response = state.anchor
      ? {
          answer: '从原式看，横坐标多 1，纵坐标就多 2。这是变化的快慢。',
          conclusion: { blocker: '区分斜率和截距', resolved: false, next: '验证变化率' },
        }
      : state.submissions.length
        ? feedback
        : state.records.some((n: Row) => n.kind === 'lecture')
          ? { answer: '我们先把原题做好，不提前公布答案。' }
          : sample
    return {
      status: 'completed',
      jobId: id,
      sessionId: args.sessionId || uid(),
      targetId: args.taskId || uid(),
      reply: JSON.stringify({ ...response, ...(received ? { seenPages: received } : {}) }),
    }
  }
  return calls
}
