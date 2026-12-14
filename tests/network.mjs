import { harness } from './harness.mjs'
import { once } from 'node:events'
import { execFileSync } from 'node:child_process'
import https from 'node:https'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const d = mkdtempSync(join(tmpdir(), 'agent-tls-'))
let server
try {
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-keyout',
      'local.key',
      '-out',
      'test.crt',
      '-days',
      '1',
      '-nodes',
      '-subj',
      '/CN=host.workbench',
      '-addext',
      'subjectAltName=DNS:host.workbench',
    ],
    { cwd: d, stdio: 'ignore' },
  )
  const cert = readFileSync(join(d, 'test.crt'), 'utf8')
  server = https.createServer({ key: readFileSync(join(d, 'local.key')), cert }, (req, res) => {
    res.setHeader('Content-Type', 'text/plain')
    res.end('test-over-tls')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  await harness(async ({ page, site }) => {
    await page.goto(site + 'minimal.html')
    const target = '127.0.0.1:' + server.address().port
    // Use the custom Wisp path as an independent client. No browser secret is written to the guest.
    const [failed, ok, details] = await page.evaluate(
      async ({ cert, target }) => {
        const api = (await import('./minimal.js')).agent
        const token = await (await fetch('/_wb/health', { headers: { 'X-Workbench': 'client' } })).text()
        const request = (data) =>
          fetch('/_wb/network', {
            method: 'POST',
            headers: { 'X-Workbench': 'client', 'X-Session': token },
            body: JSON.stringify(data),
          })
        const lease = await (await request({ targets: [target] })).text()
        const events = []
        api.onEvent((e) => {
          if (e.type === 'network-log') events.push(e.message)
        })
        try {
          await api.setNetwork({ mode: 'wisp', url: 'ws://' + location.host + '/_wb/net/' + lease + '/' })
          const cmd =
            "printf 'GET / HTTP/1.0\\r\\nHost: host.workbench\\r\\nConnection: close\\r\\n\\r\\n' | timeout 8 openssl s_client -quiet -verify_return_error -verify_hostname host.workbench -connect host.workbench:" +
            target.split(':')[1]
          const a = await api.exec('sh', ['-c', cmd])
          const b = await api.exec('sh', ['-c', 'cat >/tmp/test.crt && ' + cmd + ' -CAfile /tmp/test.crt'], {
            input: cert,
          })
          return [
            a.exitCode !== 0 && /certificate verify failed|self.signed certificate/i.test(a.stderr),
            b.stdout.trim().split('\n').pop(),
            [b.exitCode, events.some((s) => s.includes(lease))],
          ]
        } finally {
          await api.setNetwork({ mode: 'off' })
          await request({ revoke: lease })
        }
      },
      { cert, target },
    )
    assert.equal(failed, true)
    assert.equal(ok, 'test-over-tls')
    assert.deepEqual(details, [0, false])
    console.log(
      'PASS custom Wisp transport, default trust failure, explicit test CA HTTPS, no URL in diagnostic events',
    )
  })
} finally {
  server?.closeAllConnections()
  server?.close()
  rmSync(d, { recursive: true, force: true })
}
