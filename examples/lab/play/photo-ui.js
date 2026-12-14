import { controls, looks } from './photo.js'
import { $, download, icon } from './ui.js'
export function landscape(canvas) {
  const g = canvas.getContext('2d'),
    w = 1200,
    h = 780
  canvas.width = w
  canvas.height = h
  let seed = 101
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const gradient = (y, end, ...colors) => {
    const grad = g.createLinearGradient(0, y, 0, end)
    colors.forEach((color, i) => grad.addColorStop(i / (colors.length - 1), color))
    return grad
  }
  const polygon = (color, points) => {
    g.fillStyle = color
    g.beginPath()
    points.forEach(([x, y]) => g.lineTo(x, y))
    g.closePath()
    g.fill()
  }
  g.fillStyle = gradient(0, 420, '#76aebe', '#fed2ac', '#f9daab')
  g.fillRect(0, 0, w, h)
  g.fillStyle = '#fff8de'
  g.beginPath()
  g.arc(829, 194, 71, 0, Math.PI * 2)
  g.fill()
  const mountain = (color, points, rough, snow) => {
    const ridge = []
    let n = 0
    for (let i = 0; i < points.length - 1; i++) {
      const [x, y] = points[i],
        [u, v] = points[i + 1]
      for (let j = x; j < u; j += 2) {
        n = n * 0.94 + (rand() - 0.5) * rough
        ridge.push([j, y + ((j - x) * (v - y)) / (u - x) + n])
      }
    }
    polygon(color, [...ridge, [w, 505], [0, 505]])
    if (snow)
      for (let i = 4; i < ridge.length; i += 3) {
        const [x, y] = ridge[i]
        if (y < 246)
          polygon('rgba(255,246,218,.64)', [
            ridge[i - 4],
            [x, y],
            [x - (246 - y) * rand() * 0.65, y + rand() * (246 - y) * 0.81],
          ])
      }
  }
  mountain(
    '#a994a0',
    [
      [0, 255],
      [120, 147],
      [160, 197],
      [210, 163],
      [380, 288],
      [494, 219],
      [535, 238],
      [637, 139],
      [701, 216],
      [763, 192],
      [908, 301],
      [1079, 141],
      [1200, 207],
    ],
    8,
    true,
  )
  mountain(
    '#747e97',
    [
      [0, 136],
      [185, 217],
      [248, 282],
      [314, 250],
      [430, 334],
      [513, 295],
      [628, 320],
      [705, 281],
      [838, 320],
      [1200, 142],
    ],
    6,
  )
  mountain(
    '#405e73',
    [
      [0, 224],
      [367, 352],
      [500, 344],
      [622, 376],
      [789, 372],
      [1200, 242],
    ],
    4,
  )
  const lake = 418
  g.save()
  g.translate(0, lake * 2)
  g.scale(1, -1)
  g.globalAlpha = 0.8
  g.drawImage(canvas, 0, 0, w, lake, 0, 0, w, lake)
  g.restore()
  g.fillStyle = gradient(lake, h, '#99c8c331', '#337585ad', '#16455b')
  g.fillRect(0, lake, w, h - lake)
  for (let i = 0; i < 2700; i++) {
    const y = rand() * (h - lake),
      x = rand() * w
    g.fillStyle = Math.abs(x - 810) < 24 + y * 0.62 ? '#ffdaa355' : '#badee52e'
    g.fillRect(x, lake + y, rand() * 45, rand() * 2 + 0.5)
  }
  function tree(x, y, size, color) {
    g.fillStyle = color
    g.fillRect(x - size * 0.012, y - size, size * 0.024, size)
    for (let i = 0; i < 11; i++) {
      const a = size * (0.04 + i * 0.091),
        b = (0.2 + rand() * 0.12) * a
      polygon(color, [
        [x, y - size + a * 0.69 - 6],
        [x + b, y - size + a],
        [x, y - size + a * 0.92],
        [x - b, y - size + a * 1.08],
      ])
    }
  }
  for (let side = 0; side < 2; side++) {
    g.save()
    if (side) {
      g.translate(w, 28)
      g.scale(-1, 1)
    }
    const n = side ? 335 : 605
    polygon('#204356', [
      [0, 327],
      [n, 416],
      [0, 485],
    ])
    for (let i = 0; i < 290; i++) {
      const x = rand() * n
      tree(x, 420 + rand() * 14 - (x / n) * 12, (1 - x / n) * (50 + rand() * 125) + 6, '#204356')
    }
    g.restore()
  }
  const dark = '#112f41'
  polygon(dark, [
    [0, 572],
    [432, 780],
    [0, 780],
  ])
  polygon(dark, [
    [970, 780],
    [1200, 605],
    [1200, 780],
  ])
  for (let i = 0; i < 120; i++) {
    const x = rand() * 317
    tree(x, 650 + x * 0.49, rand() * (440 - x) + 80, dark)
    tree(w - x * 0.58, 690 + x * 0.43, rand() * 304 + 42, dark)
  }
  const sail = 700
  polygon('#fff4d8', [
    [sail, 441],
    [sail, 518],
    [sail - 38, 518],
  ])
  polygon('#edb489', [
    [sail + 5, 459],
    [sail + 32, 518],
    [sail + 5, 518],
  ])
  polygon('#303a49', [
    [652, 522],
    [744, 522],
    [731, 535],
    [669, 535],
  ])
  polygon('#fff1ce60', [
    [664, 545],
    [698, 602],
    [713, 545],
  ])
  for (let i = 0; i < 5; i++) {
    const x = 430 + rand() * 135,
      y = 85 + rand() * 50
    g.strokeStyle = '#4a5864'
    g.lineWidth = 2
    g.beginPath()
    g.moveTo(x - 10, y)
    g.quadraticCurveTo(x - 3, y, x, y + 6)
    g.quadraticCurveTo(x + 2, y, x + 9, y + 1)
    g.stroke()
  }
  const image = g.getImageData(0, 0, w, h)
  for (let i = 0; i < image.data.length; i += 4) {
    const d = (rand() - 0.5) * 12
    for (let j = 0; j < 3; j++) image.data[i + j] += d
  }
  g.putImageData(image, 0, 0)
}
export function adjust(input, { light, contrast, color, warm }) {
  const out = new Uint8ClampedArray(input.length)
  const l = Math.pow(2, light / 70),
    k = 1 + contrast / 105,
    f = 1 + color / 100
  for (let i = 0; i < input.length; i += 4) {
    const gray = input[i] * 0.299 + input[i + 1] * 0.587 + input[i + 2] * 0.114
    for (let j = 0; j < 3; j++)
      out[i + j] = ((gray + (input[i + j] - gray) * f) * l - 128) * k + 128 + (1 - j) * warm * 0.57
    out[i + 3] = input[i + 3]
  }
  return out
}
export function mount(node, c) {
  node.innerHTML =
    '<div class="tools"><input id="file" type="file" accept="image/png,image/jpeg,image/webp" hidden><button id="pick">' +
    icon('add') +
    '打开照片</button><small id="size"></small><div class="row"><button id="flip" aria-label="水平翻转">' +
    icon('flip') +
    '</button><button class="primary" id="png">' +
    icon('download') +
    '保存 PNG</button></div></div><div class="editor"><div id="drop"><div id="picture"><canvas id="before"></canvas><canvas id="after"></canvas><span class="split"><i>↔</i></span><b>原图</b><b>调整后</b><input id="compare" aria-label="拖动对比原图" type="range" min="0" max="100" value="43"></div></div><div class="sliders">' +
    Object.entries(controls)
      .map(
        ([k, t]) =>
          '<label>' +
          t +
          '<output id="val-' +
          k +
          '"></output><input type="range" aria-label="' +
          t +
          '" id="' +
          k +
          '" min="-100" max="100"></label>',
      )
      .join('') +
    '</div></div><div class="row looks">' +
    Object.entries(looks)
      .map(
        ([k, [t]]) =>
          '<button data-look="' + k + '"><canvas width="124" height="78"></canvas>' + t + '</button>',
      )
      .join('') +
    '</div><div class="tools"><small>浏览器本地保存 · 最长边 1920 px · 助手仅读取参数和尺寸</small><button id="erase" hidden>清除本机照片</button></div>'
  let state,
    input,
    generation = 0,
    pending = null,
    animation
  const before = $('before'),
    after = $('after'),
    photo = $('picture'),
    compare = $('compare'),
    png = $('png')
  compare.oninput = () => photo.style.setProperty('--split', compare.value + '%')
  compare.oninput()
  function apply(tone) {
    if (!input) return
    const g = after.getContext('2d')
    g.putImageData(new ImageData(adjust(input, tone), before.width, before.height), 0, 0)
  }
  const ranges = Object.keys(controls)
  for (const k of ranges) {
    const el = $(k)
    el.oninput = () => {
      pending ??= { key: k, version: c.version() }
      $('val-' + k).textContent = el.value
      cancelAnimationFrame(animation)
      animation = requestAnimationFrame(() => apply({ ...state.tone, [k]: +el.value }))
    }
    el.onchange = () => {
      cancelAnimationFrame(animation)
      const version = pending?.version
      pending = null
      c.act('set_tone', { field: k, value: +el.value }, version)
    }
    el.onpointercancel = () => {
      cancelAnimationFrame(animation)
      pending = null
      refresh(state)
    }
  }
  for (const b of node.querySelectorAll('[data-look]'))
    b.onclick = () => c.act('apply_look', { look: b.dataset.look })
  $('flip').onclick = () => c.act('mirror', { mode: state.flipped ? 'normal' : 'flip' })
  $('erase').onclick = () => {
    if (confirm('清除这间暗房的所有本地照片和编辑历史？清除后无法撤销。')) c.act('erase')
  }
  $('pick').onclick = () => $('file').click()
  $('file').onchange = (e) => {
    load(e.target.files[0])
    e.target.value = ''
  }
  async function load(file) {
    if (!file) return
    const version = c.version()
    if (file.size > 16 * 1024 * 1024 || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
      return c.say('请选择 16 MB 以内的 PNG、JPEG 或 WebP 图片。', true)
    let image
    try {
      image = await createImageBitmap(file)
      const ratio = Math.min(1, 1920 / Math.max(image.width, image.height))
      const tmp = document.createElement('canvas')
      tmp.width = Math.max(1, Math.round(image.width * ratio))
      tmp.height = Math.max(1, Math.round(image.height * ratio))
      tmp.getContext('2d').drawImage(image, 0, 0, tmp.width, tmp.height)
      const blob = await new Promise((resolve) => tmp.toBlob(resolve))
      if (!blob) throw Error()
      await c.act('import', { width: tmp.width, height: tmp.height, blob }, version)
    } catch {
      c.say('不能读取这张图片，原图已保留。', true)
    } finally {
      image?.close()
    }
  }
  node.ondragover = (e) => e.preventDefault()
  node.ondrop = (e) => {
    e.preventDefault()
    load(e.dataTransfer.files[0])
  }
  png.onclick = () => {
    const result = document.createElement('canvas')
    result.width = after.width
    result.height = after.height
    const g = result.getContext('2d')
    if (state.flipped) {
      g.translate(after.width, 0)
      g.scale(-1, 1)
    }
    g.drawImage(after, 0, 0)
    result.toBlob((blob) => (blob ? download(blob, 'lightroom.png') : c.say('导出失败。', true)))
  }
  const sample = document.createElement('canvas')
  landscape(sample)
  async function refresh(s, snapshot) {
    if (snapshot) $('erase').hidden = !snapshot.hasPhotos
    const rev = ++generation
    state = s
    png.disabled = true
    for (const k of ranges) if (pending?.key !== k) $(k).value = $('val-' + k).textContent = s.tone[k]
    $('size').textContent = s.width + ' × ' + s.height
    $('flip').setAttribute('aria-pressed', s.flipped)
    let img
    try {
      img = s.blob ? await createImageBitmap(s.blob) : sample
      if (rev !== generation) return
      before.width = after.width = s.width
      before.height = after.height = s.height
      const g = before.getContext('2d', { willReadFrequently: true })
      g.drawImage(img, 0, 0)
      input = g.getImageData(0, 0, s.width, s.height).data
      apply(s.tone)
      photo.style.setProperty('--ratio', s.width / s.height)
      photo.classList.toggle('flipped', s.flipped)
      for (const b of node.querySelectorAll('[data-look]')) {
        const el = b.firstElementChild,
          thumb = el.getContext('2d', { willReadFrequently: true }),
          k = b.dataset.look
        const scale = Math.max(el.width / s.width, el.height / s.height),
          w = s.width * scale,
          h = s.height * scale
        thumb.clearRect(0, 0, el.width, el.height)
        thumb.drawImage(img, (el.width - w) / 2, (el.height - h) / 2, w, h)
        const tone = Object.fromEntries(ranges.map((f, i) => [f, looks[k][i + 1]]))
        thumb.putImageData(
          new ImageData(
            adjust(thumb.getImageData(0, 0, el.width, el.height).data, tone),
            el.width,
            el.height,
          ),
          0,
          0,
        )
        b.setAttribute(
          'aria-pressed',
          ranges.every((f) => tone[f] === s.tone[f]),
        )
      }
      png.disabled = false
    } catch {
      c.say('无法显示图片。请撤销或重新打开。', true)
    } finally {
      img?.close?.()
    }
  }
  return refresh
}
