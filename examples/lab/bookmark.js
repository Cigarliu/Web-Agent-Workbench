import { $, assistant, report } from './assistant.js'
import { createBookmarkExtension, pageCount } from './bookmark-extension.js'

const scope = { applicationId: 'examples.reading', userId: 'local', workspaceId: 'sample' }
const key = 'examples.reading/local/sample/book/demo'
let displayed, draftRevision
function load() {
  const data = localStorage.getItem(key)
  return data === null ? { page: 1, revision: 0, receipts: {} } : JSON.parse(data)
}
function draw(book) {
  displayed = book.revision
  $('revision').textContent = '版本 ' + displayed
  $('page').textContent = book.page
  $('progress').value = book.page
  if (draftRevision === undefined) $('nextPage').value = book.page
}
const host = {
  read() {
    const { page, revision } = load()
    return { page, revision, total: pageCount }
  },
  approve({ page }) {
    const accepted = confirm('允许助手将《山海之间》的书签改为第 ' + page + ' 页吗？')
    if (!accepted) report('你取消了这次保存，书签未改动。')
    return accepted
  },
  save({ page, revision }, ctx) {
    const book = load()
    const id = ctx?.operationId
    if (id && Object.hasOwn(book.receipts, id)) return book.receipts[id]
    if (!Number.isSafeInteger(page) || page < 1 || page > pageCount)
      return { ok: false, code: 'INVALID_PAGE' }
    if (book.revision !== revision) {
      report('书签已变化，请核对最新页码后再保存。', true)
      return { ok: false, code: 'STALE_VERSION' }
    }
    book.page = page
    book.revision++
    const result = {
      ok: true,
      receipt: { page, revision: book.revision },
      modelContent: { page, revision: book.revision, total: pageCount },
    }
    if (id) book.receipts[id] = result
    // One local record for a single browser demo. Use a backend transaction for shared books.
    ctx?.assertActive()
    localStorage.setItem(key, JSON.stringify(book))
    draw(book)
    if (id && $('lose').checked) {
      $('lose').checked = false
      report('书签已保存。模拟回执丢失，请在对话中核对回执。', true)
      throw new Error('Simulated lost receipt')
    }
    report('已保存到第 ' + page + ' 页。')
    return result
  },
  lookup({ operationId }) {
    const book = load()
    const result = book.receipts[operationId]
    if (!result) return { state: 'unknown' }
    draw(book)
    report('已核对，操作当时保存到第 ' + result.receipt.page + ' 页。')
    return { state: 'committed', result }
  },
}

async function start() {
  $('nextPage').max = $('progress').max = $('total').textContent = pageCount
  await assistant(
    scope,
    createBookmarkExtension(host),
    '试着问「还剩多少页？」或说「帮我把书签改到第 42 页」。',
    '手动保存书签。',
  )
  draw(host.read())
  $('nextPage').oninput = () => {
    draftRevision ??= displayed
  }
  $('edit').onsubmit = (e) => {
    e.preventDefault()
    try {
      const result = host.save({ page: $('nextPage').valueAsNumber, revision: draftRevision ?? displayed })
      if (!result.ok) {
        draw(host.read())
        draftRevision = displayed
      } else draftRevision = undefined
    } catch {
      report('无法保存，请检查浏览器的本地存储权限和剩余空间。', true)
    }
  }
  for (const id of ['save', 'lose', 'nextPage']) $(id).disabled = false
}
start().catch((e) => report(e.message, true))
