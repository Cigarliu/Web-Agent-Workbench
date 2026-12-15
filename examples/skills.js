import { renderAnswer } from './lab/play/rich.js'
import { createAgent } from './sdk/index.js'
const el = (id) => document.getElementById(id)
const status = (s) => {
  el('status').textContent = s
}
const entries = [
  {
    id: 'stock',
    title: '可售库存',
    tool: 'west_stock',
    count: 162,
    description: '仓库现货、实时可售库存和入库后的库存复查。',
  },
  {
    id: 'booking',
    title: '门店预约',
    tool: 'store_bookings',
    count: 56,
    description: '核查线下门店商品的预订件数。',
  },
  { id: 'dispatch', title: '配送在途', tool: 'in_transit', count: 24, description: '查询在途货物的件数。' },
]
const extensions = entries.map((item) => ({
  id: item.id,
  version: '1',
  skills: [
    {
      name: item.id,
      description: item.description,
      body: '按本次查询回执回答件数。不同渠道的数据不可混用。',
      tools: [item.tool],
    },
  ],
  tools: [
    {
      name: item.tool,
      description: '演示门店青梅的' + item.title + '件数。',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: () => ({ source: item.title, items: item.count, demo: true }),
    },
  ],
}))
const active = new Set()
function tiles() {
  el('tiles').replaceChildren(
    ...entries.map((item) => {
      const tile = document.createElement('div')
      const loaded = active.has(item.id)
      tile.className = 'tile' + (loaded ? ' loaded' : '')
      tile.textContent = item.title
      const number = document.createElement('b')
      number.textContent = item.count + ' 件'
      const label = document.createElement('span')
      label.textContent = loaded ? '已读取技能' : '未读取'
      tile.append(number, label)
      return tile
    }),
  )
}
function clear() {
  active.clear()
  tiles()
  el('events').replaceChildren()
}
function line(text) {
  const li = document.createElement('li')
  li.textContent = text
  el('events').append(li)
  el('events').scrollTop = el('events').scrollHeight
}
function renderFeed(a) {
  el('feed').replaceChildren(
    ...a.getState().session.messages.map((m) => {
      const p = document.createElement('article')
      p.className = m.role
      if (m.role === 'user') p.textContent = m.text
      else {
        const text = m.parts
          .map((part) => part.text || part.title || part.path)
          .filter(Boolean)
          .join('\n')
        if (text) renderAnswer(p, text)
        else p.textContent = m.error || '本轮无文字'
      }
      return p
    }),
  )
  el('feed').scrollTop = el('feed').scrollHeight
}
function onEvent(e) {
  if (e.type === 'run-started') clear()
  if (e.type === 'skill-loaded') {
    active.add(e.skill)
    tiles()
    line('读取 ' + e.skill + ' · ' + e.tools.join('、'))
  }
  if (e.type === 'tool-visibility')
    line('请求可见 ' + e.visible + ' / ' + e.total + ' 个工具 · ' + e.schemaBytes.toLocaleString() + ' B')
  if (e.type === 'tool-result') line(e.result.name + (e.result.ok ? ' · 有回执' : ' · 调用失败'))
}
tiles()
const agent = await createAgent({ applicationId: 'skill-lab', extensions, onEvent }).catch((e) => {
  status(e.message)
  return null
})
if (agent) {
  const profile = agent.modelConfig()
  el('address').value = profile.endpoint
  el('model').value = profile.model
  let configured = !!profile.model && !profile.needsKey
  el('settings').open = !configured
  renderFeed(agent)
  function lock(busy, stoppable = false) {
    for (const selector of [
      '#config button',
      '#config input',
      '#ask button',
      '#change',
      '#reset',
      '#examples button',
    ])
      for (const item of document.querySelectorAll(selector)) item.disabled = busy
    el('stop').disabled = !stoppable
  }
  lock(false)
  status(configured ? '已就绪 · ' + profile.model : '请先填写模型连接信息。')
  el('address').oninput = () => {
    el('key').value = ''
  }
  el('config').onsubmit = async (event) => {
    event.preventDefault()
    lock(true)
    try {
      const model = {
        ...agent.modelConfig(),
        endpoint: el('address').value.trim(),
        model: el('model').value.trim(),
        key: el('key').value,
      }
      const approval = agent.historyTransfer(model).requiresApproval
      if (approval && !confirm('新地址将收到当前对话记录。确认切换模型服务？')) return
      await agent.configure(model, { allowHistoryTransfer: approval })
      configured = true
      el('settings').open = false
      status('已配置 · ' + model.model)
    } catch (e) {
      status(e.message)
    } finally {
      lock(false)
    }
  }
  el('examples').onclick = (e) => {
    if (e.target.tagName !== 'BUTTON') return
    const input = el('question')
    if (
      input.value.trim() &&
      input.value !== e.target.textContent &&
      !confirm('用示例替换当前未发送的文字？')
    )
      return
    input.value = e.target.textContent
    input.focus()
  }
  el('change').onclick = () => {
    entries[0].count += 10
    tiles()
    status('仓库已更新。试试问“现在有多少可售库存？”')
  }
  el('question').onkeydown = (e) => {
    if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      !e.isComposing &&
      e.keyCode !== 229 &&
      !el('ask').querySelector('[type=submit]').disabled
    ) {
      e.preventDefault()
      el('ask').requestSubmit()
    }
  }
  el('ask').onsubmit = async (event) => {
    event.preventDefault()
    const text = el('question').value.trim()
    if (!text) return
    if (!configured) {
      el('settings').open = true
      status('请先填写模型连接信息。')
      el('model').focus()
      return
    }
    el('question').value = ''
    const pending = document.createElement('article')
    pending.className = 'user'
    pending.textContent = text
    el('feed').append(pending)
    el('feed').scrollTop = el('feed').scrollHeight
    lock(true, true)
    status('正在处理…')
    try {
      await agent.send(text)
      status('本轮完成')
    } catch (e) {
      status(e.name === 'AbortError' ? '已停止' : e.message)
      if (!el('question').value) el('question').value = text
    } finally {
      lock(false)
      renderFeed(agent)
    }
  }
  el('reset').onclick = async () => {
    lock(true)
    try {
      await agent.switchTo()
      clear()
      renderFeed(agent)
      status('已打开独立对话，沿用当前演示数据。')
    } catch (e) {
      status(e.message)
    } finally {
      lock(false)
    }
  }
  el('stop').onclick = () => agent.stop().catch((e) => status(e.message))
}
