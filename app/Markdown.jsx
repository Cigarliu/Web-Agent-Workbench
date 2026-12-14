import React, { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSanitize from 'rehype-sanitize'

const components = {
  table: ({ children }) => (
    <div className="fs-scroll-table" tabIndex={0} role="region" aria-label="消息表格">
      <table>{children}</table>
    </div>
  ),
  a: ({ href, children }) =>
    /^https?:\/\//i.test(href ?? '') ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt }) => <span>{alt || '图片'}</span>,
}
export const MarkdownText = memo(function MarkdownText({ text }) {
  return (
    <div className="fs-chat-prose">
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize]}
        components={components}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
