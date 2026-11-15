import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import vue from 'eslint-plugin-vue'
import globals from 'globals'
import nevoRules from './build-tools/eslint-no-restricted-reexports.mjs'

// Flat config for the Nevo frontend. Enables the recommended TypeScript + Vue
// rule sets as guardrails. Purely-stylistic Vue template formatting rules are
// disabled so the linter reports real issues, not whitespace.

const lucideImportRestriction = {
  name: '@lucide/vue',
  message: "Import icons from the 'ui/icons' module (src/ui/icons) so the selected icon set applies.",
}

// editor-core files that predate its import boundary, with the restrictions
// each one still breaks. Shrink entries as code moves to plain DOM or injected
// node views/services; never add new files or exemptions.
const editorCoreLegacyImports = {
  'src/editor-core/commands/index.ts': ['app'],
  'src/editor-core/commands/query.ts': ['app'],
  'src/editor-core/commands/types.ts': ['app'],
  'src/editor-core/node-views/audioBookmarksView.ts': ['ui'],
  'src/editor-core/node-views/audioPlayerView.ts': ['vue', 'ui'],
  'src/editor-core/node-views/audioTranscriptView.ts': ['vue', 'ui'],
  'src/editor-core/node-views/code-block.ts': ['vue', 'ui'],
  'src/editor-core/node-views/database.ts': ['vue', 'app'],
  'src/editor-core/node-views/embed.ts': ['vue', 'app', 'ui'],
  'src/editor-core/node-views/file.ts': ['vue', 'ui'],
  'src/editor-core/node-views/media.ts': ['vue', 'ui'],
  'src/editor-core/node-views/note-embed.ts': ['vue', 'ui'],
  'src/editor-core/node-views/query.ts': ['vue', 'app'],
  'src/editor-core/node-views/utils.ts': ['vue', 'app', 'ui'],
  'src/editor-core/schema/nodes-content.ts': ['app'],
}

const editorCoreImportRestrictions = (exempt = []) => [
  'error',
  {
    paths: [
      lucideImportRestriction,
      { name: 'pinia', message: 'editor-core must not use Pinia stores.' },
      ...(exempt.includes('vue')
        ? []
        : [{ name: 'vue', message: 'editor-core must stay framework-agnostic. Render through plain DOM or an injected node view.' }]),
    ],
    patterns: [
      ...(exempt.includes('app')
        ? []
        : [
            {
              regex: '^(\\.\\./)+(app|features|tauri|stores)(/|$)',
              message:
                'editor-core must not import app, feature, Tauri or store modules. Inject them through editor options or services.',
            },
          ]),
      ...(exempt.includes('ui')
        ? []
        : [
            {
              regex: '^(\\.\\./)+ui(/|$)',
              message: 'editor-core must not import UI components or icons. Inject them through editor options or node views.',
            },
          ]),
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
    files: ['src/editor-core/**/*.{ts,vue}'],
    ignores: ['src/editor-core/**/__tests__/**', 'src/editor-core/**/*.test.ts'],
    plugins: { nevo: nevoRules },
    rules: {
      'no-restricted-imports': editorCoreImportRestrictions(),
      // Applies to legacy files too, so an exempt import cannot be passed on
      // to the rest of editor-core, directly or via import + export.
      'nevo/no-restricted-reexports': [
        'error',
        {
          source: '^((\\.\\./)+(app|features|tauri|stores|ui)(/|$)|vue$|pinia$)',
          message: 'editor-core must not expose app, feature, Tauri, store, UI, Vue or Pinia modules.',
        },
      ],
    },
  },
  // Later blocks win, so each legacy file gets exactly the exemptions it needs.
  ...Object.entries(editorCoreLegacyImports).map(([file, exempt]) => ({
    files: [file],
    rules: { 'no-restricted-imports': editorCoreImportRestrictions(exempt) },
  })),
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
