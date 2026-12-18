import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { brotliCompressSync, constants, gzipSync } from 'node:zlib'
import { earlyRequest } from './server/bootstrap.ts'
const outDir = process.env.CML_STAGE === '1' ? 'verification/stage-dist' : 'dist'

function fastShell(): Plugin {
  let dist: string
  return {
    name: 'cml-mobile-shell',
    apply: 'build',
    configResolved(config) {
      // A distribution build may have its own output. Never post-process the live UI instead.
      dist = path.resolve(config.root, config.build.outDir)
    },
    transformIndexHtml() {
      return [{ tag: 'script', children: earlyRequest, injectTo: 'head-prepend' }]
    },
    closeBundle() {
      const read = (f: string) => fs.readFileSync(path.join(dist, f), 'utf8')
      const html = read('index.html')
      if (!html.includes('<script>' + earlyRequest + '</script>'))
        throw Error('Preload script does not match the CSP hash')
      const entry = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1])
      if (!entry.length) throw Error('App shell has no entrypoint')
      const swFile = path.join(dist, 'sw.js')
      const source = read('sw.js')
      const version = createHash('sha256')
        .update(html + source + read('mark.svg') + read('offline.html'))
        .digest('hex')
        .slice(0, 16)
      fs.writeFileSync(
        swFile,
        source
          .replace('__CML_BUILD__', version)
          .replace('/*__CML_ENTRY__*/', entry.map((p) => JSON.stringify(p)).join(',')),
      )
      const names = fs.readdirSync(path.join(dist, 'assets')).map((name) => 'assets/' + name)
      for (const name of [...names, 'sw.js', 'manifest.webmanifest']) {
        if (!/\.(js|css|svg|webmanifest)$/.test(name)) continue
        const file = path.join(dist, name),
          buf = fs.readFileSync(file)
        if (buf.length < 800) continue
        const br = brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } })
        const gz = gzipSync(buf, { level: 9 })
        if (br.length < buf.length) fs.writeFileSync(file + '.br', br)
        if (gz.length < buf.length) fs.writeFileSync(file + '.gz', gz)
      }
    },
  }
}
export default defineConfig({
  plugins: [react(), fastShell()],
  server: { proxy: { '/api': 'http://127.0.0.1:4178' } },
  build: { outDir, emptyOutDir: true, chunkSizeWarningLimit: 900 },
})
