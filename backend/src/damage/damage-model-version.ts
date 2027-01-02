import { BadRequestException, ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/** Marks the completed discovery/detail/obligation boundary, not the earlier data-only foundation. */
export const DAMAGE_CLIENT_BOUNDARY_REVISION = 1;

/** Stable IDs identify immutable original geometry, including its asset revision. */
export const DAMAGE_MODEL_CATALOGUE = [
  { id: 'sedan-v1', vehicleType: 'CAR', bodyTypes: ['SEDAN'] },
  { id: 'hatchback-v1', vehicleType: 'CAR', bodyTypes: ['HATCHBACK'] },
  { id: 'suv-v1', vehicleType: 'CAR', bodyTypes: ['SUV', 'CROSSOVER'] },
  { id: 'estate-v1', vehicleType: 'CAR', bodyTypes: ['ESTATE', 'STATION_WAGON'] },
  { id: 'coupe-v1', vehicleType: 'CAR', bodyTypes: ['COUPE', 'SPORTS_CAR'] },
  { id: 'convertible-v1', vehicleType: 'CAR', bodyTypes: ['CONVERTIBLE'] },
  { id: 'mpv-v1', vehicleType: 'CAR', bodyTypes: ['MPV', 'MINIVAN'] },
  { id: 'van-v1', vehicleType: 'CAR', bodyTypes: ['VAN'] },
  { id: 'pickup-v1', vehicleType: 'CAR', bodyTypes: ['PICKUP_TRUCK'] },
  { id: 'motorcycle-v1', vehicleType: 'MOTORCYCLE', bodyTypes: [] },
  { id: 'campervan-v1', vehicleType: 'CAR', bodyTypes: ['CAMPERVAN'] },
  { id: 'motorhome-v1', vehicleType: 'CAR', bodyTypes: ['MOTORHOME'] },
  { id: 'caravan-v1', vehicleType: 'CAR', bodyTypes: ['CARAVAN'] },
  { id: 'hgv-tractor-v1', vehicleType: 'HGV', bodyTypes: ['HGV_TRACTOR_UNIT'] },
  { id: 'hgv-box-v1', vehicleType: 'HGV', bodyTypes: ['HGV_BOX', 'HGV_REFRIGERATED'] },
  { id: 'hgv-curtain-v1', vehicleType: 'HGV', bodyTypes: ['HGV_CURTAIN_SIDER'] },
  { id: 'hgv-flatbed-v1', vehicleType: 'HGV', bodyTypes: ['HGV_FLATBED', 'HGV_DROPSIDE'] },
  { id: 'hgv-tipper-v1', vehicleType: 'HGV', bodyTypes: ['HGV_TIPPER'] },
  { id: 'hgv-tanker-v1', vehicleType: 'HGV', bodyTypes: ['HGV_TANKER'] },
  { id: 'hgv-transporter-v1', vehicleType: 'HGV', bodyTypes: ['HGV_CAR_TRANSPORTER'] },
] as const;

export type DamageModelIntent = 'V2_FRESH' | 'LEGACY';
export type DamageReadCapability = string | number | undefined;
export interface DamageModelBinding {
  damageSchemaVersion?: number | null;
  damageModelId?: string | null;
  vehicleType?: string | null;
  bodyType?: string | null;
}
export interface DamageWriteEnvelope {
  schemaVersion?: unknown;
  modelId?: unknown;
}

export const damageSchemaVersion = (listing: DamageModelBinding): number =>
  listing.damageSchemaVersion ?? 1;

export function resolveDamageModelId(vehicleType?: string | null, bodyType?: string | null): string | null {
  const vehicle = vehicleType ?? 'CAR';
  const entry = DAMAGE_MODEL_CATALOGUE.find(model => model.vehicleType === vehicle
    && (vehicle === 'MOTORCYCLE' || (model.bodyTypes as readonly string[]).includes(bodyType ?? '')));
  return entry?.id ?? null;
}

/** Deployment alone never activates v2. Only server time and both release settings do. */
export function damageModelV2Active(now = new Date()): boolean {
  if (process.env.DAMAGE_MODEL_V2_ENABLED !== 'true') return false;
  const raw = process.env.DAMAGE_MODEL_V2_ACTIVATED_AT;
  if (!raw || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(raw)) return false;
  const activatedAt = Date.parse(raw);
  return Number.isFinite(activatedAt)
    && new Date(activatedAt).toISOString().slice(0, 19) === raw.slice(0, 19)
    && activatedAt <= now.getTime();
}

export function getDamageModelCapabilities(now = new Date()) {
  return {
    activeSchemaVersion: damageModelV2Active(now) ? 2 : 1,
    supportedSchemaVersions: [1, 2],
    models: DAMAGE_MODEL_CATALOGUE.map(model => ({ ...model, bodyTypes: [...model.bodyTypes] })),
  };
}

/** Call only on a genuinely new row, after idempotent draft reuse has been resolved. */
export function freshDamageModelBinding(
  intent: DamageModelIntent | undefined,
  vehicleType?: string | null,
  bodyType?: string | null,
  now = new Date(),
) {
  if (intent !== undefined && intent !== 'LEGACY' && intent !== 'V2_FRESH') {
    throw new BadRequestException('Invalid damage model draft intent.');
  }
  return intent === 'V2_FRESH' && damageModelV2Active(now)
    ? { damageSchemaVersion: 2, damageModelId: resolveDamageModelId(vehicleType, bodyType) }
    : { damageSchemaVersion: null, damageModelId: null };
}

/** Inheritance never consults activation time, row age or today's body mapping. */
export function inheritedDamageModelBinding(source: DamageModelBinding) {
  return {
    damageSchemaVersion: source.damageSchemaVersion ?? null,
    damageModelId: source.damageModelId ?? null,
  };
}

function knownBinding(listing: DamageModelBinding): boolean {
  return listing.damageModelId === null
    || DAMAGE_MODEL_CATALOGUE.some(model => model.id === listing.damageModelId);
}

/** Apply inside the database query, before ordering, pagination and counts. */
export function damageCompatibleListingWhere(capability?: DamageReadCapability): Prisma.ListingWhereInput {
  const legacy: Prisma.ListingWhereInput[] = [
    { damageSchemaVersion: null },
    { damageSchemaVersion: 1 },
  ];
  if (capability === 2 || capability === '2') {
    legacy.push({
      damageSchemaVersion: 2,
      OR: [{ damageModelId: null }, { damageModelId: { in: DAMAGE_MODEL_CATALOGUE.map(model => model.id) } }],
    });
  }
  return { OR: legacy };
}

export function supportsDamageRead(listing: DamageModelBinding, capability?: DamageReadCapability): boolean {
  const version = damageSchemaVersion(listing);
  return version === 1 || (version === 2 && (capability === 2 || capability === '2') && knownBinding(listing));
}

export function assertCompatibleDamageRead(listing: DamageModelBinding, capability?: DamageReadCapability): void {
  if (!supportsDamageRead(listing, capability)) {
    throw new ConflictException({
      code: 'DAMAGE_CLIENT_UPGRADE_REQUIRED',
      message: 'Update CarMazium to view this vehicle’s damage reference model. Its saved evidence is unchanged.',
    });
  }
}

/** Complete existing sale/status obligations without returning a condition-bearing advert. */
export function compatibleListingAcknowledgement<T extends DamageModelBinding & {
  id: string; title?: string; slug?: string; type?: string; status?: string;
}>(listing: T, capability?: DamageReadCapability) {
  if (supportsDamageRead(listing, capability)) return listing;
  return {
    id: listing.id,
    title: listing.title,
    slug: listing.slug,
    type: listing.type,
    status: listing.status,
    damageSchemaVersion: listing.damageSchemaVersion,
    damageModelId: listing.damageModelId,
    damageClientUpgradeRequired: true,
  };
}

/** An unavailable condition report must be omitted, never represented as damage-free. */
export function omitUnsupportedDamageRecords<T extends DamageModelBinding & { damageRecords?: unknown }>(
  listing: T, capability?: DamageReadCapability,
): T {
  if (supportsDamageRead(listing, capability)) return listing;
  const copy = { ...listing };
  delete copy.damageRecords;
  return copy;
}

export function assertDamageWriteEnvelope(listing: DamageModelBinding, envelope?: DamageWriteEnvelope): void {
  const version = damageSchemaVersion(listing);
  if (version === 1) {
    if (envelope?.schemaVersion !== undefined && envelope.schemaVersion !== 1) {
      throw new ConflictException('This listing retains its legacy damage model. Reload its existing condition report.');
    }
    if (envelope?.modelId != null) {
      throw new ConflictException('A legacy damage report cannot be replaced with a new reference model.');
    }
    return;
  }
  if (version !== 2 || !knownBinding(listing)
    || envelope?.schemaVersion !== 2
    || envelope.modelId !== (listing.damageModelId ?? null)) {
    throw new ConflictException({
      code: 'DAMAGE_CLIENT_UPGRADE_REQUIRED',
      message: 'Update CarMazium and reload this condition report before editing it. The saved model and evidence are unchanged.',
    });
  }
}

// The original viewers use the body family, including the saloon fallback
// for an unclassified row. Never consult the expanded catalogue for legacy data.
function legacyDamageFamily(body?: string | null): string {
  if (['HATCHBACK', 'ESTATE', 'STATION_WAGON'].includes(body ?? '')) return 'hatchback';
  if (['SUV', 'CROSSOVER', 'PICKUP_TRUCK', 'MINIVAN', 'MPV', 'VAN'].includes(body ?? '')) return 'suv';
  if (['CARAVAN', 'CAMPERVAN', 'MOTORHOME'].includes(body ?? '')) return 'manual';
  return 'sedan';
}

export function assertSameDamageModelBinding(first: DamageModelBinding, second: DamageModelBinding): void {
  if (damageSchemaVersion(first) !== damageSchemaVersion(second)
    || (damageSchemaVersion(first) === 1 && legacyDamageFamily(first.bodyType) !== legacyDamageFamily(second.bodyType))
    || (first.damageModelId ?? null) !== (second.damageModelId ?? null)) {
    throw new ConflictException('Linked listings have different damage reference models. Ask CarMazium support to review them before changing damage evidence.');
  }
}

/** Ordinary edits never replace a binding, even when a draft has no points yet. */
export function assertDamageModelClassificationEdit(
  listing: DamageModelBinding,
  patch: { vehicleType?: string | null; bodyType?: string | null },
): void {
  if (patch.vehicleType === undefined && patch.bodyType === undefined) return;
  const version = damageSchemaVersion(listing);
  if (version === 1) {
    if (patch.bodyType !== undefined && listing.bodyType !== undefined
      && ((listing.bodyType !== null && patch.bodyType === null)
        || legacyDamageFamily(listing.bodyType) !== legacyDamageFamily(patch.bodyType))) {
      throw new ConflictException('This change would alter the original damage reference. Keep the existing body family or ask CarMazium support to review the classification.');
    }
    return;
  }
  const model = resolveDamageModelId(
    patch.vehicleType === undefined ? listing.vehicleType : patch.vehicleType,
    patch.bodyType === undefined ? listing.bodyType : patch.bodyType,
  );
  if (version !== 2 || !knownBinding(listing) || model !== (listing.damageModelId ?? null)) {
    throw new ConflictException('This change needs a different damage reference model. Review the vehicle classification with CarMazium support or start a fresh listing with newly entered damage; existing evidence cannot be remapped.');
  }
}
