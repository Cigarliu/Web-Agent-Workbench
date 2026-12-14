import { run, fatal } from './shell.js'
import { database, transaction, evaluate } from '../cases/host.js'
async function start() {
  const saved = await database().then(
    () => true,
    () => false,
  )
  await run({
    offline: true,
    connect: (p, workspace) => {
      let record
      return {
        call: (request) => {
          const op = { ...request, role: 'operator' }
          if (saved) return transaction(p, 'offline-' + workspace, op)
          const { response, write } = evaluate(p, structuredClone(record), op)
          if (write) record = write
          return structuredClone(response)
        },
      }
    },
  })
  if (!saved) {
    const notice = document.createElement('p')
    notice.className = 'fallback'
    notice.textContent = '浏览器未开放本地存储。当前可操作，离开这个页面时会丢失进度。'
    document.body.prepend(notice)
    const intro = document.querySelector('.intro p')
    if (intro) intro.textContent = '选一件喜欢的事，动手试试。'
  }
}
start().catch(fatal)
