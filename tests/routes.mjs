import { harness } from './harness.mjs'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
await harness(async ({ page, site }) => {
  const outgoing = []
  await page.route('**/mapped/**', async (route) => {
    const r = route.request()
    outgoing.push([r.url(), r.headers()])
    await route.fulfill({ status: 200, contentType: 'text/plain', body: 'mapped-base' })
  })
  await page.goto(site + 'minimal.html')
  page.on('console', (m) => {
    if (m.type() === 'log') console.log(m.text())
  })
  const done = await page.evaluate(async (site) => {
    const { fetchRoutes } = await import('./sdk/index.js')
    const standalone = fetchRoutes(undefined, { 'test.internal': () => new Response('test') })
    const addresses = await standalone.lookup('test.internal')
    standalone.close()
    if (!addresses[0].startsWith('198.51.100.')) throw Error('standalone')
    const a = (await import('./minimal.js')).agent
    const called = []
    const routes = {
      'info.workbench': (r) => {
        const u = new URL(r.url)
        called.push([r.method, u.pathname, u.search])
        return Response.json({ id: 412, code: u.searchParams.get('code') })
      },
      'file.workbench': site + 'mapped',
    }
    await a.setFetchRoutes(routes)
    const state = JSON.stringify(a.getState())
    if (state.includes('mapped') || !a.previewPrompt().includes('info.workbench'))
      throw Error('leak or missing route')
    const cmd = async (c) => {
      const r = await a.exec('sh', ['-c', c])
      console.log('command', r.exitCode, r.stdout.slice(0, 100), r.stderr.slice(0, 100))
      return r
    }
    const wget = 'wget -T 3 -O - '
    let result = await cmd(wget + 'http://info.workbench/data?code=94')
    if (result.stdout !== JSON.stringify({ id: 412, code: '94' })) throw Error('handler ' + result.stderr)
    result = await cmd(wget + "--header 'Authorization: Bearer guest-only' http://file.workbench/test?x=12")
    if (result.stdout !== 'mapped-base') throw Error('mapped URL')
    const http = (method) =>
      "printf '" +
      method +
      " /check HTTP/1.1\\r\\nHost: info.workbench\\r\\nConnection: close\\r\\n\\r\\n' | /usr/bin/nc -w 2 info.workbench 80"
    const head = await cmd(http('HEAD'))
    if (!head.stdout.includes('200 OK') || head.stdout.includes('412')) throw Error('HEAD')
    const post = await cmd(http('POST'))
    if (!post.stdout.includes('405')) throw Error('method filter')
    if ((await cmd(wget + 'http://unknown.workbench/')).exitCode === 0) throw Error('DNS leaked')
    const meta = await a.createSnapshot('带路由')
    if (!meta.network) throw Error('net metadata')
    await a.restoreSnapshot(meta.id)
    if (
      a.getFetchRoutes().length ||
      a.getNetwork().mode !== 'off' ||
      (await cmd(wget + 'http://info.workbench/')).exitCode === 0
    )
      throw Error('grant survived restore')
    await a.restoreSnapshot(meta.id, { fetchRoutes: routes })
    if (!(await cmd(wget + 'http://info.workbench/again')).stdout.includes('412'))
      throw Error('grant after restore')
    await a.deleteSnapshot(meta.id)
    await a.setFetchRoutes({})
    if (a.getFetchRoutes().length || (await cmd(wget + 'http://info.workbench/')).exitCode === 0)
      throw Error('revoke failed')
    return called
  }, site)
  assert.deepEqual(done, [
    ['GET', '/data', '?code=94'],
    ['HEAD', '/check', ''],
    ['GET', '/again', ''],
  ])
  assert.equal(outgoing.length, 1)
  assert.equal(outgoing[0][0], site + 'mapped/test?x=12')
  assert.equal(outgoing[0][1].authorization, undefined)
  const fallback = http.createServer((req, res) => {
    res.end('gateway')
  })
  fallback.listen(0, '127.0.0.1')
  await once(fallback, 'listening')
  try {
    const result = await page.evaluate(async (port) => {
      const { agent } = await import('./minimal.js')
      await agent.dispose()
      const { createAgent } = await import('./sdk/index.js')
      const a = await createAgent({
        network: { mode: 'local', targets: ['127.0.0.1:' + port] },
        fetchRoutes: { 'demo.internal': () => new Response('page') },
      })
      try {
        const r = await a.exec('sh', [
          '-ec',
          'wget -qO- http://demo.internal/test; echo; wget -qO- http://host.workbench:' + port + '/',
        ])
        await a.switchTo()
        return [r.stdout, a.getNetwork().mode, a.getFetchRoutes()]
      } finally {
        await a.dispose()
      }
    }, fallback.address().port)
    assert.deepEqual(result, ['page\ngateway', 'off', []])
    console.log('PASS createAgent with fetch routes plus Wisp fallback, revoked when switching session')
  } finally {
    fallback.closeAllConnections()
    fallback.close()
  }
  console.log(
    'PASS worker host callback, mapped base + query, methods, headers, route only, snapshot offline, re-authorize and revoke',
  )
})
