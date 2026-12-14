import { box, furniture, names, conflict } from './room.js'
import { $, icon, group, rect, circle, path, repeat } from './ui.js'
export const colors = {
  sage: ['鼠尾草', '#528575', '#95bca6'],
  rust: ['陶土', '#ad573b', '#de9873'],
  blue: ['雾蓝', '#4c739c', '#95b5d4'],
}
export function piece(id, theme = 'sage') {
  const [, base, seat] = colors[theme],
    cream = '#ffe9ba',
    wood = '#c68953'
  const dim = '#00000020'
  switch (id) {
    case 'sofa':
      return (
        rect(0, 1, 200, 97, 16, base) +
        rect(14, 10, 172, 80, 12, dim) +
        repeat(2, (i) => rect(18 + i * 83, 15, 81, 78, 10, seat)) +
        rect(5, 5, 190, 19, 9, seat) +
        rect(1, 22, 16, 69, 8, base) +
        rect(183, 22, 16, 69, 8, base) +
        group(26, 23, rect(0, 0, 33, 33, 7, cream) + rect(14, 0, 5, 33, 1, '#e8b566'), 'rotate(14)') +
        group(139, 31, rect(0, 0, 32, 32, 6, '#fcf8ee'), 'rotate(-12)')
      )
    case 'plant':
      return (
        circle(25, 25, 20, '#af7046') +
        circle(25, 25, 16, '#623a2b') +
        repeat(8, (i) =>
          group(
            25,
            25,
            path('M0 0Q-15 -8 0 -25Q15 -10 0 0', i % 2 ? '#568457' : '#356849') +
              path('M0 0V-17', 'none', 'stroke="#a6bd84" stroke-width="1.4"'),
            'rotate(' + i * 45 + ')',
          ),
        )
      )
    case 'table':
      return (
        rect(1, 2, 98, 46, 23, wood) +
        rect(2, 1, 96, 43, 22, '#e8b47a') +
        group(29, 11, rect(0, 0, 16, 24, 1, 'white') + rect(0, 0, 15, 22, 1, base), 'rotate(-8)') +
        circle(67, 24, 10, '#fff3dc') +
        circle(67, 24, 7, '#714936')
      )
    case 'desk':
      return (
        rect(0, 0, 150, 62, 5, wood) +
        rect(1, 0, 148, 58, 5, '#e7b87e') +
        rect(49, 16, 51, 33, 2, '#fffff5') +
        rect(52, 18, 45, 24, 1, '#79777a') +
        rect(41, 10, 67, 7, 3, '#484848') +
        rect(15, 17, 23, 31, 2, '#fcf6e4') +
        circle(128, 25, 11, base) +
        circle(128, 25, 7, '#fff4bc') +
        rect(50, 60, 50, 37, 12, '#805b45') +
        rect(51, 58, 48, 30, 10, '#bf855e')
      )
    case 'chair':
      return (
        rect(2, 2, 96, 96, 24, base) +
        rect(15, 9, 70, 72, 13, seat) +
        rect(9, 79, 82, 16, 8, seat) +
        group(31, 39, rect(0, 0, 37, 37, 8, cream), 'rotate(-14)')
      )
    case 'shelf':
      return (
        rect(1, 1, 148, 48, 4, wood) +
        rect(6, 6, 138, 37, 2, '#704831') +
        repeat(15, (i) =>
          rect(
            8 + i * 9,
            9 + (i % 3) * 2,
            8,
            31 - (i % 3) * 2,
            1,
            [cream, base, '#b85846', seat, '#eee3db'][i % 5],
          ),
        )
      )
  }
}
export function floor() {
  return (
    '<defs><pattern id="floor" width="120" height="40" patternUnits="userSpaceOnUse">' +
    rect(0, 0, 120, 40, 0, '#f4e1c4') +
    path('M0 0H120V20H0ZM54 20V40H174', 'none', 'stroke="#debf96" opacity=".55"') +
    '</pattern></defs>' +
    rect(0, 0, 600, 400, 0, 'url(#floor)') +
    rect(34, 79, 274, 223, 20, '#fff5db') +
    rect(44, 89, 254, 203, 15, 'none', 'stroke="#e2b97b" stroke-width="3" stroke-dasharray="2 6"') +
    repeat(13, (i) =>
      path('M' + i * 50 + ' 0v400 M0 ' + i * 50 + 'h600', 'none', 'stroke="#75523c" opacity=".13"'),
    ) +
    rect(50, 350, 100, 50, 0, '#fffaf2') +
    path(
      'M53 397V352Q98 352 98 397M147 397V352Q102 352 102 397',
      'none',
      'stroke="#ceb99f" stroke-width="1.8"',
    ) +
    '<text x="100" y="388" font-size="14" text-anchor="middle" fill="#8d7456">入口</text>' +
    rect(300, 0, 170, 8, 0, '#87b8c3') +
    rect(594, 110, 6, 100, 0, '#87b8c3')
  )
}
export function mount(node, c) {
  node.innerHTML =
    '<div class="tools"><div class="palette">' +
    Object.entries(colors)
      .map(
        ([id, [name, color]]) =>
          '<button data-color="' + id + '" style="--color:' + color + '"><i></i>' + name + '</button>',
      )
      .join('') +
    '</div><small>6 × 4 m · 每格 50 cm</small></div><div class="floor"><svg id="plan" viewBox="0 0 600 400" tabindex="0" role="group" aria-label="房间平面图，用方向键移动所选家具">' +
    floor() +
    '<g id="items"></g></svg></div><div class="tools"><select aria-label="家具" id="selection">' +
    names.map((k) => '<option value="' + k + '">' + furniture[k][0] + '</option>').join('') +
    '</select><small id="pos"></small><div class="row"><button id="rotate">' +
    icon('rotate') +
    '旋转</button><button id="lock"></button></div></div><div id="nudge" class="row"></div>'
  const plan = $('plan'),
    select = $('selection')
  let drag,
    selected = 'sofa',
    state
  function draw() {
    const s = drag?.preview || state
    $('items').innerHTML = names
      .slice()
      .sort((a, b) => Number(a === selected) - Number(b === selected))
      .map((id) => {
        const { x, y, w, h } = box(s, id),
          { locked, r } = s.items[id],
          [, a, b] = furniture[id]
        return (
          '<g data-item="' +
          id +
          '" class="piece" transform="translate(' +
          x * 50 +
          ' ' +
          y * 50 +
          ')"><title>' +
          furniture[id][0] +
          '</title>' +
          rect(0, 0, w * 50, h * 50, 0, 'transparent') +
          group(w * 25, h * 25, group(-a * 25, -b * 25, piece(id, s.palette)), 'rotate(' + r * 90 + ')') +
          (id === selected
            ? rect(
                1,
                1,
                w * 50 - 2,
                h * 50 - 2,
                7,
                'none',
                'stroke="' +
                  (drag?.issue ? '#d62525' : '#2862ea') +
                  '" stroke-dasharray="7 4" stroke-width="3"',
              )
            : '') +
          (locked
            ? circle(12, 12, 11, '#253c39') +
              path('M8 12h8v6H8zM9 12V9a3 3 0 0 1 6 0v3', 'none', 'stroke="white" stroke-width="1.6"')
            : '') +
          '</g>'
        )
      })
      .join('')
    const { x, y } = s.items[selected],
      pinned = s.items[selected].locked
    select.value = selected
    $('pos').textContent = drag?.issue || 'X ' + x + ' · Y ' + y
    $('rotate').disabled = pinned
    $('lock').innerHTML = icon('lock') + (pinned ? '解锁' : '固定')
    for (const b of node.querySelectorAll('[data-color]'))
      b.setAttribute('aria-pressed', s.palette === b.dataset.color)
    for (const b of $('nudge').children) b.disabled = pinned
  }
  function cancel() {
    drag = null
    draw()
  }
  function move(dx, dy) {
    const { x, y } = state.items[selected]
    if (x + dx < 0 || y + dy < 0 || x + dx > 11 || y + dy > 7) return c.say('已到房间边缘。', true)
    c.act('move_piece', { item: selected, x: x + dx, y: y + dy })
  }
  const keys = {
    ArrowLeft: [-1, 0, '←'],
    ArrowUp: [0, -1, '↑'],
    ArrowDown: [0, 1, '↓'],
    ArrowRight: [1, 0, '→'],
  }
  for (const [x, y, t] of Object.values(keys)) {
    const b = document.createElement('button')
    b.textContent = t
    b.setAttribute('aria-label', '移动 ' + t)
    b.onclick = () => move(x, y)
    $('nudge').append(b)
  }
  plan.onkeydown = (e) => {
    if (Object.hasOwn(keys, e.key)) {
      e.preventDefault()
      move(...keys[e.key])
    } else if (e.key === 'Escape') cancel()
  }
  select.onchange = () => {
    selected = select.value
    cancel()
  }
  $('lock').onclick = () =>
    c.act('pin_piece', { item: selected, state: state.items[selected].locked ? 'unlock' : 'lock' })
  $('rotate').onclick = () => c.act('rotate_piece', { item: selected })
  for (const b of node.querySelectorAll('[data-color]'))
    b.onclick = () => c.act('set_palette', { palette: b.dataset.color })
  plan.onpointerdown = (e) => {
    const el = e.target.closest('[data-item]')
    if (!el || !e.isPrimary || e.button !== 0) return
    plan.focus({ preventScroll: true })
    selected = el.dataset.item
    if (state.items[selected].locked) {
      cancel()
      c.say('已固定，先解锁再移动。')
      return
    }
    plan.setPointerCapture(e.pointerId)
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      base: state,
      version: c.version(),
      preview: structuredClone(state),
    }
    draw()
  }
  plan.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return
    const unit = plan.getBoundingClientRect().width / 12,
      p = drag.preview.items[selected],
      old = drag.base.items[selected]
    p.x = old.x + Math.round((e.clientX - drag.x) / unit)
    p.y = old.y + Math.round((e.clientY - drag.y) / unit)
    drag.issue = conflict(drag.preview, selected)
    draw()
  }
  plan.onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return
    const { base, preview, issue, version } = drag,
      { x, y } = preview.items[selected]
    cancel()
    if (issue) return c.say(issue + '，已放回原处。', true)
    if (x !== base.items[selected].x || y !== base.items[selected].y)
      c.act('move_piece', { item: selected, x, y }, version)
  }
  plan.onpointercancel = cancel
  return (s) => {
    state = s
    draw()
  }
}
