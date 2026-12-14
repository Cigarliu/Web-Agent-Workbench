import { harness } from './harness.mjs'
import http from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
const calls = [],
  failure = [],
  sample = 'demo-model'
let action = 0,
  requests = 0,
  compressed = 0,
  vision = false,
  cancelled = false
const series = [
  ['一', 86],
  ['二', 95],
  ['三', 120],
  ['四', 110],
  ['五', 150],
  ['六', 168],
  ['日', 135],
].map(([day, n]) => ({ day, n }))
const encoding = {
  x: { field: 'day', type: 'ordinal', sort: null, title: '星期' },
  y: { field: 'n', type: 'quantitative', title: '访问次数' },
}
const report = {
  title: '本周访问趋势',
  source: '示例数据 · 7 天',
  blocks: [
    { type: 'metric', label: '总访问量', value: '864 次' },
    { type: 'metric', label: '单日峰值', value: 168, note: '星期六' },
    {
      type: 'chart',
      spec: {
        data: { values: series, format: 'json' },
        encoding,
        layer: [
          { mark: { type: 'area', opacity: 0.12, color: '#3268e8' } },
          { mark: { type: 'line', point: true, color: '#3268e8' } },
        ],
      },
    },
    { type: 'text', body: '**周六**访问量最高，周日有所回落。' },
  ],
}
function emit(res, delta, finish = null, usage) {
  const data = {
    id: 'test',
    object: 'chat.completion.chunk',
    model: sample,
    choices: [{ index: 0, delta, finish_reason: finish }],
    usage,
  }
  res.write('data: ' + JSON.stringify(data) + '\n\n')
}
const server = http.createServer(async (req, res) => {
  try {
    if (req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify({ data: [{ id: sample, max_model_len: 524288 }] }))
    }
    if (req.url !== '/v1/chat/completions') {
      res.writeHead(404)
      return res.end()
    }
    let body = ''
    req.setEncoding('utf8')
    for await (const c of req) body += c
    const r = JSON.parse(body)
    calls.push(r)
    const key = r.messages.findLast((m) => m.role === 'user')?.content
    const summaries = r.messages.some(
      (m) => m.role === 'system' && m.content.includes('compacting a coding-agent'),
    )
    if (!summaries && key === 'ERROR') {
      res.writeHead(401)
      res.end('unauthorized')
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    emit(res, { role: 'assistant' })
    const tool = (name, args) => {
      emit(res, {
        tool_calls: [
          {
            id: 'tool' + requests++,
            index: 0,
            type: 'function',
            function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args, null, 2) },
          },
        ],
      })
      emit(res, {}, 'tool_calls')
    }
    const answer = (text, n = 2300) => {
      emit(res, { content: text })
      emit(res, {}, 'stop', { prompt_tokens: n, completion_tokens: 30, total_tokens: n + 30 })
    }
    if (summaries) {
      compressed++
      answer('## Goal\n记住青松\n## Critical Context\n本周数据')
    } else if (typeof key !== 'string') {
      vision = key?.[1]?.image_url?.url?.startsWith('data:image/png;base64,')
      answer('已收到图像。')
    } else if (key === 'STOP') {
      res.on('close', () => {
        cancelled = true
      })
      emit(res, { content: '中断前片段' })
      return
    } else if (key === '图表') {
      if (!action++) {
        emit(res, { reasoning_content: '汇总示例数据。' })
        tool('mcp__wb__present', report)
      } else {
        const msg = r.messages.at(-1)
        if (!msg.content.includes('displayed')) failure.push(msg.content)
        answer('一周共 **864** 次访问。下面是重点日期。\n\n|日期|访问|\n|---|---:|\n|周六|168|\n|周日|135|')
      }
    } else if (key === '纠正图表') {
      const last = r.messages.at(-1)
      if (last.role === 'user')
        tool('mcp__wb__present', {
          title: '错误的报告',
          blocks: [{ type: 'chart', spec: { data: { url: 'https://invalid.example/test' }, mark: 'bar' } }],
        })
      else if (last.content.includes('displayed')) answer('已按内联数据绘制。')
      else if (last.role === 'tool' && last.content.includes('data.values'))
        tool('mcp__wb__present', {
          title: '纠正后的报告',
          blocks: [{ type: 'chart', spec: { data: { values: series }, mark: 'bar', encoding } }],
        })
      else answer('未恢复')
    } else if (key === '参数截断') {
      if (r.messages.at(-1).role === 'user') tool('mcp__wb__quickjs', '{\n  "lines": [')
      else if (r.messages.at(-1).content.includes('valid JSON object')) answer('已记录参数错误。')
      else answer('缺少回执。')
    } else if (key === '错误回执') {
      if (r.messages.at(-1).role === 'user')
        tool('mcp__wb__quickjs', { lines: ["throw Error('invalid input')"] })
      else answer('已完成。')
    } else if (key === '文件') {
      const count = r.messages
        .slice(r.messages.findLastIndex((m) => m.role === 'user'))
        .filter((m) => m.role === 'tool').length
      if (count === 0)
        tool('write', {
          path: '报告.html',
          content: '<h2>完成</h2><img src="https://invalid.example/logo"><script>parent.intrusion=1</script>',
        })
      else if (count === 1) tool('mcp__wb__preview_file', { path: '/workspace/报告.html' })
      else answer('已生成报告。')
    } else if (key === 'C 命令') {
      const last = r.messages.at(-1)
      if (last.role === 'user')
        tool('write', {
          path: 'triple.c',
          content:
            '#include <stdio.h>\n#include <stdlib.h>\nint main(int n,char **v){if(n!=2)return 1;printf("%d\\n",3*atoi(v[1]));return 0;}\n',
        })
      else if (last.content.includes('1221')) answer('已核对 1221')
      else if (
        r.messages.slice(r.messages.findLastIndex((m) => m.role === 'user')).filter((m) => m.role === 'tool')
          .length === 1
      )
        tool('bash', { command: 'tcc -o triple triple.c && ./triple 407' })
      else answer('命令运行失败')
    } else if (key === '检查长流程') {
      const count = r.messages
        .slice(r.messages.findLastIndex((m) => m.role === 'user'))
        .filter((m) => m.role === 'tool').length
      if (count < 24) tool('bash', { command: 'echo ' + count })
      else answer('执行完毕。')
    } else if (key.startsWith('长文本')) answer('青松', 11000)
    else answer('后续回答正常。')
    res.end('data: [DONE]\n\n')
  } catch (e) {
    failure.push(e.message)
    res.end()
  }
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
try {
  await harness(async ({ page, btn, shot, start, configure, send, settled }) => {
    const url = 'http://127.0.0.1:' + server.address().port + '/v1'
    await start()
    await configure(url, sample)
    await page.getByRole('button', { name: sample, exact: true }).click()
    const d = page.getByRole('dialog')
    await d.getByLabel('思考强度').selectOption('high')
    await d.getByText('更多选项').click()
    await d.getByLabel('近期保留量').fill('120')
    await d.getByLabel('附加 JSON 参数', { exact: false }).fill('{"temperature":0.33}')
    await d.getByRole('checkbox').first().check()
    await btn('保存设置').click()
    await d.waitFor({ state: 'hidden' })
    try {
      await send('图表')
      await settled(50000)
      assert.deepEqual(failure, [])
      assert(
        calls[0].tools.some(
          (t) => t.function.name === 'mcp__wb__present' && t.function.parameters.properties.blocks,
        ),
      )
      assert.equal(calls[0].max_completion_tokens, 2048)
      assert.equal(calls[0].temperature, 0.33)
      assert.equal(calls[0].model, sample)
      assert.equal(calls[0].reasoning_effort, 'high')
      await page.locator('.plot img').waitFor()
      await page.locator('td').last().waitFor()
      await page.locator('.trace summary').first().click()
      await shot('chart')
      console.log('PASS real MCP, json-render, layered Vega-Lite, Markdown, model options')
      await page.reload()
      await page.locator('.plot img').waitFor()
      await send('继续')
      await settled()
      assert(calls.at(-1).messages.some((m) => m.role === 'tool' && m.content.includes('displayed')))
      console.log('PASS reloaded tool history')
      await send('文件')
      await settled()
      await page.locator('.filePart iframe').waitFor()
      assert.equal(await page.evaluate(() => window.intrusion), undefined)
      assert.equal(await page.frameLocator('iframe').locator('h2').innerText(), '完成')
      await page.locator('.filePart .labelFile').click()
      await shot('preview')
      await btn('关闭工作区').click()
      console.log('PASS AgentC write, static HTML preview')
      await send('C 命令')
      await settled(35000)
      assert(calls.at(-1).messages.some((m) => m.role === 'system' && m.content.includes('TinyCC')))
      assert.match(calls.at(-1).messages.at(-1).content, /1221/)
      assert.match(await page.locator('.answer').last().innerText(), /已核对 1221/)
      console.log('PASS AgentC write and bash compile and execute in offline Alpine')
      await send('检查长流程')
      await settled(60000)
      const events = page.locator('.answer').last()
      assert.equal(await events.locator('.steps details').count(), 24)
      assert.equal(await events.locator('.bad').count(), 0)
      console.log('PASS 24 consecutive shell tools in one turn')
      await send('STOP')
      await page.getByText('中断前片段').waitFor()
      await btn('停止').click()
      await page.getByText(/已停止。/).waitFor()
      await send('中断后')
      await settled()
      assert(!calls.at(-1).messages.some((m) => m.content === 'STOP'))
      assert(cancelled)
      console.log('PASS stream cancel, recovery, no interrupted prompt replay')
      await send('长文本' + '示例'.repeat(1800))
      await settled()
      await send('请继续')
      await settled()
      console.log(
        'compact calls',
        compressed,
        'latest context',
        await page.locator('.ring').getAttribute('title'),
      )
      assert(compressed >= 1)
      assert(calls.at(-1).messages.some((m) => String(m.content).includes('青松')))
      console.log('PASS native automatic compaction with synthetic usage')
      await send('第二段' + '练习'.repeat(480))
      await settled()
      await send('再聊一句')
      await settled()
      const before = compressed
      await page.locator('.ring').click()
      await btn('现在压缩').click()
      await settled(35000)
      assert(compressed > before)
      assert.match(await page.locator('.answer').last().innerText(), /已压缩上下文/)
      await page.reload()
      await page.locator('.ring').waitFor()
      await send('压缩后继续')
      await settled()
      assert(calls.at(-1).messages.some((m) => String(m.content).includes('青松')))
      console.log('PASS manual compaction, reload and resume')
      await send('纠正图表')
      await settled()
      const correction = page.locator('.answer').last()
      await correction.locator('.plot img').waitFor()
      assert.equal(await correction.locator('.report').count(), 1)
      assert.match(await correction.innerText(), /纠正后的报告/)
      assert.equal(await correction.locator('.steps details').count(), 2)
      console.log('PASS rejected remote chart, corrected model call, single visible result')
      await page.locator('input[type=file]').setInputFiles({
        name: 'tiny.png',
        mimeType: 'image/png',
        buffer: Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l5sAAAAASUVORK5CYII=',
          'base64',
        ),
      })
      await page.locator('.chips').waitFor()
      await send('看图')
      await settled()
      assert(vision)
      console.log('PASS vision payload')
      await send('参数截断')
      await settled()
      assert.match(await page.locator('.answer').last().innerText(), /已记录参数错误/)
      console.log('PASS multiline and malformed arguments keep RPC and MCP connected')
      await send('错误回执')
      await settled()
      const failed = page.locator('.answer').last()
      await failed.getByText('最后一次工具调用失败').waitFor()
      assert.equal(await failed.locator('.filePart').count(), 0)
      await failed.getByText('查看工作区文件').click()
      await page.locator('.filesPane').waitFor()
      await btn('关闭工作区').click()
      console.log('PASS visible tool failure even if the model claims success')
      await send('ERROR')
      await page.getByText(/密钥无效/).waitFor()
      await send('恢复')
      await page
        .locator('.answer')
        .last()
        .getByText(/后续回答正常/)
        .waitFor()
      assert(!calls.at(-1).messages.some((m) => m.content === 'ERROR'))
      console.log('PASS 401 recovery')
      await page.setViewportSize({ width: 390, height: 840 })
      await page.waitForTimeout(450)
      assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth))
      await shot('mobile-chat')
      assert.deepEqual(failure, [])
    } catch (e) {
      console.log(
        'error state',
        (
          await page
            .locator('.answer')
            .last()
            .textContent()
            .catch(() => '')
        )?.slice(-600),
        failure,
      )
      await shot('failure')
      throw e
    }
  })
} finally {
  server.closeAllConnections()
  server.close()
}
