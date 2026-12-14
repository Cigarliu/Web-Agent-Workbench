import React, { useState } from 'react'
import { ChevronUp, ChevronDown, X, Plus, Download, Plug, Globe2, TextQuote } from 'lucide-react'
import { Dialog, Button } from './common.jsx'
import { defaultModules } from '../sdk/index.js'
import sample from '../examples/example-mcp.js?raw'
import { download } from './download.js'
import './capabilities.css'
const blank = { id: '', kind: 'http', url: '', code: '', key: '', direct: false }
export function Capabilities({ wb, close }) {
  const a = wb.api
  const [tab, page] = useState('mcp'),
    [pending, set] = useState(false),
    [err, warn] = useState(''),
    [msg, tell] = useState('')
  const [modules, apply] = useState(a.getModules()),
    [open, expand] = useState(null)
  const [net, network] = useState(a.getNetwork()),
    [routes, setRoutes] = useState(() =>
      Object.entries(a.getRouteTargets())
        .map(([key, value]) => key + ' ' + value)
        .join('\n'),
    ),
    [targets, target] = useState(a.getNetwork().targets?.join('\n') || '')
  const [form, edit] = useState(null),
    [found, review] = useState(null),
    [permission, permit] = useState(false)
  const services = a.getServers()
  const task = async (fn, message) => {
    if (pending) return
    set(true)
    warn('')
    tell('')
    try {
      const result = await fn()
      tell(typeof message === 'function' ? message(result) : message)
    } catch (e) {
      warn(e.message)
    } finally {
      set(false)
    }
  }
  function navigate(id) {
    page(id)
    warn('')
    tell('')
  }
  function update(data) {
    edit(data)
    review(null)
    permit(false)
    warn('')
    tell('')
  }
  function move(i, j) {
    const next = modules.slice()
    next.splice(j, 0, ...next.splice(i, 1))
    apply(next)
  }
  function patch(i, change) {
    apply(modules.map((m, k) => (i === k ? { ...m, ...change } : m)))
  }
  function remove(i) {
    apply(modules.filter((_, k) => i !== k))
  }
  const saveNet = async () => {
    const table = Object.create(null)
    for (const row of routes
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)) {
      const [name, url, ...extra] = row.split(/\s+/)
      if (!url || extra.length || Object.hasOwn(table, name))
        throw Error('每行填写一个不同的域名和网址，用空格分开。')
      table[name] = url
    }
    await a.setNetwork({ ...net, targets: targets.split(/\s+/).filter(Boolean) }, table)
    network(a.getNetwork())
  }
  const preview = () => {
    try {
      return a.previewPrompt(modules)
    } catch (e) {
      return e.message
    }
  }
  const names = { mcp: '工具服务', prompt: '系统提示词', net: 'Linux 网络' }
  const liveNet = a.getNetwork()
  return (
    <Dialog
      title="能力管理"
      wide
      close={() => {
        if (!pending) close()
      }}
    >
      <section className="cap">
        <nav aria-label="能力管理分类">
          {Object.entries(names).map(([id, t], i) => {
            const Icon = [Plug, TextQuote, Globe2][i]
            return (
              <button key={id} disabled={pending} aria-pressed={tab === id} onClick={() => navigate(id)}>
                <Icon size={16} />
                {t}
              </button>
            )
          })}
        </nav>
        <div className="fields" key={tab}>
          <fieldset disabled={pending}>
            {tab === 'mcp' && (
              <>
                {!form ? (
                  <>
                    <p className="muted">
                      Agent 可以自主调用已启用的 MCP 工具。服务配置保存在此浏览器，对所有对话生效。
                    </p>
                    {services.map((s) => (
                      <section className="entry" key={s.id}>
                        <div className="caprow">
                          <b>{s.id}</b>
                          <small>{s.kind === 'quickjs' ? 'Alpine · stdio' : 'Streamable HTTP'}</small>
                          <span className={'capstate ' + (s.enabled && !s.locked ? 'on' : '')}>
                            {!s.enabled ? '已停用' : s.locked ? '需要密钥' : '已启用'}
                          </span>
                        </div>
                        {s.url && <small>{s.url}</small>}
                        <div className="caprow">
                          {s.tools.map((name) => (
                            <code key={name}>{name}</code>
                          ))}
                        </div>
                        <div className="caprow">
                          {(!s.locked || s.enabled) && (
                            <button
                              className="secondary"
                              onClick={() =>
                                task(
                                  () => a.setMCPEnabled(s.id, !s.enabled),
                                  s.enabled ? '已停用。' : '已启用。',
                                )
                              }
                            >
                              {s.enabled ? '停用' : '启用'}
                            </button>
                          )}
                          <button
                            className="secondary"
                            onClick={() => update({ ...blank, ...s, replace: true })}
                          >
                            {s.locked ? '重新授权' : '更新服务'}
                          </button>
                          <button
                            className="dangerText"
                            onClick={() => {
                              if (window.confirm('移除服务 ' + s.id + ' 和已保存的配置？'))
                                task(() => a.removeMCP(s.id), '已移除。')
                            }}
                          >
                            移除
                          </button>
                        </div>
                      </section>
                    ))}
                    {!services.length && (
                      <section className="entry">
                        <b>内置工具</b>
                        <p className="muted">
                          文件、Shell、QuickJS、图表和预览已可用。按需连接外部工具或导入 QuickJS 服务。
                        </p>
                      </section>
                    )}
                    <div className="caprow">
                      <button className="secondary" onClick={() => update({ ...blank })}>
                        <Plus size={16} /> 添加 MCP 服务
                      </button>
                      <button
                        onClick={() => update({ ...blank, id: 'words', kind: 'quickjs', code: sample })}
                      >
                        试用字符统计示例
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="pair">
                      <label>
                        服务 ID
                        <input
                          value={form.id}
                          disabled={form.replace}
                          onChange={(e) => update({ ...form, id: e.target.value })}
                          placeholder="例如 reports"
                        />
                      </label>
                      <label>
                        连接方式
                        <select
                          value={form.kind}
                          onChange={(e) => update({ ...form, kind: e.target.value, key: '' })}
                        >
                          <option value="http">Streamable HTTP</option>
                          <option value="quickjs">Alpine QuickJS · stdio</option>
                        </select>
                      </label>
                    </div>
                    {form.kind === 'http' ? (
                      <>
                        <label>
                          服务地址
                          <input
                            type="url"
                            autoComplete="off"
                            placeholder="https://example.org/mcp"
                            value={form.url}
                            onChange={(e) => update({ ...form, url: e.target.value, key: '' })}
                          />
                        </label>
                        <label>
                          Bearer 令牌 <small>按服务要求填写，仅在本页保留</small>
                          <input
                            type="password"
                            autoComplete="off"
                            value={form.key}
                            onChange={(e) => update({ ...form, key: e.target.value })}
                          />
                        </label>
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={form.direct}
                            onChange={(e) => update({ ...form, direct: e.target.checked })}
                          />
                          始终浏览器直连，服务需允许跨域
                        </label>
                        <small>连接独立于 Linux 网络。调用时，工具参数会发送给此服务。只连接可信地址。</small>
                      </>
                    ) : (
                      <>
                        <label>
                          导入单文件 QuickJS 服务
                          <input
                            type="file"
                            accept=".js"
                            onChange={async (e) => {
                              const f = e.target.files[0]
                              if (f) update({ ...form, code: await f.text() })
                            }}
                          />
                        </label>
                        <label>
                          服务源码
                          <textarea
                            spellCheck="false"
                            rows="7"
                            value={form.code}
                            onChange={(e) => update({ ...form, code: e.target.value })}
                          />
                        </label>
                        <small>
                          发现工具时即会在当前 Alpine
                          运行程序，能读取附件、改写工作区并使用当前网络。源码将保存在浏览器，请勿写入密钥。
                        </small>
                      </>
                    )}
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={permission}
                        onChange={(e) => permit(e.target.checked)}
                      />
                      我信任此服务，允许连接并发现工具
                    </label>
                    {found && (
                      <section className="entry">
                        {found.map((t) => (
                          <details key={t.name}>
                            <summary>{t.name}</summary>
                            <p>{t.description}</p>
                            <pre>{JSON.stringify(t.inputSchema, null, 2)}</pre>
                          </details>
                        ))}
                      </section>
                    )}
                    <div className="caprow">
                      <button className="secondary" onClick={() => update(null)}>
                        返回列表
                      </button>
                      {found ? (
                        <button
                          className="primary"
                          disabled={!permission}
                          onClick={() =>
                            task(async () => {
                              await a.installMCP(form, found)
                              update(null)
                            }, '已添加服务，下一条消息即可使用。')
                          }
                        >
                          确认并启用
                        </button>
                      ) : (
                        <button
                          className="primary"
                          disabled={!permission}
                          onClick={() =>
                            task(
                              async () => {
                                const tools = await a.inspectMCP(form)
                                review(tools)
                                return tools
                              },
                              (r) => '发现 ' + r.length + ' 个工具，请检查后启用。',
                            )
                          }
                        >
                          发现工具
                        </button>
                      )}
                    </div>
                  </>
                )}
              </>
            )}
            {tab === 'prompt' && (
              <>
                <p className="muted">
                  按顺序组合启用的模块，最后附加模型设置中的个人指令。改动从下一轮开始生效，历史上下文会保留。
                </p>
                {modules.map((m, i) => (
                  <section className="entry" key={m.id}>
                    <div className="caprow">
                      <input
                        aria-label={'启用 ' + m.title}
                        type="checkbox"
                        checked={m.enabled}
                        onChange={(e) => patch(i, { enabled: e.target.checked })}
                      />
                      <button className="selectModule" onClick={() => expand(open === m.id ? null : m.id)}>
                        {m.title || '未命名'}
                      </button>
                      <Button label="上移" disabled={!i} onClick={() => move(i, i - 1)}>
                        <ChevronUp />
                      </Button>
                      <Button label="下移" disabled={i === modules.length - 1} onClick={() => move(i, i + 1)}>
                        <ChevronDown />
                      </Button>
                      <Button label="删除模块" onClick={() => remove(i)}>
                        <X />
                      </Button>
                    </div>
                    {open === m.id && (
                      <>
                        <input
                          aria-label="模块名称"
                          value={m.title}
                          maxLength={80}
                          onChange={(e) => patch(i, { title: e.target.value })}
                        />
                        <textarea
                          rows="5"
                          aria-label="模块内容"
                          value={m.text}
                          maxLength={16000}
                          onChange={(e) => patch(i, { text: e.target.value })}
                        />
                      </>
                    )}
                  </section>
                ))}
                <div className="caprow">
                  <button
                    className="secondary"
                    onClick={() => {
                      const id = 'custom_' + crypto.randomUUID().replaceAll('-', '')
                      apply([...modules, { id, title: '自定义模块', text: '', enabled: true }])
                      expand(id)
                    }}
                  >
                    添加模块
                  </button>
                  <button
                    onClick={() => {
                      apply(defaultModules())
                      expand(null)
                      tell('已载入默认值，保存后生效。')
                    }}
                  >
                    恢复默认
                  </button>
                  <button
                    onClick={() =>
                      download(
                        new Blob([JSON.stringify(modules, null, 2)], { type: 'application/json' }),
                        'prompts.json',
                      )
                    }
                  >
                    <Download size={15} /> 导出
                  </button>
                  <label className="importModule">
                    导入
                    <input
                      type="file"
                      accept=".json"
                      onChange={(e) => {
                        const f = e.target.files[0]
                        if (f)
                          task(async () => {
                            const next = JSON.parse(await f.text())
                            a.previewPrompt(next)
                            apply(next)
                          }, '已导入，检查后保存。')
                      }}
                    />
                  </label>
                </div>
                <details>
                  <summary>预览最终提示词</summary>
                  <pre>{preview()}</pre>
                </details>
              </>
            )}
            {tab === 'net' && (
              <>
                <p className="muted">
                  仅影响本对话中的 Linux、终端和 QuickJS。切换对话或刷新页面后恢复关闭。模型和远程 MCP
                  使用各自的连接。
                </p>
                <label>
                  Linux 网络模式
                  <select
                    value={net.mode}
                    onChange={(e) => {
                      network({ ...net, mode: e.target.value })
                      tell('')
                      warn('')
                    }}
                  >
                    <option value="off">关闭通用网络</option>
                    <option value="local">本机网关 · 便携版</option>
                    <option value="wisp">自定义 Wisp · 纯 Web 可用</option>
                  </select>
                </label>
                {net.mode === 'local' && (
                  <>
                    <label>
                      仅允许以下目标 <small>每行一个，留空允许访问公网</small>
                      <textarea
                        rows="4"
                        value={targets}
                        onChange={(e) => target(e.target.value)}
                        placeholder="example.org:443"
                      />
                    </label>
                    <small>
                      默认禁止访问本机、内网与链路本地地址。允许内网请明确填写 IPv4 和端口。填写 127.0.0.1
                      加端口后，Linux 内可用 host.workbench 访问该端口。
                    </small>
                  </>
                )}
                {net.mode === 'wisp' && (
                  <label>
                    Wisp 地址
                    <input
                      value={net.url || ''}
                      type="url"
                      placeholder="wss://example.org/wisp/"
                      onChange={(e) => network({ ...net, url: e.target.value })}
                    />
                    <small>使用自己信任的网关，访问策略由网关决定。服务方能看到目的地址和未加密内容。</small>
                  </label>
                )}
                <label>
                  只读网址映射
                  <textarea
                    rows={3}
                    spellCheck={false}
                    value={routes}
                    onChange={(e) => setRoutes(e.target.value)}
                    placeholder="data.internal https://example.org/data"
                  />
                  <small>
                    每行一个虚拟域名和基址。Linux 可用 http://data.internal/ 读取已授权资源。仅支持 GET 和
                    HEAD，目标网站需允许浏览器跨域访问。
                  </small>
                </label>
                {(net.mode !== 'off' || routes.trim()) && (
                  <p className="warn">
                    允许联网后，当前环境内的代码可以向授权范围发送数据，包括附件。只在信任代码和文件时开启。
                  </p>
                )}
                <div className="entry">
                  <b>
                    当前配置 ·{' '}
                    {
                      {
                        off: a.getFetchRoutes().length ? '仅网址映射' : '已关闭',
                        local: '本机网关',
                        wisp: '自定义 Wisp',
                      }[liveNet.mode]
                    }
                    {a.getFetchRoutes().length ? ' · ' + a.getFetchRoutes().length + ' 个映射' : ''}
                  </b>
                  <small>配置生效时将重启 Linux，终端进程会结束。连接状态以实际请求为准。</small>
                </div>
              </>
            )}
          </fieldset>
        </div>
        <footer>
          <span role="status" className={err ? 'warn' : 'muted'}>
            {pending ? '正在处理…' : err || msg}
          </span>
          <button disabled={pending} onClick={close}>
            完成
          </button>
          {tab === 'prompt' && (
            <button
              disabled={pending}
              className="primary"
              onClick={() => task(() => a.setModules(modules), '提示词已保存。')}
            >
              保存提示词
            </button>
          )}
          {tab === 'net' && (
            <button disabled={pending} className="primary" onClick={() => task(saveNet, '已应用网络配置。')}>
              应用配置
            </button>
          )}
        </footer>
      </section>
    </Dialog>
  )
}
