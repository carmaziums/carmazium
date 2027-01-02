export interface SellerDraftVehicleSnapshot {
  vrm?: unknown
  vin?: unknown
  bodyType?: unknown
  damageBoundListingId?: unknown
}

export interface SellerDraftIdentityListing {
  id?: unknown
  vrm?: unknown
  vin?: unknown
  bodyType?: unknown
}

const RECOVERY = 'Reopen the correct saved listing, or start a new draft for this vehicle.'

function fail(message: string): never {
  throw new Error(`${message} ${RECOVERY}`)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function validListingId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !/\s/.test(value)
}

/** Missing means unbound. An explicit malformed value must not become missing. */
export function readBoundSellerDraftId(draft: Pick<SellerDraftVehicleSnapshot, 'damageBoundListingId'>): string | undefined {
  if (!isObject(draft)) fail('This saved draft cannot be read safely.')
  if (!Object.prototype.hasOwnProperty.call(draft, 'damageBoundListingId')) return undefined
  const value = draft.damageBoundListingId
  if (!validListingId(value)) fail('The saved draft contains an invalid listing identity.')
  return value
}

/**
 * Match existing identity text, not registration/VIN issuance rules. Old chassis
 * numbers may be shorter than modern VINs. Only case and whitespace are ignored;
 * punctuation or non-string data cannot be erased into a false identity match.
 */
function identityText(value: unknown, label: string): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') fail(`The saved ${label} is unreadable.`)
  const compact = value.replace(/\s/g, '')
  if (!compact) return undefined
  if (!/^[a-zA-Z0-9]+$/.test(compact)) fail(`The saved ${label} contains invalid characters.`)
  return compact.toUpperCase()
}

function isCaravan(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toUpperCase() === 'CARAVAN'
}

/**
 * Check before restoring canonical damage identity or saving against a server
 * draft. A separate localStorage listing ID alone is never vehicle evidence.
 */
export function assertSellerDraftVehicleIdentity(
  draft: SellerDraftVehicleSnapshot,
  listing: SellerDraftIdentityListing,
  expectedListingId: string,
): void {
  if (!isObject(draft) || !isObject(listing)) fail('The saved draft or loaded listing cannot be read safely.')
  if (!validListingId(expectedListingId) || !validListingId(listing.id) || listing.id !== expectedListingId) {
    fail('The loaded listing does not match the requested saved draft.')
  }
  const boundId = readBoundSellerDraftId(draft)
  if (boundId !== undefined && boundId !== expectedListingId) {
    fail('This draft snapshot belongs to a different saved listing.')
  }

  const draftVrm = identityText(draft.vrm, 'draft registration')
  const serverVrm = identityText(listing.vrm, 'listing registration')
  const draftVin = identityText(draft.vin, 'draft VIN or chassis number')
  const serverVin = identityText(listing.vin, 'listing VIN or chassis number')
  // A second agreeing identifier, or even a bound ID, cannot excuse a conflict.
  if (draftVrm && serverVrm && draftVrm !== serverVrm) fail('The draft registration belongs to a different vehicle.')
  if (draftVin && serverVin && draftVin !== serverVin) fail('The draft VIN or chassis number belongs to a different vehicle.')

  const draftCaravan = isCaravan(draft.bodyType)
  const serverCaravan = isCaravan(listing.bodyType)
  if (draftCaravan !== serverCaravan) fail('The draft and saved listing disagree about whether this vehicle is a caravan.')
  const sameVrm = Boolean(draftVrm && serverVrm)
  if (!draftCaravan) {
    if (!sameVrm) fail('A matching registration is required on both the motor-vehicle draft and its saved listing.')
    return
  }

  const sameVin = Boolean(draftVin && serverVin)
  if (sameVrm || sameVin) return
  const noVehicleIdentifiers = !draftVrm && !serverVrm && !draftVin && !serverVin
  if (noVehicleIdentifiers && boundId === expectedListingId) return
  if (!noVehicleIdentifiers) fail('The caravan draft and saved listing do not share a complete registration or VIN identity.')
  fail('This caravan draft has no vehicle identifier or listing identity saved in the same snapshot.')
}
