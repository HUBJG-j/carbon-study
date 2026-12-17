import { config } from './core.ts'
import { createApp } from './app.ts'
import { lookupTail } from './network.ts'
const cfg = config()
if (!cfg.test && !cfg.tailURL) cfg.tailURL = (await lookupTail(cfg.port, cfg.tailscale)).url
const { app } = await createApp(cfg)
try {
  const url = await app.listen({ host: '127.0.0.1', port: cfg.port })
  console.log('Carbon Model Lab · ' + url)
} catch (e) {
  console.error((e as Error).message)
  await app.close()
  process.exitCode = 1
}
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.once(sig, () => void app.close())
