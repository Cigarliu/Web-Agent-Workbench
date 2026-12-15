// Exercise the shipped AgentC and real guest. Only the model stream is scripted.
import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
const shell = (command) => ['bash', { command: 'set -e\n' + command }]
const inspect = `id -u
grep -E '^(NoNewPrivs|Seccomp):' /proc/self/status
test -c /dev/null
printf test > /dev/null
ls /workspace 2>/dev/null
printf test >> /dev/null 2>&1
mkdir -p "$HOME/.cache/guest-test"
echo shell > "$HOME/.cache/guest-test/out"
cat "$HOME/.cache/guest-test/out"
echo OK`
const steps = {
  shell: shell(inspect),
  writeHome: ['write', { path: '/home/user/wb-session.txt', content: 'first' }],
  editHome: ['edit', { path: '/home/user/wb-session.txt', edits: [{ oldText: 'first', newText: 'second' }] }],
  checkHome: shell('cat "$HOME/wb-session.txt"'),
  quick: [
    'mcp__wb__quickjs',
    {
      lines: [
        "const f=std.open('/dev/null','w'); f.puts('q'); print(f.close(),std.loadFile('/home/user/wb-session.txt'))",
      ],
    },
  ],
  readonly: shell('printf test > /input/test-output'),
  nativeRO: ['write', { path: '/input/test-native', content: 'test' }],
  binaryRO: shell('printf test > /wb/test-output'),
  other: shell('printf other > /dev/zero && echo OK'),
  nativeNull: ['write', { path: '/dev/null', content: 'atomic' }],
  direct: shell('test -c /dev/null && test "$(id -u)" = 1000 && echo OK'),
  socket: shell(`cat > /tmp/guest.c <<'END'
#include <sys/socket.h>
#include <unistd.h>
#include <stdio.h>
int main(void){int fd=socket(AF_INET,SOCK_STREAM,0); if(fd<0)return 1;close(fd);puts("socket OK");return 0;}
END
tcc -run /tmp/guest.c
ls /sys/class/net`),
  route: shell('wget -qT 3 -O - http://data.internal/proof'),
  off: shell('ls /sys/class/net'),
}
let seq = 0
const model = createServer(async (req, res) => {
  let raw = ''
  req.setEncoding('utf8')
  for await (const b of req) raw += b
  const last = JSON.parse(raw).messages.at(-1)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const send = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'guest',
          object: 'chat.completion.chunk',
          model: 'test',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  send({ role: 'assistant' })
  if (last.role === 'user' && Object.hasOwn(steps, last.content)) {
    const [name, args] = steps[last.content]
    send({
      tool_calls: [
        {
          index: 0,
          id: 'call' + ++seq,
          type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        },
      ],
    })
    send({}, 'tool_calls')
  } else {
    send({ content: 'OK' })
    send({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})
model.listen(0, '127.0.0.1')
await once(model, 'listening')
try {
  await harness(async ({ page, site }) => {
    await page.goto(site + 'minimal.html')
    const baseline = await page.evaluate(
      async (endpoint) => {
        const a = (window.qa = (await import('./minimal.js')).agent)
        await a.configure({ model: 'test', endpoint })
        return (
          await a.exec('sh', ['-c', "grep -E '^(NoNewPrivs|Seccomp):' /proc/self/status; ls /sys/class/net"])
        ).stdout.trim()
      },
      'http://127.0.0.1:' + model.address().port + '/v1',
    )
    console.log('SDK reference', baseline)
    const check = async (id, pattern, ok = true) => {
      const row = await page.evaluate(async (id) => (await window.qa.send(id)).steps.at(-1), id)
      console.log(id, row?.ok, row?.result)
      assert.equal(row?.ok, ok, id)
      assert.doesNotMatch(row.result, /trust_denied|sandbox_denied/)
      assert.match(row.result, pattern)
      return row.result
    }
    const checkShell = async () => {
      const s = await check('shell', /^1000\nNoNewPrivs:\s+0\nSeccomp:\s+0\nshell\nOK/)
      assert(s.includes(baseline.split('\n').slice(0, 2).join('\n')))
    }
    await checkShell()
    await check('writeHome', /wrote/)
    await check('editHome', /edited/)
    await check('checkHome', /second/)
    await check('quick', /0 second/)
    await check('readonly', /Read-only file system/, false)
    await check('nativeRO', /errno -30/, false)
    await check('binaryRO', /Read-only file system/, false)
    await check('other', /OK/)
    // The atomic file tool cannot replace a device in a root-owned directory.
    await check('nativeNull', /errno -13/, false)
    await check('direct', /OK/)
    await check('socket', /^socket OK\nlo\s+\[exit/)
    await page.evaluate(async () => {
      const a = window.qa
      await a.exec('sh', ['-ec', 'echo unrelated > /history/00000.jsonl'])
      const s = await a.createSnapshot('user shell')
      await a.restoreSnapshot(s.id)
      await a.deleteSnapshot(s.id)
    })
    await checkShell()
    await check('checkHome', /second/)
    await page.evaluate(() =>
      window.qa.setFetchRoutes({ 'data.internal': () => new Response('guest-mapped') }),
    )
    await check('route', /guest-mapped/)
    await checkShell()
    await page.evaluate(() => window.qa.setNetwork({ mode: 'off' }, {}))
    await check('off', /^lo\s+\[exit/)
    await checkShell()
    const intact = await page.evaluate(async () => {
      const a = window.qa
      await a.exec('sh', ['-ec', 'for f in /history/*.jsonl; do : > "$f"; done'])
      let error
      try {
        await a.send('shell')
      } catch (e) {
        error = e.message
      }
      if (!error?.includes('会话记录') || !a.getState().session.hasContext)
        throw Error('history not protected: ' + error)
      a.draft('next draft')
      await a.attach([new File(['later'], 'next.txt')])
      const r = await a.retry()
      const { draft, attached } = a.getState().session
      return [r.steps.at(-1)?.ok, draft, attached]
    })
    assert.deepEqual(intact, [true, 'next draft', ['/input/next.txt']])
    console.log('PASS current history checks, rollback on truncation, retry with new draft intact')
    await page.evaluate(() => window.qa.dispose())
  })
  console.log('PASS native guest permissions, read-only mounts, snapshot, mapped network and revoke')
} finally {
  model.closeAllConnections()
  model.close()
}
