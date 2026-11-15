// ESLint rule: a module must not hand a restricted dependency on to its
// importers, whether by `export … from`, by importing it and exporting the
// binding (`export { X }`, `export default X`), or by a direct alias
// (`export const Y = X` / `X.member`). Wrapping it in a function is not detected.

const rootIdentifier = (node) => {
  while (node?.type === 'MemberExpression' || node?.type === 'TSAsExpression' || node?.type === 'TSNonNullExpression') {
    node = node.type === 'MemberExpression' ? node.object : node.expression
  }
  return node?.type === 'Identifier' ? node : null
}

export const noRestrictedReexports = {
  meta: {
    type: 'problem',
    docs: { description: 'Disallow re-exporting modules matched by a restricted source pattern' },
    schema: [
      {
        type: 'object',
        properties: { source: { type: 'string' }, message: { type: 'string' } },
        required: ['source'],
        additionalProperties: false,
      },
    ],
    messages: { reexport: "'{{source}}' must not be re-exported. {{message}}" },
  },
  create(context) {
    const { source, message = '' } = context.options[0]
    const restricted = new RegExp(source)
    const importedFrom = new Map()

    const report = (node, from) => context.report({ node, messageId: 'reexport', data: { source: from, message } })
    const checkBinding = (node) => {
      const id = rootIdentifier(node)
      const from = id && importedFrom.get(id.name)
      if (from) report(node, from)
    }

    return {
      ImportDeclaration(node) {
        if (!restricted.test(node.source.value)) return
        for (const specifier of node.specifiers) importedFrom.set(specifier.local.name, node.source.value)
      },
      ExportAllDeclaration(node) {
        if (restricted.test(node.source.value)) report(node, node.source.value)
      },
      // Bindings are module-scoped and hoisted, so check once every import is known.
      'Program:exit'(program) {
        for (const node of program.body) {
          if (node.type === 'ExportNamedDeclaration') {
            if (node.source) {
              if (restricted.test(node.source.value)) report(node, node.source.value)
              continue
            }
            for (const specifier of node.specifiers) checkBinding(specifier.local)
            if (node.declaration?.type === 'VariableDeclaration') {
              for (const declarator of node.declaration.declarations) checkBinding(declarator.init)
            }
          } else if (node.type === 'ExportDefaultDeclaration') {
            checkBinding(node.declaration)
          }
        }
      },
    }
  },
}

export default { rules: { 'no-restricted-reexports': noRestrictedReexports } }
