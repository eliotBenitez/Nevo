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
    { code: "import { h, render } from 'vue'\nexport function mount(el) { render(h('div'), el); return h('span') }", options },
    { code: "import { B } from '../../ui/x'\nexport const pick = (B) => B\nexport function f() { const B = 1; return B }", options },
    { code: "import { a } from './local'\nexport const get = () => ({ a, list: [a] })", options },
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
    { code: "import { B } from '../../ui/x'\nexport function wrap() { return B }", options, errors: [error] },
    { code: "import * as V from 'vue'\nexport const getH = () => V.h", options, errors: [error] },
    { code: "import { B } from '../../ui/x'\nconst inner = () => B\nexport const outer = () => inner()", options, errors: [error] },
    { code: "import { B, C } from '../../ui/x'\nexport const all = () => ({ B, nested: [C] })", options, errors: [error, error] },
    { code: "import { B } from '../../ui/x'\nexport const pick = (flag) => flag ? B : null", options, errors: [error] },
    { code: "import { B } from '../../ui/x'\nexport const load = async () => await B", options, errors: [error] },
    { code: "import { B } from '../../ui/x'\nexport const views = { button: B }", options, errors: [error] },
    { code: "import { B } from '../../ui/x'\nexport class Holder { get b() { return B } }", options, errors: [error] },
  ],
})
