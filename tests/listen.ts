import { randomInt } from 'node:crypto'
import type { Server } from 'node:net'
// Some Windows dynamic ranges include browser-reserved service ports (including 4045).
// Bind the fixture itself to a high loopback port; don't relax browser restrictions.
export async function listenFixture(server: Server) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const port = randomInt(25000, 33000)
    const outcome = await new Promise<'busy' | 'ok'>((resolve, reject) => {
      function failed(e: NodeJS.ErrnoException) {
        server.off('listening', ready)
        if (e.code === 'EADDRINUSE' || e.code === 'EACCES') resolve('busy')
        else reject(e)
      }
      function ready() {
        server.off('error', failed)
        resolve('ok')
      }
      server.once('error', failed)
      server.once('listening', ready)
      server.listen(port, '127.0.0.1')
    })
    if (outcome === 'ok') return 'http://127.0.0.1:' + port
  }
  throw Error('No available high loopback port for the browser fixture')
}
