import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import vue from 'eslint-plugin-vue'
import globals from 'globals'
import { noRestrictedReexports } from './build-tools/eslint-no-restricted-reexports.mjs'
import { noImportOutside } from './build-tools/eslint-no-import-outside.mjs'

const nevoRules = {
  rules: { 'no-restricted-reexports': noRestrictedReexports, 'no-import-outside': noImportOutside },
}

// Flat config for the Nevo frontend. Enables the recommended TypeScript + Vue
// rule sets as guardrails. Purely-stylistic Vue template formatting rules are
// disabled so the linter reports real issues, not whitespace.

const lucideImportRestriction = {
  name: '@lucide/vue',
  message: "Import icons from the 'ui/icons' module (src/ui/icons) so the selected icon set applies.",
}

// editor-core imports nothing from src/ outside itself (only npm packages), so
// it can move to packages/editor. App UI, Tauri and feature services are
// injected through node view and plugin host options (see node-views/uiHost.ts).
const editorCoreImportRestrictions = [
  'error',
  {
    paths: [
      lucideImportRestriction,
      { name: 'pinia', message: 'editor-core must not use Pinia stores.' },
      { name: 'vue', message: 'editor-core must stay framework-agnostic. Render through plain DOM or an injected node view.' },
    ],
  },
]

export default tseslint.config(
  {
    ignores: [
      'dist/**',
      // Workspace packages emit their own build output; linting generated
      // JavaScript reports errors that have no source to fix.
      'packages/*/dist/**',
      'node_modules/**',
      'src-tauri/**',
      'public/**',
      '*.config.*',
      'coverage/**',
      // Local git worktrees carry their own tsconfig and confuse the TS parser.
      '.worktrees/**',
      '.claude/**',
      '.agents/**',
      '.github/skills/**',
      // Local visual-QA sessions, probes and build output (git-ignored).
      '.qa/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node-only tooling scripts (visual QA driver, build helpers).
    files: ['tools/**/*.mjs', 'build-tools/**/*.mjs'],
    languageOptions: { globals: globals.node },
  },
  {
    // Static GitHub Pages landing script, runs in the visitor's browser.
    files: ['site/**/*.js'],
    languageOptions: { globals: globals.browser },
  },
  ...vue.configs['flat/recommended'],
  {
    files: ['**/*.{ts,vue}'],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { parser: tseslint.parser },
    },
    rules: {
      // TypeScript / vue-tsc already resolve identifiers; `no-undef` only
      // produces false positives for DOM/Node globals in typed files.
      'no-undef': 'off',
      // Surface remaining `any` usages without failing the whole tree.
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      // Purely-stylistic template formatting — out of scope for linting here.
      'vue/max-attributes-per-line': 'off',
      'vue/singleline-html-element-content-newline': 'off',
      'vue/multiline-html-element-content-newline': 'off',
      'vue/html-self-closing': 'off',
      'vue/multi-word-component-names': 'off',
    },
  },
  {
    // UI icons go through the user-selectable icon set (src/ui/icons).
    files: ['src/**/*.{ts,vue}'],
    ignores: [
      'src/ui/icons/**',
      'src/ui/primitives/iconPickerIcons.ts',
      'src/ui/primitives/NvNoteIcon.vue',
    ],
    rules: {
      'no-restricted-imports': ['error', { paths: [lucideImportRestriction] }],
    },
  },
  {
    // editor-core stays independent of the app shell so it can become a
    // standalone package. Flat config replaces the rule, so keep the icon path.
    files: ['packages/editor/src/**/*.{ts,vue}'],
    ignores: ['packages/editor/src/**/__tests__/**', 'packages/editor/src/**/*.test.ts'],
    plugins: { nevo: nevoRules },
    rules: {
      'no-restricted-imports': editorCoreImportRestrictions,
      // Resolves each relative path: editor-core/types is inside, src/types is not.
      'nevo/no-import-outside': [
        'error',
        {
          root: 'packages/editor/src',
          message: 'Move editor-owned code into editor-core, or inject app services through editor options.',
        },
      ],
      // Keeps an eslint-disabled Vue/Pinia import from being passed on to the
      // rest of editor-core, directly or via import + export.
      'nevo/no-restricted-reexports': [
        'error',
        { source: '^(vue|pinia)$', message: 'editor-core must not expose Vue or Pinia.' },
      ],
    },
  },
  {
    // Test files use inline stub components and type casts that are fine in
    // tests but would otherwise trip component/any rules.
    files: ['**/*.test.ts', '**/__tests__/**'],
    rules: {
      'vue/one-component-per-file': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
)
