// Real SDK + guest + UI, deterministic model. Exercise an open, non-modal approval.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { harness } from './harness.mjs'
let seq = 0
const server = createServer(async (req, res) => {
  let raw = ''
  req.setEncoding('utf8')
  for await (const part of req) raw += part
  const { messages } = JSON.parse(raw)
  const event = (delta, finish_reason = null) =>
    res.write(
      'data: ' +
        JSON.stringify({ id: 'case', model: 'local', choices: [{ index: 0, delta, finish_reason }] }) +
        '\n\n',
    )
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  event({ role: 'assistant' })
  if (messages.at(-1).role === 'user') {
    const version = Number(messages.at(-1).content.split('v').at(-1))
    event({
      tool_calls: [
        {
          id: 'call' + ++seq,
          index: 0,
          type: 'function',
          function: { name: 'mcp__wb__prepare_drink', arguments: JSON.stringify({ version, order: 1 }) },
        },
      ],
    })
    event({}, 'tool_calls')
  } else {
    event({ content: '**进度**\n\n|杯数|结果|\n|---|---|\n|1|已检查|' })
    event({}, 'stop')
  }
  res.end('data: [DONE]\n\n')
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  await harness(async ({ page: p, site }) => {
    const $ = (s) => p.locator('#' + s)
    const done = async () => {
      await $('stop').waitFor({ state: 'hidden' })
      await p.waitForFunction(() => !document.getElementById('send').disabled)
      assert(await $('approval').isHidden())
    }
    const ready = async (v) =>
      p.waitForFunction((version) => +document.getElementById('root').dataset.ready === version, v)
    await p.goto(site + 'lab/play/hub.html?app=cafe&book=approval')
    await $('suggest').waitFor()
    await $('summaryModel').click()
    await $('api').fill('http://127.0.0.1:' + server.address().port + '/v1')
    await $('modelId').fill('fixture')
    await $('model').locator('button').click()
    await $('status').filter({ hasText: '已保存' }).waitFor()
    const ask = async (version) => {
      await $('question').fill('做一杯拿铁 v' + version)
      await $('send').click()
      await $('approval').waitFor({ timeout: 30000 })
      assert.match(await $('approval').innerText(), /1 号.*云朵拿铁/)
    }
    await ask(1)
    await p.locator('[data-ingredient=matcha]').click()
    await ready(2)
    await $('allow').click()
    await done()
    assert.match(await $('cup').getAttribute('aria-label'), /抹茶/)
    assert((await $('transcript').locator('table').count()) > 0)
    await $('undo').click()
    await ready(3)
    await ask(3)
    await $('deny').click()
    await done()
    await ask(3)
    await $('stop').click()
    await done()
    assert.equal(await $('cup').getAttribute('aria-label'), '空杯')
    await ask(3)
    await $('allow').click()
    await done()
    await ready(4)
    assert.match(await $('cup').getAttribute('aria-label'), /奶泡/)
    await $('pour').click()
    await ready(5)
    assert.match(await $('score').innerText(), /1 杯/)
    console.log('PASS approval conflict, denial, cancellation and later valid manual handoff')
  })
} finally {
  server.close()
}
