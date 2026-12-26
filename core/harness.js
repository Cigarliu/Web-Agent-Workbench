import { zodToJsonSchema } from 'zod-to-json-schema'
import { version } from './build.js'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  JSONRPCMessageSchema,
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { reportSchema, readReport } from './visual.js'
const encoder = new TextEncoder()
export function toolsFor(browser) {
  return [
    {
      name: 'quickjs',
      network: !!browser.online,
      description:
        "Execute JavaScript in Alpine with qjs --std in /workspace. Supply lines of JS, no shell quoting. Use std and os globals, no require or Node fs. Text example: const data=std.loadFile('/input/sample.txt'); print(data); const f=std.open('result.txt','w'); f.puts(String(data)); f.close(). For binary use std.open(path,'rb'), f.read(buffer,0,length) and DataView. Print results.",
      schema: z.object({
        lines: z.array(z.string()).min(1).max(3000),
        stdin_file: z
          .string()
          .min(1)
          .max(600)
          .optional()
          .describe('Optional path to feed as std.in. By default stdin is empty.'),
      }),
      async run({ lines, stdin_file }) {
        return browser.quickjs(lines, stdin_file)
      },
    },
    {
      name: 'present',
      description:
        'Show one composed visual answer in the browser. Combine text, metrics, tables and Vega-Lite charts. Choose data/mark/layer/encoding. Provide a source or label demo data. Example: {"title":"Trend","blocks":[{"type":"chart","spec":{"data":{"values":[{"day":"Mon","n":4},{"day":"Tue","n":8}]},"mark":"line","encoding":{"x":{"field":"day","type":"ordinal"},"y":{"field":"n","type":"quantitative"}}}}]}',
      schema: reportSchema,
      async run(args) {
        const spec = readReport(args)
        await browser.validateReport?.(spec)
        const shown = await browser.publish({ kind: 'report', spec, reportId: crypto.randomUUID() })
        return {
          [shown === 'staged' ? 'staged' : shown === true ? 'displayed' : 'published']: args.title,
          blocks: args.blocks.length,
        }
      },
    },
    {
      name: 'preview_file',
      description:
        'Display a file from /workspace or /input in this chat and check it. PNG, JPEG, WebP, SVG, static HTML/CSS (no scripts or external resources), Markdown or plain text. Returns preview type and image dimensions or character count.',
      schema: z.object({ path: z.string().max(600) }),
      async run({ path }) {
        return browser.preview(path)
      },
    },
  ]
}
// Adapt Unkernel command streams to the official MCP SDK. No tool policy in the turn loop.
export async function serveTools(ctx, tools) {
  const server = new Server({ name: 'workbench', version }, { capabilities: { tools: {} } })
  const active = () => (typeof tools === 'function' ? tools() : tools)
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: active().map(({ name, description, schema, inputSchema: external, network }) => {
      if (external)
        return { name, description, inputSchema: external, annotations: { openWorldHint: !!network } }
      // llama.cpp's bounded grammar expands large maxLength/maxItems values.
      // Retain types and required fields. Zod enforces all sizes on invocation.
      const inputSchema = JSON.parse(
        JSON.stringify(
          zodToJsonSchema(schema, {
            target: 'jsonSchema7',
            $refStrategy: 'none',
            removeAdditionalStrategy: 'strict',
          }),
          (key, value) => (['maxLength', 'maxItems', '$schema'].includes(key) ? undefined : value),
        ),
      )
      return {
        name,
        description,
        inputSchema,
        annotations: {
          readOnlyHint: name !== 'quickjs',
          destructiveHint: name === 'quickjs',
          openWorldHint: !!network,
        },
      }
    }),
  }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
    try {
      const tool = active().find((t) => t.name === params.name)
      if (!tool) throw Error('Unknown tool')
      if (tool.call) return await tool.call(params.arguments, extra.requestId)
      const v = await tool.run(tool.schema.parse(params.arguments))
      return { content: [{ type: 'text', text: JSON.stringify(v) }] }
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: String(e.message).slice(0, 1200) }] }
    }
  })
  const w = ctx.stdout.getWriter()
  const io = {
    async start() {},
    async close() {},
    async send(msg) {
      await w.write(encoder.encode(JSON.stringify(msg) + '\n'))
    },
  }
  await server.connect(io)
  let pending = ''
  try {
    for await (const str of ctx.stdin.pipeThrough(new TextDecoderStream())) {
      pending += str
      while (pending.includes('\n')) {
        const at = pending.indexOf('\n'),
          line = pending.slice(0, at)
        pending = pending.slice(at + 1)
        if (line.trim()) io.onmessage(JSONRPCMessageSchema.parse(JSON.parse(line)))
      }
      if (pending.length > 2 ** 20) throw Error('MCP line too long')
    }
  } finally {
    io.onclose?.()
    w.releaseLock()
  }
}
