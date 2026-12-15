import { a2ui } from '../ui/index.jsx'
import { AgentHost } from '../sdk/index.js'
import { download } from './download.js'
import { sample } from './demo.js'

// The UI only imports the SDK entry. Selection, locks and file state belong to AgentHost.
export function createUI() {
  const api = new AgentHost({
    extensions: [a2ui()],
    async confirmReport(id, signal) {
      const end = performance.now() + 2800
      while (!signal.aborted && performance.now() < end) {
        const root = document.querySelector('[data-report-id="' + id + '"]')
        if (
          root?.getBoundingClientRect().height &&
          document.visibilityState === 'visible' &&
          Array.from(root.querySelectorAll('.plot')).every((el) => el.querySelector('img')?.naturalWidth > 0)
        )
          return true
        await new Promise((resolve) => setTimeout(resolve, 45))
      }
      return false
    },
    validateReport: async (spec) => {
      for (const node of spec.blocks) {
        if (node.type === 'chart') {
          const { plot } = await import('../ui/plot.js')
          await plot(node.spec, 540)
        }
      }
    },
  })
  let data = api.getState(),
    notification = '',
    revision = 0,
    timer
  const subs = new Set()
  const emit = () => {
    revision++
    for (const sub of subs) sub()
  }
  api.subscribe(() => {
    data = api.getState()
    emit()
  })
  const ui = {
    api,
    subscribe: (fn) => {
      subs.add(fn)
      return () => subs.delete(fn)
    },
    state: () => revision,
    get t() {
      return data.session
    },
    get list() {
      return data.sessions
    },
    get profile() {
      return data.model
    },
    get note() {
      return notification
    },
    toast(msg) {
      notification = msg
      emit()
      clearTimeout(timer)
      timer = setTimeout(() => {
        notification = ''
        emit()
      }, 3600)
    },
    localDemo: () => sample(ui),
    zip: async () => download(await api.zip(), 'workspace.zip'),
    send: async () => {
      try {
        await api.send()
      } catch (e) {
        if (!e.messageRecord) throw e
      }
    },
  }
  for (const prop of [
    'status',
    'started',
    'busy',
    'moving',
    'uploading',
    'warning',
    'files',
    'generation',
    'ready',
    'phase',
    'locked',
  ])
    Object.defineProperty(ui, prop, { get: () => data[prop] })
  for (const name of [
    'open',
    'draft',
    'restoreDraft',
    'switchTo',
    'configure',
    'remove',
    'rename',
    'exec',
    'restart',
    'file',
    'deleteFile',
    'attach',
    'toggle',
    'info',
    'compact',
    'openTerminal',
    'stop',
  ])
    ui[name] = api[name].bind(api)
  api.onEvent((e) => {
    if (e.type === 'error') ui.toast(e.message)
  })
  return ui
}
