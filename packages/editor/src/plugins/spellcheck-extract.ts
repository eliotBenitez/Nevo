import type { MarkType, Node as PMNode } from 'prosemirror-model'

export interface SpellcheckBlockInput {
  id: string
  text: string
}

export interface SpellErrorSpan {
  from: number
  to: number
  word: string
}

export interface SpellcheckBlockResult {
  id: string
  errors: SpellErrorSpan[]
}

export interface TextSegment {
  strOffset: number
  pmPos: number
  length: number
}

export interface ExtractedBlock {
  id: string
  text: string
  segments: TextSegment[]
}

const SKIP_BLOCK_TYPES = new Set([
  'code_block',
  'math_block',
  'mermaid_block',
  'html_block',
  'vega_block',
  'markmap_block',
  'database_block',
  'query_block',
  'draw_block',
  'embed_block',
  'note_embed',
  'horizontal_rule',
])

const SKIP_MARK_NAMES = new Set(['code', 'link', 'internal_link'])

function hasSkippedMark(node: PMNode, skippedMarks: Set<MarkType>): boolean {
  if (skippedMarks.size === 0 || node.marks.length === 0) return false
  return node.marks.some(mark => skippedMarks.has(mark.type))
}

function resolveSkippedMarks(doc: PMNode): Set<MarkType> {
  const result = new Set<MarkType>()
  const marks = doc.type.schema.marks
  for (const name of SKIP_MARK_NAMES) {
    const markType = marks[name]
    if (markType) result.add(markType)
  }
  return result
}

function extractSingleTextblock(
  blockNode: PMNode,
  contentStartPos: number,
  skippedMarks: Set<MarkType>,
): ExtractedBlock | null {
  let text = ''
  const segments: TextSegment[] = []

  blockNode.descendants((child, relPos) => {
    const absPos = contentStartPos + relPos
    if (child.isText) {
      const value = child.text ?? ''
      if (!value) return false
      if (hasSkippedMark(child, skippedMarks)) {
        text += ' '
        return false
      }
      segments.push({
        strOffset: text.length,
        pmPos: absPos,
        length: value.length,
      })
      text += value
      return false
    }

    if (child.isAtom || child.isLeaf) {
      text += ' '
      return false
    }

    return true
  })

  if (!text.trim() || segments.length === 0) {
    return null
  }

  return {
    id: String(contentStartPos),
    text,
    segments,
  }
}

/**
 * Extracts checkable textblocks from `doc`, skipping code blocks, embed/atom
 * blocks, inline code/links, and inline atoms while keeping exact UTF-16 -> PM
 * position segments.
 */
export function extractCheckableBlocks(doc: PMNode): ExtractedBlock[] {
  const blocks: ExtractedBlock[] = []
  const skippedMarks = resolveSkippedMarks(doc)

  doc.descendants((node, pos) => {
    if (SKIP_BLOCK_TYPES.has(node.type.name)) {
      return false
    }
    if (node.isTextblock) {
      const extracted = extractSingleTextblock(node, pos + 1, skippedMarks)
      if (extracted) {
        blocks.push(extracted)
      }
      return false
    }
    return true
  })

  return blocks
}

/**
 * Maps a `[from, to)` UTF-16 span inside `ExtractedBlock.text` back to
 * ProseMirror document positions, returning `null` if the span crosses a gap.
 */
export function mapUtf16SpanToPmRange(
  segments: TextSegment[],
  from: number,
  to: number,
): { from: number; to: number } | null {
  if (from < 0 || to <= from) return null

  for (const seg of segments) {
    const segEnd = seg.strOffset + seg.length
    if (from >= seg.strOffset && to <= segEnd) {
      const deltaFrom = from - seg.strOffset
      const deltaTo = to - seg.strOffset
      return {
        from: seg.pmPos + deltaFrom,
        to: seg.pmPos + deltaTo,
      }
    }
  }

  return null
}
