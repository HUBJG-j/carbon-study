import { chromium } from 'playwright-core'
import path from 'node:path'
import fs from 'node:fs'
import { randomInt } from 'node:crypto'

export const edge = () =>
  [
    process.env.CML_BROWSER,
    ...[process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
      .filter(Boolean)
      .flatMap((base) =>
        ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((file) =>
          path.join(base!, file),
        ),
      ),
  ].find((file) => file && fs.existsSync(file))
export async function pageSamples() {
  const browser = await chromium.launch({ headless: true, executablePath: edge() })
  try {
    const page = await browser.newPage({ locale: 'zh-CN' })
    const a = randomInt(11, 38),
      b = randomInt(3, 9),
      c = randomInt(10, 40)
    const answer = a * b + c
    const pages = await page.evaluate(
      (values) =>
        values.map((value, i) => {
          const canvas = document.createElement('canvas')
          canvas.width = 1080
          canvas.height = 642
          const g = canvas.getContext('2d')!
          g.fillStyle = '#fffdf8'
          g.fillRect(0, 0, 1080, 642)
          for (let y = 160; y < 642; y += 74) {
            g.fillStyle = '#dae2dc'
            g.fillRect(34, y, 1020, 2)
          }
          g.fillStyle = '#527367'
          g.font = 'bold 32px sans-serif'
          g.fillText(
            'CML    /    课堂练习                                       0' + (i + 1) + '    /    03',
            58,
            88,
          )
          g.fillStyle = '#203d4a'
          g.font = 'bold 40px sans-serif'
          g.fillText(['第一步 · 确定初值', '第二步 · 使用上页的值', '第三步 · 求最终结果'][i], 62, 216)
          g.font = 'italic 66px Georgia'
          g.fillText(['x = ', 'y = x × ', 'z = y + '][i] + value, 78, 360)
          g.font = '32px sans-serif'
          g.fillText(['保留 x，下一页继续。', '把 y 带进下一页。', '最终要算的是 z。'][i], 65, 500)
          return canvas.toDataURL('image/png')
        }),
      [a, b, c],
    )
    return { pages, answer, a, b, c }
  } finally {
    await browser.close()
  }
}
