import Markdown from 'react-markdown'
import remarkMath from 'remark-math'
import remarkGfm from 'remark-gfm'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
export default function Rich({
  text,
  sources,
  jump,
}: {
  text: string
  sources?: { [id: string]: string }
  jump?: (id: string) => void
}) {
  // Only a reference supplied by the host can become an in-app jump. A missing label stays plain text.
  const content =
    jump && sources
      ? text
          .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
          .map((s, i) =>
            i % 2
              ? s
              : s.replace(/\[(M\d{1,2})\](?!\()/g, (label, id) =>
                  sources[id] ? label + '(#cml-ref-' + id + ')' : label,
                ),
          )
          .join('')
      : text
  return (
    <div className="markdown">
      <Markdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[[rehypeKatex, { throwOnError: false, trust: false, strict: false, maxExpand: 500 }]]}
        components={{
          a: ({ href, children }) =>
            href?.startsWith('#cml-ref-') && jump && sources?.[href.slice(9)] ? (
              <button
                className="inline-cite"
                title={sources[href.slice(9)]}
                onClick={() => jump(href.slice(9))}
              >
                {children}
              </button>
            ) : href && /^https?:\/\//i.test(href) ? (
              <a target="_blank" rel="noopener noreferrer" href={href}>
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
          img: ({ alt }) => <span>{alt || '[图片]'}</span>,
        }}
      >
        {content}
      </Markdown>
    </div>
  )
}
