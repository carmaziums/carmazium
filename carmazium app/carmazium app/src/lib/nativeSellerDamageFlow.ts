import {
  assertNativeDamageBinding, nativeDamageDraftFields, prepareNativeDamageSave,
  restoreNativeDamageDraft, type NativeDamageDraftState,
} from './nativeDamageEvidence';
import {
  assertSellerDraftVehicleIdentity, readBoundSellerDraftId,
  type SellerDraftVehicleSnapshot,
} from './sellerDraftVehicleIdentity';

/** Pass the complete form captured before the request, not a later render's form. */
export interface NativeSellerFormSnapshot extends SellerDraftVehicleSnapshot {
  vehicleType?: unknown;
  savedListingId?: unknown;
}

export interface NativeSellerCanonicalDamageInput {
  listingId: string;
  snapshot: NativeSellerFormSnapshot;
  listing: unknown;
  /** The complete parsed getDamageReport result, including empty-report binding. */
  report: unknown;
  sourceState?: NativeDamageDraftState;
  /** The caller's captured workspace guard; also call it around every await. */
  assertCurrent: () => void;
}

export interface NativeSellerCreateReceipt {
  listingId: string;
  fresh: boolean;
  reusedExistingDraft: boolean | undefined;
}

export type NativeSellerCreatedDamage =
  | { kind: 'fresh'; listingId: string; state: NativeDamageDraftState;
      savePayload: ReturnType<typeof prepareNativeDamageSave>; requiresReview: false }
  | { kind: 'review'; listingId: string; state: NativeDamageDraftState;
      localState: NativeDamageDraftState; requiresReview: true;
      reason: 'reused-draft' | 'unconfirmed-create' | 'existing-evidence' };

export interface NativeSellerCreatedDamageInput extends Omit<NativeSellerCanonicalDamageInput, 'listingId' | 'sourceState'> {
  receipt: NativeSellerCreateReceipt;
  sourceState: NativeDamageDraftState;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function own(value: object, key: PropertyKey): boolean { return Object.prototype.hasOwnProperty.call(value, key); }
function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(copy) as T;
  if (object(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)])) as T;
  return value;
}
function validId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !/\s/.test(value);
}
function snapshotForIdentity(snapshot: NativeSellerFormSnapshot, listingId: string): NativeSellerFormSnapshot {
  if (!object(snapshot)) throw new Error('The captured seller form is unavailable. Reopen the saved draft.');
  const value = { ...snapshot };
  // Zustand defaults own undefined. Explicit null/malformed persisted IDs remain errors.
  if (value.damageBoundListingId === undefined) delete value.damageBoundListingId;
  readBoundSellerDraftId(value);
  if (value.savedListingId !== undefined && (!validId(value.savedListingId) || value.savedListingId !== listingId)) {
    throw new Error('The captured seller form belongs to a different saved listing. Reopen the correct draft.');
  }
  return value;
}
function provenance(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(['damageSchemaVersion', 'damageModelId'].filter(key => own(value, key))
    .map(key => [key, copy(value[key])]));
}

/**
 * Validate the canonical listing and its complete report before PATCH/save/payment.
 * The network wrapper must fetch both values for listingId and guard late responses.
 * No source state is supplied when intentionally opening inherited evidence for review.
 */
export function validateNativeSellerCanonicalDamage(input: NativeSellerCanonicalDamageInput): NativeDamageDraftState {
  input.assertCurrent();
  if (!object(input.listing) || !object(input.report) || !Array.isArray(input.report.records)) {
    throw new Error('The complete saved listing and condition report are required. Reload before continuing.');
  }
  const snapshot = snapshotForIdentity(input.snapshot, input.listingId);
  assertSellerDraftVehicleIdentity(snapshot, input.listing, input.listingId);
  for (const record of input.report.records) {
    if (object(record) && own(record, 'listingId') && record.listingId !== input.listingId) {
      throw new Error('The condition report contains evidence from a different listing. Reload before continuing.');
    }
  }
  const binding = restoreNativeDamageDraft({ ...provenance(input.listing), damageRecords: [] });
  const state = restoreNativeDamageDraft({
    ...provenance(input.report), damageRecords: input.report.records, bodyType: input.listing.bodyType,
  });
  assertNativeDamageBinding(binding, state, state.records);
  if (input.sourceState) assertNativeDamageBinding(input.sourceState, state, input.sourceState.records);
  input.assertCurrent();
  return state;
}

/** Only an explicit server false establishes fresh creation; missing is review. */
export function inspectNativeSellerCreateResponse(response: unknown): NativeSellerCreateReceipt {
  if (!object(response) || response.success !== true || !object(response.data) || !validId(response.data.id)) {
    throw new Error('No confirmed saved listing was returned. Publication has not started.');
  }
  const reused = response.data.reusedExistingDraft;
  if (reused !== undefined && typeof reused !== 'boolean') {
    throw new Error('The server returned an unreadable draft reuse status. Reopen the saved listing before continuing.');
  }
  return { listingId: response.data.id, fresh: reused === false, reusedExistingDraft: reused };
}

/**
 * Resolve the POST result only after the canonical listing/report have been read.
 * A reused/unconfirmed response never authorizes replacing inherited evidence.
 */
export function resolveNativeSellerCreatedDamage(input: NativeSellerCreatedDamageInput): NativeSellerCreatedDamage {
  input.assertCurrent();
  const { receipt, sourceState } = input;
  if (!validId(receipt.listingId) || receipt.fresh !== (receipt.reusedExistingDraft === false)) {
    throw new Error('The saved listing creation receipt is inconsistent. Reopen its draft before continuing.');
  }
  const snapshot = snapshotForIdentity(input.snapshot, receipt.listingId);
  // A genuinely fresh identifier is saved in this request's own snapshot. This
  // also provides identity for a new caravan with neither registration nor VIN.
  if (receipt.fresh && readBoundSellerDraftId(snapshot) === undefined) snapshot.damageBoundListingId = receipt.listingId;
  const canonical = validateNativeSellerCanonicalDamage({ ...input, listingId: receipt.listingId, snapshot, sourceState: undefined });
  if (!receipt.fresh || canonical.records.length > 0) {
    return {
      kind: 'review', listingId: receipt.listingId, state: canonical,
      localState: copy(sourceState), requiresReview: true,
      reason: !receipt.fresh ? receipt.reusedExistingDraft === true ? 'reused-draft' : 'unconfirmed-create' : 'existing-evidence',
    };
  }
  // A gate may have changed since capability discovery. A valid, empty local
  // report may adopt a confirmed fresh empty server binding; evidence may not.
  assertNativeDamageBinding(sourceState, sourceState, sourceState.records);
  if (sourceState.records.length) assertNativeDamageBinding(sourceState, canonical, sourceState.records);
  const state = { ...canonical, records: copy(sourceState.records) };
  const savePayload = prepareNativeDamageSave(state.records, state, canonical);
  input.assertCurrent();
  return { kind: 'fresh', listingId: receipt.listingId, state, savePayload, requiresReview: false };
}

/**
 * Persist the complete captured form and evidence with both IDs in one owner-bound
 * store update. Used before HPI/payment, including cancellation and app restarts.
 * This does not grant write authority: revalidate canonical state before a mutation.
 */
export function buildNativeSellerSavedDraft<T extends object>(
  snapshot: T,
  listingId: string,
  state: NativeDamageDraftState,
  options: { savedAuctionCreated?: boolean } = {},
): T & ReturnType<typeof nativeDamageDraftFields> & { savedListingId: string; damageBoundListingId: string; savedAuctionCreated?: boolean } {
  if (!validId(listingId)) throw new Error('A valid saved listing identity is required.');
  const identity = snapshotForIdentity(snapshot as NativeSellerFormSnapshot, listingId);
  const bound = readBoundSellerDraftId(identity);
  if (bound !== undefined && bound !== listingId) throw new Error('This captured form is already bound to a different listing.');
  if (options.savedAuctionCreated !== undefined && typeof options.savedAuctionCreated !== 'boolean') {
    throw new Error('The saved auction state is unreadable.');
  }
  return {
    ...copy(snapshot), ...nativeDamageDraftFields(state),
    savedListingId: listingId, damageBoundListingId: listingId,
    ...(options.savedAuctionCreated !== undefined ? { savedAuctionCreated: options.savedAuctionCreated } : {}),
  };
}
