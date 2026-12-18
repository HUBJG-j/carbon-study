// Adapt common teacher delimiters without modifying archived text, fenced code or inline code.
export function mathText(text: string, labels?: Record<string, string>) {
  const code =
    /(^ {0,3}(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\2[ \t]*(?=\n|$)|(?![\s\S]))|(\x60+)[^\n]*?\3)/gm
  const markup = (s: string) => {
    let value = s.replace(
      /\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|(?<![\\$])\$\$([\s\S]*?)\$\$(?!\$)/g,
      (match, display, inline, block, index) => {
        const formula = String(display ?? inline ?? block).trim()
        if (!formula) return match
        const start = s.lastIndexOf('\n', index - 1) + 1
        const line = s.slice(start, s.indexOf('\n', index) < 0 ? undefined : s.indexOf('\n', index))
        const inTable = /^\s*\|/.test(line)
        if (inline != null || inTable)
          return '$' + (inTable ? formula.replace(/(?<!\\)\|/g, '\\vert ') : formula) + '$'
        return '\n\n$$\n' + formula + '\n$$\n\n'
      },
    )
    if (labels)
      value = value.replace(/\[([MS]\d{1,2})\](?!\()/g, (tag, id) =>
        labels[id] ? tag + '(#cml-ref-' + id + ')' : tag,
      )
    return value
  }
  let output = '',
    offset = 0
  for (const m of text.matchAll(code)) {
    output += markup(text.slice(offset, m.index)) + m[0]
    offset = m.index + m[0].length
  }
  return output + markup(text.slice(offset))
}
