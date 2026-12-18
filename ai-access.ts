export type Access = {
  files: boolean
  network: boolean
  folders: string[]
  courses: string[]
}
export const noAccess = (): Access => ({ files: false, network: false, folders: [], courses: [] })
export type ToolAllow = { id: string; label: string; directory?: string }
export type SourceList = { roots: ToolAllow[]; shared?: string }
export type Operation = {
  op: 'list_files' | 'read_file' | 'list_course' | 'read_course' | 'web_open' | 'web_search' | 'read_output'
  root?: string
  path?: string
  course?: string
  version?: string
  from?: number
  url?: string
  query?: string
  file?: string
}
export type Evidence = {
  cite: string
  label: string
  body: string
  at: string
  sha256?: string
  link?: string
  error?: boolean
  more?: number
}
export type Output = { id: string; name: string; sha256: string; size: number }
export type WorkspaceRecord = {
  mirrored?: boolean
  labels?: Record<string, string>
  ref: string
  job: string
  requests?: Operation[]
  sources: Evidence[]
  files: Output[]
  notes?: string[]
}
export function operationName(item: Operation) {
  const name = {
    web_open: '打开网页',
    web_search: '检索论文',
    list_files: '浏览目录',
    read_file: '读取文件',
    read_output: '读取课堂产物',
    list_course: '查课程资料',
    read_course: '提取原文',
  }[item.op]
  return (
    name +
    ' · ' +
    (item.url || item.query || item.path || item.root || item.version || item.course || item.file || '')
  )
}
export const hasAccess = (a: Access) => a.files || a.network || a.courses.length > 0
export const operationAllowed = (a: Access, r: Operation) => {
  switch (r.op) {
    case 'list_files':
    case 'read_file':
      return a.files && (!r.root || r.root === 'shared' || a.folders.includes(r.root))
    case 'web_open':
    case 'web_search':
      return a.network
    case 'list_course':
    case 'read_course':
      return !!r.course && a.courses.includes(r.course)
    case 'read_output':
      return a.files
    default:
      return false
  }
}
