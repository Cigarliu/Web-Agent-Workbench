import React, { useEffect, useState, useSyncExternalStore, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Search,
  Settings2,
  Plug,
  TerminalSquare,
  Camera,
  FolderOpen,
  FileDown,
  Trash2,
  SquarePen,
  X,
  MessageSquareText,
  ChevronRight,
  Play,
  Files,
  PenLine,
  RefreshCw,
  ArrowRight,
  PanelLeftClose,
  PanelLeftOpen,
  Upload,
} from 'lucide-react'
import { createUI } from './adapter.js'
import { tinyDemo } from './demo.js'
import { checkEnvironment } from '../sdk/index.js'
import { Chat, Composer, plain } from './Chat'
import { Dialog, Button, Orb } from './common'
import { Settings } from './settings'
import { Capabilities } from './Capabilities.jsx'
import { Snapshots } from './Snapshots.jsx'
import { SidePanel } from './Files'
import { download } from './download'
import './style.css'
const supported = checkEnvironment()
const wb = supported ? createUI() : null
function dateGroup(n) {
  const now = new Date()
  now.setHours(0, 0, 0, 0)
  return n >= now ? '今天' : n >= now - 6 * 86400000 ? '最近 7 天' : '更早'
}
function App() {
  useSyncExternalStore(wb.subscribe, wb.state)
  const [sidebar, show] = useState(() => innerWidth > 995),
    [demo, setDemo] = useState(null),
    [panel, set] = useState(null),
    [modal, ask] = useState(null),
    [filter, search] = useState(''),
    [drop, drag] = useState(false),
    [label, title] = useState('')
  const fileInput = useRef(),
    dragCount = useRef(0)
  const t = wb.t,
    empty = !t.messages.length,
    locked = wb.busy || wb.moving || wb.uploading
  const mobile = () => innerWidth <= 995
  const open = (key) => {
    if (key && mobile()) show(false)
    set(key)
  }
  const settings = () => {
    if (!locked) ask('settings')
  }
  const pick = () => fileInput.current.click()
  const close = () => ask(null)
  const confirm = (heading, text, fn) => ask({ heading, text, fn })
  const attach = (files) => wb.attach(files).catch((e) => wb.toast(e.message))
  const go = async (id) => {
    if (locked) return
    set(null)
    if (mobile()) show(false)
    search('')
    await wb.switchTo(id).catch((e) => wb.toast(e.message))
  }
  const stop = () =>
    confirm('重启环境', '会话、原始附件和工作区文件会保留。终端、临时文件和当前进程将结束。', async () => {
      set(null)
      await wb.restart()
      wb.toast('环境已关闭，下次使用时自动启动。')
    })
  useEffect(() => {
    const handle = (e) => {
      if (modal) return
      if (e.key === 'Escape') {
        if (panel) set(null)
        else if (mobile()) show(false)
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        go()
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        show(true)
        requestAnimationFrame(() => document.querySelector('.search input')?.focus())
      }
    }
    const resize = () => {
      if (mobile()) show(false)
    }
    const mq = matchMedia('(max-width:995px)')
    mq.addEventListener('change', resize)
    window.addEventListener('keydown', handle)
    return () => {
      window.removeEventListener('keydown', handle)
      mq.removeEventListener('change', resize)
    }
  }, [modal, locked, panel])
  if (!wb.ready || wb.locked)
    return (
      <div className="loading">
        <Orb active />
        {wb.phase === 'blocked' ? (
          <>
            <h2>工作台已在另一页打开</h2>
            <p>为避免覆盖对话，请先关闭另一页。</p>
            <button className="primary" onClick={() => location.reload()}>
              重新打开
            </button>
          </>
        ) : (
          '正在打开对话…'
        )}
      </div>
    )
  const threads = wb.list.filter((x) => x.title.toLowerCase().includes(filter.toLowerCase()))
  const outputCount = wb.files.length + t.input.length
  function exportThread() {
    const md =
      '# ' +
      t.title +
      '\n\n' +
      t.messages
        .map(
          (m) =>
            '## ' +
            (m.role === 'user' ? '你' : 'Workbench') +
            '\n\n' +
            plain(m) +
            (m.attached?.length
              ? '\n\n附件\n' + m.attached.map((p) => '\n    ' + p.replace(/[\r\n]/g, ' ')).join('')
              : '') +
            (m.error ? '\n\n' + m.error : ''),
        )
        .join('\n\n')
    download(new Blob([md], { type: 'text/markdown;charset=utf-8' }), 'workbench.md')
  }
  return (
    <div
      className={'app ' + (sidebar ? 'side ' : '') + (panel ? ' inspector' : '')}
      onDragOver={(e) => {
        e.preventDefault()
      }}
      onDragEnter={(e) => {
        e.preventDefault()
        if (!modal && Array.from(e.dataTransfer.types).includes('Files') && !locked) {
          dragCount.current++
          drag(true)
        }
      }}
      onDragLeave={() => {
        if (--dragCount.current <= 0) {
          drag(false)
          dragCount.current = 0
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        drag(false)
        dragCount.current = 0
        if (modal || !e.dataTransfer.files.length) return
        if (!locked) attach([...e.dataTransfer.files])
        else wb.toast('请等当前任务结束后再添加文件。')
      }}
      onPaste={(e) => {
        if (!modal && e.clipboardData.files?.length) {
          e.preventDefault()
          attach([...e.clipboardData.files])
        }
      }}
    >
      <input
        type="file"
        multiple
        ref={fileInput}
        hidden
        aria-label="选择附件"
        onChange={(e) => {
          attach([...e.target.files])
          e.target.value = ''
        }}
      />
      {sidebar && (
        <>
          <button aria-label="收起侧栏" className="shade" onClick={() => show(false)} />
          <aside className="sidebar">
            <header className="brand">
              <img src="./mark.svg" alt="" />
              <strong>Workbench</strong>
              <Button label="折叠侧栏" onClick={() => show(false)}>
                <PanelLeftClose />
              </Button>
            </header>
            <button className="newChat" disabled={locked} onClick={() => go()}>
              <SquarePen />
              新对话<kbd>Ctrl ⇧ O</kbd>
            </button>
            <label className="search">
              <Search />
              <input
                aria-label="搜索对话"
                placeholder="搜索对话"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
              {filter && (
                <Button label="清空搜索" onClick={() => search('')}>
                  <X />
                </Button>
              )}
            </label>
            <nav className="threads">
              {!threads.length && (
                <>
                  <h4>最近对话</h4>
                  <p>{filter ? '未找到匹配的标题' : '对话会保存在此浏览器中'}</p>
                </>
              )}
              {threads.map((item, i) => (
                <React.Fragment key={item.id}>
                  {(!i || dateGroup(threads[i - 1].updated) !== dateGroup(item.updated)) && (
                    <h4>{dateGroup(item.updated)}</h4>
                  )}
                  <div className={'thread ' + (item.id === t.id ? 'selected' : '')}>
                    <button disabled={locked} onClick={() => go(item.id)} title={item.title}>
                      <MessageSquareText />
                      <span className="ellipsis">{item.title}</span>
                    </button>
                    <Button
                      label={'删除对话 ' + item.title}
                      disabled={locked}
                      onClick={() =>
                        confirm(
                          '删除对话',
                          '将删除「' +
                            item.title +
                            '」及其工作区文件，无法撤销。已保存的环境快照需单独删除。',
                          async () => {
                            if (item.id === t.id) set(null)
                            await wb.remove(item.id)
                          },
                        )
                      }
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </React.Fragment>
              ))}
            </nav>
            <div className="sideFoot">
              <button className="environment" onClick={() => open('terminal')}>
                <div>
                  <span className={'dot ' + (wb.started ? 'active' : '')} />
                  本地环境
                </div>
                <small>Alpine Linux · {wb.status === '未启动' ? '按需启动' : wb.status}</small>
                <ChevronRight />
              </button>
              <button className="pref" disabled={locked} onClick={() => ask('capabilities')}>
                <Plug size={18} />
                能力管理
                <span>
                  {wb.api.getNetwork().mode === 'off' && !wb.api.getFetchRoutes().length ? '' : '已配置网络'}
                </span>
              </button>
              <a
                className="pref"
                style={{ textDecoration: 'none', color: 'inherit' }}
                target="_blank"
                rel="noreferrer"
                href="./lab/cases/studio.html"
              >
                <ChevronRight size={18} />
                应用实验室<span>调拨、票务与发布</span>
              </a>
              <button className="pref" disabled={locked} onClick={settings}>
                <Settings2 />
                模型设置<span>{wb.profile.model ? '' : '未配置'}</span>
              </button>
            </div>
          </aside>
        </>
      )}
      <main>
        <header className="topbar">
          {!sidebar && (
            <Button label="展开侧栏" onClick={() => show(true)}>
              <PanelLeftOpen />
            </Button>
          )}
          <button
            className="chatName"
            title="对话选项"
            disabled={locked || !wb.list.some((x) => x.id === t.id)}
            onClick={() => {
              title(t.title)
              ask('rename')
            }}
          >
            <span className="ellipsis">{t.title}</span>
            {(!empty || outputCount > 0) && <PenLine />}
          </button>
          <div className="grow" />
          {!empty && (
            <Button label="导出对话" onClick={exportThread}>
              <FileDown />
            </Button>
          )}
          <button
            className="workspaceBtn"
            disabled={locked}
            title="环境快照"
            aria-label="环境快照"
            onClick={() => ask('snapshots')}
          >
            <Camera />
            <span>快照</span>
          </button>
          <button
            className={'workspaceBtn ' + (panel === 'terminal' ? 'chosen' : '')}
            aria-label="终端"
            title="打开终端"
            onClick={() => open(panel === 'terminal' ? null : 'terminal')}
          >
            <TerminalSquare />
            <span>终端</span>
          </button>
          <button
            className={'workspaceBtn ' + (panel === 'files' ? 'chosen' : '')}
            aria-label="文件"
            title="打开文件"
            onClick={() => open(panel === 'files' ? null : 'files')}
          >
            <FolderOpen />
            <span>文件</span>
            {!!outputCount && <em>{outputCount}</em>}
          </button>
          {wb.started && (
            <Button label="重启环境" disabled={locked} onClick={stop}>
              <RefreshCw />
            </Button>
          )}
          {!sidebar && (
            <Button disabled={locked} label="新对话" onClick={() => go()}>
              <SquarePen />
            </Button>
          )}
        </header>
        {wb.warning && (
          <p role="alert" className="warn saveError">
            {wb.warning}
          </p>
        )}
        <section className={empty ? 'welcome' : 'talk'} key={t.id}>
          {empty ? (
            <div className="hello">
              <Orb size={65} active={!!wb.busy} />
              <h1>想一起做点什么？</h1>
              <p>从一个问题、一份文件或一段代码开始。</p>
            </div>
          ) : (
            <Chat key={t.id} wb={wb} open={open} settings={settings} />
          )}
          <Composer wb={wb} pick={pick} settings={settings} empty={empty} open={open} />
          {empty && (
            <div className="quick">
              {!wb.profile.model && (
                <button className="connect" onClick={settings} disabled={locked}>
                  设置模型开始对话 <ArrowRight />
                </button>
              )}
              <button
                className="tccDemo"
                title="编译一个可以反复使用的二进制查询程序"
                disabled={locked}
                onClick={async () => {
                  try {
                    setDemo('tiny')
                    const path = await tinyDemo(wb)
                    open(path)
                  } catch (err) {
                    wb.toast(err.name === 'AbortError' ? '已停止试跑。' : err.message)
                  } finally {
                    setDemo(null)
                  }
                }}
              >
                <Play /> {demo === 'tiny' ? '正在运行…' : '试跑 TinyCC'} <small>无需模型</small>
              </button>
              <button
                className="demo"
                title="在当前 Linux 里实际生成一份平方表"
                disabled={locked}
                onClick={async () => {
                  try {
                    setDemo('qjs')
                    const path = await wb.localDemo()
                    if (path) {
                      open(path)
                      wb.toggle(path)
                    }
                  } catch (e) {
                    wb.toast(e.name === 'AbortError' ? '已停止试跑。' : e.message)
                  } finally {
                    setDemo(null)
                  }
                }}
              >
                <Play /> {demo === 'qjs' ? '正在运行…' : '试跑 QuickJS 示例'} <small>无需模型</small>
              </button>
            </div>
          )}
          {!empty && <div className="foot">工作区仅保存在此浏览器中 · 请核对重要结果</div>}
        </section>
      </main>
      <SidePanel
        key={t.id + ':' + (wb.generation || 0)}
        wb={wb}
        panel={panel}
        open={open}
        pick={pick}
        confirm={confirm}
      />
      {modal === 'settings' && <Settings wb={wb} close={close} />}
      {modal === 'snapshots' && (
        <Snapshots
          wb={wb}
          close={close}
          restored={(sessionOnly) => {
            close()
            search('')
            open(wb.api.getState().pendingTerminals.length ? 'terminal' : null)
            wb.toast(
              sessionOnly ? '已恢复对话和文件，Linux 已重新启动。' : '已从快照打开副本，原对话已保留。',
            )
          }}
        />
      )}
      {modal === 'capabilities' && <Capabilities wb={wb} close={close} />}
      {modal === 'rename' && (
        <Dialog title="重命名对话" close={close}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              wb.rename(label)
              close()
            }}
          >
            <div className="fields">
              <input
                aria-label="新标题"
                value={label}
                maxLength={64}
                onChange={(e) => title(e.target.value)}
              />
            </div>
            <footer>
              <button type="button" onClick={close}>
                取消
              </button>
              <button className="primary" disabled={!label.trim()}>
                保存
              </button>
            </footer>
          </form>
        </Dialog>
      )}
      {modal?.fn && (
        <Dialog title={modal.heading} close={close}>
          <p className="confirmText">{modal.text}</p>
          <footer>
            <button onClick={close}>取消</button>
            <button
              className="primary"
              onClick={() => {
                close()
                modal.fn().catch((e) => wb.toast(e.message))
              }}
            >
              确认{modal.heading.slice(0, 2)}
            </button>
          </footer>
        </Dialog>
      )}
      {drop && (
        <div className="drop">
          <Upload />
          松开以添加到当前对话
        </div>
      )}
      {wb.note && (
        <div className="toast" role="status">
          {wb.note}
        </div>
      )}
    </div>
  )
}
const root = createRoot(document.getElementById('root'))
if (!supported)
  root.render(
    <div className="loading">
      <Orb />
      <h2>当前地址无法启动 Linux</h2>
      <p>请解压后使用 start.cmd 或 start.sh 打开本机页面。</p>
      <p>自行部署时，请使用 HTTPS 并启用 COOP 和 COEP 跨源隔离。</p>
    </div>,
  )
else {
  root.render(<App />)
  wb.open().catch((e) => wb.toast(e.message))
}
import './panels.css'
