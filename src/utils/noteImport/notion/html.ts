export interface NotionHtmlPreprocessResult {
  markdown: string
  warnings: number
}

function visibleHtmlText(value: string): string {
  const doc = new DOMParser().parseFromString(value, 'text/html')
  for (const el of doc.querySelectorAll('script, style')) {
    el.remove()
  }
  for (const br of doc.querySelectorAll('br')) {
    br.replaceWith('\n')
  }
  for (const block of doc.querySelectorAll('p, div, li, tr, h1, h2, h3, h4, h5, h6')) {
    block.append('\n')
  }
  return (doc.body?.textContent ?? '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function preprocessNotionHtml(markdown: string): NotionHtmlPreprocessResult {
  let warnings = 0
  let result = markdown.replace(/<aside\b[^>]*>([\s\S]*?)<\/aside>/gi, (_match, body: string) => {
    const visible = visibleHtmlText(body)
    return visible
      ? `\n> [!notion]\n${visible.split('\n').map(line => `> ${line}`).join('\n')}\n`
      : '\n> [!notion]\n'
  })
  result = result.replace(/<(?!https?:\/\/)([a-z][\w-]*)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (_match, tag: string, body: string) => {
    warnings += 1
    if (tag.toLowerCase() === 'script' || tag.toLowerCase() === 'style') return ''
    return visibleHtmlText(body)
  })
  result = result.replace(/<[^>]+>/g, match => {
    warnings += 1
    return visibleHtmlText(match)
  })
  return { markdown: result, warnings }
}
