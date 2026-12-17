import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
const candidates = [
  process.env.CML_BROWSER,
  ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap((root) =>
      ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((f) =>
        path.join(root, f),
      ),
    ),
]
const executablePath = candidates.find((p) => p && fs.existsSync(p))
const b = await chromium.launch({ executablePath, headless: true })
try {
  for (const n of [192, 512, 180]) {
    const p = await b.newPage({ viewport: { width: n, height: n } })
    await p.setContent(
      '<style>body{margin:0;overflow:hidden}svg{height:100%;width:100%}</style>' +
        fs.readFileSync('public/mark.svg', 'utf8'),
    )
    await p.screenshot({
      omitBackground: true,
      path: 'public/' + (n === 180 ? 'apple-touch-icon' : 'cml-' + n) + '.png',
    })
    await p.close()
  }
} finally {
  await b.close()
}
