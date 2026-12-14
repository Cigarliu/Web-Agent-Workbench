import { assistant, $ } from '../assistant.js'
import { connect, extension } from '../cases/bridge.js'
import { run, fatal } from './shell.js'
import { renderAnswer } from './rich.js'
export let agent
run({
  connect: (p, workspace) => connect(p.id, workspace, 'operator'),
  async install(p, host, ui, workspace) {
    agent = await assistant(
      { applicationId: 'play-' + p.id, workspaceId: workspace, userId: 'operator' },
      extension(p, host, ui),
      '你可以手动开始，或把一部分交给助手。',
      '操作左侧应用。',
      {
        PINNED: '家具已经固定，不能移动。',
        OVERLAP: '摆放位置与边界、入口或其他家具冲突。',
        RECIPE: '配方不一致，杯子已保留。',
        TIME_UP: '挑战时间已经结束。',
        NOT_EMPTY: '已有配料，杯子未被覆盖。',
      },
      renderAnswer,
    )
    const button = document.createElement('button')
    button.className = 'suggestion'
    button.id = 'suggest'
    button.textContent = p.demo
    button.onclick = () => {
      const box = $('question')
      if (!box.value.trim()) {
        box.value = p.demo
        box.dispatchEvent(new Event('input'))
      } else if (box.value !== p.demo) {
        $('status').textContent = '已保留你的草稿。清空后可以填入示例。'
      }
      box.focus()
    }
    $('hint').after(button)
    const refresh = () => {
      button.disabled = agent.getState().phase !== 'ready' || !agent.capabilities().tools.length
    }
    agent.subscribe(refresh)
    refresh()
    return () => !$('receipts').hidden
  },
}).catch(fatal)
