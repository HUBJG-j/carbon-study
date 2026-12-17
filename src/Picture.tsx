import { useEffect, useRef, useState, type PointerEvent, type ClipboardEvent } from 'react'
import { Camera, Crop, ImagePlus, Loader2, RotateCcw } from 'lucide-react'
import { api, Modal } from './ui.tsx'
import type { Anchor } from '../lesson.ts'

export type PictureTarget = { node?: string; key?: string; file?: File; capture?: HTMLElement }
export type Region = NonNullable<Anchor['region']>
type Point = { x: number; y: number }
const full: Region = { x: 0, y: 0, w: 1, h: 1 }
function box(first: Point, second: Point) {
  return {
    x: Math.min(first.x, second.x),
    y: Math.min(first.y, second.y),
    w: Math.abs(first.x - second.x),
    h: Math.abs(first.y - second.y),
  }
}
export function pastePhoto(e: ClipboardEvent<HTMLElement>, attach: (file: File) => void) {
  const picture = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/'))
  if (picture) {
    e.preventDefault()
    attach(picture)
  }
}
export function PickPicture({
  attach,
  label = '上传图片',
  camera = false,
}: {
  attach: (file: File) => void
  label?: string
  camera?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        className="icon"
        aria-label={label}
        title={label}
        type="button"
        onClick={() => input.current?.click()}
      >
        {camera ? <Camera /> : <ImagePlus />}
      </button>
      <input
        type="file"
        hidden
        ref={input}
        accept="image/png,image/jpeg,image/webp,image/bmp"
        capture={camera ? 'environment' : undefined}
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) attach(f)
          e.target.value = ''
        }}
      />
    </>
  )
}
async function mathFonts(el: HTMLElement) {
  if (!el.querySelector('.katex')) return ''
  const families = new Set(
    [...el.querySelectorAll<HTMLElement>('.katex,.katex *')].map((e) =>
      getComputedStyle(e).fontFamily.split(',')[0].replaceAll('"', ''),
    ),
  )
  const fonts: Promise<string>[] = []
  for (const sheet of document.styleSheets)
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSFontFaceRule)) continue
      const family = rule.style.fontFamily.replaceAll('"', '')
      if (!family.startsWith('KaTeX_') || !families.has(family)) continue
      const src = rule.style.getPropertyValue('src').match(/url\(["']?([^"')]+\.woff2)["']?\)/)?.[1]
      if (!src) continue
      const url = new URL(src, sheet.href || location.href)
      if (url.origin !== location.origin) continue
      fonts.push(
        (async () => {
          const res = await fetch(url, { redirect: 'error' })
          if (!res.ok) return ''
          const bytes = new Uint8Array(await res.arrayBuffer())
          let binary = ''
          for (const v of bytes) binary += String.fromCharCode(v)
          return (
            '@font-face{font-family:' +
            family +
            ';font-weight:' +
            rule.style.fontWeight +
            ';font-style:' +
            rule.style.fontStyle +
            ';src:url(data:font/woff2;base64,' +
            btoa(binary) +
            ') format("woff2")}'
          )
        })(),
      )
    }
  return (await Promise.all(fonts)).join('\n')
}
// Opaque sandbox frames are intentionally inaccessible. Draw the already sanitized,
// script-free document as an inert image instead of granting the frame origin access.
async function drawDemo(canvas: HTMLCanvasElement, el: HTMLElement, frame: HTMLIFrameElement) {
  const rect = frame.getBoundingClientRect(),
    root = el.getBoundingClientRect()
  if (!frame.srcdoc || !rect.width || !rect.height) return
  const demo = new DOMParser().parseFromString(frame.srcdoc, 'text/html')
  const style = demo.querySelector('style')
  if (style) demo.body.prepend(style)
  const doc = new XMLSerializer().serializeToString(demo.body)
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    rect.width +
    '" height="' +
    rect.height +
    '"><foreignObject width="100%" height="100%">' +
    doc +
    '</foreignObject></svg>'
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  const sx = canvas.width / el.scrollWidth,
    sy = canvas.height / el.scrollHeight
  canvas
    .getContext('2d')!
    .drawImage(
      image,
      (rect.left - root.left) * sx,
      (rect.top - root.top) * sy,
      rect.width * sx,
      rect.height * sy,
    )
}
async function grab(el: HTMLElement) {
  await document.fonts.ready
  const { toCanvas } = await import('html-to-image')
  const w = el.scrollWidth,
    h = el.scrollHeight
  if (!w || !h || h > 19000) throw Error('这段内容太长，请分段截图后粘贴。')
  const ratio = Math.min(2, 5000 / Math.max(w, h), Math.sqrt(12000000 / (w * h)))
  const canvas = await toCanvas(el, {
    width: w,
    height: h,
    pixelRatio: ratio,
    backgroundColor: '#fffefa',
    fontEmbedCSS: await mathFonts(el),
    filter: (node) => !(node instanceof HTMLElement && node.hasAttribute('data-no-capture')),
    style: { margin: '0', maxWidth: 'none', overflow: 'visible', width: w + 'px', height: h + 'px' },
  })
  for (const frame of el.querySelectorAll('iframe[sandbox]'))
    await drawDemo(canvas, el, frame as HTMLIFrameElement)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((v) => (v ? resolve(v) : reject(Error('未能获取课堂截图。'))), 'image/png'),
  )
}
export default function Picture({
  target,
  close,
  course,
  branch,
  session,
  vision,
  save,
}: {
  target: PictureTarget
  close: () => void
  course: string
  branch: string
  session: string
  vision: boolean
  save: (digest: string, region: Region) => Promise<void>
}) {
  const [ocr, review] = useState<{ image: string; text: string }>()
  const [src, set] = useState(''),
    [region, select] = useState(full),
    [busy, work] = useState(false),
    [error, fail] = useState('')
  const [zoom, enlarge] = useState(false)
  const img = useRef<HTMLImageElement>(null),
    from = useRef<Point | null>(null)
  useEffect(() => {
    let live = true,
      link = ''
    const create = async () => {
      const f = target.capture ? await grab(target.capture) : target.file!
      if (!f || f.size > 32 * 1024 * 1024) throw Error('请选用 32 MB 以内的图片。')
      if (!live) return
      link = URL.createObjectURL(f)
      set(link)
    }
    void create().catch((e) => {
      if (live) fail(e.message || '无法截取，请直接粘贴图片。')
    })
    return () => {
      live = false
      if (link) URL.revokeObjectURL(link)
    }
  }, [target])
  function point(e: PointerEvent<HTMLElement>): Point {
    const rect = img.current!.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height)),
    }
  }
  async function upload() {
    const source = img.current!
    const { x, y, w, h } = region,
      sw = source.naturalWidth,
      sh = source.naturalHeight
    if (!sw || !sh || !w || !h) return
    work(true)
    try {
      if (ocr) {
        await api('classroom/photo-text', { course, branch, session, ...ocr, confirm: true })
        await save(ocr.image, region)
        close()
        return
      }
      const scale = Math.min(1, 2400 / Math.max(w * sw, h * sh), Math.sqrt(3500000 / (sw * sh * w * h)))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(sw * w * scale))
      canvas.height = Math.max(1, Math.floor(sh * h * scale))
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(source, x * sw, y * sh, sw * w, sh * h, 0, 0, canvas.width, canvas.height)
      const data = canvas.toDataURL('image/png')
      if (data.length > 7100000) throw Error('请缩小选区，图片需小于 5 MB。')
      const result = await api('classroom/photo', { course, branch, session, data, ocr: !vision })
      if (!vision) {
        review({ image: result.image, text: result.text })
        return
      }
      await save(result.image, region)
      close()
    } catch (e) {
      fail((e as Error).message)
    } finally {
      work(false)
    }
  }
  return (
    <Modal
      close={() => {
        if (!busy) close()
      }}
      title={target.capture ? '框选课堂内容' : '裁剪图片'}
      size="wide"
    >
      <div className="picture-editor">
        <p>
          {ocr
            ? '请对照选区核对文字，可手动修正公式。原图只留在本机。'
            : '在图片上拖动选择区域。只保存选中的部分，确认发送前不会交给老师。'}
        </p>
        {src ? (
          <div className={'picture-well ' + (zoom ? 'picture-zoom' : '')}>
            <div
              className="picture-surface"
              onPointerDown={(e) => {
                if (ocr || busy) return
                e.preventDefault()
                e.currentTarget.setPointerCapture(e.pointerId)
                from.current = point(e)
              }}
              onPointerMove={(e) => {
                if (from.current) select(box(from.current, point(e)))
              }}
              onPointerCancel={() => {
                from.current = null
                select(full)
              }}
              onPointerUp={(e) => {
                if (!from.current) return
                const next = box(from.current, point(e))
                from.current = null
                select(next.w < 0.01 || next.h < 0.01 ? full : next)
              }}
            >
              <img
                alt="待裁剪的图片"
                ref={img}
                src={src}
                draggable={false}
                onError={() => fail('无法读取这张图片，请改用 PNG 或 JPG。')}
              />
              <i
                style={{
                  left: region.x * 100 + '%',
                  top: region.y * 100 + '%',
                  width: region.w * 100 + '%',
                  height: region.h * 100 + '%',
                }}
              />
            </div>
          </div>
        ) : (
          !error && (
            <p>
              <Loader2 className="spin" /> 正在截取本条内容…
            </p>
          )
        )}
        {ocr && (
          <label>
            核对识别结果
            <textarea
              aria-label="核对识别结果"
              rows={4}
              maxLength={12000}
              placeholder="没有识别到文字，请补写或换用看图模型"
              value={ocr.text}
              onChange={(e) => review({ ...ocr, text: e.target.value })}
            />
          </label>
        )}
        <small>{vision ? '所选模型支持原图输入。' : '所选老师只接收本机 OCR 转写，不会看到原图。'}</small>
        {error && <div className="warning">{error}</div>}
        <div className="row">
          <div className="inline wrap">
            <button
              className="quiet"
              onClick={() => {
                review(undefined)
                select(full)
                fail('')
              }}
              disabled={busy}
            >
              <RotateCcw />
              {ocr ? '重新裁剪' : '整图'}
            </button>
            <button className="quiet" disabled={busy} onClick={() => enlarge(!zoom)}>
              {zoom ? '适应高度' : '放大选区'}
            </button>
          </div>
          <button className="primary" onClick={upload} disabled={!src || busy || (!!ocr && !ocr.text.trim())}>
            {busy ? <Loader2 className="spin" /> : <Crop />}
            {ocr ? '确认识别结果' : !vision ? '在本机识别' : target.node ? '截取并追问' : '使用这张图'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
