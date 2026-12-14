import React, { useEffect, useState, Suspense, lazy } from 'react'
import {
  Download,
  Trash2,
  Paperclip,
  Plus,
  X,
  ArrowLeft,
  FileText,
  FolderOpen,
  TerminalSquare,
  Archive,
  Folder,
  Eye,
} from 'lucide-react'
import { download } from './download'
import { size, inspectFile } from '../sdk/index.js'
import { MarkdownText } from './Markdown'
import { Button, leaf } from './common'
const Terminal = lazy(() => import('./Terminal'))
export function saveFile(wb, path) {
  try {
    download(wb.api.fileBlob(path), leaf(path))
  } catch (e) {
    wb.toast(e.message)
  }
}
export function Preview({ wb, path, stamp }) {
  const [item, set] = useState(null),
    [err, warn] = useState('')
  useEffect(() => {
    let live = true
    set(null)
    warn('')
    try {
      const f = wb.file(path)
      if (f.bytes.length > 16 * 1024 * 1024) throw Error('超过预览大小，请下载查看。')
      inspectFile(f).then(
        (v) => {
          if (live) set(v)
        },
        (e) => live && warn(e.message),
      )
    } catch (e) {
      warn(e.message)
    }
    return () => {
      live = false
    }
  }, [wb, path, stamp])
  if (err) return <p className="muted">{err}</p>
  if (!item) return <small>打开文件中…</small>
  if (item.kind === 'image') return <img className="previewImage" src={item.url} alt={leaf(path)} />
  if (item.kind === 'html')
    return <iframe title={leaf(path)} sandbox="" referrerPolicy="no-referrer" srcDoc={item.text} />
  if (item.kind === 'markdown') return <MarkdownText text={item.text} />
  return <pre className="source">{item.text}</pre>
}
function FileLine({ wb, path, bytes, open, remove }) {
  const used = wb.t.attached.includes(path)
  return (
    <div className="fileLine">
      <button className="labelFile" title={path} onClick={() => open(path)}>
        <FileText />
        <span>
          {leaf(path)}
          <small>
            {size(bytes)} {path.split('/').length > 3 && path.split('/').slice(2, -1).join('/')}
          </small>
        </span>
      </button>
      <Button
        label={used ? '取消引用' : '引用到输入框'}
        disabled={wb.busy || (!used && bytes > 64 * 1024 * 1024)}
        className={used ? 'chosen' : ''}
        onClick={() => wb.toggle(path)}
      >
        <Paperclip />
      </Button>
      <Button label={'下载 ' + leaf(path)} onClick={() => saveFile(wb, path)}>
        <Download />
      </Button>
      <Button label={'删除 ' + leaf(path)} disabled={wb.busy} onClick={() => remove(path)}>
        <Trash2 />
      </Button>
    </div>
  )
}
export function SidePanel({ wb, panel, open, pick, confirm }) {
  const files = wb.files
  const path = panel?.startsWith('/') ? panel : null
  const [term, enable] = useState(panel === 'terminal')
  useEffect(() => {
    if (panel === 'terminal') enable(true)
  }, [panel])
  const remove = (p) =>
    confirm('删除文件', '从本次对话中删除「' + leaf(p) + '」？已进入模型上下文的内容会保留。', () =>
      wb.deleteFile(p),
    )
  return (
    <aside className="sidePanel" hidden={!panel}>
      <header>
        <nav>
          <button className={panel === 'files' ? 'chosen' : ''} onClick={() => open('files')}>
            <FolderOpen />
            文件
          </button>
          <button className={panel === 'terminal' ? 'chosen' : ''} onClick={() => open('terminal')}>
            <TerminalSquare />
            终端
          </button>
          {path && (
            <button className="chosen">
              <Eye />
              预览
            </button>
          )}
        </nav>
        <Button label="关闭工作区" onClick={() => open(null)}>
          <X />
        </Button>
      </header>
      {term && (
        <div className="termPane" hidden={panel !== 'terminal'}>
          <p>助手与终端共用同一 Linux 账户，快照会保留运行状态。请勿输入密钥或运行不可信脚本。</p>
          <Suspense fallback="启动终端…">
            <Terminal wb={wb} />
          </Suspense>
        </div>
      )}
      {path && (
        <div className="previewPane">
          <div className="previewTitle">
            <Button label="返回文件" onClick={() => open('files')}>
              <ArrowLeft />
            </Button>
            <b>{leaf(path)}</b>
            <Button label="下载当前文件" onClick={() => saveFile(wb, path)}>
              <Download />
            </Button>
          </div>
          <Preview wb={wb} path={path} stamp={files.find((f) => '/workspace/' + f.name === path)?.stamp} />
          <small className="muted">静态预览 · 外部资源与脚本已禁用</small>
        </div>
      )}
      {panel === 'files' && (
        <div className="filesPane">
          <div className="fileHeading">
            <h3>
              工作区 <small>{files.length}</small>
            </h3>
            {!!files.length && (
              <button onClick={() => wb.zip().catch((e) => wb.toast(e.message))}>
                <Archive />
                打包下载
              </button>
            )}
          </div>
          {!files.length && (
            <div className="emptyFolder">
              <Folder size={25} />
              生成的文件会出现在这里
            </div>
          )}
          {files.map((f) => (
            <FileLine
              key={f.name}
              wb={wb}
              path={'/workspace/' + f.name}
              bytes={f.size}
              open={open}
              remove={remove}
            />
          ))}
          <div className="fileHeading">
            <h3>
              原始附件 <small>{wb.t.input.length}</small>
            </h3>
            <button disabled={wb.busy} onClick={pick}>
              <Plus />
              添加
            </button>
          </div>
          {wb.t.input.map((f) => (
            <FileLine
              key={f.name}
              wb={wb}
              path={'/input/' + f.name}
              bytes={f.size}
              open={open}
              remove={remove}
            />
          ))}
          <p className="muted">
            附件在 /input 只读挂载。助手和终端可读写 /workspace。每条对话单独保存文件，仅此浏览器可见。
          </p>
          <div className="hint">
            拖入文件后，助手可读取本对话中的所有附件和工作区文件，内容可能发送到你配置的模型。取消引用不会移除文件。
          </div>
        </div>
      )}
    </aside>
  )
}
