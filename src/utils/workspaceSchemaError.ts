/** Machine-readable error prefix `open_workspace` and the workspace-archive
 *  `validate_header` gate both return when a manifest's `schemaVersion` is
 *  newer than this build supports — see
 *  `src-tauri/src/commands/workspace/manifest.rs` and
 *  `src-tauri/src/commands/workspace_transfer/header.rs`. Shared here so
 *  every frontend surface that opens or imports a workspace recognizes the
 *  same error the same way instead of showing a generic failure message. */
const SCHEMA_TOO_NEW_PREFIX = 'workspace-schema-too-new:'

export function isWorkspaceSchemaTooNewError(error: unknown): boolean {
  return String(error).startsWith(SCHEMA_TOO_NEW_PREFIX)
}

/** Exact error `open_workspace` / `create_workspace` return when another Nevo
 *  process holds the workspace lock — see
 *  `src-tauri/src/commands/workspace/lock.rs`. */
const WORKSPACE_LOCKED = 'workspace-locked'

export function isWorkspaceLockedError(error: unknown): boolean {
  return String(error).startsWith(WORKSPACE_LOCKED)
}

/** i18n key of the user-facing message for a known workspace-open rejection,
 *  or `null` when the error is not one the UI explains specially. */
export function workspaceOpenErrorMessageKey(error: unknown): string | null {
  if (isWorkspaceSchemaTooNewError(error)) return 'workspace.errors.schemaTooNew'
  if (isWorkspaceLockedError(error)) return 'workspace.errors.locked'
  return null
}
