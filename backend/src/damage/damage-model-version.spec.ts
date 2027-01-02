import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  DAMAGE_MODEL_CATALOGUE, assertSameDamageModelBinding, assertDamageModelClassificationEdit, damageModelV2Active,
  freshDamageModelBinding, getDamageModelCapabilities, inheritedDamageModelBinding,
  omitUnsupportedDamageRecords, resolveDamageModelId,
  supportsDamageRead, compatibleListingAcknowledgement, damageCompatibleListingWhere,
} from './damage-model-version';

describe('server-owned damage model version boundary', () => {
  const now = new Date('2027-02-01T12:00:00.000Z');
  const oldEnabled = process.env.DAMAGE_MODEL_V2_ENABLED;
  const oldActivation = process.env.DAMAGE_MODEL_V2_ACTIVATED_AT;
  beforeEach(() => {
    delete process.env.DAMAGE_MODEL_V2_ENABLED;
    delete process.env.DAMAGE_MODEL_V2_ACTIVATED_AT;
  });
  afterAll(() => {
    if (oldEnabled === undefined) delete process.env.DAMAGE_MODEL_V2_ENABLED;
    else process.env.DAMAGE_MODEL_V2_ENABLED = oldEnabled;
    if (oldActivation === undefined) delete process.env.DAMAGE_MODEL_V2_ACTIVATED_AT;
    else process.env.DAMAGE_MODEL_V2_ACTIVATED_AT = oldActivation;
  });

  it.each([undefined, '', 'invalid', '2027-02-30T00:00:00Z', '2027-02-02T00:00:00Z', '2027-02-01'])('fails closed for activation %j', timestamp => {
    process.env.DAMAGE_MODEL_V2_ENABLED = 'true';
    if (timestamp !== undefined) process.env.DAMAGE_MODEL_V2_ACTIVATED_AT = timestamp;
    expect(damageModelV2Active(now)).toBe(false);
    expect(freshDamageModelBinding('V2_FRESH', 'MOTORCYCLE', null, now)).toEqual({ damageSchemaVersion: null, damageModelId: null });
  });

  it('requires the switch, server activation time and fresh-origin intent together', () => {
    process.env.DAMAGE_MODEL_V2_ACTIVATED_AT = now.toISOString();
    expect(getDamageModelCapabilities(now).activeSchemaVersion).toBe(1);
    process.env.DAMAGE_MODEL_V2_ENABLED = 'true';
    expect(getDamageModelCapabilities(new Date(now.getTime() - 1)).activeSchemaVersion).toBe(1);
    expect(getDamageModelCapabilities(now).activeSchemaVersion).toBe(2);
    expect(freshDamageModelBinding('V2_FRESH', 'MOTORCYCLE', 'SEDAN', now)).toEqual({ damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' });
    for (const intent of [undefined, 'LEGACY'] as const) {
      expect(freshDamageModelBinding(intent, 'MOTORCYCLE', null, now)).toEqual({ damageSchemaVersion: null, damageModelId: null });
    }
    expect(() => freshDamageModelBinding('forged' as any, 'CAR', 'SEDAN', now)).toThrow(BadRequestException);
  });

  it('has unique immutable keys and resolves every declared classification', () => {
    expect(new Set(DAMAGE_MODEL_CATALOGUE.map(model => model.id)).size).toBe(20);
    for (const model of DAMAGE_MODEL_CATALOGUE) {
      for (const bodyType of model.bodyTypes) expect(resolveDamageModelId(model.vehicleType, bodyType)).toBe(model.id);
    }
    expect(resolveDamageModelId('MOTORCYCLE')).toBe('motorcycle-v1');
    expect(resolveDamageModelId('HGV', 'SEDAN')).toBeNull();
    expect(resolveDamageModelId('CAR', 'UNKNOWN')).toBeNull();
    expect(resolveDamageModelId('HGV', 'HGV_REFRIGERATED')).toBe('hgv-box-v1');
    expect(resolveDamageModelId('HGV', 'HGV_DROPSIDE')).toBe('hgv-flatbed-v1');
  });

  it('inherits even empty or unknown-version source bindings without consulting current activation', () => {
    process.env.DAMAGE_MODEL_V2_ENABLED = 'true';
    process.env.DAMAGE_MODEL_V2_ACTIVATED_AT = now.toISOString();
    expect(inheritedDamageModelBinding({})).toEqual({ damageSchemaVersion: null, damageModelId: null });
    expect(inheritedDamageModelBinding({ damageSchemaVersion: 1 })).toEqual({ damageSchemaVersion: 1, damageModelId: null });
    expect(inheritedDamageModelBinding({ damageSchemaVersion: 3, damageModelId: 'future-v1' })).toEqual({ damageSchemaVersion: 3, damageModelId: 'future-v1' });
  });

  it.each([null, 1])('keeps the original reference for persisted legacy schema %j', version => {
    const row = (bodyType: string | null) => ({ damageSchemaVersion: version, bodyType });
    for (const [from, to] of [['SUV', 'SEDAN'], ['VAN', 'ESTATE'], ['HATCHBACK', 'SUV'],
      ['SEDAN', 'CARAVAN'], ['CAMPERVAN', 'COUPE'], [null, 'HATCHBACK'], ['SUV', null]]) {
      expect(() => assertDamageModelClassificationEdit(row(from), { bodyType: to })).toThrow(ConflictException);
      expect(() => assertSameDamageModelBinding(row(from), row(to))).toThrow(ConflictException);
    }
    expect(() => assertDamageModelClassificationEdit(row('SEDAN'), { bodyType: null })).toThrow(ConflictException);
    for (const [from, to] of [['ESTATE', 'STATION_WAGON'], ['MPV', 'SUV'], ['COUPE', 'SEDAN']]) {
      expect(() => assertDamageModelClassificationEdit(row(from), { bodyType: to })).not.toThrow();
      expect(() => assertSameDamageModelBinding(row(from), row(to))).not.toThrow();
    }
    expect(() => assertDamageModelClassificationEdit(row('SUV'), {})).not.toThrow();
  });

  it('permits legacy classification edits and v2 aliases, but never changes exact geometry', () => {
    expect(() => assertDamageModelClassificationEdit({}, { bodyType: 'MOTORHOME' })).not.toThrow();
    const listing = { damageSchemaVersion: 2, damageModelId: 'suv-v1', vehicleType: 'CAR', bodyType: 'SUV' };
    expect(() => assertDamageModelClassificationEdit(listing, { bodyType: 'CROSSOVER' })).not.toThrow();
    expect(() => assertDamageModelClassificationEdit(listing, { bodyType: 'MPV' })).toThrow(ConflictException);
    expect(() => assertDamageModelClassificationEdit({ ...listing, damageSchemaVersion: 99 }, { bodyType: 'SUV' })).toThrow(ConflictException);
  });

  it('omits incompatible embedded reports while keeping identity, classification and model metadata', () => {
    const listing = { id: 'car', bodyType: 'SUV', damageSchemaVersion: 2, damageModelId: 'suv-v1', damageRecords: [{ id: 'proof' }] };
    const incompatible = omitUnsupportedDamageRecords(listing);
    expect(incompatible).not.toHaveProperty('damageRecords');
    expect(incompatible).toMatchObject({ id: 'car', damageSchemaVersion: 2, damageModelId: 'suv-v1' });
    expect(listing.damageRecords).toEqual([{ id: 'proof' }]);
    expect(omitUnsupportedDamageRecords(listing, '2')).toBe(listing);
    expect(omitUnsupportedDamageRecords({ ...listing, damageSchemaVersion: 99 }, '2')).not.toHaveProperty('damageRecords');
  });

  it.each([undefined, '1', '3', '2, 2'])('does not infer support from an absent/unknown capability %j', capability => {
    expect(supportsDamageRead({}, capability)).toBe(true);
    expect(supportsDamageRead({ damageSchemaVersion: 1 }, capability)).toBe(true);
    expect(supportsDamageRead({ damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' }, capability)).toBe(false);
    expect(supportsDamageRead({ damageSchemaVersion: 2, damageModelId: null }, capability)).toBe(false);
    expect(damageCompatibleListingWhere(capability)).toEqual({ OR: [{ damageSchemaVersion: null }, { damageSchemaVersion: 1 }] });
  });

  it('supports explicit manual null but rejects missing, malformed and future identities even with capability 2', () => {
    expect(supportsDamageRead({ damageSchemaVersion: 2, damageModelId: null }, '2')).toBe(true);
    for (const damageModelId of [undefined, '', 'future-v1', 2, {}, []]) {
      expect(supportsDamageRead({ damageSchemaVersion: 2, damageModelId } as any, '2')).toBe(false);
    }
    for (const damageSchemaVersion of [0, 3, 99, '2', Number.NaN]) {
      expect(supportsDamageRead({ damageSchemaVersion, damageModelId: 'motorcycle-v1' } as any, '2')).toBe(false);
    }
  });

  it('acknowledges obligation completion without returning an incompatible condition-bearing advert', () => {
    const saved = { id: 'sold', title: 'Original motorcycle', slug: 'bike', type: 'CLASSIFIED', status: 'SOLD',
      damageSchemaVersion: 2, damageModelId: 'motorcycle-v1', bodyType: null, exteriorGrade: 1,
      damageRecords: [{ id: 'proof', coords: { referenceModelId: 'motorcycle-v1' } }] };
    expect(compatibleListingAcknowledgement(saved, '2')).toBe(saved);
    expect(compatibleListingAcknowledgement(saved)).toEqual({ id: 'sold', title: saved.title, slug: 'bike',
      type: 'CLASSIFIED', status: 'SOLD', damageSchemaVersion: 2, damageModelId: 'motorcycle-v1', damageClientUpgradeRequired: true });
    expect(saved.damageRecords).toHaveLength(1);
  });
});
