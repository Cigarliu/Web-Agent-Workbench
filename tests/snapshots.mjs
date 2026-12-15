import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
const calls = []
const server = http.createServer(async (req, res) => {
  let raw = ''
  req.setEncoding('utf8')
  for await (const c of req) raw += c
  const { messages } = JSON.parse(raw)
  calls.push(messages)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (const [delta, finish_reason] of [
    [{ role: 'assistant', content: 'checkpoint-' + calls.length }, null],
    [{}, 'stop'],
  ]) {
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'snapshot',
          object: 'chat.completion.chunk',
          model: 'memory',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  }
  res.end('data: [DONE]\n\n')
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  await harness(async ({ page, site }) => {
    page.on('console', (m) => {
      if (m.type() === 'log') console.log(m.text())
    })
    await page.goto(site + 'minimal.html')
    const source = await page.evaluate(
      async (endpoint) => {
        const a = (await import('./minimal.js')).agent
        await a.configure({ ...a.modelConfig(), endpoint, model: 'memory', key: 'mock-secret' })
        await a.send('first-turn')
        console.log('Live session ok')
        await a.attach([new File(['original-input'], 'input.txt')])
        const terminal = await a.openTerminal()
        await terminal.write(
          'export LOCAL_STATE=restored-value; echo before > output; mkdir testdir; ln -s output link; exec 6>>output; cd testdir; echo ready >/tmp/state\n',
        )
        const exec = (cmd) => a.exec('sh', ['-ec', cmd])
        const v = await exec(
          'for i in 1 2 3 4 5; do test -f /tmp/state && break; sleep .2;done; cat /tmp/state; uname -a',
        )
        if (!v.stdout.startsWith('ready')) throw Error(v.stderr)
        console.log(v.stdout)
        a.draft('keep draft')
        const events = []
        a.onEvent((e) => {
          if (e.type === 'snapshot') events.push(e)
        })
        const pending = a.createSnapshot('开工前')
        const refused = await a.deleteFile('output').then(
          () => false,
          () => true,
        )
        const snap = await pending
        console.log('Saved', JSON.stringify(snap))
        if (!refused || !events.length || !snap.terminals) throw Error('capture lock or terminal')
        await exec('echo NEW > /tmp/state; echo AFTER > output')
        await a.send('future-turn')
        return snap
      },
      'http://127.0.0.1:' + server.address().port + '/v1',
    )
    assert.equal(source.terminals, 1)
    await page.reload()
    const ids = await page.evaluate(async (meta) => {
      const a = (await import('./minimal.js')).agent
      const matches = await a.listSnapshots(meta.sessionId)
      if (matches.length !== 1 || matches[0].id !== meta.id || !matches[0].compatible) throw Error('catalog')
      if (a.modelConfig().key) throw Error('stored API key')
      await a.configure({ ...a.modelConfig(), key: 'new-secret' })
      const ids = []
      for (const branch of [1, 2]) {
        const id = await a.restoreSnapshot(meta.id)
        ids.push(id)
        const s = a.getState()
        if (
          s.session.draft !== 'keep draft' ||
          s.session.messages.length !== 2 ||
          s.session.attached[0] !== '/input/input.txt' ||
          s.network.mode !== 'off'
        )
          throw Error('session clone')
        const tty = await a.openTerminal(s.pendingTerminals[0])
        if (!tty.sessionId) throw Error('detachable missing')
        await tty.write('echo "$LOCAL_STATE:$PWD" >&6; echo ok >/tmp/resumed\n')
        const r = await a.exec('sh', [
          '-ec',
          'for i in 1 2 3 4 5;do test -f /tmp/resumed && break; sleep .2; done;cat /tmp/state;cat /workspace/link;cat /input/input.txt;echo ' +
            branch +
            ' >/tmp/state;echo changed-' +
            branch +
            ' >output',
        ])
        console.log('restored', branch, JSON.stringify(r))
        if (r.stdout !== 'ready\nbefore\nrestored-value:/workspace/testdir\noriginal-input')
          throw Error('mount, open descriptor, process or attachment mismatch')
        await a.send('branch-' + branch)
        if (a.getState().session.messages.length !== 4) throw Error('resume')
      }
      await a.switchTo(meta.sessionId)
      if (new TextDecoder().decode(a.file('output').bytes) !== 'AFTER\n') throw Error('overwritten source')
      await a.deleteSnapshot(meta.id)
      if ((await a.listSnapshots()).length !== 0) throw Error('delete')
      if (
        !(await a.restoreSnapshot(meta.id).then(
          () => false,
          () => true,
        ))
      )
        throw Error('missing snapshot restored')
      return ids
    }, source)
    assert.equal(new Set([...ids, source.sessionId]).size, 3)
    assert.equal(calls.length, 4)
    for (const [n, messages] of calls.slice(2).entries()) {
      const m = JSON.stringify(messages)
      assert.match(m, /first-turn/)
      assert.match(m, /checkpoint-1/)
      assert.match(m, new RegExp('branch-' + (n + 1)))
      assert.doesNotMatch(m, /future-turn|checkpoint-2|mock-secret|new-secret/)
    }
    console.log(
      'PASS real Alpine worker, two independent restores, PTY state, 9p fids, source preserved, AgentC history, reload & deletion',
    )
  })
} finally {
  server.closeAllConnections()
  server.close()
}
