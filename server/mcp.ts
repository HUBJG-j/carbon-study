import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { specs } from './tools.ts'

const token = process.env.CML_TOKEN
if (!token) throw Error('请从训练台为该客户端单独授权，在启动环境中提供 CML_TOKEN')
const root = new URL(process.env.CML_URL || 'http://127.0.0.1:4178')
if (!['127.0.0.1', 'localhost'].includes(root.hostname) || !['http:', 'https:'].includes(root.protocol))
  throw Error('MCP 适配器只连接本机训练台')
const server = new McpServer({ name: 'carbon-model-lab', version: '2.2.0' })
for (const [name, spec] of Object.entries(specs)) {
  const write = 'write' in spec
  const inputSchema = {
    ...spec.schema.shape,
    ...(write
      ? { requestId: z.string().min(8).max(100).optional().describe('同一操作重试时沿用该编号') }
      : {}),
  }
  server.registerTool(
    name,
    {
      description: spec.help,
      inputSchema,
      annotations: { readOnlyHint: !write, destructiveHint: false, openWorldHint: false },
    },
    async (args: any) => {
      const { requestId, ...body } = args
      const r = await fetch(new URL('/api/v1/' + name, root), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer ' + token,
          'Idempotency-Key': requestId || randomUUID(),
        },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(120000),
      })
      return { content: [{ type: 'text' as const, text: await r.text() }], isError: !r.ok }
    },
  )
}
await server.connect(new StdioServerTransport())
