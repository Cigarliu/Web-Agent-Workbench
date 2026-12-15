import { createAgent, readReport, type Extension } from '../core/index.js'
import { a2ui, defineComponent, z, React } from '../ui/index.js'
const note = defineComponent({
  name: 'Note',
  usage: 'title: short string',
  schema: z.object({ title: z.string().max(120) }),
  render: ({ props }) => React.createElement('strong', null, props.title.trim()),
})
const ext = { id: 'notes', version: '1', ui: { components: [note] } } satisfies Extension
const app = await createAgent({
  extensions: [
    ext,
    a2ui({ slots: ['notes'], authorize: (e, signal) => !signal.aborted && e.name === 'choose' }),
  ],
})
const binding = app.ui.mount({ notes: '#notes' })
const s = app.ui.publish({
  surfaceId: 'notes',
  title: 'Notes',
  components: [{ id: 'root', component: 'Note', title: 'Hello' }],
})
app.ui.publish({ surfaceId: s.surfaceId, revision: s.revision, title: 'New title' })
// @ts-expect-error changing an existing surface without revision or components is invalid
app.ui.publish({ surfaceId: 'notes', title: 'New title' })
app.onEvent((e) => {
  if (e.type === 'part' && e.part.kind === 'report')
    readReport(e.part.spec).blocks.forEach((b) => b.type === 'metric' && console.log(b.value))
  if (e.type === 'ui-action') console.log(e.action.context)
  if (e.type === 'surface' && e.action === 'remove') binding.dispose()
})
