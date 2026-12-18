// Windows distribution: build from source in a fresh directory, never from a running dist or .runtime.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { build as bundle } from 'esbuild'
import { build as frontend } from 'vite'

const root = path.resolve(import.meta.dirname, '..')
process.chdir(root)
const read = (name) => fs.readFileSync(name, 'utf8')
const pkg = JSON.parse(read('package.json'))
const name = 'CML-Windows-Starter-' + pkg.version
const python = path.join(root, '.venv', 'Scripts', 'python.exe')
assert(process.platform === 'win32' && fs.existsSync(python), 'Run scripts/prepare.ps1 first on Windows.')
assert(/^\d+\.\d+\.\d+$/.test(pkg.version))
const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'cml-pack-'))
const out = path.join(workspace, name)
const dist = path.join(out, 'dist')
const archive = path.join(workspace, name + '.zip')
const checkOnly = process.argv.includes('--check')
const write = (file, content) => fs.writeFileSync(path.join(out, file), content, { flag: 'wx' })
const hash = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const email = /\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/i
// Keep author names, copyright statements and terms; omit optional contact addresses.
const noContacts = (text) =>
  text
    .replace(/[ \t]*<(?:mailto:)?[\w.+-]+@[\w.-]+>/gi, '')
    .replace(/\([\w.+-]+@[\w.-]+, /g, '(')
    .replace(/[ \t]+[\w.+-]+@[\w.-]+$/gm, '')

// Include the license texts for the exact browser and server modules in this build.
function notices(inputs) {
  const licenses = path.join(dist, 'ui-licenses.json')
  const ui = JSON.parse(read(licenses))
  assert(ui.some((p) => p.name === 'react') && ui.some((p) => p.name === 'katex'))
  fs.unlinkSync(licenses)
  const deps = new Map(ui.map((p) => [p.name + '@' + p.version, p]))
  for (const id of Object.keys(inputs)) {
    const folder = id.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]
    if (!folder) continue
    const { name, version, license } = JSON.parse(read(path.join(folder, 'package.json')))
    const key = name + '@' + version
    if (deps.has(key)) continue
    const terms = fs.readdirSync(folder).filter((f) => /^(licen[cs]e|notice|copying)(\..*)?$/i.test(f))
    const text = terms.map((f) => read(path.join(folder, f)).trim()).join('\n\n')
    deps.set(key, { name, version, identifier: license, text })
  }
  const all = [
    'Third-party notices for the CML Windows Starter. Node.js is installed separately.',
    '## KaTeX fonts\n\nCopyright (c) 2009-2010 Design Science, Inc.\nCopyright (c) 2014-2018 Khan Academy\nReserved Font Names are given in the unmodified font metadata.\n\n' +
      read('docs/OFL-1.1.txt').trim(),
  ]
  const linkedTerms = {
    'abstract-logging@2.0.1': 'James Sumners · https://jsumners.mit-license.org/',
    'remark-math@6.0.0': 'Junyoung Choi · https://github.com/remarkjs/remark-math/blob/main/license',
    'rehype-katex@7.0.1': 'Junyoung Choi · https://github.com/remarkjs/remark-math/blob/main/license',
  }
  for (const [id, p] of [...deps].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    // These packages link to MIT terms and identify the author in the README instead.
    if (!p.text && linkedTerms[id] && p.identifier === 'MIT') {
      const mit = read('node_modules/katex/LICENSE')
      p.text = mit.replace(/^Copyright .*$/m, 'Copyright (c) ' + linkedTerms[id])
    }
    assert(p.text?.trim(), 'Missing distribution terms: ' + id)
    const terms = noContacts(p.text.trim())
    all.push('## ' + id + ' (' + p.identifier + ')\n\n' + terms)
  }
  write('THIRD-PARTY-NOTICES.txt', all.join('\n\n') + '\n')
  console.log('Third-party notices:', deps.size)
}

try {
  await frontend({
    logLevel: 'warn',
    build: { outDir: dist, emptyOutDir: true, license: { fileName: 'ui-licenses.json' } },
  })
  const { metafile } = await bundle({
    entryPoints: ['scripts/starter.mjs', 'server/page-stamp.mjs'],
    outdir: path.join(out, 'server'),
    entryNames: '[name]',
    outExtension: { '.js': '.mjs' },
    bundle: true,
    metafile: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    minifySyntax: true,
    define: { 'process.env.CML_STAGE': '"0"' },
    banner: {
      js: "import { createRequire as cmlRequire } from 'node:module'; import { fileURLToPath as cmlPath } from 'node:url'; import { dirname as cmlDir } from 'node:path'; const require=cmlRequire(import.meta.url), __filename=cmlPath(import.meta.url), __dirname=cmlDir(__filename);",
    },
  })
  const entry = path.join(out, 'server', 'starter.mjs')
  const source = read(entry)
    .split('\n')
    .map((line) => {
      if (!email.test(line)) return line
      assert(/^\s*(?:author: |\* @copyright )/.test(line), 'Unexpected email in executable code')
      return noContacts(line)
    })
  fs.writeFileSync(entry, source.join('\n'))
  notices(metafile.inputs)
  assert(!read(path.join(dist, 'sw.js')).includes('__CML_BUILD__'))
  fs.mkdirSync(path.join(out, 'scripts'))
  for (const file of [
    'scripts/protect.ps1',
    'scripts/private-access.ps1',
    'scripts/parse.py',
    'scripts/models.py',
    'requirements.txt',
    'START-HERE.md',
  ])
    fs.copyFileSync(file, path.join(out, file), fs.constants.COPYFILE_EXCL)
  write(
    'Start-CML.cmd',
    [
      '@echo off',
      'setlocal',
      'chcp 65001 >nul',
      'set "NoDefaultCurrentDirectoryInExePath=1"',
      'pushd "%~dp0" || exit /b 1',
      'node.exe -e "process.exit(Number(process.versions.node.split(\'.\')[0]) >= 24 ? 0 : 1)" 2>nul',
      'if errorlevel 1 (',
      '  echo Please install Node.js 24 or newer from https://nodejs.org/ and reopen Start-CML.cmd.',
      '  pause',
      '  exit /b 1',
      ')',
      'node.exe --disable-warning=ExperimentalWarning server\\starter.mjs --open',
      'if errorlevel 1 (',
      '  pause',
      '  exit /b 1',
      ')',
      'popd',
      '',
    ].join('\r\n'),
  )

  // There are no globs into the repository or user profile. Reject unexpected files, even in public/.
  const entries = fs
    .readdirSync(out, { recursive: true })
    .map((p) => p.replaceAll('\\', '/'))
    .sort()
  const files = []
  const expected =
    /^(?:START-HERE\.md|Start-CML\.cmd|THIRD-PARTY-NOTICES\.txt|requirements\.txt|scripts\/(?:parse\.py|models\.py|protect\.ps1|private-access\.ps1)|server\/(?:starter|page-stamp)\.mjs|dist\/(?:index\.html|offline\.html|manifest\.webmanifest|mark\.svg|apple-touch-icon\.png|cml-(?:192|512)\.png|sw\.js|assets\/[\w.-]+\.(?:js|css|woff2?|ttf|png|svg))(?:\.gz|\.br)?)$/
  for (const file of entries) {
    const stat = fs.lstatSync(path.join(out, file))
    if (stat.isDirectory() && ['dist', 'dist/assets', 'scripts', 'server'].includes(file)) continue
    assert(
      stat.isFile() && stat.size && stat.size < 45_000_000 && expected.test(file),
      'Unexpected file: ' + file,
    )
    if (/\.(?:m?js|txt|cmd|ps1|py|md|html|css|webmanifest|svg)$/i.test(file)) {
      const text = read(path.join(out, file))
      assert(
        !email.test(text) && !/[a-z]:[\\/]+(?:work|users)[\\/]+/i.test(text),
        'Private metadata in ' + file,
      )
    }
    files.push(file)
  }
  for (const required of [
    'server/starter.mjs',
    'server/page-stamp.mjs',
    'dist/index.html',
    'dist/sw.js',
    'Start-CML.cmd',
  ])
    assert(files.includes(required), 'Missing: ' + required)
  execFileSync(
    python,
    [
      '-I',
      '-c',
      [
        'import json,pathlib,sys,zipfile',
        'files=json.load(sys.stdin)',
        'with zipfile.ZipFile(sys.argv[1], "x", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:',
        '    for file in files:',
        '        item=zipfile.ZipInfo(sys.argv[2]+"/"+file)',
        '        item.create_system=0',
        '        z.writestr(item, pathlib.Path(file).read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)',
        'with zipfile.ZipFile(sys.argv[1]) as z:',
        '    assert z.testzip() is None and z.namelist()==[sys.argv[2]+"/"+f for f in files]',
        '    z.extractall("../check")',
      ].join('\n'),
      archive,
      name,
    ],
    { cwd: out, input: JSON.stringify(files), windowsHide: true },
  )
  assert(fs.statSync(archive).size < 45_000_000)
  const extracted = path.join(workspace, 'check', name)
  for (const file of files) assert.equal(hash(path.join(extracted, file)), hash(path.join(out, file)))
  execFileSync(process.execPath, ['scripts/check-starter.mjs', extracted], {
    stdio: 'inherit',
    windowsHide: true,
  })
  if (!checkOnly) {
    fs.mkdirSync('release', { recursive: true })
    fs.copyFileSync(archive, path.join('release', name + '.zip'), fs.constants.COPYFILE_EXCL)
  }
  console.log(JSON.stringify({ checkOnly, name, files: files.length, sha256: hash(archive) }))
} finally {
  if (
    path.dirname(workspace) === path.resolve(os.tmpdir()) &&
    /^cml-pack-[\w-]{6}$/.test(path.basename(workspace))
  )
    fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 3 })
}
