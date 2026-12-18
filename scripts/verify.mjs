import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
const node = process.execPath
// A verification run must not clear assets being served by the installed application.
if (process.argv.includes('--full')) process.env.CML_STAGE = '1'
function run(program, ...args) {
  const result = spawnSync(program, args, {
    stdio: 'inherit',
    windowsHide: true,
    env: { ...process.env, PYTHONUTF8: '1' },
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status || 1)
}
run(node, 'node_modules/typescript/bin/tsc', '-p', 'tsconfig.json')
run(node, 'node_modules/vite/bin/vite.js', 'build')
const suites = fs
  .readdirSync('tests')
  .filter((name) => name.endsWith('.test.ts'))
  .map((name) => path.join('tests', name))
if (!suites.length) throw Error('Test suite missing')
run(node, '--disable-warning=ExperimentalWarning', '--test', '--test-concurrency=1', ...suites)
if (process.argv.includes('--full')) {
  const python = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'
  run(
    python,
    '-B',
    '-c',
    "from pathlib import Path;import ast;files=[*Path('scripts').glob('*.py*'),*Path('tests').glob('*.py')];[ast.parse(f.read_text(encoding='utf-8')) for f in files if f.is_file()];print('Python sources checked')",
  )
  run(python, '-B', 'scripts/models.py')
  run(node, '--disable-warning=ExperimentalWarning', 'tests/browser.ts')
  run(node, '--disable-warning=ExperimentalWarning', 'tests/journey.ts')
  run(node, '--disable-warning=ExperimentalWarning', 'tests/lesson-browser.ts')
  run(node, '--disable-warning=ExperimentalWarning', 'tests/training-browser.ts')
  run(node, '--disable-warning=ExperimentalWarning', 'tests/pages-browser.ts')
  run(node, '--disable-warning=ExperimentalWarning', 'tests/client-views.ts')
  if (process.env.CML_CHECK_CLIENTS === '1' && process.platform === 'win32') {
    for (const platform of ['android', 'windows'])
      run(
        'pwsh.exe',
        '-NoProfile',
        '-NonInteractive',
        '-File',
        'clients/' + platform + '/Build.ps1',
        '-CheckOnly',
      )
    run(node, 'scripts/check-mobile.mjs')
    run(node, '--disable-warning=ExperimentalWarning', 'tests/desktop-probe.ts')
  }
  if (process.env.CML_REFERENCE)
    run(node, '--disable-warning=ExperimentalWarning', 'tests/lesson-reference.ts')
  process.env.CML_FAST_CHECK = '1'
  run(node, '--disable-warning=ExperimentalWarning', 'tests/performance.ts')
  run(node, '--disable-warning=ExperimentalWarning', 'tests/readers.ts')
  run(node, 'scripts/deploy.mjs', '--check')
  if (process.platform === 'win32')
    run(
      'pwsh.exe',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      "$ErrorActionPreference='Stop'; Get-ChildItem scripts,clients -Recurse -Filter '*.ps1' | ForEach-Object { $err=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($_.FullName,[ref]$null,[ref]$err); if($err){throw $err[0].Message} }; 'Windows script syntax verified'",
    )
}
