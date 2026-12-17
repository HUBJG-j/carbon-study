import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { base, check, Problem, type Config, type Row } from './core.ts'
const exec = promisify(execFile)
// Never start an interactive Serve approval flow from the background service.
// All discovery that reaches the browser is a count or status, not a peer inventory.
export function inspectAccess(info: Row, cfg: Row, port: number) {
  if (info.BackendState !== 'Running') return { status: '请先在电脑登录 Tailscale', url: '' }
  const host = String(info.Self?.DNSName || '').replace(/\.$/, '')
  if (!/^[a-z0-9.-]+\.ts\.net$/i.test(host)) return { status: '未取得私人网络域名', url: '' }
  const onlinePhones = Object.values<Row>(info.Peer || {}).filter(
    (device) => device.Online && /^(android|ios)$/i.test(device.OS),
  ).length
  for (const [h, val] of Object.entries<Row>(cfg.Web || {})) {
    const [name, p] = h.split(':')
    if (
      name === host &&
      cfg.TCP?.[p]?.HTTPS &&
      val.Handlers?.['/']?.Proxy?.replace(/\/$/, '') === 'http://127.0.0.1:' + port &&
      !cfg.AllowFunnel?.[h]
    )
      return {
        status: '私人入口已配置，使用手机扫码后完成配对。',
        url: 'https://' + name + (p === '443' ? '' : ':' + p),
        onlinePhones,
      }
  }
  if (cfg.TCP?.['8443'] || cfg.AllowFunnel?.[host + ':8443'])
    return { status: '8443 已被其他服务占用，将保留原配置。请手动选择专用端口。', url: '', onlinePhones }
  if (info.CurrentTailnet?.MagicDNSEnabled === false)
    return { status: '请先在 Tailscale 的 DNS 设置中开启 MagicDNS。', url: '', needsDNS: true, onlinePhones }
  if (!Array.isArray(info.CertDomains) || !info.CertDomains.length)
    return {
      status:
        '已登录。请在 Tailscale 的 DNS 设置中选择 HTTPS Certificates → Enable HTTPS，再点「检查连接」。',
      needsDNS: true,
      onlinePhones,
      url: '',
    }
  return { status: '已登录，可为训练台启用专用私人入口。', url: '', canEnable: true, onlinePhones }
}
export async function lookupTail(port: number, configured?: string) {
  const cli = configured || path.join(process.env.ProgramFiles || '', 'Tailscale', 'tailscale.exe')
  if (!fs.existsSync(cli)) return { status: '未安装 Tailscale', url: '' }
  const run = async (...args: string[]) =>
    JSON.parse(
      (await exec(cli, args, { timeout: 11000, windowsHide: true, maxBuffer: 3 * 1024 * 1024 })).stdout,
    )
  try {
    const info = await run('status', '--json')
    if (info.BackendState !== 'Running') return { status: '请先在电脑登录 Tailscale', url: '' }
    const cfg = await run('serve', 'status', '--json')
    return inspectAccess(info, cfg, port)
  } catch {
    return { status: '未读取到可用的私人网络映射', url: '' }
  }
}
export async function privateAccess(cfg: Config, enable: boolean) {
  check(!cfg.test && process.platform === 'win32', '只能在已安装的 Windows 主机配置私人入口')
  const current = await lookupTail(cfg.port, cfg.tailscale)
  if (enable) check(current.canEnable, current.status)
  else check(current.url && new URL(current.url).port === '8443', '未找到由训练台管理的专用入口')
  try {
    const args = ['-NoProfile', '-NonInteractive', '-File', path.join(base, 'scripts', 'private-access.ps1')]
    if (!enable) args.push('-Disable')
    await exec('pwsh.exe', args, { cwd: base, windowsHide: true, timeout: 45000 })
  } catch {
    throw new Problem('未核实映射，请在 Tailscale 中确认已允许 Serve 和 HTTPS，重新检查连接；不会改用公网。')
  }
  const next = await lookupTail(cfg.port, cfg.tailscale)
  check(enable ? !!next.url : !next.url, '未核实更新后的私人网络状态，请重新检查')
  return next
}
