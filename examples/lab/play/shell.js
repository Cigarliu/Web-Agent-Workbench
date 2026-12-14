import { describe } from './confirm.js'
import { product as room } from './room.js'
import { product as beat } from './beat.js'
import { product as photo } from './photo.js'
import { product as prism, beam } from './prism.js'
import { product as cafe } from './cafe.js'
import { mount as roomView } from './room-ui.js'
import { mount as beatView } from './beat-ui.js'
import { mount as photoView } from './photo-ui.js'
import { mount as prismView } from './prism-ui.js'
import { mount as cafeView } from './cafe-ui.js'
import { $, icon } from './ui.js'
import { gallery, fillPoster } from './posters.js'
const products = [room, beat, photo, prism, cafe]
const views = { room: roomView, beat: beatView, photo: photoView, prism: prismView, cafe: cafeView }
const goals = {
  room: [
    [
      '移动一件家具',
      (s) =>
        Object.entries(s.items).some(
          ([k, v]) => v.x !== room.initial().items[k].x || v.y !== room.initial().items[k].y,
        ),
    ],
    ['固定任意一件家具', (s) => Object.values(s.items).some((x) => x.locked)],
    ['试试雾蓝配色', (s) => s.palette === 'blue'],
  ],
  beat: [
    ['为底鼓多加一拍', (s) => s.lines.kick.split('1').length > 5],
    ['速度调到 110 BPM 以上', (s) => s.bpm > 110],
    ['让木琴静音', (s) => s.muted.includes('bell')],
  ],
  photo: [
    ['把色温调到冷色', (s) => s.tone.warm < 0],
    ['增加对比度到 25 以上', (s) => s.tone.contrast > 25],
    ['试试水平翻转', (s) => s.flipped],
  ],
  prism: [
    ['让光经过第二面镜子', (s) => beam(s).hits.length >= 2],
    ['光经过至少 4 面镜子', (s) => beam(s).hits.length >= 4],
    ['点亮右侧圆环', (s) => beam(s).lit],
  ],
  cafe: [
    ['按小票完成一杯', (s) => s.served.length > 0],
    ['完成三杯', (s) => s.served.length >= 3],
    ['本轮不浪费原料完成四杯', (s) => s.served.length >= 4 && !s.discarded],
  ],
}
const how = {
  room: '格子里放不下时，家具会回到原位。点家具再按方向键，也可用下方箭头逐格移动。',
  beat: '沿一行滑动可以一次写多拍。点音轨名静音，再点一次恢复。按 WAV 保存一小节。',
  photo: '调色只改变分界线右侧。保存时导出完整调整版。可拖入 PNG、JPEG 或 WebP。',
  prism: '镜片每次旋转 90°，光会同时改变方向。遇到斜纹石块就会停下。',
  cafe: '左边是配方的第一步。加错料可点撤销。也可以选中小票后按出杯按钮。',
}
const lines = {
  undo: '撤销',
  redo: '重做',
  reset: '重置',
  shift: '开启挑战',
  import: '导入本地照片',
  erase: '清除本地照片',
  bump: '其他操作者更新',
  grant: '调整写入权限',
  move_piece: '移动家具',
  rotate_piece: '旋转家具',
  pin_piece: '改变固定状态',
  set_palette: '更换配色',
  set_tempo: '调整速度',
  write_track: '写入音轨',
  mute_track: '调整静音',
  load_groove: '替换节奏',
  set_tone: '修改参数',
  apply_look: '更换预设',
  mirror: '调整方向',
  flip_mirror: '翻转镜子',
  choose_level: '选择关卡',
  add_ingredient: '加入配料',
  prepare_drink: '完成配制',
  clear_cup: '倒掉饮品',
  serve_order: '交付饮品',
}
export async function run({ offline = false, connect, install }) {
  const root = $('root'),
    url = new URL(location.href)
  const workspace = url.searchParams.get('book') || 'demo'
  if (!/^[\w-]{1,64}$/.test(workspace)) throw Error('工作区编号无效')
  const id = offline ? location.hash.slice(1) : url.searchParams.get('app')
  const p = products.find((x) => x.id === id)
  const href = (app) =>
    offline ? '#' + app : './hub.html?app=' + app + (workspace === 'demo' ? '' : '&book=' + workspace)
  if (offline) {
    history.scrollRestoration = 'manual'
    window.addEventListener('hashchange', () => {
      window.scrollTo(0, 0)
      location.reload()
    })
    window.scrollTo(0, 0)
  }
  if (!p) {
    root.innerHTML = gallery(products, offline, href)
    fillPoster()
    return
  }
  document.title = p.title + ' · 互动实验室'
  const index = products.indexOf(p)
  const host = connect(p, workspace)
  root.innerHTML =
    '<div class="studio ' +
    id +
    '"><header><a class="back" href="' +
    href('') +
    '">' +
    icon('back') +
    '互动实验室</a><nav>' +
    products
      .map(
        (x) =>
          '<a href="' + href(x.id) + '" ' + (x === p ? 'aria-current="page"' : '') + '>' + x.title + '</a>',
      )
      .join('') +
    '</nav><small>' +
    (offline ? '离线互动版' : 'Agent Workbench') +
    '</small></header>' +
    '<main class="workspace"><section class="left"><div class="heading"><div><small>0' +
    (index + 1) +
    ' / 05</small><h1>' +
    p.title +
    '</h1></div><div class="row actions"><button id="undo" disabled>' +
    icon('undo') +
    '撤销</button><button id="redo" disabled>' +
    icon('redo') +
    '重做</button><button id="reset">' +
    icon('reset') +
    '重置</button></div></div>' +
    '<p class="lead">' +
    p.hint +
    '</p><div class="surface" id="work"></div><p class="help">' +
    how[id] +
    '</p><details class="audit" id="runbook"><summary><span id="revision"></span> · 操作记录' +
    (offline ? '' : '与异常演练') +
    '</summary>' +
    '<div class="row"><button id="refresh">同步最新进度</button><button id="grant"></button>' +
    (offline
      ? ''
      : '<label>助手下次写入 <select id="fault"><option value="none">正常</option><option value="lost">丢失回执</option><option value="offline">核对离线</option><option value="revoke">写前撤权</option><option value="conflict">并发冲突</option></select></label>') +
    '</div><ol id="log"></ol></details><a class="next" href="' +
    href(products[(index + 1) % 5].id) +
    '">下一个 · ' +
    products[(index + 1) % 5].title +
    icon('forward') +
    '</a></section><div class="rail">' +
    '<section id="guide" class="panel"><h2>动手试试 <span id="progress"></span></h2><ul id="tasks"></ul></section>' +
    (offline
      ? '<section class="panel offline"><h2>' +
        icon('spark') +
        '和助手一起玩</h2><p>在完整版里可以直接说</p><blockquote></blockquote><p>当前是离线互动版，所有操作由你完成。</p></section>'
      : '<section id="approval" hidden class="panel"><h2>助手请求更改</h2><p></p><details><summary>查看参数</summary><code></code></details><div class="row"><button id="deny">不允许</button><button class="primary" id="allow">允许这次</button></div></section><button id="online" hidden>恢复回执连接</button><aside id="assistant" class="panel">正在连接工作区…</aside>') +
    '</div></main></div><output id="feedback" role="status"></output>'
  if (offline) root.querySelector('blockquote').textContent = p.demo
  let last, render, timeout, guard
  function say(message, bad = false) {
    clearTimeout(timeout)
    $('feedback').textContent = message
    $('feedback').classList.toggle('error', bad)
    timeout = setTimeout(() => {
      if ($('feedback').textContent === message) $('feedback').textContent = ''
    }, 4300)
  }
  let channel
  try {
    channel = new BroadcastChannel('wb-play/' + id + '/' + workspace)
  } catch {}
  $('work').inert = true
  $('reset').disabled = true
  $('grant').disabled = true
  $('refresh').disabled = true
  async function paint(s) {
    if (last && last.version > s.version) return
    last = s
    const version = s.version
    $('undo').disabled = !s.undo
    $('redo').disabled = !s.redo
    $('grant').textContent = s.allow ? '暂停写入' : '恢复授权'
    $('revision').textContent = '版本 ' + version + (!s.allow ? ' · 暂停写入' : '')
    $('revision').dataset.version = version
    $('log').replaceChildren(
      ...s.events
        .slice(-10)
        .reverse()
        .map((e) => {
          const li = document.createElement('li')
          li.textContent =
            'V' +
            e.at +
            ' · ' +
            (e.detail === '手动' ? '手动' : e.name === 'grant' || e.name === 'bump' ? '系统' : '助手') +
            ' · ' +
            (lines[e.name] || e.name)
          return li
        }),
    )
    const tasks = goals[id].map(([text, ok]) => [text, ok(s.data)])
    $('progress').textContent = tasks.filter((t) => t[1]).length + ' / 3'
    $('tasks').innerHTML = tasks
      .map(
        ([text, ok]) =>
          '<li class="' + (ok ? 'done' : '') + '"><i>' + (ok ? icon('check') : '') + '</i>' + text + '</li>',
      )
      .join('')
    await render(s.data, s)
    if (last.version === version) root.dataset.ready = String(version)
  }
  const sync = async (notify = false) => {
    const s = await host.call({ type: 'read' })
    if (s.ok === false) throw Error(s.modelContent.reason)
    await paint(s)
    if (notify) channel?.postMessage(s.version)
  }
  if (channel)
    channel.onmessage = (e) => {
      if (last && e.data > last.version) sync().catch((e) => say(e.message, true))
    }
  window.addEventListener('pagehide', (e) => {
    if (!e.persisted) {
      host.close?.()
      channel?.close()
    }
  })
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) location.reload()
  })
  let chain = Promise.resolve()
  function act(op, args = {}, version) {
    // Queue rapid discrete clicks. Pointer gestures instead carry their original revision.
    const task = async () => {
      if (await guard?.()) {
        say('有写入待确认，请先核对回执。', true)
        await sync()
        return
      }
      const s = await host.call({ type: 'manual', op, args: { ...args, version: version ?? last.version } })
      if (!s.ok && s.code) {
        say(s.modelContent.reason, true)
        await sync()
        return
      }
      say('')
      await paint(s)
      channel?.postMessage(s.version)
    }
    chain = chain.then(task).catch((e) => say(e.message, true))
    return chain
  }
  $('work').textContent = '打开进度…'
  const first = await host.call({ type: 'read' })
  if (first.ok === false) throw Error(first.modelContent.reason)
  render = views[id]($('work'), { act, say, version: () => last.version })
  $('undo').onclick = () => act('undo')
  $('redo').onclick = () => act('redo')
  $('reset').onclick = () => {
    if (confirm(p.shift ? '重新开始自由练习？将清除本轮进度和撤销记录。' : '恢复初始状态？之后仍可撤销。'))
      act('reset')
  }
  $('refresh').onclick = () =>
    sync()
      .then(() => say('已同步最新进度。'))
      .catch((e) => say(e.message, true))
  $('grant').onclick = async () => {
    try {
      await host.call({ type: 'control', op: 'grant' })
      await sync(true)
    } catch (e) {
      say(e.message, true)
    }
  }
  await paint(first)
  $('work').inert = false
  $('reset').disabled = false
  $('grant').disabled = false
  $('refresh').disabled = false
  if (offline) return
  const key = 'wb-play.offline/' + id + '/' + workspace
  const online = () => !sessionStorage.getItem(key)
  $('online').hidden = online()
  $('online').onclick = () => {
    sessionStorage.removeItem(key)
    $('online').hidden = true
    say('已恢复连接，请点击核对回执。')
  }
  const ui = {
    online,
    disconnect() {
      sessionStorage.setItem(key, '1')
      $('online').hidden = false
    },
    refresh: () => sync(true),
    takeFault() {
      const f = $('fault').value
      $('fault').value = 'none'
      return f
    },
    confirm(description, args, name, signal) {
      if (signal?.aborted) return false
      const el = $('approval')
      return new Promise((resolve) => {
        const cancel = () => finish(false)
        function finish(ok) {
          signal?.removeEventListener('abort', cancel)
          el.hidden = true
          $('allow').onclick = $('deny').onclick = null
          resolve(ok)
        }
        signal?.addEventListener('abort', cancel, { once: true })
        el.querySelector('h2').textContent = '助手想' + lines[name]
        el.querySelector('p').textContent = describe(name, args) || description
        el.querySelector('details').open = false
        el.querySelector('code').textContent = Object.entries(args)
          .map(([key, v]) => key + ' = ' + v)
          .join('  ·  ')
        $('allow').onclick = () => finish(true)
        $('deny').onclick = cancel
        el.hidden = false
        if (el.getBoundingClientRect().bottom > innerHeight || el.getBoundingClientRect().top < 0)
          el.scrollIntoView({ block: 'center' })
      })
    },
  }
  try {
    guard = await install(p, host, ui, workspace)
  } catch (e) {
    say(e.message, true)
  }
}
export function fatal(err) {
  $('root').textContent = '无法加载工作区。请检查浏览器是否允许本地存储。' + err.message
}
