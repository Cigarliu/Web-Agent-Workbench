export const MiB = 1024 * 1024
export function size(n) {
  return n < 1024 ? n + ' B' : n < MiB ? (n / 1024).toFixed(1) + ' KB' : (n / MiB).toFixed(1) + ' MB'
}
export function paths(fs, limit = Infinity) {
  const list = [],
    stack = ['']
  let seen = 0
  while (stack.length) {
    const dir = stack.pop()
    for (const name of fs.list(dir || '/')) {
      if (++seen > limit) throw Error('目录条目超过 4000，请先在终端压缩或清理工作区。')
      const path = dir + '/' + name,
        stat = fs.stat(path)
      if (stat?.type === 'dir') stack.push(path)
      if (stat?.type === 'file')
        list.push({
          name: path.slice(1),
          size: stat.size,
          mode: stat.mode,
          stamp: stat.ino + '-' + stat.version + '-' + stat.mtimeMs,
        })
    }
  }
  return list.sort((a, b) => a.name.localeCompare(b.name))
}
export function validateMount(fs) {
  const list = paths(fs, 4000)
  if (list.reduce((n, a) => n + a.size, 0) > 64 * MiB)
    throw Error('单个挂载目录超过 64 MiB，请下载后清理文件。')
  return list
}
export function snapshot(fs) {
  return validateMount(fs).map(({ name, mode }) => ({ name, mode, bytes: fs.readFile('/' + name) }))
}
export function loadFs(fs, items = []) {
  for (const { name, bytes, mode } of items) fs.writeFile('/' + name, bytes, { mode: mode ?? 0o644 })
  return fs
}
export function fileMeta(folders, path) {
  if (!path.startsWith('/')) path = '/workspace/' + path.replace(/^\.\//, '')
  const [, base, ...parts] = path.split('/')
  if (
    !['workspace', 'input'].includes(base) ||
    !parts.length ||
    parts.some((p) => !p || p === '.' || p === '..')
  )
    throw Error('只能读取工作区和原始附件中的普通文件。')
  const fs = folders[base],
    name = parts.join('/')
  let p = ''
  for (const part of parts) {
    p += '/' + part
    if (fs.stat(p)?.type === 'symlink') throw Error('不允许跟随软链接。')
  }
  const info = fs.stat(p)
  if (!info || info.type !== 'file') throw Error('找不到该文件，请先检查路径。')
  return { fs, name, info, path }
}
export function fileAt(folders, input, max = 16 * MiB) {
  const { fs, name, info, path } = fileMeta(folders, input)
  if (info.size > max) throw Error('文件超过 ' + size(max) + '，请先拆分或抽样。')
  return {
    path,
    name,
    bytes: fs.readFile('/' + name),
    stamp: info.ino + '-' + info.version + '-' + info.mtimeMs,
  }
}
export function uniqueName(name, list) {
  let base = name
    .toWellFormed()
    .replace(/[\/\\\u0000-\u001f\u007f]/gu, '_')
    .trim()
  if (!base || /^\.+$/.test(base)) base = 'attachment'
  const i = base.lastIndexOf('.'),
    enc = new TextEncoder(),
    ext = i > 0 && enc.encode(base.slice(i)).length <= 64 ? base.slice(i) : '',
    stem = ext ? base.slice(0, i) : base,
    used = new Set(list)
  for (let k = 1; ; k++) {
    const suffix = (k === 1 ? '' : ' (' + k + ')') + ext
    const bytes = new Uint8Array(255 - enc.encode(suffix).length)
    const { read } = enc.encodeInto(stem, bytes)
    const candidate = stem.slice(0, read) + suffix
    if (!used.has(candidate)) return candidate
  }
}
export function imageType(name) {
  return {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
    svg: 'image/svg+xml',
  }[name.toLowerCase().split('.').pop()]
}
function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}
export async function asImage({ path, name, bytes }) {
  const type = imageType(name)
  if (!type || type === 'image/svg+xml') throw Error('视觉输入支持 PNG、JPG、GIF 和 WebP。')
  if (bytes.length > 6 * MiB) throw Error('用于视觉输入的图片须小于 6 MiB。')
  const url = await dataUrl(new Blob([bytes], { type })),
    image = new Image()
  image.src = url
  await image.decode()
  return { path, url }
}
export async function inspectFile({ path, name, bytes }) {
  const type = imageType(name)
  if (type) {
    const url = await dataUrl(new Blob([bytes], { type })),
      image = new Image()
    image.src = url
    await image.decode().catch(() => {
      throw Error('图片解码失败，请检查文件。')
    })
    return { path, kind: 'image', url, width: image.naturalWidth, height: image.naturalHeight }
  }
  if (bytes.length > 1024 * 1024) throw Error('文本预览仅支持 1 MiB 以内的文件，可下载查看。')
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (text.includes('\x00')) throw Error()
  } catch {
    throw Error('不是 UTF-8 文本，请下载或让助手识别文件。')
  }
  const kind = /\.html?$/i.test(name) ? 'html' : /\.md$/i.test(name) ? 'markdown' : 'text'
  if (kind === 'html') {
    const { default: purify } = await import('dompurify')
    // The iframe adds a second boundary: opaque origin, no JS or outbound requests.
    text =
      "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'\">" +
      purify.sanitize(text, {
        WHOLE_DOCUMENT: true,
        FORBID_TAGS: [
          'script',
          'form',
          'meta',
          'link',
          'base',
          'iframe',
          'object',
          'embed',
          'video',
          'audio',
        ],
        FORBID_ATTR: ['src', 'href', 'xlink:href', 'srcset', 'srcdoc', 'action', 'formaction', 'target'],
      })
  }
  return { path, kind, text, characters: text.length }
}
