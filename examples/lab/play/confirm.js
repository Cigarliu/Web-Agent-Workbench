// Summaries belong to the UI. Tools still expose typed fields to the model.
import { furniture } from './room.js'
import { colors } from './room-ui.js'
import { tracks } from './beat.js'
import { controls, looks } from './photo.js'
import { levels } from './prism.js'
import { ingredients, drink } from './cafe.js'
export function describe(op, a) {
  switch (op) {
    case 'move_piece':
      return '把' + furniture[a.item][0] + '的左上角移到 X ' + a.x + '、Y ' + a.y + '。'
    case 'rotate_piece':
      return '让' + furniture[a.item][0] + '顺时针旋转 90°。'
    case 'pin_piece':
      return (a.state === 'lock' ? '固定' : '解锁') + furniture[a.item][0] + '。'
    case 'set_palette':
      return '把家具配色换成' + colors[a.palette][0] + '。'
    case 'set_tempo':
      return '把循环速度改成 ' + a.bpm + ' BPM。'
    case 'write_track':
      return !a.pattern.includes('1')
        ? '清空' + tracks[a.track] + '一整行。'
        : '替换' +
            tracks[a.track] +
            '一整行，点亮第 ' +
            [...a.pattern].flatMap((v, i) => (v === '1' ? [i + 1] : [])).join('、') +
            ' 格。'
    case 'mute_track':
      return (a.mode === 'mute' ? '静音' : '恢复') + tracks[a.track] + '音轨。'
    case 'load_groove':
      return (
        '用“' +
        { dusk: '黄昏', funk: '跳跃', slow: '慢拍', empty: '留白' }[a.preset] +
        '替换所有音轨，并解除静音。'
      )
    case 'set_tone':
      return '把' + controls[a.field] + '调到 ' + a.value + '，保持其他参数。'
    case 'apply_look':
      return '应用“' + looks[a.look][0] + '”，替换四个调色参数。'
    case 'mirror':
      return a.mode === 'flip' ? '水平翻转当前图片。' : '还原图片方向。'
    case 'flip_mirror':
      return '转动 ' + a.tile + ' 镜，光束会随之改变方向。'
    case 'choose_level':
      return '从头开始第 ' + a.level + ' 关“' + levels[a.level - 1].name + '”。'
    case 'add_ingredient':
      return '在当前杯中加一份' + ingredients[a.ingredient][0] + '。'
    case 'prepare_drink':
      return '按 ' + a.order + ' 号小票配制一杯' + drink(a.order)[0] + '，由你决定何时出杯。'
    case 'serve_order':
      return '将杯中的饮品交给 ' + a.order + ' 号客人，订单完成后会补入新订单。'
    case 'clear_cup':
      return '倒掉当前杯中的所有原料。'
  }
}
