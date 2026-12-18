import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, Camera, X, Images, ZoomIn, FileCheck2 } from 'lucide-react'
import { Modal } from './ui.tsx'
import { maxPages } from '../lesson.ts'
import type { Course } from '../shared.ts'
import './photo-pages.css'

export const photoURL = (c: Pick<Course, 'id' | 'branch'>, session: string, image: string) =>
  '/api/classroom/photo/' + [c.id, c.branch, session, image].map(encodeURIComponent).join('/')

type Location = { course: Course; session: string; ids: string[] }
export function PageGallery({ course, session, ids, caption = '本轮附图' }: Location & { caption?: string }) {
  const [focus, zoom] = useState<number>()
  if (!ids.length) return null
  return (
    <div className="cml-pages">
      {ids.map((id, i) => (
        <button
          type="button"
          className="page-thumb"
          key={i + id}
          onClick={() => zoom(i)}
          aria-label={'查看' + caption + '第 ' + (i + 1) + ' 页'}
        >
          <img
            loading="lazy"
            src={photoURL(course, session, id)}
            alt={ids.length === 1 ? caption : caption + ' ' + (i + 1)}
          />
          <span>
            <ZoomIn /> {i + 1} / {ids.length}
          </span>
        </button>
      ))}
      {focus !== undefined &&
        ids[focus] &&
        createPortal(
          <Modal
            title={caption + ' · ' + (focus + 1) + ' / ' + ids.length}
            size="wide"
            close={() => zoom(undefined)}
          >
            <div className="paper-zoom">
              <img alt={'第 ' + (focus + 1) + ' 页'} src={photoURL(course, session, ids[focus])} />
            </div>
            {ids.length > 1 && (
              <div className="row mt12">
                <button
                  className="secondary"
                  type="button"
                  disabled={focus === 0}
                  onClick={() => zoom(focus - 1)}
                >
                  上一页
                </button>
                <button
                  className="secondary"
                  type="button"
                  disabled={focus === ids.length - 1}
                  onClick={() => zoom(focus + 1)}
                >
                  下一页
                </button>
              </div>
            )}
          </Modal>,
          document.body,
        )}
    </div>
  )
}
export function PageTray({
  course,
  session,
  ids,
  change,
  replace,
  disabled,
}: Location & {
  change: (ids: string[]) => void
  replace: (file: File, i: number) => void
  disabled?: boolean
}) {
  const camera = useRef<HTMLInputElement>(null),
    index = useRef(0)
  if (!ids.length) return null
  const move = (i: number, j: number) => {
    if (i === j || j < 0 || j >= ids.length) return
    const ordered = [...ids]
    ;[ordered[i], ordered[j]] = [ordered[j], ordered[i]]
    change(ordered)
  }
  return (
    <section className="photo-tray" aria-label="待发照片">
      <header>
        <b>
          <Images />
          {ids.length} / {maxPages} 页
        </b>
        <span>按页序一起发送</span>
      </header>
      <div className="photo-rail">
        {ids.map((sha, i) => (
          <article key={i + sha}>
            <div className="thumb-wrap">
              <PageGallery course={course} session={session} ids={[sha]} caption={'待发照片 ' + (i + 1)} />
              <b>第 {i + 1} 页</b>
            </div>
            <div className="photo-order">
              <button
                type="button"
                aria-label={'前移第 ' + (i + 1) + ' 页'}
                disabled={disabled || i === 0}
                onClick={() => move(i, i - 1)}
              >
                <ArrowLeft />
              </button>
              <button
                type="button"
                aria-label={'后移第 ' + (i + 1) + ' 页'}
                disabled={disabled || i === ids.length - 1}
                onClick={() => move(i, i + 1)}
              >
                <ArrowRight />
              </button>
              <button
                type="button"
                title="重拍"
                aria-label={'重拍第 ' + (i + 1) + ' 页'}
                disabled={disabled}
                onClick={() => {
                  index.current = i
                  camera.current?.click()
                }}
              >
                <Camera />
              </button>
              <button
                type="button"
                aria-label={'移除第 ' + (i + 1) + ' 页'}
                disabled={disabled}
                onClick={() => change(ids.filter((_, n) => n !== i))}
              >
                <X />
              </button>
            </div>
          </article>
        ))}
      </div>
      <input
        ref={camera}
        hidden
        type="file"
        accept="image/*"
        capture="environment"
        aria-label="重拍当前页"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) replace(file, index.current)
        }}
      />
    </section>
  )
}
export function MaterialPhoto({
  file,
  remove,
  disabled,
}: {
  file: File
  remove: () => void
  disabled: boolean
}) {
  const [link, set] = useState('')
  useEffect(() => {
    const href = URL.createObjectURL(file)
    set(href)
    return () => URL.revokeObjectURL(href)
  }, [file])
  return (
    <div className="import-photo">
      <img src={link || undefined} alt="资料照片预览" />
      <span>
        <FileCheck2 />
        原件保存 · 不自动发给 AI
      </span>
      <button type="button" className="quiet" disabled={disabled} onClick={remove}>
        移除
      </button>
    </div>
  )
}
