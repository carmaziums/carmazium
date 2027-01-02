import { readWorkspaceSelection } from './dashboardWorkspace'
import { sellerDraftKeys } from './sellerDraftIsolation'

const DEALER_WORKSPACE = /^dealer:[a-zA-Z0-9_-]{1,128}$/

/** Match the effective workspace header used by listing requests, without reading a token. */
export function getSellerDraftWorkspace(userId: string, pathname?: string): string {
  const path = pathname ?? (typeof window === 'undefined' ? '' : window.location.pathname)
  // These routes explicitly send the personal scope even when Work is selected.
  if (/^\/dashboard\/(user|buyer|seller)(\/|$)/.test(path) || path === '/services/jobs') {
    return 'personal'
  }
  const selected = readWorkspaceSelection()
  if (!selected || selected.userId !== userId) return 'default'
  if (selected.id === 'personal' || DEALER_WORKSPACE.test(selected.id)) return selected.id
  // Provider and unspecified scopes send no workspace header. Do not infer a dealer.
  return 'default'
}

/**
 * Scope every draft/check-out key without reading, deleting or migrating an older
 * user-only draft. An older key has no reliable business attribution.
 */
export function sellerWorkspaceDraftKeys(
  userId: string,
  workspace: string,
): ReturnType<typeof sellerDraftKeys> {
  const keys = sellerDraftKeys(userId)
  if (!keys || !(workspace === 'personal' || workspace === 'default' || DEALER_WORKSPACE.test(workspace))) return null
  return Object.fromEntries(Object.entries(keys).map(([field, key]) =>
    [field, `${key}:workspace:${workspace}`])) as NonNullable<ReturnType<typeof sellerDraftKeys>>
}
