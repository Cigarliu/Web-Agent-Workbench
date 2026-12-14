import { choice, integer, check, action, query } from '../cases/contract.js'
export const controls = { light: '曝光', contrast: '对比度', color: '饱和度', warm: '色温' }
export const looks = {
  origin: ['原片', 0, 0, 0, 0],
  mist: ['雾蓝', 8, -12, -15, -38],
  amber: ['落日', 4, 21, 19, 44],
  mono: ['银盐', -3, 38, -100, 0],
  pine: ['森绿', -4, 32, 32, -12],
}
const tone = (k) => Object.fromEntries(Object.keys(controls).map((name, i) => [name, looks[k][i + 1]]))
const read = (s) => ({
  width: s.width,
  height: s.height,
  source: s.blob ? '本地图片' : '山间湖泊示例',
  tone: s.tone,
  flipped: s.flipped,
})
export const product = {
  interactive: true,
  id: 'photo',
  title: '光影暗房',
  hint: '左右拖动分界线看变化，或拖入一张自己的照片。',
  demo: '给照片套上雾蓝，再把对比度调到 26，保留其他参数。',
  skill:
    '你可以读取照片参数和调整效果，不能看到用户本地原图或像素。预设会覆盖四项参数，单项微调只影响该项。导出由用户控制。',
  initial: () => ({ width: 1200, height: 780, blob: null, tone: tone('amber'), flipped: false }),
  accept(s, { width, height, blob }) {
    check(
      [width, height].every((v) => Number.isInteger(v) && v >= 1 && v <= 1920) &&
        blob instanceof Blob &&
        blob.type === 'image/png' &&
        blob.size < 20e6,
      'BAD_IMAGE',
      '图片无法导入，请换一张。',
    )
    Object.assign(s, { width, height, blob, tone: tone('origin'), flipped: false })
  },
  queries: {
    photo_state: query('读取尺寸、方向和当前四项参数，不读取文件内容。', read),
    presets: query('列出可用预设和具体参数。', () => ({
      presets: Object.keys(looks).map((k) => ({ id: k, title: looks[k][0], ...tone(k) })),
    })),
  },
  commands: {
    set_tone: action(
      '微调一项。light 曝光、color 饱和度、warm 色温、contrast 对比度。',
      { field: choice(...Object.keys(controls)), value: integer(-100, 100) },
      (s, a) => {
        s.tone[a.field] = a.value
        return read(s)
      },
    ),
    apply_look: action(
      '应用整套预设。origin 原片、mist 雾蓝、amber 落日、mono 银盐、pine 森绿。',
      { look: choice(...Object.keys(looks)) },
      (s, a) => {
        s.tone = tone(a.look)
        return read(s)
      },
    ),
    mirror: action('水平翻转或还原图像方向。', { mode: choice('flip', 'normal') }, (s, a) => {
      s.flipped = a.mode === 'flip'
      return read(s)
    }),
  },
}
