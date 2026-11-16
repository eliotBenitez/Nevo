import path from 'node:path'
import { describe, it } from 'node:test'
import { RuleTester } from 'eslint'
import tseslint from 'typescript-eslint'
import { noImportOutside } from './eslint-no-import-outside.mjs'

RuleTester.describe = describe
RuleTester.it = it

const cwd = path.resolve('/repo')
const filename = path.join(cwd, 'src/editor-core/commands/index.ts')
// An absolute root is resolved as-is, independent of the linter's cwd.
const options = [{ root: path.join(cwd, 'src/editor-core') }]
const ruleTester = new RuleTester({ languageOptions: { parser: tseslint.parser } })
const error = { messageId: 'outside' }
const cases = (codes) => codes.map((code) => ({ code, filename, options }))

ruleTester.run('no-import-outside', noImportOutside, {
  valid: cases([
    "import { a } from '../types/blockRef'",
    "import { b } from './link'",
    "export * from '../schema'",
    "import { c } from 'prosemirror-state'",
    "const d = () => import('../node-views/mermaid')",
  ]),
  invalid: cases([
    "import { a } from '../../types/note'",
    "import type { T } from '../../utils/x'",
    "export { e } from '../../app/x'",
    "export * from '../../../packages/y'",
    "const f = () => import('../../core/z')",
  ]).map((test) => ({ ...test, errors: [error] })),
})
