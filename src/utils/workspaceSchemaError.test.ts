import { describe, expect, it } from 'vitest'
import {
  isWorkspaceLockedError,
  isWorkspaceSchemaTooNewError,
  workspaceOpenErrorMessageKey,
} from './workspaceSchemaError'

describe('isWorkspaceSchemaTooNewError', () => {
  it('matches the machine-readable prefix from open_workspace / validate_header', () => {
    expect(isWorkspaceSchemaTooNewError('workspace-schema-too-new:3:1')).toBe(true)
  })

  it('does not match unrelated error strings', () => {
    expect(isWorkspaceSchemaTooNewError('Target folder not found')).toBe(false)
    expect(isWorkspaceSchemaTooNewError(new Error('boom'))).toBe(false)
    expect(isWorkspaceSchemaTooNewError(undefined)).toBe(false)
  })
})

describe('isWorkspaceLockedError', () => {
  it('matches the exact lock error and a prefixed variant', () => {
    expect(isWorkspaceLockedError('workspace-locked')).toBe(true)
    expect(isWorkspaceLockedError('workspace-locked:1234')).toBe(true)
  })

  it('does not match unrelated errors', () => {
    expect(isWorkspaceLockedError('workspace-schema-too-new:3:1')).toBe(false)
    expect(isWorkspaceLockedError(new Error('workspace-locked'))).toBe(false)
    expect(isWorkspaceLockedError(undefined)).toBe(false)
  })
})

describe('workspaceOpenErrorMessageKey', () => {
  it('maps known open rejections to their message keys', () => {
    expect(workspaceOpenErrorMessageKey('workspace-schema-too-new:3:1')).toBe('workspace.errors.schemaTooNew')
    expect(workspaceOpenErrorMessageKey('workspace-locked')).toBe('workspace.errors.locked')
  })

  it('returns null for other errors', () => {
    expect(workspaceOpenErrorMessageKey('Target folder not found')).toBeNull()
  })
})
