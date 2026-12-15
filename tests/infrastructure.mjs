// Behavioral checks for Agent Workbench. Run from the unpacked full product
// after npm ci. Only synthetic data on loopback and fresh Chromium profiles.
// Assertions cover public contracts and one storage write counter.
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const { harness } = await import(pathToFileURL(resolve('tests/harness.mjs')))
const base = process.env.WB_HOME || process.cwd()
const code = readFileSync(resolve(base, 'site/example-mcp.js'), 'utf8')
const bodyHash = createHash('sha256')
  .update(readFileSync(resolve(base, 'site/sdk/index.js')))
  .digest('hex')
const records = []
function log(id, data) {
  const row = { id, ...data }
  if (id === 'view') {
    assert.equal(row.parts, 1)
    assert.equal(JSON.parse(row.toolResult).published, 'Demo')
  }
  if (id === 'storage') {
    assert.equal(row.error, 'SAVE_FAILED')
    assert(row.warning && row.recovered.messages === 2)
    assert(row.draftWrites.length === 3 && row.draftWrites.every((x) => !x.inputBytes))
  }
  if (id === 'cancel') {
    assert(row.observedAbort && row.effects === 1 && row.result === 'AbortError')
  }
  records.push(row)
  console.log('OBS ' + JSON.stringify(row))
}
const requests = []
let seq = 0,
  failedOnce = false
const server = createServer(async (req, res) => {
  let text = ''
  req.setEncoding('utf8')
  for await (const buf of req) text += buf
  if (!req.url.endsWith('/chat/completions')) {
    res.writeHead(404)
    res.end()
    return
  }
  const request = JSON.parse(text)
  const last = request.messages.at(-1)
  const label = request.messages.findLast((m) => m.role === 'user')?.content
  requests.push({ path: req.url, label, request })
  // The host has already performed its simulated mutation. Only the follow-up fails.
  if (label === 'retry-write' && last.role === 'tool' && !failedOnce) {
    failedOnce = true
    res.writeHead(400, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'QA forced failure after host write' } }))
    return
  }
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const event = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({
          id: 'obs',
          model: 'fake',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta, finish_reason }],
        }) +
        '\n\n',
    )
  event({ role: 'assistant' })
  const use = {
    'new-write': 'create_object',
    mounted: 'sample',
    loaded: 'sample',
    changed: 'sample',
    'host-detail': 'detail',
    show: 'present',
    'retry-write': 'create_object',
    'host-false': 'focus',
    'host-throws': 'focus',
    'before-swap': 'info',
    'after-swap': 'info',
    'before-snapshot': 'info',
    resumed: 'info',
    'cancel-write': 'delayed',
  }
  if (last.role === 'user' && Object.hasOwn(use, label)) {
    const args =
      label === 'show'
        ? { title: 'Demo', blocks: [{ type: 'metric', label: 'N', value: 42 }] }
        : label === 'host-throws'
          ? { mode: 'throw' }
          : label === 'host-false'
            ? { mode: 'false' }
            : {}
    event({
      tool_calls: [
        {
          index: 0,
          id: 'call-' + ++seq,
          type: 'function',
          function: { name: 'mcp__wb__' + use[label], arguments: JSON.stringify(args) },
        },
      ],
    })
    event({}, 'tool_calls')
  } else {
    event({ content: label?.startsWith('host-') ? 'Map is centered.' : 'ordinary-answer' })
    event({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const api = 'http://127.0.0.1:' + server.address().port
const suites = process.argv.slice(2)
async function suite(name, test) {
  if (suites.length && !suites.includes(name)) return
  await harness(async ({ page, site }) => {
    await page.goto(site + 'minimal.html')
    await page.evaluate(async (api) => {
      const { agent } = await import('./minimal.js')
      await agent.dispose()
      const sdk = await import('./sdk/index.js')
      window.qa = {
        sdk,
        model: (id) => ({
          model: 'mock-' + id,
          endpoint: api + '/' + id + '/v1',
          window: 16384,
          output: 1500,
        }),
        tool: (name, run, description = name) => ({
          name,
          description,
          inputSchema: { type: 'object', properties: { mode: { type: 'string' } } },
          run,
        }),
        state: (a) => {
          const s = a.getState()
          return { ready: s.ready, locked: s.locked, busy: s.busy, started: s.started }
        },
        exec: async (a, cmd) => {
          const r = await a.exec('sh', ['-ec', cmd])
          if (r.exitCode !== 0) throw Error(r.stderr || 'exec failed')
          return r.stdout.trim()
        },
      }
    }, api)
    await test(page)
  })
}
try {
  log('build', { sdk: bodyHash, node: process.version, platform: process.platform })
  await suite('scope', async (page) => {
    const result = await page.evaluate(async (code) => {
      const { sdk, model, tool, state, exec } = window.qa
      const a = await sdk.createAgent({
        applicationId: 'alpha',
        workspaceId: 'X',
        model: model('alpha'),
        tools: [tool('alpha_only', () => 1)],
      })
      const mod = { id: 'alpha', title: 'Alpha', text: 'ALPHA_RULE', enabled: true }
      await a.setModules([...a.getModules(), mod])
      await a.installMCP({ kind: 'quickjs', id: 'words', code })
      await a.send('ALPHA_HISTORY', { files: [new File(['ALPHA_RAW_BYTES'], 'alpha.txt')] })
      await exec(a, 'printf alpha_result > result.txt')
      a.draft('ALPHA_DRAFT')
      const snap = await a.createSnapshot('alpha-snapshot')
      const id = a.getState().session.id
      const adjacent = await sdk.createAgent({ applicationId: 'alpha', workspaceId: 'Y' })
      if (adjacent.getState().session.id === id || adjacent.getState().sessions.length)
        throw Error('workspace leak')
      await adjacent.dispose()
      const other = new sdk.AgentHost({ applicationId: 'alpha', workspaceId: 'X', model: model('beta') })
      const lockError = await other.open().then(
        () => null,
        (e) => e.message,
      )
      const competing = state(other)
      await other.dispose()
      await a.dispose()
      const disposed = state(a)
      const b = await sdk.createAgent({
        applicationId: 'beta',
        workspaceId: 'X',
        model: model('beta'),
        tools: [tool('beta_only', () => 2)],
      })
      const s = b.getState()
      const out = {
        competing,
        lockError,
        disposed,
        sameSession: s.session.id === id,
        draft: s.session.draft === 'ALPHA_DRAFT',
        original: !!b.info('/input/alpha.txt'),
        result: !!b.info('result.txt'),
        module: b.getModules().some((m) => m.id === 'alpha'),
        mcp: b.getServers().some((m) => m.id === 'words' && m.enabled),
        snapshot: (await b.listSnapshots()).some((m) => m.id === snap.id),
      }
      await b.send('beta-first-turn')
      await b.switchTo()
      out.afterNew = {
        hasHistory: b.getState().session.hasContext,
        hasFile: !!b.info('result.txt'),
        module: b.getModules().some((m) => m.id === 'alpha'),
        mcp: b.getServers().length > 0,
        snapshot: (await b.listSnapshots()).length > 0,
      }
      await b.send('beta-new-turn')
      await b.dispose()
      return out
    }, code)
    for (const label of ['beta-first-turn', 'beta-new-turn']) {
      const { request: q, path } = requests.find((x) => x.label === label)
      const names = q.tools.map((t) => t.function.name)
      const messages = JSON.stringify(q.messages)
      result[label] = {
        path,
        model: q.model,
        history: messages.includes('ALPHA_HISTORY'),
        inputPath: messages.includes('alpha.txt'),
        rawBytes: messages.includes('ALPHA_RAW_BYTES'),
        module: messages.includes('ALPHA_RULE'),
        alphaTool: names.includes('mcp__wb__alpha_only'),
        betaTool: names.includes('mcp__wb__beta_only'),
        mcp: names.includes('mcp__wb__words__count'),
      }
    }
    assert(result.lockError && !result.competing.ready && !result.disposed.ready)
    for (const k of ['sameSession', 'draft', 'original', 'result', 'module', 'mcp', 'snapshot'])
      assert(!result[k], k)
    for (const k of ['history', 'inputPath', 'module', 'alphaTool', 'mcp'])
      assert(!result['beta-first-turn'][k], k)
    log('scope', result)
  })
  await suite('effects', async (page) => {
    const r = await page.evaluate(async () => {
      const { sdk, model, tool } = window.qa
      const commits = [],
        events = []
      const a = await sdk.createAgent({
        applicationId: 'effects',
        model: model('effects'),
        tools: [
          {
            ...tool('create_object', (_, ctx) => {
              const id = commits.length + 1
              commits.push({ id, keys: Object.keys(ctx), op: ctx.operationId })
              return {
                ok: true,
                receipt: { id, private: 'HOST_ONLY' },
                uiData: { big: 'a'.repeat(13000) },
                modelContent: { created: true },
              }
            }),
            effect: 'write',
          },
          {
            structured: true,
            ...tool('focus', ({ mode }) => {
              if (mode === 'throw') throw Error('Target removed')
              return { ok: false, code: 'REMOVED', modelContent: 'Target removed' }
            }),
          },
        ],
        onEvent: (e) => {
          if (e.type === 'settled')
            events.push({
              fields: Object.keys(e),
              status: e.message.status,
              runIdPresent: !!(e.runId || e.message.runId),
            })
        },
      })
      const failure = await a.send('retry-write').then(
        () => null,
        (e) => ({ type: e.name, status: e.messageRecord?.status, tool: e.messageRecord?.steps.at(-1)?.ok }),
      )
      if (!a.historyTransfer(model('other')).requiresApproval)
        throw Error('Failed first turn can leak to a new endpoint')
      const changed = await a.configure(model('other')).then(
        () => true,
        (e) => e.code !== 'HISTORY_TRANSFER',
      )
      if (changed) throw Error('Unapproved endpoint change')
      const beforeRetry = commits.length
      const retry = failure ? await a.retry() : null
      const afterRetry = commits.length
      const receipt = retry.results[0]
      if (retry.steps.at(-1).id !== receipt.toolCallId) throw Error('incorrect correlation')
      if (!receipt.replayed || receipt.receipt.id !== 1 || receipt.uiData.big.length !== 13000)
        throw Error('missing typed receipt')
      const orig = await a.operation(receipt.operationId)
      if (orig.state !== 'committed') throw Error('receipt not committed')
      await a.send('new-write')
      const outcomes = []
      for (const label of ['host-false', 'host-throws']) {
        const reply = await a.send(label)
        outcomes.push({
          label,
          status: reply.status,
          stepOK: reply.steps.at(-1)?.ok,
          toolResult: reply.steps.at(-1)?.result,
          text: reply.text,
        })
      }
      await a.dispose()
      return { failure, beforeRetry, afterRetry, userRequestedRetry: !!retry, commits, outcomes, events }
    })
    log('effects', r)
    assert(failedOnce && r.beforeRetry === 1 && r.afterRetry === 1)
    assert.equal(r.commits.length, 2)
    assert.notEqual(r.commits[0].op, r.commits[1].op)
    assert(!JSON.stringify(requests).includes('HOST_ONLY'))
    assert(r.events.every((e) => e.runIdPresent))
    assert(r.outcomes.every((e) => e.status === 'done' && !e.stepOK))
  })

  await suite('versions', async (page) => {
    const data = await page.evaluate(async () => {
      const { sdk, model, tool, exec } = window.qa
      const info = tool('info', () => ({ version: 'V1' }), 'old-v1')
      const events = []
      const a = await sdk.createAgent({
        model: model('versions'),
        tools: [info],
        onEvent: (e) => {
          if (e.type === 'capabilities') events.push(e)
        },
      })
      const run = async (a, which) => (await a.send(which)).steps.at(-1).result
      const before = await run(a, 'before-swap')
      // An embedding page reuses a mutable descriptor without a registration API.
      info.run = () => ({ version: 'V2' })
      info.description = 'new-v2'
      const after = await run(a, 'after-swap')
      const changeEvents = events.length
      await exec(a, 'echo guest > /tmp/wb-check;printf workspace > state.txt')
      const snap = await a.createSnapshot('versions')
      await a.dispose()
      const b = await sdk.createAgent({
        model: model('reopened'),
        tools: [tool('info', () => ({ version: 'V3' }), 'new-v3')],
      })
      const refused = await b.restoreSnapshot(snap.id).then(
        () => '',
        (e) => e.code,
      )
      if (refused !== 'CAPABILITY_DRIFT') throw Error('missing drift guard')
      const id = await b.restoreSnapshot(snap.id, { allowCapabilityChanges: true })
      const checkRestored = await exec(b, 'cat /tmp/wb-check')
      // The fixture intentionally restores the snapshot into a different provider URL.
      if (!b.historyTransfer().requiresApproval) throw Error('snapshot history was implicitly transferred')
      const blocked = await b.send('unapproved').then(
        () => false,
        (e) => e.code === 'HISTORY_TRANSFER',
      )
      if (!blocked) throw Error('snapshot did not block a provider change')
      await b.configure(b.modelConfig(), { allowHistoryTransfer: true })
      const restored = await run(b, 'resumed')
      const stateAfterRestore = b.getState()
      const modules = b.getModules()
      await b.setModules([...modules, { id: 'change', title: 'Prompt edit', text: 'test', enabled: true }])
      const afterModule = await exec(b, 'cat /tmp/wb-check')
      await b.configure({ ...b.modelConfig(), output: 1800 })
      const afterModel = await exec(
        b,
        'if [ -f /tmp/wb-check ];then cat /tmp/wb-check;else echo reset;fi;cat state.txt',
      )
      const same = id === b.getState().session.id
      const network = stateAfterRestore.network.mode
      await b.dispose()
      return { before, after, changeEvents, checkRestored, restored, network, afterModule, afterModel, same }
    })
    data.advertised = Object.fromEntries(
      ['before-swap', 'after-swap', 'resumed'].map((label) => {
        const q = requests.find((x) => x.label === label).request
        return [label, q.tools.find((t) => t.function.name === 'mcp__wb__info').function.description]
      }),
    )
    const next = requests.find((x) => x.label === 'resumed').request
    data.resumedHasPriorHistory = next.messages.some((m) => m.content === 'before-swap')
    assert(!requests.some((x) => x.label === 'unapproved'))
    assert.equal(data.before, data.after)
    assert.equal(data.afterModel, 'guest\nworkspace')
    assert.equal(data.checkRestored, 'guest')
    assert(data.resumedHasPriorHistory && data.same)
    log('versions', data)
  })
  await suite('cancel', async (page) => {
    log(
      'cancel',
      await page.evaluate(async () => {
        const { sdk, model, tool, exec } = window.qa
        const started = Promise.withResolvers()
        let effects = 0,
          observedAbort = false,
          operationId,
          checks = 0
        const a = await sdk.createAgent({
          model: model('stop'),
          tools: [
            {
              effect: 'write',
              reconcile: (ctx) => {
                if (ctx.operationId !== operationId) throw Error('reconciliation identity changed')
                checks++
                return {
                  state: 'committed',
                  result: { ok: true, receipt: { id: 18 }, modelContent: 'recorded' },
                }
              },
              ...tool('delayed', async (_, { signal, operationId: key }) => {
                operationId = key
                effects += 1
                started.resolve()
                await new Promise((resolve) =>
                  signal.addEventListener(
                    'abort',
                    () => {
                      observedAbort = true
                      resolve()
                    },
                    { once: true },
                  ),
                )
                signal.throwIfAborted()
              }),
            },
          ],
        })
        await exec(a, 'echo running > /tmp/turn; echo kept > durable')
        const turn = a.send('cancel-write').then(
          () => 'completed',
          (e) => e.name,
        )
        await Promise.race([
          started.promise,
          turn.then((e) => {
            throw Error(e)
          }),
          new Promise((_, reject) => setTimeout(() => reject(Error('tool did not start')), 30000)),
        ])
        const midTurn = await a.setModules(a.getModules()).then(
          () => 'accepted',
          (e) => e.message,
        )
        await a.stop()
        const result = await turn
        const step = a.getState().session.messages.at(-1).steps.at(-1)
        const files = await exec(a, 'if [ -f /tmp/turn ];then echo running;else echo reset;fi;cat durable')
        const unknown = await a.operation(operationId)
        if (unknown.state !== 'unknown') throw Error('ambiguous write lost')
        const retried = await a.retry()
        if (
          checks !== 1 ||
          !retried.results[0].replayed ||
          (await a.operation(operationId))?.result?.receipt?.id !== 18
        )
          throw Error('reconcile failed')
        await a.dispose()
        return { result, effects, checks, observedAbort, midTurn, stepOK: step?.ok ?? null, files }
      }),
    )
  })
  await suite('revoke', async (page) => {
    const result = await page.evaluate(async () => {
      const { sdk, model, tool } = window.qa,
        started = Promise.withResolvers()
      const a = await sdk.createAgent({ applicationId: 'revoke', model: model('stop') })
      let writes = 0
      await a.mount({
        id: 'example',
        version: '1',
        tools: [
          {
            ...tool('delayed', async (_, ctx) => {
              started.resolve()
              await new Promise((resolve) => ctx.signal.addEventListener('abort', resolve, { once: true }))
              ctx.assertActive()
              writes++
            }),
            effect: 'write',
          },
        ],
      })
      const turn = a.send('cancel-write').then(
        () => '',
        (e) => e.name,
      )
      await Promise.race([
        started.promise,
        turn.then(() => {
          throw Error('did not run')
        }),
      ])
      const refused = await a.unmount('example').then(
        () => '',
        (e) => e.code,
      )
      const revoked = await a.revoke('example')
      const outcome = await turn
      const visible = a.capabilities().tools.length
      await a.dispose()
      return { writes, refused, revoked, outcome, visible }
    })
    log('revoke', result)
    assert.deepEqual(result, { writes: 0, refused: 'BUSY', revoked: true, outcome: 'AbortError', visible: 0 })
  })
  await suite('transfer', async (page) => {
    const r = await page.evaluate(async () => {
      const { sdk, model } = window.qa
      const a = await sdk.createAgent({ applicationId: 'switch', model: model('one') })
      await a.send('history')
      const info = a.historyTransfer(model('two'))
      const code = await a.configure(model('two')).then(
        () => '',
        (e) => e.code,
      )
      await a.configure(model('two'), { allowHistoryTransfer: true })
      const allowed = !a.historyTransfer().requiresApproval
      await a.dispose()
      return { code, allowed, asked: info.requiresApproval }
    })
    log('transfer', r)
    assert.deepEqual(r, { code: 'HISTORY_TRANSFER', allowed: true, asked: true })
  })
  await suite('storage', async (page) => {
    log(
      'storage',
      await page.evaluate(async () => {
        const { sdk, model } = window.qa
        const a = await sdk.createAgent({ model: model('storage') })
        await a.rename('saved')
        const id = a.getState().session.id
        const req = (r) =>
          new Promise((resolve, reject) => {
            r.onsuccess = () => resolve(r.result)
            r.onerror = () => reject(r.error)
          })
        const db = await req(indexedDB.open('agent-workbench-v7'))
        const get = () => req(db.transaction('records').objectStore('records').get(id))
        const original = IDBObjectStore.prototype.put
        const rows = []
        let rejectWrites = true
        const r = {}
        try {
          IDBObjectStore.prototype.put = function (obj, key) {
            if (this.name === 'records' && key === id) {
              if (rejectWrites) throw new DOMException('QA: storage unavailable', 'QuotaExceededError')
              rows.push({
                draftLength: obj.draft.length,
                inputBytes: obj.input.reduce((n, f) => n + (f.bytes?.length || 0), 0),
              })
            }
            return original.apply(this, arguments)
          }
          r.rename = await a.rename('pending').then(
            () => 'resolved',
            (e) => e.name,
          )
          r.flush = await a.flush().then(
            () => 'resolved',
            (e) => e.name,
          )
          r.error = await a.commit().then(
            () => null,
            (e) => e.code,
          )
          r.answer = (await a.send('memory only')).status
          r.warning = !!a.getState().warning
          const t = await get()
          r.stored = { title: t.title, messages: t.messages.length }
          r.visible = { title: a.getState().session.title, messages: a.getState().session.messages.length }
          rejectWrites = false
          await a.flush()
          const saved = await get()
          r.recovered = {
            title: saved.title,
            messages: saved.messages.length,
            warning: !!a.getState().warning,
          }
          await a.attach([new File([new Uint8Array(4 * 1024 * 1024)], 'blank.bin')])
          rows.length = 0
          for (const s of ['a', 'ab', 'abc']) {
            a.draft(s)
            await a.flush()
          }
          r.draftWrites = rows.slice()
        } finally {
          IDBObjectStore.prototype.put = original
          db.close()
          await a.dispose()
        }
        return r
      }),
    )
  })

  await suite('view', async (page) => {
    log(
      'view',
      await page.evaluate(async () => {
        const { sdk, model } = window.qa
        let checks = 0,
          parts = 0
        const a = await sdk.createAgent({
          model: model('view'),
          validateReport: async () => {
            checks++
          },
          onEvent: (e) => {
            if (e.type === 'part' && e.part.kind === 'report') parts++
          },
        })
        const reply = await a.send('show')
        const r = { rendererInstalled: false, checks, parts, toolResult: reply.steps.at(-1).result }
        await a.dispose()
        return r
      }),
    )
  })

  await suite('extensions', async (page) => {
    const result = await page.evaluate(async (code) => {
      const { sdk, model, exec, tool } = window.qa
      const a = await sdk.createAgent({ applicationId: 'loader', model: model('test') })
      await a.send('init')
      const processId = a.getState().processId
      const flag = await exec(a, 'echo ok >/tmp/stable; pidof agentc')
      const spec = (version) => ({
        id: 'editor',
        version,
        tools: [tool('sample', () => version, 'EDIT_' + version)],
        skills: [
          {
            name: 'geometry',
            description: 'LAZY_INDEX',
            body: 'LAZY_BODY',
            files: { 'refs/check.txt': 'proof' },
          },
        ],
        prompts: [{ id: 'edit', enabled: true, title: 'Editor', text: 'EDIT_PROMPT' }],
        mcp: [{ id: 'words', kind: 'quickjs', code }],
      })
      const first = await a.mount(spec('v1'))
      const m = await a.send('mounted')
      const u = await a.contextUsage()
      const binding = await a.mount({ id: 'child', version: '1', requires: { editor: 'v1' } })
      const blocked = await first.dispose().then(
        () => false,
        () => true,
      )
      await binding.dispose()
      const unchanged = a.capabilities().revision
      const conflict = await a.mount({ id: 'conflict', version: '1', tools: [tool('sample', () => 1)] }).then(
        () => false,
        () => true,
      )
      if (!conflict || !blocked || a.capabilities().revision !== unchanged)
        throw Error('package dependencies or rollback')
      const second = await a.mount(spec('v2'), { replace: true })
      if (await first.dispose()) throw Error('stale handle removed replacement')
      const v = await a.send('changed')
      const skill = await exec(a, 'cat /wb/skills-*/geometry/SKILL.md /wb/skills-*/geometry/refs/check.txt')
      await second.dispose()
      await a.send('cleared')
      const unchangedPid = flag === (await exec(a, 'test -f /tmp/stable; pidof agentc'))
      const alive = processId === a.getState().processId
      await a.dispose()
      return {
        alive,
        unchangedPid,
        body: skill.includes('LAZY_BODY') && skill.includes('proof'),
        usage: u,
        versions: [m.steps.at(-1)?.result, v.steps.at(-1)?.result],
      }
    }, code)
    log('extensions', result)
    assert(result.alive && result.unchangedPid && result.body && result.usage.skill_bytes > 0)
    assert.deepEqual(result.versions, ['"v1"', '"v2"'])
    for (const label of ['mounted', 'changed', 'cleared']) {
      const q = requests.find((x) => x.label === label).request
      const active = label !== 'cleared'
      const sys = q.messages.find((m) => m.role === 'system').content
      assert.equal(sys.includes('LAZY_INDEX'), active)
      assert.equal(sys.includes('EDIT_PROMPT'), active)
      assert(!sys.includes('LAZY_BODY'))
      assert.equal(
        q.tools.some((t) => t.function.name === 'mcp__wb__words__count'),
        active,
      )
      assert.equal(
        q.tools.some((t) => t.function.name === 'mcp__wb__sample'),
        active,
      )
    }
  })
  if (records.length < 2) throw Error('No matching suite')
} finally {
  server.closeAllConnections()
  server.close()
}
