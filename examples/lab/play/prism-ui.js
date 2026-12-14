import { beam, solve, levels, labels } from './prism.js'
import { $, icon, repeat, rect, path, circle, group, svg } from './ui.js'
export function board(s) {
  const { path: points, lit } = beam(s),
    { tiles, rocks, goal, entry } = levels[s.level - 1]
  const pt = ([x, y]) => [82 + x * 64, 38 + y * 64]
  const line = 'M' + points.map(pt).join('L')
  const [tx, ty] = pt([9, goal])
  return svg(
    676,
    396,
    repeat(54, (i) => {
      const [x, y] = pt([i % 9, Math.floor(i / 9)])
      return (
        rect(x - 29, y - 29, 58, 58, 11, '#ffffff09', 'stroke="#ffffff0d"') + circle(x, y, 1.7, '#ffffff36')
      )
    }) +
      rocks
        .map((p) =>
          group(
            ...pt(p),
            rect(-26, -26, 52, 52, 10, '#36334d', 'stroke="#716989" stroke-width="1.5"') +
              path('M-15 12L12 -15M-6 18 18 -6M-18 3 3 -18', 'none', 'stroke="#665d7e" stroke-width="4"'),
          ),
        )
        .join('') +
      group(
        18,
        pt([0, entry])[1],
        rect(-14, -19, 32, 38, 8, '#e9a852') + rect(9, -12, 14, 24, 5, '#fff1bb'),
      ) +
      circle(tx, ty, 19, lit ? '#ffe693' : '#41385b') +
      circle(tx, ty, 15, '#221e39') +
      circle(tx, ty, 10, lit ? '#fff2c2' : '#ab8bf6') +
      path(line, 'none', 'stroke="#ffbb6b" stroke-width="12" opacity=".15"') +
      path(line, 'none', 'stroke="#ffc962" stroke-width="5" stroke-linejoin="round"') +
      path(line, 'none', 'stroke="#fffde8" stroke-width="2.3" class="ray"') +
      tiles
        .map((p, i) =>
          group(
            ...pt(p),
            circle(0, 0, 24, '#cab7ff14') +
              circle(0, 0, 12, '#cab7ff1d') +
              group(
                0,
                0,
                rect(-5, -27, 10, 54, 5, '#d7ecff', 'stroke="#8abaff" stroke-width="2"') +
                  rect(-1, -25, 4, 50, 2, '#fff'),
                'rotate(' + (s.bits[i] === '0' ? 45 : -45) + ')',
              ) +
              '<text fill="#ede8ff" x="-28" y="-16" font-size="14" font-weight="800" stroke="#30234d" stroke-width="4" paint-order="stroke">' +
              labels[i] +
              '</text>',
          ),
        )
        .join(''),
  )
}
export function mount(node, c) {
  node.innerHTML =
    '<div class="tools"><div class="row">' +
    levels
      .map(({ name }, i) => '<button data-level="' + (i + 1) + '">0' + (i + 1) + ' ' + name + '</button>')
      .join('') +
    '</div><b id="moves"></b></div><div id="scene"><div id="rays"></div><div id="mirrors"></div></div><div class="tools"><p id="result" role="status"></p><button id="tip"></button></div>'
  let state
  $('tip').onclick = () => {
    if (beam(state).lit) {
      if (state.level < 3) c.act('choose_level', { level: state.level + 1 })
      else c.act('choose_level', { level: 1 })
      return
    }
    const tile = solve(state)[0]
    $('result').textContent = '试试转动 ' + tile + ' 镜，看看光往哪儿走。'
    node.querySelector('[data-tile="' + tile + '"]').classList.add('hint')
  }
  for (const b of node.querySelectorAll('[data-level]'))
    b.onclick = () => c.act('choose_level', { level: +b.dataset.level })
  return (s) => {
    const previous = state
    state = s
    const { hits, lit } = beam(s)
    $('rays').innerHTML = board(s)
    if (previous?.level !== s.level) {
      $('mirrors').replaceChildren()
      for (const [i, [x, y]] of levels[s.level - 1].tiles.entries()) {
        const b = document.createElement('button')
        b.dataset.tile = labels[i]
        b.style.left = (82 + x * 64) / 6.76 + '%'
        b.style.top = (38 + y * 64) / 3.96 + '%'
        b.onclick = () => c.act('flip_mirror', { tile: labels[i] })
        $('mirrors').append(b)
      }
    }
    for (const [i, b] of [...$('mirrors').children].entries()) {
      b.classList.remove('hint')
      b.setAttribute(
        'aria-label',
        '翻转 ' + labels[i] + ' 镜，当前' + (s.bits[i] === '1' ? '向右下' : '向右上'),
      )
    }
    for (const b of node.querySelectorAll('[data-level]')) {
      const active = +b.dataset.level === s.level
      b.setAttribute('aria-pressed', active)
      b.disabled = active
    }
    $('moves').textContent = s.moves + ' 步'
    $('result').textContent = lit
      ? s.level === 3
        ? '终点亮了，最后一关完成！'
        : '光路已接通！'
      : '光路  ·  ' + hits.join('  →  ')
    $('scene').classList.toggle('lit', lit)
    $('tip').innerHTML = lit
      ? (s.level === 3 ? '从头再玩' : '下一关') + icon('forward')
      : icon('spark') + '给我提示'
  }
}
