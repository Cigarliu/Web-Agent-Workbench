import { micromark } from 'micromark'
import { gfm, gfmHtml } from 'micromark-extension-gfm'
import purify from 'dompurify'
export function renderAnswer(el, text) {
  if (text.length > 50000) {
    el.textContent = text
    return
  }
  try {
    const html = micromark(text, { extensions: [gfm()], htmlExtensions: [gfmHtml()] })
    el.replaceChildren(
      purify.sanitize(html, {
        RETURN_DOM_FRAGMENT: true,
        ALLOWED_TAGS:
          'p br hr pre code del strong em blockquote h1 h2 h3 h4 h5 h6 table thead tbody tr td th ul ol li'.split(
            ' ',
          ),
        ALLOWED_ATTR: [],
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false,
      }),
    )
  } catch {
    el.textContent = text
  }
}
