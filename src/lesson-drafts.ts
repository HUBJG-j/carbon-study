import { useEffect, useRef, useState } from 'react'
import type { Draft } from '../lesson.ts'
import { api, type Item } from './ui.tsx'

type Local = Draft & { dirty?: boolean; error?: string }
export function useDrafts(course: string, branch: string, session: string, remote: Draft[]) {
  const list = useRef(new Map<string, Local>())
  const inflight = useRef(new Map<string, Promise<void>>())
  const timers = useRef(new Map<string, number>())
  const suppressed = useRef(new Set<string>())
  const [, render] = useState(0)
  const sync = () => render((n) => n + 1)
  const scope = { course, branch, session }
  const get = (key: string): Local => list.current.get(key) || { key, text: '', version: '' }
  function cancel(key: string) {
    clearTimeout(timers.current.get(key))
    timers.current.delete(key)
  }
  const payload = (value: Local): Item => {
    const [kind, id] = value.key.split(':')
    return {
      ...scope,
      op: 'draft',
      thread: kind === 'message' ? id : 'main',
      question: kind === 'answer' ? id : undefined,
      text: value.text,
      image: value.image,
      images: value.images,
      version: value.version,
    }
  }
  async function write(key: string): Promise<void> {
    cancel(key)
    const active = inflight.current.get(key)
    if (active) {
      await active
      return write(key)
    }
    const value = get(key)
    if (!value.dirty) return
    const operation = (async () => {
      try {
        const result = await api<Draft>('classroom/action', payload(value))
        const latest = get(key)
        if (latest === value) list.current.set(key, result)
        else list.current.set(key, { ...latest, version: result.version })
      } catch (e) {
        list.current.set(key, { ...get(key), error: (e as Error).message })
        throw e
      } finally {
        inflight.current.delete(key)
        sync()
      }
    })()
    inflight.current.set(key, operation)
    await operation
    if (get(key).dirty && !timers.current.has(key)) return write(key)
  }
  const flush = async (keys?: string[]) => {
    const values = keys || [...list.current.keys()]
    await Promise.all(values.map((k) => write(k)))
    return values.map(get)
  }
  function change(key: string, fields: Partial<Pick<Draft, 'text' | 'image' | 'images'>>) {
    const item = get(key)
    list.current.set(key, { ...item, ...fields, error: undefined, dirty: true })
    sync()
    cancel(key)
    timers.current.set(
      key,
      window.setTimeout(() => {
        void write(key).catch(() => {})
      }, 850),
    )
  }
  function clear(keys: string[]) {
    for (const key of keys) {
      cancel(key)
      const prev = get(key)
      if (prev.version) suppressed.current.add(prev.version)
      list.current.delete(key)
    }
    sync()
  }
  useEffect(() => {
    const incoming = new Map(remote.map((r) => [r.key, r]))
    for (const [k, v] of list.current) {
      if (v.dirty || inflight.current.has(k)) continue
      if (!incoming.has(k)) list.current.delete(k)
    }
    for (const item of remote) {
      const v = get(item.key)
      if (
        !v.dirty &&
        !inflight.current.has(item.key) &&
        !suppressed.current.has(item.version) &&
        (!v.at || !item.at || v.at <= item.at)
      )
        list.current.set(item.key, item)
    }
    sync()
  }, [remote])
  useEffect(() => {
    function hide() {
      if (document.hidden) void flush().catch(() => {})
    }
    function leaving() {
      for (const [key, v] of list.current) {
        if (!v.dirty || inflight.current.has(key)) continue
        cancel(key)
        const body = JSON.stringify(payload(v))
        void fetch('/api/classroom/action', {
          method: 'POST',
          body,
          keepalive: true,
          headers: { 'Content-Type': 'application/json', 'X-CML': '1' },
        }).catch(() => {})
      }
    }
    function warn(e: BeforeUnloadEvent) {
      if ([...list.current.values()].some((v) => v.dirty || v.error)) {
        e.preventDefault()
        e.returnValue = true
      }
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', leaving)
    window.addEventListener('beforeunload', warn)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', leaving)
      window.removeEventListener('beforeunload', warn)
      for (const t of timers.current.values()) clearTimeout(t)
      void flush().catch(() => {})
    }
  }, [])
  const failure = [...list.current.values()].find((v) => v.error)
  const dirty = [...list.current.values()].some((v) => v.dirty)
  const discardConflict = () => {
    if (!failure) return
    const existing = remote.find((v) => v.key === failure.key)
    if (existing) list.current.set(failure.key, existing)
    else list.current.delete(failure.key)
    sync()
  }
  return { get, change, clear, flush, failure, discardConflict, dirty }
}
export type DraftBank = ReturnType<typeof useDrafts>
