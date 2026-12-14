import { createAgent, endpoint } from '../sdk/index.js'
export const $ = (id) => document.getElementById(id)
export function report(text, bad = false) {
  $('feedback').textContent = text
  $('feedback').classList.toggle('error', bad)
}
// A simple app can pass just its application ID. Stateful apps supply the
// workspace and user IDs that identify the same data in their own backend.
export async function assistant(
  scope,
  extension,
  hint,
  offlineAction = '使用页面上的本地功能。',
  errorLabels = {},
  renderAnswer,
) {
  $('assistant').innerHTML = `
  <div class="title"><h2>工作区助手</h2><button id="toggle" disabled>卸载扩展</button></div>
  <div id="catalog" aria-live="polite">打开工作区…</div><p id="hint"></p>
  <details id="settings"><summary id="summaryModel">连接模型</summary>
  <output role="status" id="modelHelp" class="error"></output><form id="model"><label>API 地址<input type="url" required id="api"></label>
  <label>模型 ID<input required id="modelId" placeholder="与服务端名称一致"></label>
  <label>密钥（仅本页）<input autocomplete="off" type="password" id="secret"></label>
  <div id="reuse" hidden><label><input type="checkbox" id="anonymous"> 清除已保存的密钥</label></div>
  <button>保存设置</button></form></details>
  <div id="history" hidden><label>切换对话<select id="conversation"></select></label></div>
  <div id="transcript" role="log"></div>
  <div id="receipts" aria-live="polite" hidden>
    <section id="pending" hidden><p id="pendingHint"></p><div id="currentReceipts"></div></section>
    <section id="elsewhere" hidden><p id="otherHint"></p><div id="otherReceipts"></div></section>
  </div>
  <form id="chat"><textarea id="question" aria-label="消息" placeholder="告诉助手你想做什么…" rows="3" required></textarea>
  <div class="row"><button id="new" type="button">新对话</button><button id="stop" type="button" hidden>停止</button>
  <button id="send" class="primary" disabled>发送</button></div></form><output id="status" role="status"></output>`
  $('hint').textContent = hint
  let a, binding
  try {
    a = await createAgent(typeof scope === 'string' ? { applicationId: scope } : scope)
    binding = await a.mount(extension)
  } catch (e) {
    if (a) await a.dispose()
    $('catalog').textContent =
      e.code === 'WORKSPACE_BUSY' ? '同一工作区在另一页使用中。关闭该页后重新连接。' : e.message
    $('catalog').setAttribute('role', 'alert')
    const retry = document.createElement('button')
    retry.textContent = '重新连接'
    retry.onclick = () => location.reload()
    $('assistant').replaceChildren($('catalog'), retry)
    throw e
  }
  function catalog() {
    const c = a.capabilities()
    $('toggle').textContent = binding ? '卸载扩展' : '加载扩展'
    $('catalog').textContent =
      (binding
        ? c.tools.length + ' 个宿主工具 · ' + c.skills.length + ' 项技能'
        : '扩展已卸载 · 仅通用能力') +
      ' · 版本 ' +
      c.revision
  }
  function reuseKey() {
    const p = a.modelConfig()
    let same = false
    try {
      same = endpoint($('api').value) === p.endpoint
    } catch {}
    const keep = !!p.key && same && !$('secret').value
    $('reuse').hidden = !keep
    if (!keep) $('anonymous').checked = false
    $('secret').placeholder = keep && !$('anonymous').checked ? '留空沿用本页密钥' : '可选'
    return keep && !$('anonymous').checked ? p.key : ''
  }
  $('api').oninput = () => {
    $('secret').value = ''
    reuseKey()
  }
  $('secret').oninput = $('anonymous').onchange = reuseKey
  function show() {
    const { session, sessions } = a.getState(),
      p = a.modelConfig()
    const others = sessions.filter((s) => s.id !== session.id)
    $('history').hidden = !others.length
    $('conversation').replaceChildren(...[session, ...others].map((s) => new Option(s.title, s.id)))
    $('api').value = p.endpoint
    $('modelId').value = p.model
    reuseKey()
    $('summaryModel').textContent = p.needsKey
      ? '请补填密钥 · ' + p.model
      : p.model
        ? '模型设置 · ' + p.model
        : '连接模型'
    $('question').value = session.draft
    showMessages(session.messages)
    catalog()
  }
  const reason = new Map(
    Object.entries({
      INVALID_ARGUMENTS: '提供的信息有误，需要更正后再试。',
      FORBIDDEN: '本次操作未获授权。',
      REPLAY_MISMATCH: '操作和上次不同，请先核对原结果。',
      PENDING_WRITE: '相关更改仍需核对，这次没有重复提交。',
      ALREADY_COMMITTED: '该请求已提交，无需再次执行。',
      IDEMPOTENCY_CONFLICT: '业务编号已使用，请核对原请求。',
      INVALID_RESULT: '工具未返回可用的结果。',
      REVOKED: '操作权限已撤销。',
      STALE_VERSION: '数据已更新，这次没有提交。请核对最新数据。',
      ...errorLabels,
    }),
  )
  function content(m) {
    if (m.role === 'user') return m.text
    const text = m.parts
      .filter((p) => p.kind === 'text')
      .map((p) => p.text)
      .join('\n')
    const stopped = m.status === 'stopped' ? '已停止' : m.status === 'interrupted' ? '本轮已中断' : m.error
    return [text, stopped].filter(Boolean).join('\n')
  }
  function shortId(id) {
    return id.slice(0, 8) + (id.includes('.') ? '.' + id.split('.').at(-1) : '')
  }
  function showMessages(messages) {
    const feed = $('transcript')
    feed.replaceChildren()
    for (const m of messages) {
      const rich = renderAnswer && m.role === 'assistant'
      const row = document.createElement(rich ? 'div' : 'p')
      row.className = m.role
      if (rich) renderAnswer(row, content(m))
      else row.textContent = content(m)
      if (row.textContent) feed.append(row)
      for (const item of m.results || []) {
        if (item.state !== 'unknown' || !item.operationId) continue
        const verdict = document.createElement('p')
        verdict.className = 'verdict'
        verdict.dataset.operation = item.operationId
        verdict.textContent = shortId(item.operationId) + ' · 实际写入结果待核对，请勿重复提交。'
        feed.append(verdict)
      }
      // Past receipts are records of individual attempts. Current unknowns have a separate live panel.
      const errors = (m.results || []).filter((x) => !x.ok && x.state !== 'unknown')
      if (!errors.length) continue
      const details = document.createElement('details')
      details.className = 'issues'
      const summary = document.createElement('summary')
      summary.textContent =
        errors.length === 1
          ? reason.get(errors[0].code) || '查看未完成的操作'
          : errors.length + ' 项操作未完成'
      details.append(summary)
      for (const item of errors) {
        const line = document.createElement('p')
        line.textContent = [reason.get(item.code), item.name, item.code].filter(Boolean).join(' · ')
        details.append(line)
      }
      feed.append(details)
    }
    feed.scrollTop = feed.scrollHeight
  }
  let live, frame
  function stream(e) {
    const feed = $('transcript')
    if (e.type === 'run-started') {
      const messages = a.getState().session.messages
      showMessages(messages.slice(0, -1))
      const row = document.createElement('p')
      row.className = 'assistant'
      row.textContent = '正在处理…'
      feed.append(row)
      feed.scrollTop = feed.scrollHeight
      live = { row, runId: e.runId }
      return
    }
    if (!live || live.runId !== e.runId) return
    if (e.type === 'settled') {
      if (frame) cancelAnimationFrame(frame)
      live = frame = null
      return
    }
    if (frame || e.type !== 'agent' || !['message_update', 'message_reset'].includes(e.event.type)) return
    if (e.event.type === 'message_update' && e.event.delta?.type !== 'text') return
    frame = requestAnimationFrame(() => {
      frame = null
      if (!live || !live.row.isConnected) return
      const m = a.getState().session.messages.at(-1)
      if (m?.runId !== live.runId) return
      const follow = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 36
      live.row.textContent = content(m) || '正在处理…'
      if (follow) feed.scrollTop = feed.scrollHeight
    })
  }
  function status(text, bad = false) {
    $('status').textContent = text
    $('status').classList.toggle('error', bad)
  }
  let pendingRead = 0,
    refreshWhenReady = false
  async function refreshPending() {
    const read = ++pendingRead
    // A stopped send can settle while the guest is still shutting down.
    // The operation store is only available from a ready host.
    refreshWhenReady = a.getState().phase !== 'ready'
    if (refreshWhenReady) return
    try {
      const workspace = { scope: 'workspace' }
      const [pending, history] = await Promise.all([
        a.pendingOperations(workspace),
        Promise.all(
          [...$('transcript').querySelectorAll('[data-operation]')].map(async (el) => [
            el,
            await a.operation(el.dataset.operation),
          ]),
        ),
      ])
      if (read !== pendingRead) return
      for (const [el, op] of history) {
        if (op?.state === 'committed') {
          el.textContent = shortId(op.operationId) + ' · 已核对回执，写入已提交。'
          el.classList.add('confirmed')
        } else if (op?.state === 'not_committed') {
          el.textContent = shortId(op.operationId) + ' · 已核对回执，这项更改未提交。'
        }
      }
      const current = a.getState().session.id
      $('receipts').hidden = pending.length === 0
      $('pending').hidden = !pending.some((op) => op.sessionId === current)
      $('elsewhere').hidden = !pending.some((op) => op.sessionId !== current)
      $('pendingHint').textContent = binding
        ? '本次对话有写入尚未确认。核对只查询回执，不会重发。'
        : '有写入尚未确认。请重新加载扩展后核对回执。'
      $('otherHint').textContent = binding
        ? '工作区的其他对话有待核对的写入。'
        : '请加载扩展以核对其他对话的写入。'
      $('currentReceipts').replaceChildren()
      $('otherReceipts').replaceChildren()
      for (const op of pending) {
        const row = document.createElement('p')
        const ref = document.createElement('small')
        ref.textContent =
          (op.sessionId === current ? '当前对话' : '其他对话') +
          ' · ' +
          op.name +
          ' · ' +
          shortId(op.operationId)
        const button = document.createElement('button')
        button.textContent = '核对回执'
        button.onclick = async () => {
          button.disabled = true
          status('正在核对…')
          try {
            const checked = await a.reconcileOperation(op.operationId, workspace)
            if (checked.state === 'committed') status('已核对，业务已提交。')
            else if (checked.state === 'not_committed') status('已核对，业务未提交。')
            else status('仍无法确认，请检查工作区后再核对。', true)
          } catch (e) {
            status(e.message, true)
          } finally {
            await refreshPending()
          }
        }
        row.append(ref, document.createElement('br'), button)
        $(op.sessionId === current ? 'currentReceipts' : 'otherReceipts').append(row)
      }
      buttons()
    } catch (e) {
      if (read === pendingRead) status('无法读取待核对的写入。' + e.message, true)
    }
  }
  function bind(id, fn, event = 'click') {
    $(id).addEventListener(event, async (e) => {
      e.preventDefault()
      status('')
      try {
        await fn()
      } catch (err) {
        status(err.message, true)
      }
    })
  }
  bind('toggle', async () => {
    if (binding) {
      await binding.dispose()
      binding = null
    } else binding = await a.mount(extension)
    catalog()
    await refreshPending()
  })
  bind(
    'model',
    async () => {
      const profile = {
        ...a.modelConfig(),
        model: $('modelId').value.trim(),
        endpoint: $('api').value.trim(),
        key: $('secret').value || reuseKey(),
      }
      const transfer = a.historyTransfer(profile)
      if (
        transfer.requiresApproval &&
        !confirm(
          '更换模型服务后，后续请求可能把本次对话的内容和文件信息发送到新地址。\n\n原地址 ' +
            (transfer.from || '旧版会话，来源未记录') +
            '\n新地址 ' +
            transfer.to +
            '\n\n确定继续？取消后可先新建对话。',
        )
      )
        return
      await a.configure(profile, { allowHistoryTransfer: transfer.requiresApproval })
      $('secret').value = ''
      $('modelHelp').textContent = ''
      $('settings').open = false
      show()
      await refreshPending()
      status('设置已保存，发送消息时连接模型。')
    },
    'submit',
  )
  async function switchSession(id) {
    try {
      await a.switchTo(id)
    } finally {
      show()
      await refreshPending()
    }
  }
  bind('new', () => switchSession())
  bind('conversation', () => switchSession($('conversation').value), 'change')
  bind('stop', () => a.stop())
  $('question').oninput = (e) => a.draft(e.target.value)
  bind(
    'chat',
    async () => {
      const p = a.modelConfig()
      if (!p.model || p.needsKey || a.historyTransfer().requiresApproval) {
        $('settings').open = true
        $('modelHelp').textContent = p.needsKey
          ? '刷新后请重新填写密钥，保存后即可发送。'
          : p.model
            ? '请保存设置并确认历史转移，或新建对话。'
            : '请填写模型地址和名称。无需模型也能' + offlineAction
        const input = p.needsKey ? $('secret') : $('modelId')
        input.focus({ preventScroll: true })
        $('settings').scrollIntoView({ block: 'center' })
        return
      }
      const q = $('question').value
      if (!q.trim()) return
      status('正在处理…')
      $('stop').hidden = false
      try {
        const pending = a.send(q)
        $('question').value = ''
        const result = await pending
        const summary = result.operationSummary
        const errors = summary.failed + summary.notCommitted
        status(
          summary.status === 'pending'
            ? '有写入待核对，请勿重发。'
            : errors
              ? '本轮有 ' + errors + ' 项操作未完成。请核对工作区。'
              : '',
          !!errors || !!summary.pending,
        )
        await a.commit()
      } finally {
        $('stop').hidden = true
        show()
        await refreshPending()
      }
    },
    'submit',
  )
  const buttons = () => {
    const busy = a.getState().phase !== 'ready'
    for (const id of ['toggle', 'send', 'new', 'conversation']) $(id).disabled = busy
    for (const button of $('receipts').querySelectorAll('button')) button.disabled = busy || !binding
    $('model').querySelector('button').disabled = busy
    if (!busy && refreshWhenReady) void refreshPending()
  }
  a.subscribe(buttons)
  a.onEvent((event) => {
    stream(event)
    if (event.type === 'tool-result' && event.result.state === 'unknown')
      status('有写入尚未确认，请在本轮结束后核对回执。', true)
  })
  buttons()
  show()
  await refreshPending()
  return a
}
