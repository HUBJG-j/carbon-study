// Package a source-only App Playground. No Developer Team ID, signing key, or user address.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { randomUUID, createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '../..')
const pkg = path.join(import.meta.dirname, 'CML.swiftpm')
const stage = path.join(root, 'verification', 'app-build', 'apple-' + randomUUID())
const output = path.join(root, 'release')
const files = [
  'Package.swift',
  'StudyApp.swift',
  'PrivateNetwork.swift',
  'BrowserController.swift',
  'Endpoint.swift',
  'Assets.xcassets/Contents.json',
  'Assets.xcassets/AppIcon.appiconset/Contents.json',
]
const icon = 'Assets.xcassets/AppIcon.appiconset/Icon.png'
const artifact = path.join(output, 'CML-iPad-Source.zip')
const candidates = [
  process.env.CML_BROWSER,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap((base) =>
      ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((f) =>
        path.join(base, f),
      ),
    ),
]
const directory = path.join(stage, 'CML.swiftpm')
for (const file of files) {
  const src = path.join(pkg, file)
  assert(fs.lstatSync(src).isFile())
  const text = fs.readFileSync(src, 'utf8')
  assert(!/https:\/\/[\w.-]+\.ts\.net|[a-z]:[\\/]users|teamIdentifier|cml_sid=|BEGIN PRIVATE KEY/i.test(text))
  fs.mkdirSync(path.dirname(path.join(directory, file)), { recursive: true })
  fs.copyFileSync(src, path.join(directory, file))
}
const b = await chromium.launch({
  headless: true,
  executablePath: candidates.find((v) => v && fs.existsSync(v)),
})
try {
  const page = await b.newPage({ viewport: { width: 1024, height: 1024 }, deviceScaleFactor: 1 })
  await page.setContent(
    '<style>body{margin:0;background:#275d4d}svg{display:block;width:100%;height:100%}</style>' +
      fs.readFileSync(path.join(root, 'public', 'mark.svg'), 'utf8'),
  )
  const bytes = await page.screenshot({ path: path.join(directory, icon), omitBackground: false })
  assert.equal(bytes.readUInt32BE(16), 1024)
  assert.equal(bytes.readUInt32BE(20), 1024)
  assert.equal(bytes[25], 2, 'Apple app icon must be RGB, no alpha channel')
  if (process.argv.includes('--refresh-icon'))
    fs.copyFileSync(path.join(directory, icon), path.join(pkg, icon))
  else {
    const tracked = fs.readFileSync(path.join(pkg, icon))
    assert.equal(tracked.readUInt32BE(16), 1024)
    assert.equal(tracked.readUInt32BE(20), 1024)
    assert.equal(tracked[25], 2)
    fs.writeFileSync(path.join(directory, icon), tracked)
  }
} finally {
  await b.close()
}
const zip = path.join(stage, 'CML-iPad-Source.zip')
const status = spawnSync('tar', ['-a', '-cf', zip, ...[...files, icon].map((f) => 'CML.swiftpm/' + f)], {
  cwd: stage,
  windowsHide: true,
  encoding: 'utf8',
})
assert.equal(status.status, 0, status.stderr)
const list = spawnSync('tar', ['-tf', zip], { windowsHide: true, encoding: 'utf8' })
assert.deepEqual(
  list.stdout
    .trim()
    .split(/\r?\n/)
    .map((v) => v.replaceAll('\\', '/'))
    .sort(),
  [...files, icon].map((f) => 'CML.swiftpm/' + f).sort(),
)
const sha = createHash('sha256').update(fs.readFileSync(zip)).digest('hex')
if (!process.argv.includes('--check-only')) {
  fs.mkdirSync(output, { recursive: true })
  fs.copyFileSync(zip, artifact)
  assert.equal(createHash('sha256').update(fs.readFileSync(artifact)).digest('hex'), sha)
}
console.log(
  'PASS: source-only CML.swiftpm; iPad/iPhone; 8 files including 1024px RGB icon; no signatures or configuration. SHA256:',
  sha,
)
