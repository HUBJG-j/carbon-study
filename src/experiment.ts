// A tiny expression language, not eval. This module runs in a short-lived worker.
// No ambient names, property lookup, constructors, callbacks, mutation, loops or I/O.
import { parse } from 'acorn'
import { parseFragment } from 'parse5'
import type { Widget } from '../lesson.ts'
type Primitive = number | string | boolean
type Syntax = Record<string, any>
const functions: Record<string, (...args: number[]) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sqrt: Math.sqrt,
  abs: Math.abs,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  pow: Math.pow,
  log: Math.log,
  exp: Math.exp,
  min: Math.min,
  max: Math.max,
  atan2: Math.atan2,
  sign: Math.sign,
  log10: Math.log10,
  hypot: Math.hypot,
}
function invalid(): never {
  throw Error('这个演示使用了不支持的语法，已停止运行。')
}
const key = (id: string) => {
  if (
    !/^[A-Za-z][A-Za-z0-9_]{0,23}$/.test(id) ||
    ['constructor', 'prototype', 'window', 'document', 'self', 'globalThis'].includes(id)
  )
    invalid()
  return id
}
const bounded = (value: unknown): Primitive => {
  if (typeof value === 'number' && Number.isFinite(value) && Math.abs(value) < 1e15)
    return Math.round(value * 1e8) / 1e8
  if (typeof value === 'boolean' || (typeof value === 'string' && value.length <= 1200)) return value
  return invalid()
}
export function evaluate(source: string, inputs: Record<string, number>) {
  if (source.length > 4000) invalid()
  const vars = new Map<string, Primitive>()
  for (const [k, v] of Object.entries(inputs)) vars.set(key(k), bounded(v))
  const tree = parse(source, { ecmaVersion: 2022, allowReturnOutsideFunction: true })
  let budget = 500
  const numeric = (x: Primitive) => (typeof x === 'number' ? x : invalid())
  const expr = (n: Syntax, depth = 0): Primitive => {
    if (!n || depth > 32 || --budget < 0) invalid()
    const calc = (x: Syntax) => expr(x, depth + 1)
    switch (n.type) {
      case 'Literal':
        return bounded(n.value)
      case 'Identifier':
        return bounded(vars.get(key(n.name)))
      case 'MemberExpression':
        if (!n.computed && n.object?.name === 'Math' && ['PI', 'E'].includes(n.property?.name))
          return n.property.name === 'PI' ? Math.PI : Math.E
        return invalid()
      case 'UnaryExpression': {
        const v = calc(n.argument)
        if (n.operator === '!') return !v
        if (n.operator === '-') return -numeric(v)
        if (n.operator === '+') return numeric(v)
        return invalid()
      }
      case 'ConditionalExpression':
        return calc(n.test) ? calc(n.consequent) : calc(n.alternate)
      case 'BinaryExpression': {
        const a = calc(n.left),
          b = calc(n.right)
        switch (n.operator) {
          case '+':
            return bounded(
              typeof a === 'string' || typeof b === 'string'
                ? String(a) + String(b)
                : numeric(a) + numeric(b),
            )
          case '-':
            return bounded(numeric(a) - numeric(b))
          case '*':
            return bounded(numeric(a) * numeric(b))
          case '/':
            return bounded(numeric(a) / numeric(b))
          case '**':
            return bounded(numeric(a) ** numeric(b))
          case '%':
            return bounded(numeric(a) % numeric(b))
          case '<':
            return numeric(a) < numeric(b)
          case '>':
            return numeric(a) > numeric(b)
          case '>=':
            return numeric(a) >= numeric(b)
          case '<=':
            return numeric(a) <= numeric(b)
          case '===':
            return a === b
          case '!==':
            return a !== b
          default:
            return invalid()
        }
      }
      case 'CallExpression': {
        const f = n.callee
        if (
          f?.type !== 'MemberExpression' ||
          f.computed ||
          f.object?.name !== 'Math' ||
          n.arguments.length > 8 ||
          !Object.hasOwn(functions, f.property?.name)
        )
          invalid()
        return bounded(functions[f.property.name](...n.arguments.map((a: Syntax) => numeric(calc(a)))))
      }
      default:
        return invalid()
    }
  }
  if (tree.body.length > 64) invalid()
  for (const stmt of tree.body as Syntax[]) {
    if (stmt.type === 'VariableDeclaration' && ['const', 'let'].includes(stmt.kind)) {
      for (const d of stmt.declarations) {
        if (d.id.type !== 'Identifier' || vars.has(d.id.name)) invalid()
        vars.set(key(d.id.name), expr(d.init))
      }
    } else if (stmt.type === 'ReturnStatement' && stmt.argument?.type === 'ObjectExpression') {
      const result = new Map(vars)
      for (const p of stmt.argument.properties) {
        if (
          p.type !== 'Property' ||
          p.kind !== 'init' ||
          p.computed ||
          p.method ||
          p.key.type !== 'Identifier'
        )
          invalid()
        result.set(key(p.key.name), expr(p.value))
      }
      return result
    } else if (stmt.type !== 'EmptyStatement') invalid()
  }
  return vars
}

const tags = new Set(
  'div span p b strong i em small section h2 h3 h4 ul ol li table tbody td tr th thead code pre br svg g circle ellipse rect path line polygon polyline text tspan title desc'.split(
    ' ',
  ),
)
const attrs = new Set(
  'class x y width height viewBox preserveAspectRatio cx cy r rx ry x1 x2 y1 y2 d points fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray opacity fill-opacity stroke-opacity transform text-anchor font-size font-weight dominant-baseline'.split(
    ' ',
  ),
)
const properties = new Set(
  'background background-color color display grid-template-columns gap align-items justify-content margin padding font-size font-weight text-align border border-color border-radius line-height max-width width height fill stroke stroke-width opacity'.split(
    ' ',
  ),
)
const esc = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const safeStyle = (s: string) =>
  s
    .split(';')
    .map((rule) => {
      const [prop, value, more] = rule.split(':').map((v) => v.trim())
      if (
        !properties.has(prop) ||
        !value ||
        more != null ||
        value.length > 100 ||
        !/^[a-zA-Z0-9#., %+-]+$/.test(value)
      )
        return ''
      return prop + ':' + value + ';'
    })
    .join('')
function css(rules: string) {
  return [...rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .slice(0, 60)
    .map((m) => {
      const selector = m[1].trim()
      if (!/^[a-zA-Z.][a-zA-Z0-9. _,-]{0,100}$/.test(selector)) return ''
      return selector + '{' + safeStyle(m[2]) + '}'
    })
    .join('')
}
export function experimentDocument(w: Widget, values: Record<string, number>) {
  const vars = evaluate(w.script || '', values)
  if ((w.html?.length || 0) > 24000 || (w.css?.length || 0) > 5000) invalid()
  let remaining = 400,
    size = 0
  const substitute = (value: string) =>
    value.replace(/\{\{([a-zA-Z]\w{0,23})\}\}/g, (_, k) => {
      const s = String(bounded(vars.get(k)))
      size += s.length
      if (size > 60000) invalid()
      return s
    })
  const render = (x: Syntax, depth: number): string => {
    if (--remaining < 0 || depth > 24) invalid()
    if (x.nodeName === '#text') return esc(substitute(x.value))
    const tag = x.tagName
    if (!tags.has(tag)) return ''
    const fields = x.attrs
      .map((attr: Syntax) => {
        if (attr.namespace || attr.prefix) return ''
        const name = attr.name,
          v = substitute(attr.value)
        if (name === 'style') return ' style="' + esc(safeStyle(v)) + '"'
        if (!attrs.has(name) || v.length > 5000 || /url|javascript|data:|[\\;:"'<>@&]/i.test(v)) return ''
        if (name === 'transform' && !/^(?:(?:translate|rotate|scale|matrix)\([\d .,+-]+\)\s*)+$/.test(v))
          return ''
        if (name !== 'transform' && /[()]/.test(v)) return ''
        return ' ' + name + '="' + esc(v) + '"'
      })
      .join('')
    return (
      '<' +
      tag +
      fields +
      '>' +
      x.childNodes.map((node: Syntax) => render(node, depth + 1)).join('') +
      '</' +
      tag +
      '>'
    )
  }
  const html = parseFragment(w.html || '')
    .childNodes.map((n) => render(n, 0))
    .join('')
  if (!html.trim()) invalid()
  return (
    "<!doctype html><html lang=\"zh\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'; object-src 'none'\"><style>*{box-sizing:border-box}body{margin:0;font:15px/1.65 system-ui,sans-serif;color:#263e35;overflow-wrap:anywhere}svg{display:block;width:100%;max-width:100%;max-height:202px;margin:auto}" +
    css(substitute(w.css || '')) +
    '</style></head><body>' +
    html +
    '</body></html>'
  )
}
