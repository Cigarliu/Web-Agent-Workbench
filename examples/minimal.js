import { createAgent, size, endpoint } from './sdk/index.js'
const el = (id) => document.getElementById(id)
const status = (s) => {
  el('status').textContent = s
}
export const agent = await createAgent().catch((e) => {
  status(e.code === 'WORKSPACE_BUSY' ? '当前工作区已在另一页打开。关闭该页后点击重新连接。' : e.message)
  for (const field of document.querySelectorAll('input, textarea, select, button')) field.disabled = true
  const retry = document.createElement('button')
  retry.textContent = '重新连接'
  retry.type = 'button'
  retry.onclick = () => location.reload()
  el('status').after(retry)
  return null
})
if (agent) {
  let records = []
  function render() {
    const {
      model,
      busy,
      session,
      files,
      warning,
      status: state,
      moving,
      uploading,
      fetchRoutes,
      snapshotAction,
    } = agent.getState()
    const locked = busy || moving || uploading
    for (const id of ['send', 'files', 'quickjs', 'tinycc', 'fresh', 'capture', 'mapping'])
      el(id).disabled = locked
    el('unmap').disabled = locked || !fetchRoutes.includes('demo.internal')
    if (!fetchRoutes.includes('demo.internal')) el('route-result').textContent = ''
    el('forget').disabled = el('snapshots').disabled = locked || !records.length
    el('restore').disabled = locked || !records.find((r) => r.id === el('snapshots').value)?.compatible
    const migration = records.find((x) => x.id === el('snapshots').value)?.filesOnly
    if (migration) el('session-only').checked = true
    el('session-only').disabled = el('restore').disabled || !!migration
    if (snapshotAction)
      el('snapshot-status').textContent = { create: '正在保存…', restore: '正在恢复…', delete: '正在删除…' }[
        snapshotAction
      ]
    el('message').disabled = moving
    if (el('message').value !== session.draft) el('message').value = session.draft
    el('attached').replaceChildren(
      ...session.attached.map((path) => {
        const b = document.createElement('button')
        b.textContent = path + ' ×'
        b.disabled = locked
        b.onclick = () => agent.toggle(path)
        return b
      }),
    )
    el('stop').disabled = !busy
    el('feed').replaceChildren(
      ...session.messages.map((m) => {
        const node = document.createElement('pre')
        node.textContent =
          m.role === 'user'
            ? m.text
            : m.parts
                .map(
                  (p) => p.text || p.path || p.title || p.spec?.title || p.spec?.elements?.root?.props?.title,
                )
                .join('\n') ||
              m.error ||
              '正在处理…'
        return node
      }),
    )
    el('feed').scrollTop = el('feed').scrollHeight
    el('output').replaceChildren(
      ...files.map((f) => {
        const button = document.createElement('button')
        button.textContent = '下载 ' + f.name
        button.onclick = () => {
          const a = document.createElement('a')
          a.download = f.name
          a.href = URL.createObjectURL(agent.fileBlob(f.name))
          a.click()
          setTimeout(() => URL.revokeObjectURL(a.href), 10000)
        }
        return button
      }),
    )
    status(warning || [model.model || '未设置模型', state, session.title].join(' · '))
  }
  agent.subscribe(render)
  render()
  const p = agent.getState().model
  el('endpoint').value = p.endpoint
  el('model').value = p.model
  el('config').open = !p.model || p.needsKey
  function reuseKey() {
    const current = agent.modelConfig()
    let same = false
    try {
      same = endpoint(el('endpoint').value) === current.endpoint
    } catch {}
    const keep = !!current.key && same && !el('key').value
    el('reuse').hidden = !keep
    if (!keep) el('anonymous').checked = false
    el('key').placeholder = keep && !el('anonymous').checked ? '留空沿用本页密钥' : '可选'
    return keep && !el('anonymous').checked ? current.key : ''
  }
  el('endpoint').oninput = () => {
    el('key').value = ''
    reuseKey()
  }
  el('key').oninput = el('anonymous').onchange = reuseKey
  el('settings').onsubmit = async (e) => {
    e.preventDefault()
    try {
      const config = {
        ...agent.modelConfig(),
        endpoint: el('endpoint').value,
        model: el('model').value,
        key: el('key').value || reuseKey(),
      }
      const transfer = agent.historyTransfer(config)
      if (
        transfer.requiresApproval &&
        !confirm(
          '更换模型服务后，后续请求可能把本次对话内容和附件信息发送到新地址。\n' +
            (transfer.from || '旧版会话，来源未记录') +
            ' → ' +
            transfer.to +
            '\n确认继续？',
        )
      )
        return
      await agent.configure(config, { allowHistoryTransfer: transfer.requiresApproval })
      el('key').value = ''
      el('endpoint').value = agent.modelConfig().endpoint
      reuseKey()
      el('config').open = false
    } catch (e) {
      status(e.message)
    }
  }
  el('ask').onsubmit = async (e) => {
    e.preventDefault()
    try {
      const p = agent.modelConfig()
      if (!p.model || p.needsKey || agent.historyTransfer().requiresApproval) {
        el('config').open = true
        el(p.needsKey ? 'key' : 'model').focus()
        status(
          p.needsKey
            ? '刷新后请重新填写密钥，保存后即可发送。'
            : p.model
              ? '请保存设置并确认历史转移，或新建对话。'
              : '请先填写模型地址和名称。',
        )
        return
      }
      await agent.send(el('message').value)
    } catch (e) {
      status(e.message)
    }
  }
  el('fresh').onclick = () => agent.switchTo().catch((e) => status(e.message))
  el('stop').onclick = () => agent.stop()
  el('tinycc').onclick = async () => {
    try {
      const source =
        '#include <stdio.h>\nint main(void){int s=0;for(int i=1;i<=100;i++)s+=i;printf("%d\\n",s);return 0;}\n'
      const result = await agent.exec('tcc', ['-run', '-'], { input: source })
      status(result.exitCode === 0 ? 'TinyCC · ' + result.stdout.trim() : result.stderr || 'C 程序执行失败')
    } catch (e) {
      status(e.message)
    }
  }
  el('quickjs').onclick = async () => {
    try {
      const result = await agent.exec('qjs', [
        '--std',
        '-e',
        'print(Array.from({length:100},(_,i)=>i+1).reduce((a,b)=>a+b,0))',
      ])
      status(result.stdout || result.stderr)
    } catch (e) {
      status(e.message)
    }
  }
  el('message').oninput = (e) => agent.draft(e.target.value)
  el('files').onchange = async (e) => {
    const files = [...e.target.files]
    e.target.value = ''
    try {
      await agent.attach(files)
    } catch (e) {
      status(e.message)
    }
  }
  async function refresh() {
    records = await agent.listSnapshots()
    el('snapshots').replaceChildren(
      ...records.map(
        (r) =>
          new Option(
            r.name +
              ' · ' +
              new Date(r.createdAt).toLocaleString() +
              ' · ' +
              size(r.size) +
              (r.compatible ? (r.filesOnly ? ' · 仅迁移对话和文件' : '') : ' · 版本不匹配'),
            r.id,
          ),
      ),
    )
    if (!records.length) el('snapshots').add(new Option('暂无快照', ''))
    render()
  }
  el('snapshots').onchange = render
  refresh().catch((e) => {
    el('snapshot-status').textContent = e.message
  })
  for (const id of ['capture', 'restore', 'forget'])
    el(id).onclick = async () => {
      const key = el('snapshots').value
      try {
        if (id === 'capture') {
          await agent.createSnapshot(el('snapshot-name').value)
          el('snapshot-name').value = ''
        } else if (id === 'restore') {
          const sessionOnly = el('session-only').checked
          try {
            await agent.restoreSnapshot(key, { sessionOnly })
          } catch (e) {
            if (e.code !== 'CAPABILITY_DRIFT' || !confirm('能力清单已变更。使用本页的能力打开副本？')) throw e
            await agent.restoreSnapshot(key, { sessionOnly, allowCapabilityChanges: true })
          }
          el('session-only').checked = false
        } else if (confirm('确认删除所选快照？此操作无法撤销。')) await agent.deleteSnapshot(key)
        else return
        await refresh()
        el('snapshot-status').textContent = {
          capture: '已保存，当前环境继续运行。',
          restore: '已打开副本。',
          forget: '已删除。',
        }[id]
      } catch (e) {
        el('snapshot-status').textContent = e.message
      }
    }
  el('mapping').onclick = async () => {
    try {
      await agent.setFetchRoutes({
        'demo.internal': (req) =>
          Response.json({ source: '网页', path: new URL(req.url).pathname, count: 42 }),
      })
      const r = await agent.exec('wget', ['-qO-', 'http://demo.internal/records'])
      el('route-result').textContent = r.stdout || r.stderr
    } catch (e) {
      el('route-result').textContent = e.message
    }
  }
  el('unmap').onclick = () => agent.setFetchRoutes({}).catch((e) => status(e.message))
}
