import { integer, choice, query, action } from '../cases/contract.js'
export const tracks = { kick: '底鼓', snare: '军鼓', hat: '踩镲', bass: '低音', bell: '木琴' }
export const patterns = {
  dusk: ['1000001010000010', '0000100000001000', '1010101010101010', '1001000010001010', '0010001001000100'],
  funk: ['1001000010100001', '0000100100001000', '1110111011101110', '1010001000100010', '0100100010010010'],
  slow: ['1000000010000000', '0000100000001000', '0010001000100010', '1000000000100000', '0000010001000001'],
  empty: Array(5).fill('0000000000000000'),
}
const track = choice(...Object.keys(tracks))
const lines = (preset) => Object.fromEntries(Object.keys(tracks).map((k, i) => [k, patterns[preset][i]]))
export const product = {
  interactive: true,
  id: 'beat',
  title: '节拍工坊',
  skill:
    '每小节 16 步。1 表示触发，0 表示空拍，第一拍为最左第一格。每次写入更新一行或一个参数。网页中播放、导出由用户控制。',
  hint: '点亮或划过格子，按播放听见自己的节奏。',
  demo: '把速度调到 112 BPM，再把底鼓改成每四格响一次，从第一格开始。',
  initial: () => ({ bpm: 96, muted: [], lines: lines('dusk') }),
  queries: {
    sequence: query('读出五条音轨的 16 步序列、静音轨和 BPM。', (s) => ({ ...s, tracks })),
    measure_info: query('获取循环长度和各音轨的发声次数。', (s) => ({
      seconds: 240 / s.bpm,
      counts: Object.fromEntries(
        Object.keys(tracks).map((t) => [t, s.muted.includes(t) ? 0 : s.lines[t].split('1').length - 1]),
      ),
    })),
  },
  commands: {
    set_tempo: action('设置循环速度 BPM。', { bpm: integer(60, 160) }, (s, a) => ({ bpm: (s.bpm = a.bpm) })),
    write_track: action(
      '设置整行 16 步节奏。pattern 是 16 个 0 或 1 组成的字符串。',
      { track, pattern: { type: 'string', pattern: '^[01]{16}$' } },
      (s, { track, pattern }) => ({ track, pattern: (s.lines[track] = pattern) }),
    ),
    mute_track: action(
      '打开或静音指定音轨。',
      { track, mode: choice('mute', 'on') },
      (s, { track, mode }) => ({
        muted: (s.muted = Object.keys(tracks).filter((k) =>
          k === track ? mode === 'mute' : s.muted.includes(k),
        )),
      }),
    ),
    load_groove: action(
      '替换所有音轨并解除静音。dusk 黄昏、funk 跳跃、slow 慢拍、empty 留白。',
      { preset: choice(...Object.keys(patterns)) },
      (s, a) => {
        s.lines = lines(a.preset)
        s.muted = []
        return { ...s }
      },
    ),
  },
}
