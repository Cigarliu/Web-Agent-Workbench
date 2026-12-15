import React, { useRef, useEffect } from 'react'
import { Report as RenderReport } from '../ui/render.jsx'
import { MarkdownText } from './Markdown.jsx'
export const Report = React.memo(
  ({ spec, id }) => <RenderReport id={id} spec={spec} markdown={MarkdownText} />,
  (a, b) =>
    a.id === b.id &&
    (Boolean(a.id) || a.spec === b.spec || JSON.stringify(a.spec) === JSON.stringify(b.spec)),
)
export function InlineSurface({ api, part }) {
  const root = useRef(null)
  useEffect(() => {
    const binding = api.ui.attach(root.current, part)
    return () => binding.dispose()
  }, [api, part.token])
  return <div ref={root} />
}
