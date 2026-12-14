import { circle, group, icon, rect, repeat, svg, path } from './ui.js'
import { piece } from './room-ui.js'
import { inks } from './beat-ui.js'
import { landscape } from './photo-ui.js'
import { cup } from './cafe-ui.js'
const posters = {
  room: () =>
    svg(
      410,
      210,
      group(
        68,
        10,
        rect(-125, -75, 650, 330, 0, '#e9cb9f') +
          repeat(16, (i) => path('M-140 ' + (i * 24 - 90) + 'h650', 'none', 'stroke="#d6b684"')) +
          rect(-20, -13, 297, 220, 34, '#fff1d4') +
          rect(-9, -2, 275, 198, 27, 'none', 'stroke="#deb372" stroke-width="3" stroke-dasharray="2 5"') +
          group(25, 3, piece('sofa')) +
          group(68, 123, piece('table')) +
          group(235, 95, piece('chair'), 'rotate(-19 45 46)') +
          group(-52, 67, piece('plant'), 'scale(1.42)') +
          group(277, -50, piece('desk'), 'scale(.85)'),
        'rotate(-10 130 90)',
      ),
    ),
  beat: () =>
    svg(
      410,
      210,
      group(
        35,
        35,
        rect(-28, -22, 440, 224, 15, '#262635', 'stroke="#ffffff33"') +
          repeat(5, (y) =>
            repeat(11, (x) =>
              rect(
                x * 34,
                y * 34,
                29,
                29,
                6,
                (x * 19 + y * 13 + x * y) % 11 < 4 ? inks[y] : '#39394c',
                'stroke="#ffffff12"',
              ),
            ),
          ) +
          rect(201, -7, 35, 177, 7, '#ffffff11', 'stroke="#f9eece" stroke-width="1.5"'),
        'rotate(-10 175 78)',
      ),
    ),
  photo: () => '<canvas id="mountains"></canvas>',
  prism: () =>
    svg(
      410,
      210,
      repeat(10, (i) => repeat(6, (j) => circle(i * 45 + 5, j * 40 + 5, 1.5, '#ffffff44'))) +
        path('M0 160H114V54H272V152H377', 'none', 'stroke="#ffb039" stroke-width="17" opacity=".13"') +
        path('M0 160H114V54H272V152H377', 'none', 'stroke="#ffc150" stroke-width="6"') +
        path('M0 160H114V54H272V152H377', 'none', 'stroke="#fffad2" stroke-width="2.6"') +
        [
          [114, 160],
          [114, 54],
          [272, 54],
          [272, 152],
          [49, 55],
          [190, 110],
          [362, 72],
        ]
          .map(([x, y], i) =>
            group(
              x,
              y,
              rect(-33, -33, 66, 66, 17, '#dacdff11', 'stroke="#c7a6ff35"') +
                group(
                  0,
                  0,
                  rect(-6, -33, 12, 66, 6, '#9dbeff') + rect(-2, -32, 6, 63, 3, '#fffffd'),
                  'rotate(' + (i < 2 || i === 4 ? 45 : -45) + ')',
                ),
            ),
          )
          .join('') +
        circle(377, 152, 22, '#ffdd6a38') +
        circle(377, 152, 12, '#fff4b0'),
    ),
  cafe: () => cup(['coffee', 'milk', 'foam']),
}
export function gallery(products, offline, href) {
  return (
    '<div class="gallery"><header><div class="brand"><i></i>Agent Workbench</div><span>' +
    (offline ? '离线互动版' : '<a href="../../">回到工作台 ' + icon('forward') + '</a>') +
    '</span></header><main><div class="intro"><div><h1>互动实验室<span>.</span></h1><p>' +
    (offline
      ? '选一件喜欢的事，动手试试。进度保存在当前浏览器。'
      : '亲手试一试，也可以让助手接着做。每个应用有自己的工具和进度。') +
    '</p></div></div><section class="cards">' +
    products
      .map(
        (p, i) =>
          '<a class="card ' +
          p.id +
          '" href="' +
          href(p.id) +
          '"><div class="art">' +
          posters[p.id]() +
          '</div><div class="description"><div><small>0' +
          (i + 1) +
          ' &nbsp; / &nbsp; ' +
          ['空间设计', '音乐制作', '图像处理', '逻辑解谜', '限时经营'][i] +
          '</small><h2>' +
          p.title +
          '</h2><p>' +
          [
            '拖拽家具，布置 24 ㎡ 的小家',
            '画出一段鼓点，听一听再带走',
            '调一张照片，滑动查看前后变化',
            '旋转镜面，点亮三道光路',
            '按配方做饮品，挑战 90 秒出杯',
          ][i] +
          '</p></div>' +
          icon('forward') +
          '</div></a>',
      )
      .join('') +
    '</section>' +
    (offline
      ? '<footer>这里可以直接手动操作。连接模型、让助手协作和查看另外 3 个业务应用，请使用完整版。</footer>'
      : '<section class="existing"><h2>业务模拟</h2><div>' +
        ['跨仓调拨', '剧场票务', '数据发布台']
          .map(
            (t, i) =>
              '<a href="../cases/studio.html?app=' +
              ['warehouse', 'theatre', 'press'][i] +
              '">' +
              t +
              icon('forward') +
              '</a>',
          )
          .join('') +
        '</div></section>') +
    '</main></div>'
  )
}
export function fillPoster() {
  landscape(document.getElementById('mountains'))
}
