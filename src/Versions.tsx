import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, History } from 'lucide-react'
import { useLab, Modal, api, when, type DialogState, type Item } from './ui.tsx'
import { sizeLabel } from '../shared.ts'

export function Versions({ x }: { x: DialogState }) {
  const { data, open, close, go, refresh, notice } = useLab()
  const c = data.courses.find((c) => c.id === x.course),
    m = c?.materials.find((m) => m.id === x.id)
  const latest = m?.versions.at(-1)
  const [left, choose] = useState<string>(x.version === latest ? m?.versions.at(-2) || '' : x.version)
  const [from, setFrom] = useState(1),
    [diff, setDiff] = useState<Item | null>(null),
    [error, fail] = useState('')
  useEffect(() => {
    let live = true
    setDiff(null)
    fail('')
    if (c && m && left && latest)
      void api('material/compare', { course: c.id, left, right: latest, from })
        .then((d) => {
          if (live) setDiff(d)
        })
        .catch((e) => {
          if (live) fail(e.message)
        })
    return () => {
      live = false
    }
  }, [c?.id, c?.branch, left, latest, from, data.versions[left]?.parts, data.versions[latest || '']?.parts])
  if (!m || !c || !latest) return null
  const revision = data.revision
  const a = m.versions.indexOf(left) + 1,
    b = m.versions.length
  return (
    <Modal title="资料版本对比" size="wide" close={close}>
      <div className="row wrap">
        <select
          aria-label="选择历史版本"
          value={left}
          onChange={(e) => {
            choose(e.target.value)
            setFrom(1)
          }}
        >
          {m.versions.slice(0, -1).map((id, i) => (
            <option key={id} value={id}>
              V{i + 1} · {when(data.versions[id].at)}
            </option>
          ))}
        </select>
        <small>对比最新版本 V{b}</small>
      </div>
      {error && <div className="warning">{error}</div>}
      {!diff && !error && <p className="mt">正在比较两版资料…</p>}
      {diff && (
        <>
          <div className="two mt12">
            {[diff.left, diff.right].map((v: Item, i) => (
              <div className="note" key={v.id}>
                <b>
                  V{i ? b : a} · {v.name}
                </b>
                <p>
                  {sizeLabel(v.size)} · {v.parts} 个片段
                </p>
                <button
                  className="textbtn"
                  onClick={() => {
                    go('reader', c.id, v.id)
                    close()
                  }}
                >
                  打开此版
                  <ArrowRight />
                </button>
              </div>
            ))}
          </div>
          <p>
            {diff.sameOriginal
              ? '原件指纹相同，可对照校订文字。'
              : '原件发生变化。下方按片段序号比较提取的文字。'}
          </p>
          <div className="diff-list">
            {diff.differences.length ? (
              diff.differences.map((r: Item) => (
                <article className="two" key={r.ord}>
                  {[r.previous, r.current].map((p: Item, i) => (
                    <div key={i} className={'difference ' + (i ? 'added' : 'removed')}>
                      <small>
                        V{i ? b : a} · {p?.loc || '无对应片段'}
                      </small>
                      <div className="pre">{p?.body || '—'}</div>
                    </div>
                  ))}
                </article>
              ))
            ) : (
              <div className="info">
                {diff.total ? '这组片段的文字和位置相同。' : '没有可比较的正文，可分别打开两个版本查看原件。'}
              </div>
            )}
          </div>
          {diff.total > 40 && (
            <div className="row mt12">
              <button className="quiet" disabled={from === 1} onClick={() => setFrom(from - 40)}>
                <ArrowLeft />
                上一组
              </button>
              <small>
                {from} – {Math.min(from + 39, diff.total)} / {diff.total}
              </small>
              <button className="quiet" disabled={from + 40 > diff.total} onClick={() => setFrom(from + 40)}>
                下一组
                <ArrowRight />
              </button>
            </div>
          )}
        </>
      )}
      <div className="dialog-buttons">
        <button className="secondary" onClick={close}>
          关闭
        </button>
        <div className="spacer" />
        <button
          className="primary"
          disabled={!diff || !['ready', 'partial', 'empty', 'stored'].includes(diff.left.status)}
          onClick={() =>
            open('confirm', {
              title: '将 V' + a + ' 恢复为新版本？',
              message: 'V1 到 V' + b + ' 都会保留。只在当前路线追加 V' + (b + 1) + '，不覆盖历史和源文件。',
              cb: async () => {
                const r = await api('material/restore', {
                  course: c.id,
                  branch: c.branch,
                  version: left,
                  revision,
                  confirm: true,
                })
                await refresh()
                go('reader', c.id, r.version)
                notice('已恢复为新版本')
              },
            })
          }
        >
          <History />
          恢复 V{a} 为新版
        </button>
      </div>
    </Modal>
  )
}
