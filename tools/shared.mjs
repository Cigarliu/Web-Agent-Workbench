// Resolve the same schema instance from /assets/* and /sdk/ui/*.
// The kernel's private MCP compatibility imports stay encapsulated in its own build.
export function shareSDK(prefix) {
  return {
    name: 'workbench-shared-schema',
    apply: 'build',
    enforce: 'pre',
    resolveId(id) {
      if (id === 'zod' || id === 'zod-to-json-schema') return { id: prefix + 'schema.js', external: true }
      if (id === '../core/visual.js') return { id: prefix + 'index.js', external: true }
    },
    generateBundle(_, out) {
      for (const chunk of Object.values(out))
        for (const name of Object.keys(chunk.modules || {})) {
          if (/node_modules\/(zod|zod-to-json-schema)\//.test(name))
            throw Error('A second schema runtime was bundled: ' + name)
        }
    },
  }
}
