import type { DamageEntry } from "./nativeDamageRecords";
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { captureWorkspace, useWorkspaceStore, workspaceChangedError, workspaceIsCurrent } from '../store/workspaceStore';
import { apiClient } from './apiClient';
import { getDealerAccess } from './dealerAccessApi';
import { readDamageDraftProvenance, restoreDamageDraft } from './damageModelContract';
import { restoreNativeDamageDraft } from './nativeDamageRecords';
import type { SellerDamageRawProvenance } from './sellerDamageEvidence';
import type { NativeMotTest, OfficialVehicleData } from '../data/listings';

export interface SellWizardDraft {
  vrm: string;
  vin: string;
  vehicleType: 'CAR' | 'HGV' | 'MOTORCYCLE';
  make: string; model: string; year: string; mileage: string; title: string;
  fuelType: string; transmission: string; bodyType: string; colour: string;
  doors: string; seats: string;
  variant: string; driveType: string; engineSize: string; bhp: string;
  zeroTo60: string; topSpeed: string; torque: string; combinedMpg: string; extraUrbanMpg: string;
  ulezCompliant: boolean | null; euroStandard: string; co2Emissions: string;
  features: string[]; videoUrls: string[];
  isImported: boolean; markedForExport: boolean | null;
  bannerLabel: string; deliveryAvailable: boolean; deliveryMaxMiles: string; deliveryPricePerMile: string;
  /** Absent on older drafts; the screen applies its channel-specific default. */
  badgeTier?: 'FREE' | 'BASIC' | 'STANDARD' | 'PREMIUM';
  motStatus: string; motExpiry: string; taxStatus: string; taxDue: string;
  firstRegistered: string; firstUsedDate: string; lastV5C: string; wheelplan: string; typeApproval: string;
  officialVehicleData?: OfficialVehicleData;
  motHistory: NativeMotTest[];
  dvlaFetched: boolean;
  price: string; priceMin: string; listingType: 'CLASSIFIED' | 'AUCTION' | '';
  // Retain every mandatory Step 1 answer across app restarts.
  location: string; description: string; condition: string; owners: string;
  serviceHistory: string; numberOfKeys: string; mechanicalIssues: string; electricalIssues: string;
  writeOffCat: string; stolenRecovered: boolean | null;
  outstandingFinance: boolean | null; isLegalKeeper: boolean | null;
  notOwnerRelationship: string; notOwnerRelSelect: string; notOwnerRelOther: string;
  isDepartedSale: boolean; departedRelationship: string;
  departedRelSelect: string; departedRelOther: string; declAcknowledged: boolean;

  // Already-uploaded public URLs only; never temporary local file:// URIs.
  exteriorImages: string[]; interiorImages: string[]; damageImages: string[];
  photoOrder: string[];
  damageRecords: DamageEntry[];
  damageSchemaVersion: number;
  damageModelId: string | null;
  damageRawProvenance?: SellerDamageRawProvenance;
  damageReadOnlyReason?: string;
  damageRawRecords?: unknown;
  damageDraftWasChosen?: boolean;
  damageBoundListingId?: string;
  auctionStartMode: 'NOW' | 'SCHEDULED'; auctionStartDate: string;
  reservePrice: string; startingBid: string; minIncrement: string;
  buyItNowPrice: string;
  savedListingId?: string;
  savedAuctionCreated?: boolean;
  lastStep: number;
  clearDraft: () => void;
  updateDraft: (partial: Partial<Omit<SellWizardDraft, 'clearDraft' | 'updateDraft'>>) => void;
}

export const EMPTY_SELL_DRAFT = {
  vrm: '', vin: '', vehicleType: 'CAR' as const,
  make: '', model: '', year: '', mileage: '', title: '',
  fuelType: '', transmission: '', bodyType: '', colour: '', doors: '', seats: '',
  variant: '', driveType: '', engineSize: '', bhp: '',
  zeroTo60: '', topSpeed: '', torque: '', combinedMpg: '', extraUrbanMpg: '',
  ulezCompliant: null as boolean | null, euroStandard: '', co2Emissions: '',
  features: [] as string[], videoUrls: [] as string[],
  isImported: false, markedForExport: null as boolean | null,
  bannerLabel: '', deliveryAvailable: false, deliveryMaxMiles: '', deliveryPricePerMile: '',
  badgeTier: undefined as SellWizardDraft['badgeTier'],
  motStatus: '', motExpiry: '', taxStatus: '', taxDue: '', firstRegistered: '', firstUsedDate: '',
  lastV5C: '', wheelplan: '', typeApproval: '',
  officialVehicleData: undefined as OfficialVehicleData | undefined,
  motHistory: [] as NativeMotTest[], dvlaFetched: false,
  price: '', priceMin: '', listingType: '' as '' | 'CLASSIFIED' | 'AUCTION',
  location: '', description: '', condition: '', owners: '',
  serviceHistory: '', numberOfKeys: '', mechanicalIssues: '', electricalIssues: '',
  writeOffCat: '', stolenRecovered: null as boolean | null,
  outstandingFinance: null as boolean | null, isLegalKeeper: null as boolean | null,
  notOwnerRelationship: '', notOwnerRelSelect: '', notOwnerRelOther: '',
  isDepartedSale: false, departedRelationship: '',
  departedRelSelect: '', departedRelOther: '', declAcknowledged: false,
  exteriorImages: [] as string[], interiorImages: [] as string[], damageImages: [] as string[],
  photoOrder: [] as string[],
  damageRecords: [] as DamageEntry[],
  damageSchemaVersion: 1,
  damageModelId: null as string | null,
  damageRawProvenance: undefined as SellerDamageRawProvenance | undefined,
  damageReadOnlyReason: undefined as string | undefined,
  damageRawRecords: undefined as unknown,
  damageDraftWasChosen: false,
  damageBoundListingId: undefined as string | undefined,
  auctionStartMode: 'NOW' as const, auctionStartDate: '',
  reservePrice: '', startingBid: '', minIncrement: '100', buyItNowPrice: '',
  savedListingId: undefined as string | undefined,
  savedAuctionCreated: false,
  lastStep: 1,
};

export function nativeSellerDraftKey(userId: string, workspaceId = 'personal'): string | null {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(userId)) return null;
  if (!/^(personal|dealer(?::[a-zA-Z0-9_-]{1,128})?|provider)$/.test(workspaceId)) return null;
  return `czm-sell-wizard-v3:${userId}:${workspaceId}`;
}

export const useSellWizardStore = create<SellWizardDraft>()(
  persist(
    (set) => ({
      ...EMPTY_SELL_DRAFT,
      clearDraft: () => set({ ...EMPTY_SELL_DRAFT }),
      updateDraft: (partial) => set((state) => ({ ...state, ...partial })),
    }),
    {
      // No draft is hydrated before authentication has identified its owner.
      name: 'czm-sell-wizard-unbound',
      skipHydration: true,
      storage: createJSONStorage(() => AsyncStorage),
      merge: (persisted, current) => {
        const value = persisted && typeof persisted === 'object' && !Array.isArray(persisted)
          ? persisted as Partial<SellWizardDraft> : {};
        const evidence = restoreNativeDamageDraft(value);
        return { ...restoreDamageDraft(current, value),
          damageSchemaVersion: evidence.damageSchemaVersion, damageModelId: evidence.damageModelId,
          damageRawProvenance: evidence.rawProvenance, damageReadOnlyReason: evidence.readOnlyReason,
          damageRawRecords: evidence.rawDamageRecords,
          // Keep the stored entries themselves intact; the screen restores their
          // editor snapshots after the owning workspace is bound.
          damageRecords: Array.isArray(value.damageRecords) ? value.damageRecords : [],
          damageDraftWasChosen: value.damageDraftWasChosen === true || hasNativeSellerDraft(value),
        };
      },
      partialize: (state) => ({
        vrm: state.vrm, vin: state.vin, vehicleType: state.vehicleType,
        make: state.make, model: state.model, year: state.year, mileage: state.mileage,
        title: state.title, fuelType: state.fuelType,
        transmission: state.transmission, bodyType: state.bodyType,
        doors: state.doors, seats: state.seats,
        variant: state.variant, driveType: state.driveType, engineSize: state.engineSize, bhp: state.bhp,
        zeroTo60: state.zeroTo60, topSpeed: state.topSpeed, torque: state.torque,
        combinedMpg: state.combinedMpg, extraUrbanMpg: state.extraUrbanMpg,
        ulezCompliant: state.ulezCompliant, euroStandard: state.euroStandard, co2Emissions: state.co2Emissions,
        features: state.features, videoUrls: state.videoUrls,
        isImported: state.isImported, markedForExport: state.markedForExport,
        bannerLabel: state.bannerLabel, deliveryAvailable: state.deliveryAvailable,
        deliveryMaxMiles: state.deliveryMaxMiles, deliveryPricePerMile: state.deliveryPricePerMile,
        badgeTier: state.badgeTier,
        motStatus: state.motStatus, motExpiry: state.motExpiry, taxStatus: state.taxStatus, taxDue: state.taxDue,
        firstRegistered: state.firstRegistered, firstUsedDate: state.firstUsedDate, lastV5C: state.lastV5C,
        wheelplan: state.wheelplan, typeApproval: state.typeApproval,
        officialVehicleData: state.officialVehicleData, motHistory: state.motHistory, dvlaFetched: state.dvlaFetched,
        colour: state.colour, price: state.price, priceMin: state.priceMin,
        listingType: state.listingType,
        location: state.location, description: state.description,
        condition: state.condition, owners: state.owners,
        serviceHistory: state.serviceHistory, numberOfKeys: state.numberOfKeys,
        mechanicalIssues: state.mechanicalIssues, electricalIssues: state.electricalIssues,
        writeOffCat: state.writeOffCat, stolenRecovered: state.stolenRecovered,
        outstandingFinance: state.outstandingFinance, isLegalKeeper: state.isLegalKeeper,
        notOwnerRelationship: state.notOwnerRelationship,
        notOwnerRelSelect: state.notOwnerRelSelect, notOwnerRelOther: state.notOwnerRelOther,
        isDepartedSale: state.isDepartedSale, departedRelationship: state.departedRelationship,
        departedRelSelect: state.departedRelSelect, departedRelOther: state.departedRelOther,
        declAcknowledged: state.declAcknowledged,
        exteriorImages: state.exteriorImages,
        photoOrder: state.photoOrder,
        damageRecords: state.damageRecords,
        ...readDamageDraftProvenance(state),
        damageRawProvenance: state.damageRawProvenance,
        damageReadOnlyReason: state.damageReadOnlyReason,
        damageRawRecords: state.damageRawRecords,
        damageDraftWasChosen: state.damageDraftWasChosen,
        ...(state.damageBoundListingId !== undefined ? { damageBoundListingId: state.damageBoundListingId } : {}),
        interiorImages: state.interiorImages, damageImages: state.damageImages,
        auctionStartMode: state.auctionStartMode, auctionStartDate: state.auctionStartDate,
        reservePrice: state.reservePrice, startingBid: state.startingBid,
        minIncrement: state.minIncrement, buyItNowPrice: state.buyItNowPrice,
        savedListingId: state.savedListingId, savedAuctionCreated: state.savedAuctionCreated,
        lastStep: state.lastStep,
      }),
    },
  ),
);

/** Old screen callbacks may run after the native navigator has been replaced. */
export function bindSellWizardDraftToWorkspace(snapshot: ReturnType<typeof captureWorkspace>) {
  const writable = () => workspaceIsCurrent(snapshot) && snapshot.userId !== null
    && activeDraftOwner === nativeSellerDraftKey(snapshot.userId, snapshot.id ?? 'personal');
  return {
    clearDraft: () => { if (writable()) useSellWizardStore.getState().clearDraft(); },
    updateDraft: (partial: Parameters<SellWizardDraft['updateDraft']>[0]) => {
      if (writable()) useSellWizardStore.getState().updateDraft(partial);
    },
  };
}

// Serialization avoids overlapping hydration when sign-out/login happens quickly.
let activeDraftOwner: string | null = null;
let transitions: Promise<void> = Promise.resolve();
function queueDraftTransition(work: () => Promise<void>): Promise<void> {
  transitions = transitions.catch(() => {}).then(work);
  return transitions;
}

/** Returns false for an unauthenticated/invalid owner; never imports unowned drafts. */
export async function loadSellWizardDraftForUser(userId: string): Promise<boolean> {
  const snapshot = captureWorkspace();
  if (snapshot.userId !== userId) return false;
  const storageKey = nativeSellerDraftKey(userId, snapshot.id ?? 'personal');
  if (!storageKey) return false;
  if (activeDraftOwner === storageKey && useSellWizardStore.persist.hasHydrated()) return true;
  await queueDraftTransition(async () => {
    if (!workspaceIsCurrent(snapshot)) return;
    if (activeDraftOwner === storageKey && useSellWizardStore.persist.hasHydrated()) return;
    useSellWizardStore.persist.setOptions({ name: 'czm-sell-wizard-unbound' });
    useSellWizardStore.setState({ ...EMPTY_SELL_DRAFT });
    activeDraftOwner = null;
    useSellWizardStore.persist.setOptions({ name: storageKey });
    await useSellWizardStore.persist.rehydrate();
    if (!workspaceIsCurrent(snapshot)) {
      useSellWizardStore.persist.setOptions({ name: 'czm-sell-wizard-unbound' });
      useSellWizardStore.setState({ ...EMPTY_SELL_DRAFT });
      return;
    }
    activeDraftOwner = storageKey;
    // The old unowned key is quarantined: never hydrate or attribute it, and
    // never erase evidence merely because another account signed in.
  });
  return activeDraftOwner === storageKey && workspaceIsCurrent(snapshot);
}

function hasSavedDraft(draft: Partial<SellWizardDraft>): boolean {
  return hasNativeSellerDraft(draft);
}

export function hasNativeSellerDraft(draft: Partial<SellWizardDraft>): boolean {
  return !!(draft.vrm || draft.vin || draft.make || draft.model || draft.title || draft.bodyType
    || draft.savedListingId || (draft.lastStep ?? 1) > 1 || draft.damageRecords?.length
    || draft.exteriorImages?.length || draft.interiorImages?.length || draft.damageImages?.length
    || draft.damageDraftWasChosen || draft.damageReadOnlyReason || draft.damageRawRecords !== undefined
    || (draft.damageSchemaVersion != null && draft.damageSchemaVersion !== 1)
    || draft.damageModelId != null || draft.damageBoundListingId !== undefined
    || [draft.variant, draft.driveType, draft.engineSize, draft.bhp, draft.zeroTo60, draft.topSpeed, draft.torque,
      draft.combinedMpg, draft.extraUrbanMpg, draft.euroStandard, draft.co2Emissions, draft.bannerLabel,
      draft.deliveryMaxMiles, draft.deliveryPricePerMile, draft.motStatus, draft.motExpiry, draft.taxStatus,
      draft.taxDue, draft.firstRegistered, draft.firstUsedDate, draft.lastV5C, draft.wheelplan, draft.typeApproval].some(Boolean)
    || draft.features?.length || draft.videoUrls?.length || draft.motHistory?.length
    || draft.officialVehicleData !== undefined || draft.ulezCompliant != null || draft.markedForExport != null
    || draft.isImported || draft.deliveryAvailable || draft.dvlaFetched || draft.badgeTier !== undefined);
}

/** Old account-owned drafts have no workplace. Claim one only after an explicit choice. */
export async function recoverPreviousSellerDraftForUser(userId: string,
  confirm: (details: { workspaceLabel: string; vehicle: string }) => Promise<boolean>): Promise<boolean> {
  const snapshot = captureWorkspace();
  const storageKey = nativeSellerDraftKey(userId, snapshot.id ?? 'personal');
  if (snapshot.userId !== userId || !storageKey || activeDraftOwner !== storageKey || hasSavedDraft(useSellWizardStore.getState())) return false;
  const [raw, claimed] = await Promise.all([
    AsyncStorage.getItem(`czm-sell-wizard-v2:${userId}`),
    AsyncStorage.getItem(`czm-sell-wizard-v2-recovered:${userId}`),
  ]);
  if (!workspaceIsCurrent(snapshot) || !raw || claimed || raw.length > 1_000_000) return false;
  let previous: Record<string, unknown>;
  try { previous = JSON.parse(raw)?.state; } catch { return false; }
  if (!previous || typeof previous !== 'object' || Array.isArray(previous)) return false;
  const recovered: Record<string, unknown> = {};
  // Import only known data fields, with the same primitive/array shape. Never
  // import stored methods or trust an unvalidated listing identity.
  for (const [key, empty] of Object.entries(EMPTY_SELL_DRAFT)) {
    const value = previous[key];
    if (Array.isArray(empty)) {
      if (Array.isArray(value)) {
        if (key === 'damageRecords') recovered[key] = value.slice();
        else if (key === 'features') recovered[key] = value.filter(item => typeof item === 'string');
        else if (key === 'motHistory') recovered[key] = value.filter(item => item !== null && typeof item === 'object' && !Array.isArray(item));
        else if (key === 'videoUrls') recovered[key] = value.filter(item => typeof item === 'string' && /^https?:\/\//i.test(item));
        else if (value.length <= 100) recovered[key] = value.filter(item => typeof item === 'string' && item.startsWith('https://'));
      }
    } else if (typeof empty === 'string' && typeof value === 'string' && value.length <= 20_000) recovered[key] = value;
    else if (typeof empty === 'boolean' && typeof value === 'boolean') recovered[key] = value;
    else if (empty === null && (value === null || typeof value === 'boolean')) recovered[key] = value;
  }
  if (previous.officialVehicleData !== null && typeof previous.officialVehicleData === 'object'
    && !Array.isArray(previous.officialVehicleData)) recovered.officialVehicleData = previous.officialVehicleData;
  if (typeof previous.badgeTier === 'string' && ['FREE', 'BASIC', 'STANDARD', 'PREMIUM'].includes(previous.badgeTier)) recovered.badgeTier = previous.badgeTier;
  if (Number.isInteger(previous.lastStep) && Number(previous.lastStep) >= 1 && Number(previous.lastStep) <= 5) recovered.lastStep = previous.lastStep;
  const damage = restoreNativeDamageDraft(previous);
  if (Array.isArray(previous.damageRecords) && previous.damageRecords.length > 100) {
    damage.readOnlyReason ??= 'This saved report contains more than 100 entries. Its evidence is preserved for review.';
  }
  Object.assign(recovered, readDamageDraftProvenance(previous), {
    damageRawProvenance: damage.rawProvenance, damageReadOnlyReason: damage.readOnlyReason,
    damageRawRecords: damage.rawDamageRecords, damageDraftWasChosen: true,
  });
  if (!['CAR', 'HGV', 'MOTORCYCLE'].includes(String(recovered.vehicleType))) recovered.vehicleType = 'CAR';
  if (!['CLASSIFIED', 'AUCTION', ''].includes(String(recovered.listingType))) recovered.listingType = '';
  if (previous.savedListingId !== undefined && previous.savedListingId !== null) {
    if (typeof previous.savedListingId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(previous.savedListingId)) return false;
    recovered.savedListingId = previous.savedListingId;
  }
  if (!hasSavedDraft(recovered)) return false;
  const workspaceLabel = useWorkspaceStore.getState().selected?.label ?? 'Personal';
  if (!await confirm({ workspaceLabel, vehicle: [recovered.make, recovered.model, recovered.vrm].filter(Boolean).join(' ') || 'Saved vehicle' })) return false;
  if (!workspaceIsCurrent(snapshot)) throw workspaceChangedError();
  if (hasSavedDraft(useSellWizardStore.getState())) return false;

  // Existing backend drafts must belong to the selected workspace and still
  // be manageable. A public listing read alone is not ownership evidence.
  if (snapshot.id?.startsWith('dealer')) {
    const access = await getDealerAccess(true);
    if (!access.permissions.includes('MANAGE_INVENTORY')) throw new Error('Your workplace role cannot restore a listing draft. Ask the business owner to review it.');
  }
  if (recovered.savedListingId) {
    let belongs = false;
    for (let page = 1; page <= 10; page++) {
      const result = await apiClient<{ data: Array<{ id: string }>; pagination: { total: number } }>(`/listings/my?page=${page}&limit=100&includeSold=true`);
      if (!Array.isArray(result.data)) break;
      if (result.data.some(listing => listing.id === recovered.savedListingId)) { belongs = true; break; }
      if (result.data.length < 100 || page * 100 >= result.pagination?.total) break;
    }
    if (!belongs) throw new Error('This saved draft could not be confirmed in the selected workspace. Open My Cars or Work inventory to recover the current listing safely. The previous local draft is still preserved.');
  }
  let imported = false;
  await queueDraftTransition(async () => {
    if (!workspaceIsCurrent(snapshot) || activeDraftOwner !== storageKey) throw workspaceChangedError();
    if (hasSavedDraft(useSellWizardStore.getState())) return;
    const state = { ...EMPTY_SELL_DRAFT, ...recovered, declAcknowledged: false };
    // Do not mark an older draft claimed until its scoped copy is durable.
    await AsyncStorage.setItem(storageKey, JSON.stringify({ state, version: 0 }));
    if (!workspaceIsCurrent(snapshot) || activeDraftOwner !== storageKey) throw workspaceChangedError();
    useSellWizardStore.setState(state);
    await AsyncStorage.setItem(`czm-sell-wizard-v2-recovered:${userId}`, snapshot.id ?? 'personal');
    imported = true;
  });
  return imported;
}

/** Clears RAM on sign-out while retaining each owner's separately keyed draft. */
export async function detachSellWizardDraft(): Promise<void> {
  await queueDraftTransition(async () => {
    useSellWizardStore.persist.setOptions({ name: 'czm-sell-wizard-unbound' });
    useSellWizardStore.setState({ ...EMPTY_SELL_DRAFT });
    activeDraftOwner = null;
    // Keep any unowned legacy storage quarantined; detaching clears RAM only.
  });
}
