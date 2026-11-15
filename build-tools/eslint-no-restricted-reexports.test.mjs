import { describe, it } from 'node:test'
import { RuleTester } from 'eslint'
import tseslint from 'typescript-eslint'
import { noRestrictedReexports } from './eslint-no-restricted-reexports.mjs'

RuleTester.describe = describe
RuleTester.it = it

const options = [{ source: '^((\\.\\.\\x2F)+(ui|app)(\\x2F|$)|vue$)' }]
const ruleTester = new RuleTester({ languageOptions: { parser: tseslint.parser } })
const error = { messageId: 'reexport' }

ruleTester.run('no-restricted-reexports', noRestrictedReexports, {
  valid: [
    { code: "import { h } from 'vue'\nconst el = h('div')\nexport { el }", options },
    { code: "export { a } from './local'\nexport * from '../utils/x'\nexport { r } from 'vue-router'", options },
    { code: "import { a } from './local'\nexport { a }\nexport default a", options },
    { code: "import { B } from '../../ui/x'\nexport function wrap() { return B }", options },
  ],
  invalid: [
    { code: "export { B } from '../../ui/primitives'", options, errors: [error] },
    { code: "export * from '../app/x'\nexport * as V from 'vue'", options, errors: [error, error] },
    { code: "export type { T } from '../../ui/types'", options, errors: [error] },
    { code: "import { B } from '../../ui/primitives'\nexport { B }", options, errors: [error] },
    { code: "export { B as C }\nimport { B } from '../../ui/primitives'", options, errors: [error] },
    { code: "import * as V from 'vue'\nexport { V }", options, errors: [error] },
    { code: "import Comp from '../app/Comp.vue'\nexport default Comp", options, errors: [error] },
    { code: "import { h } from 'vue'\nexport const render = h", options, errors: [error] },
    { code: "import * as V from 'vue'\nexport const h = V.h as unknown", options, errors: [error] },
    { code: "import type { T } from '../../ui/types'\nexport type { T }", options, errors: [error] },
  ],
})
