// ESLint rule: relative imports and re-exports must resolve inside `root`.
// Path-based, so a folder inside root that shares a name with one outside it
// (e.g. editor-core/types vs src/types) is not mistaken for an escape.
import path from 'node:path'

export const noImportOutside = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow relative imports that resolve outside a root directory' },
    schema: [
      {
        type: 'object',
        properties: { root: { type: 'string' }, message: { type: 'string' } },
        required: ['root'],
        additionalProperties: false,
      },
    ],
    messages: { outside: "'{{source}}' resolves outside {{root}}. {{message}}" },
  },
  create(context) {
    const { root, message = '' } = context.options[0]
    const rootDir = path.resolve(context.cwd, root)
    const fileDir = path.dirname(context.filename)

    const check = (node, source) => {
      if (typeof source !== 'string' || !source.startsWith('.')) return
      const target = path.resolve(fileDir, source)
      if (target === rootDir || target.startsWith(rootDir + path.sep)) return
      context.report({ node, messageId: 'outside', data: { source, root, message } })
    }

    return {
      ImportDeclaration: (node) => check(node.source, node.source.value),
      ExportNamedDeclaration: (node) => node.source && check(node.source, node.source.value),
      ExportAllDeclaration: (node) => check(node.source, node.source.value),
      ImportExpression: (node) => node.source.type === 'Literal' && check(node.source, node.source.value),
    }
  },
}
