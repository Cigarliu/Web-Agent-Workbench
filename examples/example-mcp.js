// A single-file stdio MCP server. Runs inside the same Alpine guest as AgentC.
const tool = {
  name: 'count',
  description: 'Count non-whitespace Unicode code points.',
  inputSchema: {
    type: 'object',
    properties: { text: { type: 'string' } },
    required: ['text'],
    additionalProperties: false,
  },
}
function handle({ method, params }) {
  if (method === 'initialize')
    return {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'words', version: '1.0' },
    }
  if (method === 'ping') return {}
  if (method === 'tools/list') return { tools: [tool] }
  if (method === 'tools/call' && params.name === 'count') {
    const size = Array.from(params.arguments.text.replace(/\s/g, '')).length
    return { content: [{ type: 'text', text: String(size) }] }
  }
  throw Error('Unknown method')
}
for (;;) {
  const line = std.in.getline()
  if (line === null) break
  let msg
  const reply = { jsonrpc: '2.0' }
  try {
    msg = JSON.parse(line)
    if (msg.id === undefined) continue
    reply.id = msg.id
    reply.result = handle(msg)
  } catch (e) {
    reply.id = msg?.id ?? null
    reply.error = { code: msg ? -32601 : -32700, message: String(e.message) }
  }
  std.out.puts(JSON.stringify(reply) + '\n')
  std.out.flush()
}
