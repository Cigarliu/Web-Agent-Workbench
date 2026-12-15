// One instance per user turn. AgentCore keeps its full registry for RPC and MCP.
// Only the host's model transport projects the next set of callable definitions.
const prefix = 'mcp__wb__'
const encoder = new TextEncoder()

// Keep the native index compact. Only a read sees these wire names.
export function skillDocument(s) {
  const index = '---\nname: ' + s.name + '\ndescription: ' + s.description + '\n---\n'
  if (!s.tools) return index + s.body
  return (
    index +
    '本轮关联工具 ' +
    s.tools.map((name) => prefix + name).join('、') +
    '。请直接使用本轮工具列表中的定义。下一条用户消息若再次需要，请用原生 read 重新读取本技能。\n\n' +
    s.body
  )
}

export function skillDisclosure(caps, root, emit) {
  if (!caps.skillTools.size) return
  const paths = new Map(caps.skills.filter((s) => s.tools).map((s) => [root + '/' + s.name + '/SKILL.md', s]))
  const pending = new Map()
  const loaded = new Set()
  const enabled = new Set()
  let advertised = new Set()
  return {
    observe(e) {
      // Never interpret user text, shell output or a historical tool result as activation.
      const id = e.tool_call_id
      if (!id) return
      if (e.type === 'tool_execution_start') {
        pending.delete(id)
        const skill = e.tool_name === 'read' && paths.get(e.args?.path)
        if (skill) pending.set(id, skill)
      } else if (e.type === 'tool_execution_end') {
        const skill = pending.get(id)
        pending.delete(id)
        if (!skill || e.tool_name !== 'read' || e.is_error !== false || loaded.has(skill.name)) return
        loaded.add(skill.name)
        for (const name of skill.tools) enabled.add(name)
        emit({ type: 'skill-loaded', skill: skill.name, tools: [...skill.tools] })
      }
    },
    project(tools) {
      const next = new Set()
      const visible = tools.filter((tool) => {
        const name = tool.function.name
        if (!name.startsWith(prefix)) return true
        const local = name.slice(prefix.length)
        if (!caps.skillTools.has(local)) return true
        if (!enabled.has(local)) return false
        next.add(local)
        return true
      })
      advertised = next
      emit({
        type: 'tool-visibility',
        skills: [...loaded],
        total: tools.length,
        visible: visible.length,
        schemaBytes: encoder.encode(JSON.stringify(visible)).length,
      })
      return visible
    },
    // A guessed call batched alongside a read cannot use an undisclosed definition.
    advertised: (name) => advertised.has(name),
  }
}
