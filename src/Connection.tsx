import { useState } from 'react'
import { Activity, Loader2 } from 'lucide-react'

// No beacons or telemetry: measurements stay in this component on the current device.
function startup() {
  const mark = performance.getEntriesByName('cml-home-ready')[0]?.startTime
  const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
  const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
  const request = resources.find((e) => new URL(e.name).pathname === '/api/session')
  const entry = resources.filter((e) => /^\/assets\/index-[^/]+\.(js|css)$/.test(new URL(e.name).pathname))
  const payload = entry.reduce((n, e) => n + e.transferSize, 0)
  return {
    time: mark ? Math.round(mark) : null,
    initialData: request ? Math.round(request.responseEnd - request.startTime) : null,
    handshake: navigation ? Math.round(navigation.responseStart) : null,
    bundles: entry.length ? (payload > 0 ? Math.round(payload / 1024) + ' KB' : '本机缓存') : '—',
  }
}
const ms = (n: number | null) => (n == null ? '—' : n >= 1000 ? (n / 1000).toFixed(2) + ' 秒' : n + ' ms')
export function Connection() {
  const [result, set] = useState(''),
    [busy, working] = useState(false)
  const t = startup()
  async function run() {
    if (busy) return
    working(true)
    try {
      const durations: number[] = []
      for (let i = 0; i < 3; i++) {
        const begin = performance.now()
        const r = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(7000) })
        if (!r.ok || (await r.json()).service !== 'carbon-model-lab') throw Error()
        durations.push(Math.round(performance.now() - begin))
      }
      durations.sort((a, b) => a - b)
      set(
        '往返中位数 ' +
          ms(durations[1]) +
          '，范围 ' +
          ms(durations[0]) +
          ' – ' +
          ms(durations[2]) +
          '。' +
          (durations[1] >= 250
            ? '这条连接的等待时间偏长。可在关闭和开启 Wi-Fi 后各测一次，比较两种网络。'
            : '当前手机到电脑的往返耗时较短。'),
      )
    } catch {
      set('未收到主机响应。请检查电脑是否休眠，以及两端 Tailscale 是否在线。')
    } finally {
      working(false)
    }
  }
  return (
    <section className="panel mt">
      <div className="row wrap">
        <h3 className="sectionheading">
          <Activity />
          打开速度
        </h3>
        <button className="secondary" disabled={busy} onClick={run}>
          {busy && <Loader2 className="spin" />}测一下连接
        </button>
      </div>
      <div className="lineblock">
        <div className="row">
          <span>本次打开至界面就绪</span>
          <b>{ms(t.time)}</b>
        </div>
        <div className="row">
          <small>首页首字节</small>
          <span>{ms(t.handshake)}</span>
        </div>
        <div className="row">
          <small>主库请求</small>
          <span>{ms(t.initialData)}</span>
        </div>
        <div className="row">
          <small>页面脚本与样式传输量</small>
          <span>{t.bundles}</span>
        </div>
      </div>
      {result && (
        <div className="info" role="status">
          {result}
        </div>
      )}
      <small>
        时间含当前网络等待，部分步骤并行，不能直接相加。测速只请求 3
        次主机状态，不读取课程，结果仅在本页显示。
      </small>
    </section>
  )
}
