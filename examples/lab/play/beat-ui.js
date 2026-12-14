import { tracks } from './beat.js'
import { $, download, icon, repeat } from './ui.js'
const hz = 22050,
  tau = 2 * Math.PI
export const inks = ['#bd9cff', '#ff9168', '#6fdacd', '#99baff', '#fcdf80']
export function synth(s) {
  const audio = new Float32Array(Math.round((hz * 240) / s.bpm)),
    length = audio.length
  let seed = 101
  for (let i = 0; i < 16; i++) {
    const step = Math.round((length * i) / 16)
    const [k, r, h, b, m] = Object.keys(tracks).map((t) => s.lines[t][i] === '1' && !s.muted.includes(t))
    const note = [220, 261.63, 329.63, 392, 440][(i * 3) % 5]
    for (let j = 0; j < hz * 0.55; j++) {
      const t = j / hz
      seed = (1664525 * seed + 1013904223) >>> 0
      const noise = seed / 2147483648 - 1
      const osc = (f) => Math.sin(tau * t * f)
      const sample =
        (k ? 0.68 * Math.sin(tau * (52 * t + 1.7 * (1 - Math.exp(-t * 44)))) * Math.exp(-t * 15) : 0) +
        (r ? 0.29 * (noise + 0.4 * osc(180)) * Math.exp(-t * 21) : 0) +
        (h ? 0.16 * noise * Math.exp(-t * 72) : 0) +
        (b ? 0.29 * osc(note / 4) * Math.exp(-t * 8) : 0) +
        (m ? 0.24 * (osc(note * 2) + 0.32 * osc(note * 4.01)) * Math.exp(-t * 10) : 0)
      audio[(step + j) % length] += sample
    }
  }
  return audio.map((v) => Math.tanh(v * 1.2))
}
export function wave(s) {
  const audio = synth(s),
    v = new DataView(new ArrayBuffer(audio.length * 2 + 44))
  const txt = (i, str) => [...str].forEach((c, j) => v.setUint8(i + j, c.charCodeAt(0)))
  txt(0, 'RIFF')
  v.setUint32(4, v.byteLength - 8, true)
  txt(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  ;[1, 1].forEach((a, i) => v.setUint16(20 + 2 * i, a, true))
  v.setUint32(24, hz, true)
  v.setUint32(28, hz * 2, true)
  v.setUint16(32, 2, true)
  v.setUint16(34, 16, true)
  txt(36, 'data')
  v.setUint32(40, audio.length * 2, true)
  audio.forEach((n, i) => v.setInt16(44 + i * 2, Math.round(32767 * n), true))
  return new Blob([v], { type: 'audio/wav' })
}
export function mount(node, c) {
  node.innerHTML =
    '<div class="tools"><button id="listen">' +
    icon('play') +
    '播放</button><label class="tempo"><input id="tempo" aria-label="速度" type="range" min="60" max="160"><b id="bpm"></b> BPM</label><button id="wave">' +
    icon('download') +
    'WAV</button></div><div class="machine"><div class="lane"><b>音轨</b>' +
    repeat(16, (i) => '<span>' + String(i + 1).padStart(2, '0') + '</span>') +
    '</div>' +
    Object.entries(tracks)
      .map(
        ([k, title], n) =>
          '<div class="lane" data-lane="' +
          k +
          '" style="--ink:' +
          inks[n] +
          '"><button data-track="' +
          k +
          '"></button>' +
          repeat(
            16,
            (i) =>
              '<button class="pad" data-step="' +
              i +
              '" aria-label="' +
              title +
              ' 第 ' +
              (i + 1) +
              ' 步"></button>',
          ) +
          '</div>',
      )
      .join('') +
    '</div><div class="tools"><div class="row presets">' +
    ['黄昏', '跳跃', '慢拍', '清空']
      .map((t, i) => '<button data-preset="' + ['dusk', 'funk', 'slow', 'empty'][i] + '">' + t + '</button>')
      .join('') +
    '</div><small id="length"></small></div>'
  let state, audio, voice, start, frame, stroke, previous, tempoRev
  const grid = node.querySelector('.machine')
  function highlight(step) {
    if (previous === step) return
    for (const lane of grid.children) {
      lane.children[previous + 1]?.classList.remove('pulse')
      if (step != null) lane.children[step + 1].classList.add('pulse')
    }
    previous = step
  }
  const repaint = () => {
    highlight(Math.floor((((audio.currentTime - start) / voice.buffer.duration) % 1) * 16))
    frame = requestAnimationFrame(repaint)
  }
  function silence() {
    cancelAnimationFrame(frame)
    if (voice) {
      voice.stop()
      voice.disconnect()
      voice = null
    }
    highlight(undefined)
    $('listen').innerHTML = icon('play') + '播放'
  }
  function play() {
    const samples = synth(state),
      buffer = audio.createBuffer(1, samples.length, hz)
    buffer.copyToChannel(samples, 0)
    const phase = voice ? ((audio.currentTime - start) / voice.buffer.duration) % 1 : 0
    silence()
    voice = audio.createBufferSource()
    voice.buffer = buffer
    voice.loop = true
    voice.connect(audio.destination)
    start = audio.currentTime - phase * buffer.duration
    voice.start(0, phase * buffer.duration)
    $('listen').innerHTML = icon('pause') + '停止'
    repaint()
  }
  $('listen').onclick = async () => {
    if (voice) return silence()
    try {
      audio ??= new AudioContext()
      await audio.resume()
      play()
    } catch {
      c.say('浏览器没有允许声音，仍可以导出 WAV。', true)
    }
  }
  window.addEventListener('pagehide', () => {
    silence()
    audio?.close()
    audio = null
  })
  function paint() {
    for (const lane of grid.querySelectorAll('[data-lane]')) {
      const k = lane.dataset.lane,
        muted = state.muted.includes(k)
      lane.classList.toggle('muted', muted)
      const toggle = lane.firstElementChild
      toggle.innerHTML = icon(muted ? 'silent' : 'volume') + tracks[k]
      toggle.setAttribute('aria-label', (muted ? '取消静音' : '静音') + tracks[k])
      toggle.setAttribute('aria-pressed', muted)
      const row = stroke?.k === k ? stroke.row : state.lines[k]
      for (const el of lane.querySelectorAll('.pad'))
        el.setAttribute('aria-pressed', row[el.dataset.step] === '1')
    }
  }
  function tick(i) {
    const first = Math.min(i, stroke.last),
      end = Math.max(i, stroke.last)
    stroke.row = stroke.row.slice(0, first) + stroke.value.repeat(end - first + 1) + stroke.row.slice(end + 1)
    stroke.last = i
    paint()
  }
  const begin = (el) => {
    const k = el.parentNode.dataset.lane,
      i = +el.dataset.step,
      row = state.lines[k]
    stroke = { k, row, value: row[i] === '1' ? '0' : '1', last: i, version: c.version() }
    tick(i)
  }
  const end = () => {
    const { k, row, version } = stroke
    stroke = null
    paint()
    if (row !== state.lines[k] || version !== c.version())
      c.act('write_track', { track: k, pattern: row }, version)
  }
  grid.onpointerdown = (e) => {
    if (!e.target.matches('.pad') || e.button || !e.isPrimary) return
    grid.setPointerCapture(e.pointerId)
    begin(e.target)
  }
  grid.onpointermove = (e) => {
    if (!stroke || !e.isPrimary) return
    const button = document.elementFromPoint(e.clientX, e.clientY)
    if (button?.matches('.pad') && button.parentNode.dataset.lane === stroke.k) tick(+button.dataset.step)
  }
  grid.onpointerup = (e) => {
    if (stroke && e.isPrimary) end()
  }
  grid.onpointercancel = () => {
    stroke = null
    paint()
  }
  grid.onclick = (e) => {
    if (e.detail === 0 && e.target.matches('.pad')) {
      begin(e.target)
      end()
    }
    const k = e.target.closest('[data-track]')?.dataset.track
    if (k) c.act('mute_track', { track: k, mode: state.muted.includes(k) ? 'on' : 'mute' })
  }
  const bpm = $('tempo')
  bpm.oninput = () => {
    tempoRev ??= c.version()
    $('bpm').textContent = bpm.value
  }
  bpm.onchange = () => {
    c.act('set_tempo', { bpm: +bpm.value }, tempoRev)
    tempoRev = null
  }
  bpm.onpointercancel = () => {
    tempoRev = null
    bpm.value = state.bpm
    $('bpm').textContent = state.bpm
  }
  for (const b of node.querySelectorAll('[data-preset]'))
    b.onclick = () => c.act('load_groove', { preset: b.dataset.preset })
  $('wave').onclick = () => {
    if (!audible(state)) c.say('当前所有音轨都是静音，保存的是一段静音 WAV。')
    download(wave(state), 'loop-' + state.bpm + '.wav')
  }
  function audible(s) {
    return Object.keys(tracks).some((t) => !s.muted.includes(t) && s.lines[t].includes('1'))
  }
  return (s) => {
    const changed = JSON.stringify(s) !== JSON.stringify(state)
    state = s
    paint()
    if (!tempoRev) bpm.value = $('bpm').textContent = s.bpm
    $('length').textContent =
      (audible(s) ? '16 步' : '当前静音，点亮格子或取消静音') + '  /  ' + (240 / s.bpm).toFixed(2) + ' 秒'
    if (voice && changed) play()
  }
}
