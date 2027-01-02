import {
  isDamageModelId, resolveDamageDraftProvenance,
  type DamageCapabilities, type DamageModelIntent, type DamageVehicleType,
} from './damageModelContract'
import { getSellerDamageCreateFields } from './sellerDamageEvidence'

export const IMPORT_VEHICLE_TYPES = ['CAR', 'MOTORCYCLE', 'HGV'] as const
export const CARAVAN_IMPORT_GUIDANCE = 'Use the single vehicle listing form for a touring caravan, with its VIN/CRiS identity instead of a registration.'

/** Choose once for a fresh session. A retry never upgrades an already-started import. */
export function retainImportDamageOrigin(current: DamageCapabilities | null, incoming: DamageCapabilities): DamageCapabilities {
  if (current) return current
  if (!incoming || ![1, 2].includes(incoming.activeSchemaVersion)
    || !Array.isArray(incoming.supportedSchemaVersions) || !incoming.supportedSchemaVersions.includes(1)
    || !incoming.supportedSchemaVersions.includes(2) || !Array.isArray(incoming.models)) {
    throw new Error('Vehicle shapes could not be checked. Retry before importing.')
  }
  return { ...incoming, supportedSchemaVersions: [...incoming.supportedSchemaVersions],
    models: incoming.models.map(model => ({ ...model, bodyTypes: [...model.bodyTypes] })) }
}

export function normalizeImportBodySuggestion(value: unknown): string {
  if (typeof value !== 'string') return ''
  const key = value.trim().toUpperCase().replace(/[\s/-]+/g, '_')
  return ({ SALOON: 'SEDAN', HATCH_BACK: 'HATCHBACK', PICKUP: 'PICKUP_TRUCK', PICK_UP: 'PICKUP_TRUCK',
    STATIONWAGON: 'STATION_WAGON', CAMPER_VAN: 'CAMPERVAN', MOTOR_HOME: 'MOTORHOME' } as Record<string, string>)[key] ?? key
}

export function importBodyOptions(origin: DamageCapabilities | null, vehicleType: string): string[] {
  return [...new Set(origin?.models.filter(model => model.vehicleType === vehicleType && isDamageModelId(model.id))
    .flatMap(model => model.bodyTypes) ?? [])]
}

export function importBodyLabel(value: string): string {
  if (value === 'SEDAN') return 'Saloon / sedan'
  if (value === 'SUV' || value === 'MPV') return value
  return value.replace(/^HGV_/, '').toLowerCase().replace(/_/g, ' ').replace(/^./, first => first.toUpperCase())
}

/** Classification is explicit before schema 2 is bound. No missing-shape manual fallback. */
export function importDamageCreateFields(
  origin: DamageCapabilities | null, vehicleType: unknown, bodyType: unknown,
): { damageModelIntent: DamageModelIntent; vehicleType?: DamageVehicleType; bodyType?: string } {
  if (!origin || ![1, 2].includes(origin.activeSchemaVersion)) throw new Error('Vehicle shapes have not been checked. Retry before importing.')
  if ((vehicleType !== undefined && typeof vehicleType !== 'string')
    || (bodyType !== undefined && typeof bodyType !== 'string')) {
    throw new Error('The imported vehicle classification is unreadable. Choose its type and body shape again.')
  }
  const rawVehicle = typeof vehicleType === 'string' ? vehicleType.trim().toUpperCase() : ''
  const body = normalizeImportBodySuggestion(bodyType)
  if (body === 'CARAVAN') throw new Error(CARAVAN_IMPORT_GUIDANCE)
  const legacy = origin.activeSchemaVersion === 1
  if (legacy && !rawVehicle && !body) return { damageModelIntent: 'LEGACY' }
  const vehicle = rawVehicle || (legacy ? 'CAR' : '')
  if (!(IMPORT_VEHICLE_TYPES as readonly string[]).includes(vehicle)) {
    throw new Error('Choose vehicle_type: CAR, MOTORCYCLE or HGV before importing.')
  }
  if (vehicle === 'MOTORCYCLE') {
    if (body) throw new Error('Leave body_type empty for MOTORCYCLE; its motorcycle shape is selected automatically.')
  } else if (!importBodyOptions(origin, vehicle).includes(body)) {
    throw new Error('Choose a valid body_type for ' + vehicle + ': ' + importBodyOptions(origin, vehicle).join(', ') + '.')
  }
  const binding = resolveDamageDraftProvenance({ kind: 'fresh', capabilities: origin, vehicleType: vehicle, bodyType: body })
  return getSellerDamageCreateFields(binding, { vehicleType: vehicle, bodyType: body || undefined })
}
