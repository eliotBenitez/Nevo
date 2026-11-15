# Editor Core Guidelines

These rules apply to `src/editor-core/**` in addition to the repository root instructions.

## Boundaries and State

- Keep this directory framework-agnostic. Do not import Vue, Pinia stores, or app components into editor-core.
- ESLint enforces this: imports of `vue`, `pinia`, `app/`, `features/`, `tauri/`, `stores/`, and `ui/` fail outside tests. `editorCoreLegacyImports` in `eslint.config.js` maps files that predate the rule to the exemptions they still need; remove exemptions as code moves to plain DOM or injected node views and services, and never add new files or exemptions. Re-exporting any of these modules fails in every editor-core file, exempt ones included, so a legacy file cannot pass an exempt dependency on to the rest of editor-core. `nevo/no-restricted-reexports` (`build-tools/eslint-no-restricted-reexports.mjs`) catches `export … from`, `export { X }` or `export default X` of an imported binding, exported aliases such as `export const Y = { y: X.member }`, and any function that returns the binding as a value (`() => X`, `return { X }`). Calling it (`render(h(X), el)`) stays allowed. It does not track a binding stored in a variable before being returned; do not use that as a loophole.
- Express document changes as ProseMirror transactions and commands. Keep editor state out of Vue reactivity and Pinia.
- Bridge UI or persistence through typed options, callbacks, commands, and serialization boundaries.
- Decide the module split up front, not as a later refactor (see the root "Design Before Implementation"). Give each unit one concern: keep schema, commands/keymap, plugins, node views, and serializers in separate files, and put a node view's DOM/event/render logic in its own module instead of one large file. Treat roughly **500 lines** as a trigger to extract a submodule, not a cap to fill.
- Preserve undo/redo semantics (`prosemirror-history`). Do not create competing history paths.

## Schema and Serialization

- Treat persisted note JSON as a compatibility contract. New node attributes need safe defaults and legacy parse behavior.
- Keep schema parsing and DOM serialization deterministic. Sanitize or validate untrusted attributes before rendering them.
- When adding a node or mark, review schema registration, commands/keymap, slash menu, node views, JSON round-trip serialization, clipboard/DOM parsing, and all supported export serializers.
- Prefer explicit migrations or normalization for legacy content. Never discard unknown or invalid content silently when recovery is possible.

## Node Views and Plugins

- Resolve `getPos` defensively because a node view may already be detached.
- Clean up DOM listeners, observers, timers, Vue mounts, object URLs, and async work in `destroy`.
- Keep plugin keys stable and avoid duplicated plugin registration.
- Avoid dispatching transactions from stale async callbacks; re-check node identity and current position first.
- Trusted plugin `onActivate` receives the full registration context and may mutate shared registries, so activation order is observable. Only sandboxed plugins (whose contributions register at load time) may be activated in parallel; keep trusted activation sequential and after the sandbox batch.

## Verification

- Put focused tests beside the implementation or under `src/editor-core/__tests__`.
- Run the directly affected test file.
- Run `serialization.test.ts` for schema, parsing, or stored-content changes.
- Run `regression.test.ts` for command, selection, keymap, history, or node-view behavior changes.
