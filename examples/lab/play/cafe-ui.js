import { drink, ingredients, remaining } from './cafe.js'
import { $, icon, group, svg, rect, path, circle } from './ui.js'
export function cup(layers) {
  const glass = 'M62 81 L80 216Q82 232 100 232H180Q198 232 200 216L218 81Z'
  return svg(
    280,
    264,
    '<ellipse cx="144" cy="237" rx="109" ry="13" fill="#68351c29"/>' +
      path('M205 110C282 92 271 188 195 190', 'none', 'stroke="#fdf7e6" stroke-width="16"') +
      path(glass, '#fffcf354', 'stroke="#fffcf4" stroke-width="7"') +
      '<clipPath id="glass">' +
      path(glass, '#fff') +
      '</clipPath><g clip-path="url(#glass)">' +
      layers
        .map((k, i) => {
          const y = 228 - (i + 1) * (142 / Math.max(layers.length, 3))
          const color = ingredients[k][1]
          return (
            rect(55, y, 174, 142 / Math.max(layers.length, 3) + 2, 0, color) +
            '<ellipse cx="140" cy="' +
            y +
            '" rx="84" ry="6" fill="' +
            color +
            '"/>' +
            rect(64, y, 155, 4, 0, '#ffffff47')
          )
        })
        .join('') +
      '</g>' +
      path(glass, 'none', 'stroke="#fffbed" stroke-width="6"') +
      path('M80 101L92 207', 'none', 'stroke="#fff" opacity=".56" stroke-width="6" stroke-linecap="round"') +
      '<ellipse cx="140" cy="81" rx="79" ry="9" fill="none" stroke="#fffbed" stroke-width="5"/>' +
      (layers.length
        ? group(
            124,
            67,
            path(
              'M0 0Q-10 -14 0 -24T0 -46 M25 1Q13 -11 24 -21T23 -38',
              'none',
              'stroke="#fff9e1" stroke-width="4" stroke-linecap="round" class="steam"',
            ),
          )
        : ''),
  )
}
export function mount(node, c) {
  node.innerHTML =
    '<div class="tools"><b id="score"></b><span id="clock"></span><button id="shift"></button></div><div id="orders"></div><div class="bar"><div class="shelf"></div><div id="cup" role="img"></div><div id="mix"><strong></strong><span></span><div class="row"><button id="pour" class="primary">出杯</button><button id="empty">倒掉</button></div></div></div><div id="ingredients">' +
    Object.entries(ingredients)
      .map(
        ([k, [t, col]]) =>
          '<button data-ingredient="' + k + '" style="--tint:' + col + '"><i></i>' + t + '</button>',
      )
      .join('') +
    '</div>'
  const cupNode = $('cup')
  let state,
    selected = 1,
    drag
  function choose(order) {
    selected = order
    for (const b of $('orders').children) b.setAttribute('aria-pressed', +b.dataset.order === selected)
    $('pour').textContent = '交给 ' + selected + ' 号'
  }
  function clock() {
    const secs = remaining(state),
      end = secs === 0
    if (end) {
      $('undo').disabled = true
      $('redo').disabled = true
    }
    $('clock').textContent =
      secs == null ? '自由练习' : end ? '时间到！完成 ' + state.served.length + ' 杯' : '剩余 ' + secs + ' 秒'
    $('shift').textContent = secs == null ? '开始 90 秒挑战' : end ? '再来一轮' : '结束挑战'
    $('pour').disabled = $('empty').disabled = end || !state.cup.length
    for (const b of $('ingredients').children) b.disabled = end || state.cup.length >= 4
  }
  $('shift').onclick = () => {
    const restart = !state.deadline || remaining(state) === 0
    if (
      confirm(
        (restart ? '开启 90 秒挑战，计时期间刷新仍会继续。' : '回到自由练习。') +
          '本轮进度和撤销记录将清空。',
      )
    )
      c.act(restart ? 'shift' : 'reset')
  }
  const timer = setInterval(() => {
    if (state) clock()
  }, 250)
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) clearInterval(timer)
  })
  for (const b of $('ingredients').children)
    b.onclick = () => c.act('add_ingredient', { ingredient: b.dataset.ingredient })
  $('empty').onclick = () => c.act('clear_cup')
  $('pour').onclick = () => c.act('serve_order', { order: selected })
  function clear() {
    drag = null
    cupNode.style.transform = ''
    cupNode.classList.remove('moving')
    for (const b of $('orders').children) b.classList.remove('over')
  }
  cupNode.onpointerdown = (e) => {
    if (!e.isPrimary || e.button || !state.cup.length || remaining(state) === 0) return
    cupNode.setPointerCapture(e.pointerId)
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, version: c.version() }
    cupNode.classList.add('moving')
  }
  const target = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-order]')
  cupNode.onpointermove = (e) => {
    if (drag?.id !== e.pointerId) return
    cupNode.style.transform = 'translate(' + (e.clientX - drag.x) + 'px,' + (e.clientY - drag.y) + 'px)'
    const hit = target(e)
    for (const b of $('orders').children) b.classList.toggle('over', b === hit)
  }
  cupNode.onpointerup = (e) => {
    if (drag?.id !== e.pointerId) return
    const order = +target(e)?.dataset.order,
      version = drag.version
    clear()
    if (order) c.act('serve_order', { order }, version)
  }
  cupNode.onpointercancel = clear
  const recipe = (keys) => keys.map((k) => ingredients[k][0]).join(' → ')
  return (s, snapshot) => {
    const op = snapshot.events.at(-1)?.name
    if (state?.deadline !== s.deadline || op === 'shift' || op === 'reset') selected = s.orders[0]
    state = s
    $('orders').innerHTML = s.orders
      .map((n) => {
        const [title, keys] = drink(n)
        return (
          '<button data-order="' +
          n +
          '"><small>NO. ' +
          String(n).padStart(2, '0') +
          '</small><b>' +
          title +
          '</b><span>' +
          recipe(keys) +
          '</span></button>'
        )
      })
      .join('')
    for (const b of $('orders').children) b.onclick = () => choose(+b.dataset.order)
    choose(s.orders.includes(selected) ? selected : s.orders[0])
    $('score').textContent = '已完成 ' + s.served.length + ' 杯'
    cupNode.innerHTML = cup(s.cup)
    cupNode.setAttribute('aria-label', s.cup.length ? recipe(s.cup) : '空杯')
    $('mix').firstElementChild.textContent = s.cup.length ? '杯中配料' : '从空杯开始'
    $('mix').children[1].textContent = s.cup.length ? recipe(s.cup) : '点击下方的原料'
    clock()
  }
}
