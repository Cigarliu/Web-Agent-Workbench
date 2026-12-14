import { harness } from './harness.mjs'
import { liveProfile } from './live-profile.mjs'
import assert from 'node:assert/strict'
await harness(async ({ page, site }) => {
  await page.goto(site + 'minimal.html')
  const proof = await page.evaluate(async (profile) => {
    const { agent } = await import('./minimal.js')
    await agent.dispose()
    const { createAgent } = await import('./sdk/index.js')
    let writes = 0,
      checks = 0,
      auth = 0
    const database = new Map()
    const a = await createAgent({
      applicationId: 'local-receipt',
      model: { ...profile, window: 8192, output: 800 },
      tools: [
        {
          name: 'create_note',
          description: '在工作台新建一条指定标题的笔记。title 是笔记标题，原样传入。',
          effect: 'write',
          inputSchema: {
            type: 'object',
            properties: { title: { type: 'string' } },
            required: ['title'],
            additionalProperties: false,
          },
          resourceKey: (args) => args.title,
          idempotencyKey: (args) => 'request.174/' + args.title,
          authorize: () => {
            auth++
            return true
          },
          run: (args, { operationId }) => {
            writes++
            database.set(operationId, args.title)
            throw Error('lost reply')
          },
          reconcile: ({ operationId }) => {
            checks++
            return database.has(operationId)
              ? {
                  state: 'committed',
                  result: {
                    ok: true,
                    receipt: { private: 'internal-only' },
                    modelContent: { ok: true },
                  },
                }
              : { state: 'unknown' }
          },
        },
      ],
    })
    try {
      const r = await a.send(
        '请在工作台新建一条标题为「蓝杉」的笔记，只需要一条。请确认是否真的写入成功，再用一句话告诉我结果。',
      )
      return {
        writes,
        checks,
        auth,
        rows: [...database.values()],
        answer: r.text,
        summary: r.operationSummary,
        steps: r.results.map((x) => [x.name, x.state, x.code, x.modelContent?.state]),
        pending: (await a.pendingOperations()).length,
      }
    } finally {
      await a.dispose()
    }
  }, liveProfile())
  console.log(JSON.stringify(proof))
  assert.equal(proof.writes, 1)
  assert.deepEqual(proof.rows, ['蓝杉'])
  assert.equal(proof.auth, 1)
  assert.equal(proof.checks, 1)
  assert.equal(proof.pending, 0)
  assert.equal(proof.summary.committed, 1)
  assert.equal(proof.summary.status, 'succeeded')
  assert(
    proof.steps.some(
      ([name, state, , outcome]) =>
        name === 'write_status' && state === 'succeeded' && outcome === 'committed',
    ),
  )
  assert(!proof.answer.includes('internal-only'))
  console.log('PASS model recovered from a lost write response using the read-only receipt tool')
})
