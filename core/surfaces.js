// Session-scoped interactive content. No view library, protocol parser or DOM here.
const clone = structuredClone
const fail = (code, message) => {
  throw Object.assign(new Error(message), { code })
}
const byteSize = (v) => new TextEncoder().encode(JSON.stringify(v)).length
const lastRun = (w) => w.t.messages.findLast((m) => m.role === 'assistant')
const visible = (s, driver) => !s.removed && !!driver && driver.accepts(s)
const summary = (s) => ({ surfaceId: s.surfaceId, slot: s.slot, title: s.title, revision: s.revision })
const slotName = /^[a-z][a-z0-9_-]{0,39}$/
export function pinUI(ui) {
  if (ui === undefined) return
  if (!ui || (ui.adapter && typeof ui.adapter.prepare !== 'function') || !Array.isArray(ui.components ?? []))
    fail('INVALID_EXTENSION', '交互扩展的声明不完整。')
  return Object.freeze({
    adapter: ui.adapter && Object.freeze({ ...ui.adapter }),
    components: Object.freeze([...(ui.components ?? [])]),
  })
}
export function prepareUI(packages, host, previous) {
  const group = packages.filter((p) => p.ui)
  if (!group.length) return
  // Changing a non-visual extension must not reset unsent local form values.
  const tokens = group.map((p) => p.token)
  if (previous?.tokens?.length === tokens.length && tokens.every((token, i) => previous.tokens[i] === token))
    return previous
  const providers = group.filter((p) => p.ui.adapter)
  if (providers.length !== 1) fail('INVALID_EXTENSION', '交互组件需要且只能使用一个已安装的界面适配器。')
  const provider = providers[0]
  const driver = provider.ui.adapter.prepare(
    group.map(({ id, version, ui }) => ({ id, version, components: ui.components })),
    host.bridge,
  )
  return { ...driver, owner: provider.id, version: provider.version, tokens }
}
export function createSurfaceHost(w, send, guard) {
  const bindings = new Set()
  const read = (id) => (w.t.surfaces || []).find((s) => s.surfaceId === id)
  const active = () => w.caps?.ui
  let pending,
    closed = false
  const list = () => (closed ? [] : (w.t.surfaces || []).filter((s) => visible(s, active())))
  const available = (s) =>
    s.sessionId === w.t.id &&
    !s.submitted &&
    (!s.runId || (s.runId === lastRun(w)?.runId && lastRun(w)?.status === 'done'))
  function change(input, context) {
    context?.assertActive()
    // A live surface mutates the session independently of the text transcript.
    if (context && w.run?.draft) fail('UI_VERIFICATION', '核验模式不允许直接发布或更改交互界面。')
    if (!context) guard()
    const driver = active()
    if (!driver || closed) fail('UI_UNAVAILABLE', '未启用交互扩展。')
    const old = read(input.surfaceId)
    const prior = old && visible(old, driver) ? old : null
    if (input.revision === undefined) {
      if (prior) fail('UI_EXISTS', '该界面已存在，请先查看当前版本再更新。')
    } else if (!prior || prior.revision !== input.revision) fail('UI_STALE', '界面已变化，请重新读取版本。')
    const next = {
      ...input,
      revision: (old?.revision ?? w.t.uiRevisionFloor ?? 0) + 1,
      sessionId: w.t.id,
      runId: context?.runId,
      token: crypto.randomUUID(),
    }
    const views = (w.t.surfaces || []).filter((s) => s !== old)
    if (
      !next.removed &&
      (views.length >= 128 ||
        byteSize(next) > 512 * 1024 ||
        byteSize(views) + byteSize(next) > 4 * 1024 * 1024)
    )
      fail('UI_SIZE', '当前会话的交互内容过大，请减少数据或移除未使用的界面。')
    if (!next.removed) driver.validate(next)
    const part = { kind: 'surface', ...summary(next), token: next.token, removed: !!next.removed }
    if (context) {
      context.assertActive()
      w.run.msg.parts.push(part)
    }
    if (next.removed) w.t.uiRevisionFloor = Math.max(w.t.uiRevisionFloor ?? 0, next.revision)
    w.t.surfaces = next.removed ? views : [...views, next]
    w.t.updated = Date.now()
    w.schedule()
    if (context) w.options.event({ type: 'part', part })
    w.options.event({
      type: 'surface',
      surface: summary(next),
      action: next.removed ? 'remove' : prior ? 'update' : 'create',
    })
    w.emit()
    return { ...summary(next), state: next.removed ? 'removed' : 'published' }
  }
  async function respond(s, driver, action, binding) {
    const current = read(s.surfaceId)
    if (
      closed ||
      !current ||
      !visible(current, active()) ||
      driver !== active() ||
      s.token !== current.token ||
      !available(current)
    )
      fail('UI_STALE', '当前交互已失效，请重新生成。')
    guard()
    if (pending) fail('BUSY', '正在处理上一次选择。')
    const event = driver.action(clone(current), clone(action))
    const t = w.t,
      controller = new AbortController()
    pending = controller
    controller.binding = binding
    controller.session = t
    controller.subject = current
    const verify = () => {
      controller.signal.throwIfAborted()
      guard()
      if (closed || w.t !== t || driver !== active() || current !== read(s.surfaceId) || !available(current))
        fail('UI_STALE', '会话、界面或扩展已变化。')
    }
    try {
      if (driver.authorize && (await driver.authorize(clone(event), controller.signal)) !== true)
        fail('FORBIDDEN', '本次交互未获得宿主授权。')
      verify()
      // A click is an ordinary user input. It never runs a business tool or grants permission.
      const mark = () => {
        controller.claimed = true
        current.submitted = event.name
        w.schedule()
      }
      if (driver.onAction) {
        mark()
        try {
          await w.commit()
        } catch (e) {
          if (read(s.surfaceId) === current && w.t === t) {
            delete current.submitted
            w.schedule()
          }
          throw e
        }
        if (
          closed ||
          w.t !== t ||
          driver !== active() ||
          read(s.surfaceId) !== current ||
          controller.signal.aborted
        )
          fail('UI_STALE', '界面已关闭。')
        w.options.event({ type: 'ui-action', action: clone(event) })
        return await driver.onAction(clone(event), controller.signal)
      }
      return await send(event, mark)
    } finally {
      if (pending === controller) pending = undefined
      if (!closed) w.emit()
    }
  }
  function sync() {
    const driver = active()
    if (
      pending &&
      (pending.session !== w.t || (!pending.claimed && pending.subject !== read(pending.subject.surfaceId)))
    ) {
      pending.abort()
      pending = undefined
    }
    if (!bindings.size) return
    const all = list()
    const tokens = new Map(all.map((s) => [s.token, s]))
    for (const b of bindings) {
      if (b.driver !== driver || b.session !== w.t) {
        b.dispose?.()
        b.dispose = null
        b.draw = null
        b.mounted = false
        b.driver = driver
        b.session = w.t
      }
      if (!driver) continue
      try {
        if (!b.draw) {
          const view = driver.mount(b.target)
          b.dispose = view.dispose
          b.draw = view.draw
        }
        const busy = !w.ready || w.busy || w.locked || w.moving || w.uploading || !!w.snapshotAction
        const rows = b.part
          ? [tokens.get(b.part.token)].filter(Boolean)
          : all.filter((s) => b.slot === s.slot)
        const signature = JSON.stringify([busy, rows.map((s) => [s.token, available(s), s.submitted])])
        if (b.last === signature && b.mounted) continue
        b.last = signature
        b.mounted = true
        b.draw(
          rows.map((s) => ({
            spec: clone(s),
            disabled: !!busy || !available(s),
            readonly: !available(s),
            emit: (event) => {
              if (!bindings.has(b)) fail('UI_STALE', '交互容器已释放。')
              return respond(s, driver, event, b)
            },
          })),
          b.part,
        )
      } catch {
        w.options.event({ type: 'error', message: '交互视图未能显示，请检查已注册的组件。' })
      }
    }
  }
  function bind(entries) {
    if (closed || !active()) fail('UI_UNAVAILABLE', '请先挂载交互扩展。')
    const used = new Set([...bindings].map((b) => b.target))
    const next = entries.map(({ slot, target, part }) => {
      target = active().target(target)
      if (!target || used.has(target) || (!part && (!slotName.test(slot) || !active().slots.includes(slot))))
        fail('INVALID_SURFACE', '挂载位置无效或重复。')
      used.add(target)
      return { slot, target, part: part && clone(part) }
    })
    for (const b of next) bindings.add(b)
    sync()
    return {
      dispose() {
        for (const b of next)
          if (bindings.delete(b)) {
            if (pending?.binding === b) {
              pending.abort()
              pending = undefined
            }
            b.dispose?.()
          }
      },
    }
  }
  const bridge = Object.freeze({
    get: (id) => clone(list().find((s) => s.surfaceId === id)),
    list: () => list().map(summary),
    change,
  })
  const off = w.subscribe(sync)
  return {
    bridge,
    api: Object.freeze({
      list: bridge.list,
      inspect: bridge.get,
      mount: (slots) => bind(Object.entries(slots).map(([slot, target]) => ({ slot, target }))),
      attach: (target, part) => bind([{ target, part }]),
      publish: (input) => {
        guard()
        if (!active()) fail('UI_UNAVAILABLE', '请先挂载交互扩展。')
        return active().publish(clone(input))
      },
      remove: (surfaceId, revision) => {
        guard()
        if (!active()) fail('UI_UNAVAILABLE', '请先挂载交互扩展。')
        return active().remove({ surfaceId, revision })
      },
    }),
    refresh() {
      if (pending) {
        pending.abort()
        pending = undefined
      }
      if (w.ready && w.t.surfaces) {
        const kept = list()
        if (kept.length !== w.t.surfaces.length) {
          w.t.uiRevisionFloor = Math.max(w.t.uiRevisionFloor ?? 0, ...w.t.surfaces.map((s) => s.revision))
          w.t.surfaces = kept
          w.schedule()
        }
      }
      sync()
    },
    close() {
      closed = true
      off()
      pending?.abort()
      for (const b of bindings) b.dispose?.()
      bindings.clear()
    },
  }
}
