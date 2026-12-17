/**
 * Promote a verified application shell without deleting the running tree. Hash-named assets go first;
 * the entry document and worker are replaced last. The previous tree is kept for local rollback.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const stage = path.join(root, 'verification', 'stage-dist')
const dist = path.join(root, 'dist')
const local = path.join(root, '.runtime')
function requireOk(value, why) {
  if (!value) throw Error(why)
}
function sum(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}
function list(folder, relative = '') {
  const names = []
  for (const ent of fs.readdirSync(path.join(folder, relative), { withFileTypes: true })) {
    requireOk(!ent.isSymbolicLink(), 'No linked assets allowed')
    const name = relative ? relative + '/' + ent.name : ent.name
    if (ent.isDirectory()) {
      requireOk(name === 'assets', 'Unexpected folder in frontend build')
      names.push(...list(folder, name))
    } else {
      requireOk(
        ent.isFile() &&
          (/^(?:index\.html|offline\.html|manifest\.webmanifest|mark\.svg|apple-touch-icon\.png|cml-(?:192|512)\.png|sw\.js(?:\.gz|\.br)?)$/.test(
            name,
          ) ||
            /^assets\/[\w.-]+\.(?:js|css|woff2?|ttf|png|svg)(?:\.gz|\.br)?$/.test(name)),
        'Unexpected delivery asset: ' + name,
      )
      names.push(name)
    }
  }
  return names
}
function inspect(folder) {
  const files = list(folder)
  const worker = fs.readFileSync(path.join(folder, 'sw.js'), 'utf8')
  const index = fs.readFileSync(path.join(folder, 'index.html'), 'utf8')
  const entry = [...index.matchAll(/(?:src|href)="\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1])
  requireOk(
    entry.length >= 2 &&
      entry.every(
        (name) => files.includes(name) && files.includes(name + '.br') && worker.includes('/' + name),
      ),
    'Inconsistent release or worker',
  )
  return Object.fromEntries(files.map((f) => [f, sum(path.join(folder, f))]))
}
function copy(from, to, manifest) {
  const order = (f) => (f.startsWith('assets/') ? 0 : f === 'index.html' ? 3 : f.startsWith('sw.js') ? 2 : 1)
  for (const name of Object.keys(manifest).sort((a, b) => order(a) - order(b))) {
    const src = path.join(from, name),
      dest = path.join(to, name)
    requireOk(sum(src) === manifest[name], 'Source changed during deployment')
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    if (fs.existsSync(dest) && sum(dest) === manifest[name]) continue
    const part = dest + '.' + randomUUID() + '.tmp'
    fs.copyFileSync(src, part, fs.constants.COPYFILE_EXCL)
    requireOk(sum(part) === manifest[name], 'Unexpected deployment hash')
    fs.renameSync(part, dest)
  }
}
const manifest = inspect(stage)
if (process.argv.includes('--check')) {
  console.log('Validated', Object.keys(manifest).length, 'staged application files.')
  process.exit(0)
}
requireOk(process.argv.includes('--promote'), 'Use --check to verify, --promote to install.')
const prior = inspect(dist)
const previous = path.join(local, 'releases', new Date().toISOString().replace(/[:.]/g, '-'))
copy(dist, previous, prior)
fs.writeFileSync(path.join(previous, '..', path.basename(previous) + '.json'), JSON.stringify(prior, null, 2))
const cli = path.join(root, '.venv', 'Scripts', 'python.exe')
const launch = (mode = '') => {
  const args = ['-B', '-X', 'utf8', path.join(root, 'scripts', 'desktop.pyw')]
  if (mode) args.push(mode)
  const x = spawnSync(cli, args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 55000 })
  requireOk(
    !x.error && x.status === 0,
    'Service control declined or unavailable: ' + String(x.stderr || x.error || x.status).slice(-260),
  )
}
const cfg = JSON.parse(fs.readFileSync(path.join(local, 'config.json'), 'utf8'))
const health = async () => {
  const res = await fetch('http://127.0.0.1:' + cfg.port + '/api/health', {
    signal: AbortSignal.timeout(8000),
  })
  const result = await res.json()
  requireOk(result.ok && result.service === 'carbon-model-lab', 'Unexpected localhost service')
  return result
}
const previousService = await health()
launch('--stop')
try {
  copy(stage, dist, manifest)
  launch()
  const active = await health()
  const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
  requireOk(active.version === version, 'Incorrect version loaded by server')
  const installed = inspect(dist)
  requireOk(
    Object.entries(manifest).every(([f, h]) => installed[f] === h),
    'Installed files do not match verified release',
  )
  console.log(
    JSON.stringify({
      ok: true,
      previousVersion: previousService.version,
      version,
      verifiedAssets: Object.keys(manifest).length,
      priorRelease: path.basename(previous),
      index: manifest['index.html'],
      worker: manifest['sw.js'],
    }),
  )
} catch (err) {
  copy(previous, dist, prior)
  try {
    launch()
  } catch {}
  throw err
}
