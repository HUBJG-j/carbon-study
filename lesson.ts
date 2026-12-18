// The same graph powers the classroom, route export, and read-only REST/MCP tool.
// IDs are immutable. A checkpoint stores one tail, not a copy of every rendered message.
export type Teacher = { agent: string; model: string; effort: string; label: string; vision: boolean }
export type ModelOption = { model: string; efforts: string[]; image: boolean }
export type Endpoint = {
  id: string
  label: string
  models: ModelOption[]
  disabled?: boolean
  status?: string
}
export type Cite = {
  cite: string
  name: string
  loc: string
  version: string
  ord: number
  start?: number
  end?: number
}
export type Anchor = {
  node: string
  quote: string
  start?: number
  end?: number
  formula?: string
  region?: { x: number; y: number; w: number; h: number }
}
export type Exercise = {
  no: string
  kind: 'single' | 'multiple' | 'fill' | 'text' | 'latex' | 'photo'
  stage: 'practice' | 'exam' | 'retest'
  choices: string[]
  points: number
  concepts: string[]
}
export type Mark = { score: number; max: number; cause: string; expected: string; correct: boolean }
export type Metric = {
  label: string
  percent: number
  change?: number
  evidence: string
  category: 'ability' | 'coverage' | 'illustration'
  color?: 'green' | 'blue'
}
export type Widget = {
  type: 'bars' | 'chart' | 'steps' | 'experiment' | 'callout'
  title: string
  items?: string[]
  icon?: 'tip' | 'check' | 'alert' | 'book'
  rows?: Metric[]
  html?: string
  css?: string
  script?: string
  controls?: { key: string; label: string; min: number; max: number; step: number; value: number }[]
}
export type Kind =
  | 'open'
  | 'pause'
  | 'resume'
  | 'end'
  | 'teacher'
  | 'branch'
  | 'prompt'
  | 'lecture'
  | 'exercise'
  | 'answer'
  | 'grade'
  | 'conclusion'
  | 'adjust'
  | 'study'
  | 'bookmark'
  | 'note'
export type Mode = 'lead' | 'assist' | 'self'
export type LessonNode = {
  images?: string[]
  workspace?: import('./ai-access.ts').WorkspaceRecord
  id: string
  session: string
  thread: string
  task: string
  at: string
  kind: Kind
  text: string
  mode: Mode
  parent?: string
  anchor?: Anchor
  teacher?: Teacher
  job?: string
  refs?: Cite[]
  image?: string
  imageMode?: 'original' | 'ocr'
  ocr?: string
  exercise?: Exercise
  question?: string
  attempt?: number
  grade?: Mark
  metrics?: Metric[]
  widgets?: Widget[]
  status?: string
  next?: string
  advance?: number
  used?: string[]
  memory?: string
  note?: string
  training?: {
    task: string
    title: string
    before: number
    after: number
    minutes: number
    status: string
    reason: string
    days: { day: string; minutes: number }[]
    created: boolean
    problem?: string
  }[]
  draftVersion?: string
  returned?: string[]
  history?: boolean
  sources?: string[]
  minutes?: number
  credit?: number
  checkpoint?: string
}
export type Session = {
  id: string
  mode: Mode
  title: string
  goal: string
  at: string
  task: string
  last: string
  status: string
  count: number
  branches: number
  progress: string
  result: string
}
export type Edge = {
  from: string
  to: string
  type: 'next' | 'reply' | 'fork' | 'attempt' | 'assess' | 'return' | 'evidence' | 'chronology'
}
export type Graph = {
  schema: 'cml.flow/1'
  course: string
  branch: string
  head: string
  nodes: LessonNode[]
  sessions: Session[]
  edges: Edge[]
}
export const maxPages = 12
export type PageSet = { image?: string; images?: string[] }
export const pageList = (value?: PageSet | null): string[] =>
  value?.images?.length ? value.images : value?.image ? [value.image] : []
export const photoFields = (images: string[]): PageSet => ({
  image: images[0],
  images: images.length ? images : undefined,
})
export type Draft = PageSet & { key: string; text: string; version: string; at?: string }
export type LessonView = {
  access?: import('./ai-access.ts').Access
  workspace?: string
  head: string
  branch: string
  nodes: LessonNode[]
  sessions: Session[]
  session: string
  authorized: string[]
  drafts: Draft[]
  previousAbilities?: Metric[]
  jobs: {
    id: string
    thread: string
    agent: string
    status: string
    detail: string
    jobId?: string
    native?: string
    started: string
  }[]
}
export const modeTitles = { self: '自主学习', assist: 'AI 辅助', lead: 'AI 主讲' }
export const kindTitles: Record<Kind, string> = {
  open: '开课',
  pause: '暂停',
  resume: '继续学习',
  end: '下课',
  teacher: '更换主讲',
  branch: '旁支追问',
  prompt: '提问',
  lecture: '讲解',
  exercise: '题目',
  answer: '作答',
  grade: '批改',
  conclusion: '追问结论',
  adjust: '课程调整',
  study: '学习记录',
  bookmark: '书签',
  note: '记忆',
}
export const stages = { practice: '练习', exam: '综合考试', retest: '补测' }
export const mainThread = 'main'
export const teacherTag = (t?: Teacher) => (t ? [t.label, t.model, t.effort].filter(Boolean).join(' · ') : '')
export function selectedTeacher(nodes: LessonNode[]) {
  return nodes.findLast((n) => ['open', 'teacher', 'resume'].includes(n.kind) && n.teacher)?.teacher
}
export const sessionStatus = (nodes: LessonNode[]) => {
  const latest = nodes.findLast((n) => ['open', 'pause', 'resume', 'end'].includes(n.kind))
  return latest?.kind === 'end' ? 'ended' : latest?.kind === 'pause' ? 'paused' : 'live'
}
export function questionBook(nodes: LessonNode[]) {
  const book = new Map<string, { question: LessonNode; answers: LessonNode[]; grades: LessonNode[] }>()
  for (const n of nodes) {
    if (n.kind === 'exercise' && n.exercise) book.set(n.id, { question: n, answers: [], grades: [] })
    const q = n.question && book.get(n.question)
    if (q && n.kind === 'answer') q.answers.push(n)
    if (q && n.kind === 'grade') q.grades.push(n)
  }
  return [...book.values()].map((entry) => {
    const answer = entry.answers.at(-1)
    const grade = answer ? entry.grades.findLast((g) => g.parent === answer.id) : undefined
    return { ...entry, answer, grade }
  })
}
export function report(nodes: LessonNode[]) {
  const book = questionBook(nodes)
  const graded = book.filter((q) => q.grade?.grade)
  const earned = graded.reduce((s, q) => s + q.grade!.grade!.score, 0)
  const total = graded.reduce((s, q) => s + q.grade!.grade!.max, 0)
  const metrics = new Map<string, Metric>()
  for (const n of nodes)
    for (const m of n.metrics || []) if (m.category !== 'illustration') metrics.set(m.label, m)
  const completion = (stage: Exercise['stage']) => {
    const group = book.filter((q) => q.question.exercise?.stage === stage)
    return { done: group.filter((q) => q.answer).length, total: group.length }
  }
  return {
    book,
    submitted: book.filter((q) => q.answer).length,
    graded: graded.length,
    passed: graded.filter((q) => q.grade!.grade!.correct).length,
    earned,
    total,
    practice: completion('practice'),
    exam: completion('exam'),
    retest: completion('retest'),
    metrics: [...metrics.values()],
    pending: book.filter((q) => !q.grade),
  }
}
