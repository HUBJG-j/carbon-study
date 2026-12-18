import fs from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { check, hash, runtime, type Config } from './core.ts'

export const clientVersion = '2.1.0'
export const platformVersion = '2.2.0'
export type Release = { version: string; code: number; size: number; sha256: string; certificate: string }
export function androidPackage(directory: string) {
  try {
    const apk = path.join(directory, 'CML-Android.apk'),
      file = path.join(directory, 'release.json')
    if (!fs.lstatSync(directory).isDirectory()) return null
    const meta = fs.lstatSync(file),
      stat = fs.lstatSync(apk)
    if (
      !meta.isFile() ||
      !stat.isFile() ||
      meta.size > 2048 ||
      stat.size > 24 * 1024 * 1024 ||
      stat.size < 4096
    )
      return null
    const record = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (
      record.version !== clientVersion ||
      record.code !== 20100 ||
      record.size !== stat.size ||
      !/^[a-f0-9]{64}$/.test(record.certificate) ||
      !/^[a-f0-9]{64}$/.test(record.sha256)
    )
      return null
    const bytes = fs.readFileSync(apk)
    if (bytes.readUInt32LE(0) !== 0x04034b50 || hash(bytes) !== record.sha256) return null
    const info: Release = {
      version: record.version,
      code: record.code,
      sha256: record.sha256,
      certificate: record.certificate,
      size: record.size,
    }
    return { bytes, info }
  } catch {
    return null
  }
}
export function appLinks(origin: string) {
  if (
    !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.ts\.net(?::\d{2,5})?$/i.test(
      origin,
    )
  )
    return null
  try {
    const url = new URL(origin)
    if (url.port && Number(url.port) < 1024) return null
  } catch {
    return null
  }
  return {
    connect: 'cmlstudy://connect?server=' + encodeURIComponent(origin),
    landing: origin + '/install',
    root: origin + '/',
  }
}
export function mountClients(app: FastifyInstance, cfg: Config, getTail: () => string) {
  // Installers contain public program code only. These routes still go through the same
  // private-host guard as the app shell; no data API, pairing value or host config is exposed.
  const dir = cfg.test
    ? path.join(cfg.local || cfg.home, 'test-clients', 'android')
    : path.join(runtime, 'apps', 'android')
  const release = androidPackage(dir)
  app.get('/install/CML-Android.apk', async (_req, res) => {
    check(release, '这台电脑还没有准备好通过校验的 Android 安装包。', 404)
    res
      .header('Cache-Control', 'no-store')
      .header('Content-Disposition', 'attachment; filename="CML-Android.apk"')
      .header('X-CML-SHA256', release.info.sha256)
      .header('X-Content-Type-Options', 'nosniff')
      .type('application/vnd.android.package-archive')
    return res.send(release.bytes)
  })
  app.get('/install', async (req, res) => {
    const links = appLinks(getTail())
    const own = links && req.headers.host === new URL(links.root).host
    const connection = own ? links.connect : ''
    const info = release?.info
    const ipad = /iPad|iPhone|Macintosh/i.test(req.headers['user-agent'] || '')
    const android = info
      ? '<a class="action" download href="/install/CML-Android.apk">下载安卓版 · ' +
        info.version +
        '</a>' +
        (connection ? '<a class="action alt" href="' + connection + '">用安卓版打开</a>' : '') +
        '<p>安装后回到此页，点「用安卓版打开」带入电脑地址。核对地址，再在应用里输入电脑生成的配对码。</p>' +
        (own
          ? '<code>' + links.root.slice(0, -1) + '</code>'
          : '<p>请用手机扫描电脑设置中的安装二维码，或者手动输入电脑显示的私人地址。</p>') +
        '<details><summary>核对安装包与签名</summary><p>文件 SHA-256</p><code>' +
        info.sha256 +
        '</code><p>签名证书 SHA-256</p><code>' +
        info.certificate +
        '</code></details>'
      : '<p>这台电脑暂未发布已验证的 APK。请继续使用网页版。</p>'
    const a =
      '<section><h2>Android</h2><p>适用于安卓 8.0 及以上版本。请保持 Android System WebView 为最新版本。</p>' +
      android +
      '</section>'
    const b =
      '<section><h2>iPad 与 iPhone</h2><p>用 Safari 打开下方首页，点「共享」→「添加到主屏幕」。如果看到「作为网页 App 打开」，请开启它。</p><a class="action alt" href="/">前往训练台首页</a><p>添加的是首页，不是本安装页。从主屏幕图标打开后，再输入电脑端生成的配对码。</p></section>'
    res
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'private, no-store')
      .header('X-Robots-Tag', 'noindex, nofollow')
    return (
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#f6f6ef"><link rel="icon" href="/mark.svg"><title>安装到设备 · CML</title><style>' +
      '*{box-sizing:border-box}body{margin:0;background:#f6f6ef;color:#223d32;font:15px/1.8 system-ui,"Microsoft YaHei",sans-serif}main{max-width:600px;margin:auto;padding:clamp(22px,6vw,48px) 18px calc(28px + env(safe-area-inset-bottom))}header{display:flex;align-items:center;gap:12px;font-size:14px;color:#275d4d;font-weight:600}h1{font-size:28px;margin:20px 0 6px}h2{font-size:20px;margin:0}p{color:#55685e;margin:6px 0 14px}section{background:#fffefa;border:1px solid #dfe6dc;border-radius:20px;padding:22px;margin:18px 0}a{color:#275d4d}a.action{background:#275d4d;color:white;text-align:center;border-radius:12px;display:block;padding:11px 12px;margin-bottom:10px;text-decoration:none;font-weight:600}a.alt{color:#275d4d;background:#eaf2e8}code{font-size:13px;display:block;background:#f5f6f1;border-radius:10px;overflow-wrap:anywhere;padding:10px}summary{cursor:pointer;color:#315943;margin-top:16px;font-size:13px}small{display:block;color:#617469}</style></head><body><main>' +
      '<header><img width="38" height="38" src="/mark.svg" alt="CML">碳基小模型训练台</header><h1>安装到你的设备</h1>' +
      '<p>先连接与电脑相同的 Tailscale 私人网络。电脑需开机并保持训练台服务运行。</p>' +
      (ipad ? b + a : a + b) +
      '<small>电脑端：设置 → 手机连接 → 生成配对码。配对码为 8 位数字，5 分钟内有效，只能用一次。新应用不会继承浏览器的配对。</small><p><a href="/">返回训练台</a></p></main></body></html>'
    )
  })
  return release?.info || null
}
