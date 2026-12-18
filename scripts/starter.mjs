// Entry point for the pre-built Windows edition. It must not open an installed host's library.
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createApp } from '../server/app.ts'
import { base, runtime } from '../server/core.ts'

const host = '127.0.0.1'
const port = Number(process.env.CML_PORT || 4178)
const root = path.join(os.homedir(), 'CML-Study')
const home = path.join(root, 'Library')
const file = path.join(runtime, 'config.json')

async function start() {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw Error('CML_PORT 必须是 1024 到 65535 之间的整数。')
  if (!fs.existsSync(path.join(base, 'dist', 'index.html')))
    throw Error('找不到界面文件，请先完整解压 Windows 启动包。')
  const previous = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
  if (previous && (previous.starter !== 1 || previous.home !== home || previous.port !== port))
    throw Error('此目录已有其他主机配置。请解压到新目录，原配置和学习库不会改动。')

  // Check the port before opening SQLite: even opening a live library can recover pending jobs.
  const probe = net.createServer()
  await new Promise((ok, fail) => probe.once('error', fail).listen(port, host, ok))
  await new Promise((ok, fail) => probe.close((err) => (err ? fail(err) : ok())))
  fs.mkdirSync(runtime, { recursive: true })
  if (!previous)
    fs.writeFileSync(file, JSON.stringify({ starter: 1, home, port }), { flag: 'wx', mode: 0o600 })
  const { app } = await createApp({
    home,
    port,
    local: path.join(root, 'Local'),
    // Do not discover or execute programs in a sibling of the user's downloads folder.
    mesh: path.join(base, 'integrations', 'agent-mesh', 'mcp-server.mjs'),
  })
  try {
    const url = await app.listen({ host, port })
    console.log('CML · 碳基小模型训练台  ' + url)
    console.log('学习库：' + home)
    console.log('请保留此窗口。完成学习并保存后，按 Ctrl+C 停止服务。')
    if (
      process.platform === 'win32' &&
      process.argv.includes('--open') &&
      process.env.CML_NO_BROWSER !== '1'
    ) {
      const browser = spawn(path.join(process.env.SystemRoot, 'explorer.exe'), [url], {
        windowsHide: true,
        stdio: 'ignore',
      })
      browser.on('error', () => console.log('请在浏览器中打开上面的网址。'))
      browser.unref()
    }
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
  } catch (error) {
    await app.close()
    throw error
  }
}

start().catch((error) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? '端口 ' + port + ' 已在使用。请检查是否已启动 CML；本次没有切换端口。'
      : error.message,
  )
  process.exitCode = 1
})
