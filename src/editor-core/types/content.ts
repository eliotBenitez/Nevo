export interface BlockNode {
  type: string
  attrs?: Record<string, unknown>
  content?: BlockNode[]
  marks?: { type: string; attrs?: Record<string, unknown> }[]
  text?: string
}
