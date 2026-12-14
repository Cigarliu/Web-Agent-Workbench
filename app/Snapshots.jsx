import React, { useEffect, useState } from 'react'
import { Camera, RotateCcw, Trash2, History, LoaderCircle } from 'lucide-react'
import { Dialog, Button } from './common.jsx'
import { size } from '../sdk/index.js'
import './snapshots.css'

export function Snapshots({ wb, close, restored }) {
  const api = wb.api
  const [rows, setRows] = useState(null),
    [label, name] = useState(''),
    [pending, set] = useState(''),
    [notice, tell] = useState(''),
    [error, warn] = useState(''),
    [choice, choose] = useState(null)
  useEffect(() => {
    let live = true
    api.listSnapshots().then(
      (list) => {
        if (live) setRows(list)
      },
      (e) => {
        if (live) warn(e.message)
      },
    )
    return () => {
      live = false
    }
  }, [api])
  const action = async (kind, item) => {
    if (pending) return
    let keepChoice = false
    set(kind)
    tell('')
    warn('')
    try {
      if (kind === 'create') {
        const info = await api.createSnapshot(label)
        name('')
        tell('已保存「' + info.name + '」，当前环境继续运行。')
      } else if (kind === 'delete') {
        await api.deleteSnapshot(item.id)
        tell('已删除快照，已有对话不受影响。')
      } else {
        await api.restoreSnapshot(item.id, {
          sessionOnly: kind === 'session',
          allowCapabilityChanges: !!choice?.allowChanges,
        })
        restored(kind === 'session')
        return
      }
      setRows(await api.listSnapshots())
    } catch (e) {
      if (e.code === 'CAPABILITY_DRIFT') {
        keepChoice = true
        choose({ ...choice, drift: true })
      }
      warn(e.message)
    } finally {
      set('')
      if (!keepChoice) choose(null)
    }
  }
  const busy = !!pending
  const task = {
    create: '正在保存环境…',
    restore: '正在打开副本…',
    session: '正在恢复对话和文件…',
    delete: '正在删除…',
  }[pending]
  const cancel = () => {
    if (!busy) choice ? choose(null) : close()
  }
  return (
    <Dialog title="环境快照" close={cancel}>
      <div className="snapshots fields" aria-busy={busy}>
        {choice ? (
          <>
            <h3>{choice.kind === 'delete' ? '删除这个快照？' : '从快照打开新对话？'}</h3>
            <div className="snapshotSummary">
              <strong>{choice.item.name}</strong>
              <small>
                {new Date(choice.item.createdAt).toLocaleString()} · 约 {size(choice.item.size)}
              </small>
            </div>
            <p className="muted">
              {choice.kind === 'delete'
                ? '副本和原对话都会保留。删除后无法再从这个时间点恢复。'
                : '当前对话和工作区文件会保留。切换后，当前终端和临时进程将结束。副本默认关闭通用网络和网址映射。'}
            </p>
            {choice.kind === 'restore' && choice.item.legacy && (
              <p className="warn">旧快照只校验了机器数据。请核对恢复后的对话和文件，再保存一份新快照。</p>
            )}
            {choice.kind === 'restore' && (
              <label className="muted">
                <input
                  type="checkbox"
                  checked={!!choice.sessionOnly}
                  onChange={(e) => choose({ ...choice, sessionOnly: e.target.checked })}
                  disabled={busy || choice.item.filesOnly}
                />
                仅恢复对话和文件，重新启动 Linux。不会恢复终端、用户目录和临时文件。
              </label>
            )}
            {choice.item.filesOnly && choice.kind === 'restore' && (
              <p className="warn">运行环境版本已改变。此快照可迁移对话与文件。</p>
            )}
            {choice.drift && (
              <label className="warn">
                <input
                  type="checkbox"
                  checked={!!choice.allowChanges}
                  onChange={(e) => choose({ ...choice, allowChanges: e.target.checked })}
                />{' '}
                使用目前工作台的能力打开副本。原有工具权限不会恢复。
              </label>
            )}
            <div className="snapshotButtons">
              <button disabled={busy} className="secondary" onClick={cancel}>
                取消
              </button>
              <button
                disabled={busy || (choice.drift && !choice.allowChanges)}
                className={choice.kind === 'delete' ? 'removeSnapshot' : 'primary'}
                onClick={() => action(choice.sessionOnly ? 'session' : choice.kind, choice.item)}
              >
                {choice.kind === 'delete' ? '确认删除' : '打开副本'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">保存本轮对话、文件和 Linux 运行状态。每次恢复都会打开一份独立副本。</p>
            <form
              className="snapshotForm"
              onSubmit={(e) => {
                e.preventDefault()
                action('create')
              }}
            >
              <input
                aria-label="快照名称"
                disabled={busy}
                autoComplete="off"
                maxLength={64}
                value={label}
                onChange={(e) => name(e.target.value)}
                placeholder={'命名快照，默认用「' + wb.t.title + '」'}
              />
              <button className="primary" disabled={busy || !rows}>
                <Camera size={16} />
                保存快照
              </button>
            </form>
            <div className="snapshotCaption">
              <b>所有快照{rows ? ' · ' + rows.length : ''}</b>
              {!!rows?.length && <span>合计约 {size(rows.reduce((sum, r) => sum + r.size, 0))}</span>}
            </div>
            {rows?.length === 0 && (
              <div className="snapshotEmpty">
                <History size={22} />
                还没有保存快照
              </div>
            )}
            {rows?.map((item) => (
              <div className="snapshotItem" key={item.id}>
                <div className="snapshotSummary">
                  <strong>{item.name}</strong>
                  <small>
                    {new Date(item.createdAt).toLocaleString('zh-CN', {
                      month: 'numeric',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}{' '}
                    · 约 {size(item.size)}
                    {item.terminals ? ' · ' + item.terminals + ' 个终端' : ''}
                  </small>
                  <small>
                    {item.sessionId === wb.t.id ? '当前对话' : item.title}
                    {!item.compatible ? ' · 需原版本恢复' : ''}
                    {item.legacy ? ' · 旧版快照' : ''}
                  </small>
                </div>
                <button
                  className="secondary"
                  disabled={!item.compatible || busy}
                  onClick={() => {
                    choose({ kind: 'restore', item, sessionOnly: !!item.filesOnly })
                    tell('')
                    warn('')
                  }}
                >
                  <RotateCcw size={14} />
                  恢复
                </button>
                <Button
                  disabled={busy}
                  label={'删除快照 ' + item.name}
                  onClick={() => {
                    choose({ kind: 'delete', item })
                    tell('')
                    warn('')
                  }}
                >
                  <Trash2 size={16} />
                </Button>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="snapshotStatus" role="status">
        {busy ? (
          <>
            <LoaderCircle size={16} />
            {task}
          </>
        ) : error ? (
          <span className="warn">{error}</span>
        ) : (
          notice || '仅保存在本浏览器，可能含终端里的敏感数据。删除对话后快照仍会保留。'
        )}
      </div>
    </Dialog>
  )
}
