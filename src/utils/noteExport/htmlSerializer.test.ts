import { describe, expect, it } from 'vitest'
import type { NoteDocument } from '../../types/note'
import { serializeNoteToHtml } from './htmlSerializer'

function note(content: NoteDocument['content'], title = 'Doc'): NoteDocument {
  return {
    id: 'n1', title, icon: '', folderId: null,
    createdAt: '', updatedAt: '', content,
  }
}

describe('serializeNoteToHtml', () => {
  it('emits a full HTML document and escapes title and text', async () => {
    const { html } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '<hello> & "world"' }] }],
    }, 'A <B> & C'), 'Doc_assets')

    expect(html).toContain('<!doctype html>')
    expect(html).toContain('<meta charset="utf-8">')
    expect(html).toContain('<title>A &lt;B&gt; &amp; C</title>')
    expect(html).toContain('<h1 class="note-title">A &lt;B&gt; &amp; C</h1>')
    expect(html).toContain('<p>&lt;hello&gt; &amp; "world"</p>')
  })

  it('renders marks and external/internal links semantically', async () => {
    const { html } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          { type: 'text', text: 'bold', marks: [{ type: 'strong' }] },
          { type: 'text', text: ' em', marks: [{ type: 'em' }] },
          { type: 'text', text: ' code', marks: [{ type: 'code' }] },
          { type: 'text', text: ' strike', marks: [{ type: 'strike' }] },
          { type: 'text', text: ' under', marks: [{ type: 'underline' }] },
          { type: 'text', text: ' hi', marks: [{ type: 'highlight', attrs: { color: '#fef08a' } }] },
          { type: 'text', text: ' red', marks: [{ type: 'text_color', attrs: { color: '#ef4444' } }] },
          { type: 'text', text: ' sup', marks: [{ type: 'superscript' }] },
          { type: 'text', text: ' sub', marks: [{ type: 'subscript' }] },
          { type: 'text', text: ' web', marks: [{ type: 'link', attrs: { href: 'https://example.test?a=1&b=2' } }] },
          { type: 'text', text: ' note', marks: [{ type: 'internal_link', attrs: { noteId: 'abc 123', anchor: 'Block One' } }] },
        ],
      }],
    }), 'Doc_assets')

    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<em> em</em>')
    expect(html).toContain('<code> code</code>')
    expect(html).toContain('<s> strike</s>')
    expect(html).toContain('<u> under</u>')
    expect(html).toContain('<mark style="background-color: #fef08a"> hi</mark>')
    expect(html).toContain('<span style="color: #ef4444"> red</span>')
    expect(html).toContain('<sup> sup</sup>')
    expect(html).toContain('<sub> sub</sub>')
    expect(html).toContain('<a href="https://example.test?a=1&amp;b=2"> web</a>')
    expect(html).toContain('<a href="nevo://note/abc%20123#Block%20One" data-note-id="abc 123" data-anchor="Block One"> note</a>')
  })

  it('omits unsafe link and embed URLs while keeping safe links', async () => {
    const { html } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [
          { type: 'text', text: 'unsafe', marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }] },
          { type: 'text', text: ' obfuscated', marks: [{ type: 'link', attrs: { href: 'java\nscript:alert(1)' } }] },
          { type: 'text', text: ' safe', marks: [{ type: 'link', attrs: { href: 'https://example.test' } }] },
          { type: 'text', text: ' mail', marks: [{ type: 'link', attrs: { href: 'mailto:hello@example.test' } }] },
          { type: 'text', text: ' call', marks: [{ type: 'link', attrs: { href: 'tel:+123' } }] },
          { type: 'text', text: ' app', marks: [{ type: 'link', attrs: { href: 'obsidian://open?vault=v' } }] },
          { type: 'text', text: ' upper', marks: [{ type: 'link', attrs: { href: 'JavaScript:alert(1)' } }] },
        ] },
        { type: 'embed_block', attrs: { url: 'data:text/html,<script>alert(1)</script>', title: 'Untrusted' } },
        { type: 'file_block', attrs: { src: 'javascript:alert(2)', filename: 'Attachment' } },
        { type: 'embed_block', attrs: { url: '//attacker.example/share', title: 'Network path' } },
        { type: 'embed_block', attrs: { url: '\u0001//attacker.example/share', title: 'Control prefix' } },
        { type: 'media_block', attrs: { kind: 'audio', src: 'javascript:alert(3)', bookmarks: [{ id: 'b1', time: 2, label: 'Play' }] } },
      ],
    }), 'Doc_assets')

    expect(html).toContain('unsafe')
    expect(html).toContain('<a href="https://example.test"> safe</a>')
    expect(html).toContain('<a href="mailto:hello@example.test"> mail</a>')
    expect(html).toContain('<a href="tel:+123"> call</a>')
    expect(html).toContain('<a href="obsidian://open?vault=v"> app</a>')
    expect(html).not.toContain('href="JavaScript:')
    expect(html).toContain(' obfuscated')
    expect(html).toContain('Untrusted')
    expect(html).toContain('Attachment')
    expect(html).toContain('Network path')
    expect(html).toContain('Control prefix')
    expect(html).toContain('Play')
    expect(html).not.toContain('href="javascript:')
    expect(html).not.toContain('href="//attacker.example')
    expect(html).not.toContain('href="\u0001//attacker.example')
    expect(html).not.toContain('href="data:')
  })

  it('collects local images, files, media and posters and points at the export assets folder', async () => {
    const { html, assetSrcs } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [
        { type: 'image_block', attrs: { src: '.nevo/assets/pic.png', alt: 'A <pic>', caption: 'Caption' } },
        { type: 'file_block', attrs: { src: '.nevo/assets/doc.pdf', filename: 'Doc.pdf' } },
        { type: 'media_block', attrs: { kind: 'video', src: '.nevo/assets/movie.mp4', poster: '.nevo/assets/poster.jpg', name: 'Movie', mime: 'video/mp4' } },
        { type: 'media_block', attrs: { kind: 'audio', src: 'https://cdn.test/audio.mp3', name: 'Remote audio' } },
      ],
    }, 'Doc'), 'Export_assets')

    expect(assetSrcs).toEqual([
      '.nevo/assets/pic.png',
      '.nevo/assets/doc.pdf',
      '.nevo/assets/movie.mp4',
      '.nevo/assets/poster.jpg',
    ])
    expect(html).toContain('<img src="Export_assets/pic.png" alt="A &lt;pic&gt;">')
    expect(html).toContain('<figcaption>Caption</figcaption>')
    expect(html).toContain('<a href="Export_assets/doc.pdf" download>Doc.pdf</a>')
    expect(html).toContain('<video controls poster="Export_assets/poster.jpg"><source src="Export_assets/movie.mp4" type="video/mp4"></video>')
    expect(html).toContain('<audio controls><source src="https://cdn.test/audio.mp3"></audio>')
  })

  it('exports audio transcripts as escaped timestamped text', async () => {
    const { html } = await serializeNoteToHtml(note({ type: 'doc', content: [
      { type: 'media_block', attrs: { kind: 'audio', src: '.nevo/assets/a.mp3',
        transcript: [{ start: 1, end: 2, text: '<script>alert(1)</script>' }] } },
    ] }, 'Doc'), 'assets')
    expect(html).toContain('class="audio-transcript"')
    expect(html).toContain('0:01 — &lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('<script>alert(1)</script>')
  })

  it('renders audio bookmarks as escaped readable timestamp links and preserves audio asset registration', async () => {
    const { html, assetSrcs } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [{ type: 'media_block', attrs: {
        kind: 'audio', src: '.nevo/assets/audio.mp3', name: 'Track',
        bookmarks: [{ id: 'b1', time: 62, label: '<script>alert("x")</script>' }],
      } }],
    }, 'Doc'), 'Doc_assets')

    expect(html).toContain('<audio controls><source src="Doc_assets/audio.mp3"></audio>')
    expect(html).toContain('class="audio-bookmarks"')
    expect(html).toContain('href="Doc_assets/audio.mp3#t=62">1:02 — &lt;script&gt;alert("x")&lt;/script&gt;</a>')
    expect(html).not.toContain('<script>alert')
    expect(assetSrcs).toEqual(['.nevo/assets/audio.mp3'])
  })

  it('keeps legacy audio HTML and registers each asset once when bookmarks are empty or invalid', async () => {
    const { html, assetSrcs } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [
        { type: 'media_block', attrs: { kind: 'audio', src: '.nevo/assets/audio.mp3', name: 'Track', bookmarks: [] } },
        { type: 'media_block', attrs: { kind: 'audio', src: '.nevo/assets/audio.mp3', name: 'Track', bookmarks: [{ id: 'bad', time: -1, label: 'ignored' }] } },
      ],
    }, 'Doc'), 'Doc_assets')

    expect(html.match(/<audio controls>/g)).toHaveLength(2)
    expect(html).not.toContain('audio-bookmarks')
    expect(html).not.toContain('ignored')
    expect(assetSrcs).toEqual(['.nevo/assets/audio.mp3'])
  })

  it('renders tables, code blocks, callouts, toggles, math, mermaid and note embeds', async () => {
    const { html } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Section' }] },
        { type: 'code_block', attrs: { language: 'ts' }, content: [{ type: 'text', text: 'const x = "<tag>"' }] },
        {
          type: 'table',
          content: [
            {
              type: 'table_row',
              content: [
                { type: 'table_header', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Head' }] }] },
                { type: 'table_cell', attrs: { align: 'right', background: '#fff' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Cell' }] }] },
              ],
            },
            {
              type: 'table_row',
              content: [
                { type: 'table_cell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Next' }] }] },
                { type: 'table_cell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Row' }] }] },
              ],
            },
          ],
        },
        { type: 'callout', attrs: { variant: 'warning', icon: '!' }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Callout' }] }] },
        { type: 'math_block', attrs: { latex: '\\frac{1}{2}' } },
        { type: 'mermaid_block', attrs: { code: 'graph TD\n  A-->B' } },
        { type: 'note_embed', attrs: { noteId: 'n2', title: 'Other note', previewText: 'Preview <text>' } },
      ],
    }), 'Doc_assets')

    expect(html).toContain('<h2>Section</h2>')
    expect(html).toContain('<pre><code class="language-ts">const x = "&lt;tag&gt;"</code></pre>')
    expect(html).toContain('<th>Head</th>')
    expect(html).toContain('<td style="text-align: right; background-color: #fff">Cell</td>')
    expect(html).toContain('<tr><th>Head</th><td style="text-align: right; background-color: #fff">Cell</td></tr>\n<tr><td>Next</td><td>Row</td></tr>')
    expect(html).not.toContain('</tr>,<tr>')
    expect(html).toContain('<aside class="callout" data-variant="warning"><span class="callout-icon">!</span>')
    expect(html).toContain('<div class="math-block" data-latex="\\frac{1}{2}"><div class="math-render"><span class="katex-display">')
    expect(html).toMatch(/<div class="mermaid-(render|error)">/)
    expect(html).toMatch(/<img class="mermaid-svg" src="data:image\/svg\+xml;charset=utf-8,|<div class="mermaid-error">/)
    expect(html).toContain('<summary>Mermaid source</summary>')
    expect(html).toContain('<article class="note-embed" data-note-id="n2"><a href="nevo://note/n2">Other note</a><p>Preview &lt;text&gt;</p></article>')
  })

  it('renders drawings, embeds and toggles', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>'
    const { html } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [
        { type: 'draw_block', attrs: { drawId: 'd1', svgPreview: svg, title: 'Sketch' } },
        { type: 'draw_block', attrs: { drawId: 'd2', svgPreview: '', title: '' } },
        { type: 'embed_block', attrs: { url: 'https://youtu.be/x', title: 'Clip' } },
        {
          type: 'toggle',
          content: [
            { type: 'toggle_title', content: [{ type: 'text', text: 'Summary' }] },
            { type: 'paragraph', content: [{ type: 'text', text: 'Hidden body' }] },
          ],
        },
      ],
    }), 'Doc_assets')

    expect(html).toContain('<figure class="draw-block"><div class="draw-render"><img class="draw-svg" src="data:image/svg+xml;charset=utf-8,')
    expect(html).toContain('<figcaption>Sketch</figcaption>')
    expect(html).toContain('<figure class="embed-block"><a href="https://youtu.be/x">Clip</a></figure>')
    expect(html).toContain('<details open><summary>Summary</summary>')
    expect(html).toContain('<p>Hidden body</p>')
  })

  it('exports date mentions as <time> elements with the ISO date', async () => {
    const { html } = await serializeNoteToHtml(note({ type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'Due ' },
      { type: 'date_mention', attrs: { date: '2026-11-15' } },
    ] }] }), 'Doc_assets')
    expect(html).toContain('<p>Due <time datetime="2026-11-15">2026-11-15</time></p>')
  })

  it('renders KaTeX output and exports local cover images', async () => {
    const { html, assetSrcs } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Before ' },
            { type: 'math_inline', attrs: { latex: 'x^2' } },
            { type: 'text', text: ' after' },
          ],
        },
        { type: 'math_block', attrs: { latex: '\\frac{1}{2}' } },
      ],
    }, 'Math doc'), 'Math doc_assets')

    const withCover = await serializeNoteToHtml({
      ...note({ type: 'doc', content: [] }, 'Cover doc'),
      cover: 'image:.nevo/assets/cover.jpg',
    }, 'Cover doc_assets')

    expect(html).toContain('class="katex"')
    expect(html).toContain('<p>Before <span class="math-inline"')
    expect(html).toContain('</span> after</p>')
    expect(html).toContain('katex-display')
    expect(html).toContain('.katex')
    // KaTeX 0.18 prefixed some internal classes; the inline export CSS must target the rendered ones.
    for (const cls of ['katex-base', 'katex-strut']) {
      expect(html).toContain(`class="${cls}"`)
      expect(html).toContain(`.katex .${cls} {`)
    }
    expect(html).not.toContain('KaTeX_Main-Regular.woff2')
    expect(html).not.toContain('url(fonts/')
    expect(withCover.assetSrcs).toEqual(['.nevo/assets/cover.jpg'])
    expect(withCover.html).toContain('class="note-cover"')
    expect(withCover.html).toContain('Cover doc_assets/cover.jpg')
    expect(assetSrcs).toEqual([])
  })

  it('styles only KaTeX classes the bundled KaTeX actually renders', async () => {
    const { html } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [{ type: 'math_block', attrs: { latex: '\\Large \\sum_{i}^{n} \\frac{a}{b} + (x, y) = z \\quad x_i^2' } }],
    }, 'Math doc'), 'Math doc_assets')

    const rendered = new Set([...html.matchAll(/class="([^"]*)"/g)].flatMap(match => match[1].split(/\s+/)))
    const styled = new Set([...html.matchAll(/\.katex \.([\w-]+)/g)].map(match => match[1]))
    expect(styled.size).toBeGreaterThan(15)
    // A KaTeX upgrade that renames an internal class must fail here, not silently unstyle exports.
    expect([...styled].filter(cls => !rendered.has(cls))).toEqual([])
  })
})

describe('serializeNoteToHtml — html_block', () => {
  it('exports a sandboxed iframe and never inlines the markup', async () => {
    const { html } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [{ type: 'html_block', attrs: { code: '<script>alert(1)</script><b>"x"</b>', height: 9999 } }],
    }), 'Doc_assets')
    expect(html).toContain('<iframe class="html-block" sandbox="" referrerpolicy="no-referrer"')
    expect(html).toContain('style="height:2000px"')
    expect(html).toContain('srcdoc="&lt;meta http-equiv=&quot;Content-Security-Policy&quot;')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;&lt;b&gt;&quot;x&quot;&lt;/b&gt;"')
    expect(html).not.toContain('<script>alert(1)')
  })
})

describe('serializeNoteToHtml — flashcard_block', () => {
  it('renders Q&A and escapes HTML characters', async () => {
    const { html } = await serializeNoteToHtml(note({
      type: 'doc',
      content: [{
        type: 'flashcard_block',
        attrs: { cardId: 'c1', front: '2 < 3?', back: '<b>Yes</b>', reversed: false },
      }],
    }), 'Doc_assets')
    expect(html).toContain('<div class="nv-export-flashcard"><p><strong>Q:</strong> 2 &lt; 3?</p><p><strong>A:</strong> &lt;b&gt;Yes&lt;/b&gt;</p></div>')
  })
})
