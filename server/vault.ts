import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { base, check, Lab, runtime, uid } from './core.ts'

export class Vault {
  dir: string
  constructor(lab: Lab) {
    this.dir = lab.cfg.local || path.join(runtime, 'private')
    fs.mkdirSync(this.dir, { recursive: true })
  }
  file(name: string) {
    check(/^[a-z0-9-]{1,80}$/i.test(name), '本地保护项名称无效')
    return path.join(this.dir, name + '.bin')
  }
  has(name: string) {
    return fs.existsSync(this.file(name))
  }
  async translate(op: 'protect' | 'open', bytes: Buffer) {
    check(process.platform === 'win32', '本机保护仅适用于 Windows')
    const shell = path.join(
      process.env.SystemRoot || '',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    )
    return new Promise<Buffer>((resolve, reject) => {
      const p = spawn(
        shell,
        [
          '-NoProfile',
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-File',
          path.join(base, 'scripts', 'protect.ps1'),
          op,
        ],
        { windowsHide: true, stdio: 'pipe' },
      )
      let s = ''
      p.stdout.on('data', (b) => (s += b))
      p.stderr.resume()
      p.on('error', () => reject(Error('当前用户的本机保护不可用')))
      p.stdin.on('error', () => {})
      p.once('close', (code) => {
        if (code || !s) reject(Error('Windows 未能打开当前用户保护的配置'))
        else resolve(Buffer.from(s.trim(), 'base64'))
      })
      p.stdin.end(bytes.toString('base64'))
    })
  }
  async put(name: string, value: string) {
    const data = await this.translate('protect', Buffer.from(value))
    const temp = this.file(name) + '.' + uid()
    fs.writeFileSync(temp, data, { mode: 0o600 })
    fs.renameSync(temp, this.file(name))
  }
  async read(name: string) {
    check(this.has(name), '请先完成本机配置')
    return (await this.translate('open', fs.readFileSync(this.file(name)))).toString()
  }
  drop(name: string) {
    if (this.has(name)) fs.unlinkSync(this.file(name))
  }
}
