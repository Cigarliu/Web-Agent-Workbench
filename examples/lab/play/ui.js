export const $ = (id) => document.getElementById(id)
export function download(blob, name) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
const icons = {
  back: 'M20 12H4m7-7-7 7 7 7',
  forward: 'M4 12h16m-7-7 7 7-7 7',
  undo: 'M9 5 3 11l6 6M4 11h10a6 6 0 0 1 6 6',
  redo: 'm15 5 6 6-6 6m5-6H10a6 6 0 0 0-6 6',
  reset: 'M3 11a9 9 0 1 1 2 7M3 4v7h7',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  play: 'M6 4v16l14-8z',
  pause: 'M8 5v14M16 5v14',
  check: 'm4 12 5 5L20 6',
  add: 'M12 4v16M4 12h16',
  flip: 'M12 3v18M3 18h5V6L3 18Zm18 0h-5V6l5 12Z',
  volume: 'M11 4 6 9H3v6h3l5 5zM15 8q4 4 0 8m3-11q7 7 0 14',
  silent: 'M11 4 6 9H3v6h3l5 5zM16 9l6 6m0-6-6 6',
  lock: 'M5 10h14v10H5zM8 10V7a4 4 0 0 1 8 0v3M12 14v2',
  rotate: 'M21 11a9 9 0 1 0-2 7M21 4v7h-7',
  close: 'M6 6l12 12M6 18 18 6',
  spark: 'M11 3Q10 11 3 12q7 1 8 9 1-8 8-9-7-1-8-9ZM19 2v5m-2.5-2.5h5',
}
export function icon(key) {
  return (
    '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' +
    icons[key] +
    '"/></svg>'
  )
}
export const range = (n) => Array.from({ length: n }, (_, i) => i)
export function svg(w, h, body) {
  return (
    '<svg viewBox="0 0 ' +
    w +
    ' ' +
    h +
    '" width="100%" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
    body +
    '</svg>'
  )
}
export function group(x, y, body, extra = '') {
  return '<g transform="translate(' + x + ' ' + y + ') ' + extra + '">' + body + '</g>'
}
export const rect = (x, y, w, h, r, fill, extra = '') =>
  '<rect x="' +
  x +
  '" y="' +
  y +
  '" width="' +
  w +
  '" height="' +
  h +
  '" rx="' +
  r +
  '" fill="' +
  fill +
  '" ' +
  extra +
  '/>'
export const circle = (x, y, r, fill) =>
  '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + fill + '"/>'
export const path = (d, fill, extra = '') => '<path d="' + d + '" fill="' + fill + '" ' + extra + '/>'
export const repeat = (n, fn) => range(n).map(fn).join('')
