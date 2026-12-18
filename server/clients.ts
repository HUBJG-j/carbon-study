import fs from 'node:fs'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { check, hash, runtime, type Config } from './core.ts'

export const clientVersion = '3.0.0'
export const platformVersion = '3.0.0'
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
      stat.size > 64 * 1024 * 1024 ||
      stat.size < 4096
    )
      return null
    const record = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (
      record.version !== clientVersion ||
      record.code !== 30000 ||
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
export function ipadPackage(dir: string) {
  try {
    const file = path.join(dir, 'CML-iPad.ipa')
    const digestFile = path.join(dir, 'CML-iPad.ipa.sha256')
    const stat = fs.lstatSync(file)
    if (
      !fs.lstatSync(dir).isDirectory() ||
      !stat.isFile() ||
      stat.size < 4096 ||
      stat.size > 64 * 1024 * 1024 ||
      !fs.lstatSync(digestFile).isFile() ||
      fs.statSync(digestFile).size > 512
    )
      return null
    const sha256 = fs.readFileSync(digestFile, 'utf8').trim().split(/\s+/)[0]?.toLowerCase()
    const bytes = fs.readFileSync(file)
    if (
      !/^[a-f0-9]{64}$/.test(sha256) ||
      hash(bytes) !== sha256 ||
      bytes.readUInt32LE(0) !== 0x04034b50 ||
      !bytes.includes('Payload/CML.app/CML') ||
      !bytes.includes('Payload/CML.app/Info.plist')
    )
      return null
    return { bytes, info: { sha256, size: stat.size, version: clientVersion } }
  } catch {
    return null
  }
}
export function mountClients(app: FastifyInstance, cfg: Config, getTail: () => string) {
  // Installers contain public program code only. These routes still go through the same
  // private-host guard as the app shell; no data API, pairing value or host config is exposed.
  const dir = cfg.test
    ? path.join(cfg.local || cfg.home, 'test-clients', 'android')
    : path.join(runtime, 'apps', 'android')
  const release = androidPackage(dir)
  const apple = ipadPackage(path.join(dir, '..', 'apple'))
  app.get('/install/CML-iPad.ipa', async (_req, res) => {
    check(apple, '未找到校验通过的 iPad 安装包。', 404)
    return res
      .header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', 'attachment; filename="CML-iPad.ipa"')
      .header('X-CML-SHA256', apple.info.sha256)
      .header('X-Content-Type-Options', 'nosniff')
      .type('application/octet-stream')
      .send(apple.bytes)
  })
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
      '<section><h2>Android</h2><p>适用于安卓 8.0 及以上的 64 位 ARM 或 x86 设备。使用新版 Android System WebView。首次登录内置 Tailscale，无需退出原有 VPN。</p>' +
      android +
      '</section>'
    const b =
      '<section><h2>iPad 与 iPhone</h2>' +
      (apple
        ? '<p>独立应用 · iPadOS 18.1 或更高版本。先用 Windows 上的 AltServer 安装 AltStore Classic。把 IPA 存到 iPad 的「文件」，再在 AltStore 的 My Apps 点 ＋，选择此文件并签名。</p><a class="action" download href="/install/CML-iPad.ipa">下载 iPad IPA · ' +
          apple.info.version +
          '</a><p>Safari 不能直接安装 IPA。免费个人签名请在 7 天内刷新。首次打开应用时授权内置 Tailscale，再核对电脑地址。</p><details><summary>核对安装包 SHA-256</summary><code>' +
          apple.info.sha256 +
          '</code></details>'
        : '') +
      '<p>网页备用入口：用 Safari 打开首页，点「共享」→「添加到主屏幕」。网页版仍需系统 Tailscale 私网。</p><a class="action alt" href="/">前往训练台首页</a></section>'
    res
      .type('text/html; charset=utf-8')
      .header('Cache-Control', 'private, no-store')
      .header('X-Robots-Tag', 'noindex, nofollow')
    return (
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#f6f6ef"><link rel="icon" href="/mark.svg"><title>安装到设备 · CML</title><style>' +
      '*{box-sizing:border-box}body{margin:0;background:#f6f6ef;color:#223d32;font:15px/1.8 system-ui,"Microsoft YaHei",sans-serif}main{max-width:600px;margin:auto;padding:clamp(22px,6vw,48px) 18px calc(28px + env(safe-area-inset-bottom))}header{display:flex;align-items:center;gap:12px;font-size:14px;color:#275d4d;font-weight:600}h1{font-size:28px;margin:20px 0 6px}h2{font-size:20px;margin:0}p{color:#55685e;margin:6px 0 14px}section{background:#fffefa;border:1px solid #dfe6dc;border-radius:20px;padding:22px;margin:18px 0}a{color:#275d4d}a.action{background:#275d4d;color:white;text-align:center;border-radius:12px;display:block;padding:11px 12px;margin-bottom:10px;text-decoration:none;font-weight:600}a.alt{color:#275d4d;background:#eaf2e8}code{font-size:13px;display:block;background:#f5f6f1;border-radius:10px;overflow-wrap:anywhere;padding:10px}summary{cursor:pointer;color:#315943;margin-top:16px;font-size:13px}small{display:block;color:#617469}</style></head><body><main>' +
      '<header><img width="38" height="38" src="/mark.svg" alt="CML">碳基小模型训练台</header><h1>安装到你的设备</h1>' +
      '<p>新版应用内置 Tailscale。把安装包传到设备，首次在应用内授权并配对。电脑需开机并保持训练台服务运行。</p>' +
      (ipad ? b + a : a + b) +
      '<small>电脑端：设置 → 手机连接 → 生成配对码。配对码为 8 位数字，5 分钟内有效，只能用一次。新应用不会继承浏览器的配对。</small><p><a href="/">返回训练台</a></p></main></body></html>'
    )
  })
  return { android: release?.info || null, ipad: apple?.info || null }
}
