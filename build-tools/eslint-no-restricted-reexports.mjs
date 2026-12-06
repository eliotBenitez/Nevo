// ESLint rule: a module must not hand a restricted dependency on to its
// importers, whether by `export … from`, by importing it and exporting the
// binding (`export { X }`, `export default X`), by an exported alias
// (`export const Y = X.member`, `{ y: X }`, `[X]`), or by returning the binding
// as a value from any function (`() => X`, `return { X }`). Calling it
// (`return X(...)`) is ordinary use and stays allowed; deeper data flow, such
// as assigning it to a variable first, is not tracked.

const WRAPPERS = new Set(['TSAsExpression', 'TSNonNullExpression', 'TSSatisfiesExpression', 'TSTypeAssertion', 'ChainExpression'])

// Yields every identifier whose value the expression evaluates to or contains.
function* exposedIdentifiers(node) {
  while (node && (WRAPPERS.has(node.type) || node.type === 'MemberExpression')) {
    node = node.type === 'MemberExpression' ? node.object : node.expression
  }
  if (!node) return
  switch (node.type) {
    case 'Identifier':
      yield node
      break
    case 'ObjectExpression':
      for (const property of node.properties) yield* exposedIdentifiers(property.type === 'SpreadElement' ? property.argument : property.value)
      break
    case 'ArrayExpression':
      for (const element of node.elements) yield* exposedIdentifiers(element?.type === 'SpreadElement' ? element.argument : element)
      break
    case 'ConditionalExpression':
      yield* exposedIdentifiers(node.consequent)
      yield* exposedIdentifiers(node.alternate)
      break
    case 'LogicalExpression':
      yield* exposedIdentifiers(node.left)
      yield* exposedIdentifiers(node.right)
      break
    case 'SequenceExpression':
      yield* exposedIdentifiers(node.expressions.at(-1))
      break
    case 'AwaitExpression':
      yield* exposedIdentifiers(node.argument)
      break
  }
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
    const returned = []

    const report = (node, from) => context.report({ node, messageId: 'reexport', data: { source: from, message } })

    // Resolve through scopes so a parameter or local that shadows an import is not reported.
    const restrictedSourceOf = (id) => {
      for (let scope = context.sourceCode.getScope(id); scope; scope = scope.upper) {
        const variable = scope.set.get(id.name)
        if (!variable) continue
        const def = variable.defs[0]
        return def?.type === 'ImportBinding' ? importedFrom.get(id.name) : undefined
      }
      return importedFrom.get(id.name)
    }

    const checkValue = (node) => {
      for (const id of exposedIdentifiers(node)) {
        const from = restrictedSourceOf(id)
        if (from) report(id, from)
      }
    }

    return {
      ReturnStatement(node) {
        if (node.argument) returned.push(node.argument)
      },
      ArrowFunctionExpression(node) {
        if (node.expression) returned.push(node.body)
      },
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
            for (const specifier of node.specifiers) checkValue(specifier.local)
            if (node.declaration?.type === 'VariableDeclaration') {
              for (const declarator of node.declaration.declarations) checkValue(declarator.init)
            }
          } else if (node.type === 'ExportDefaultDeclaration') {
            checkValue(node.declaration)
          }
        }
        for (const value of returned) checkValue(value)
      },
    }
  },
}

export default { rules: { 'no-restricted-reexports': noRestrictedReexports } }
