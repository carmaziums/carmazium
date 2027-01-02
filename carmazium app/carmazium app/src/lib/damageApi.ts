import { apiClient } from './apiClient'
import {
  buildDamageSavePayload, parseDamageCapabilities, parseDamageReport,
  type DamageCapabilities, type DamageReport, type DamageSaveContext,
} from './damageModelContract'
import type { PublicDamageRecord } from './damageMarkers'

export async function getDamageCapabilities(): Promise<DamageCapabilities> {
  return parseDamageCapabilities(await apiClient('/damage/capabilities', { method: 'GET', cache: 'no-store' }))
}

export async function getDamageReport(listingId: string): Promise<DamageReport<PublicDamageRecord>> {
  return parseDamageReport<PublicDamageRecord>(await apiClient('/damage/' + encodeURIComponent(listingId), {
    method: 'GET', cache: 'no-store',
  }))
}

export async function getAuctionDamageReport(auctionId: string): Promise<DamageReport<PublicDamageRecord>> {
  return parseDamageReport<PublicDamageRecord>(await apiClient('/auctions/' + encodeURIComponent(auctionId) + '/damage', {
    method: 'GET', cache: 'no-store',
  }))
}

export async function saveDamageReport(
  listingId: string,
  detections: readonly PublicDamageRecord[],
  context?: DamageSaveContext,
): Promise<{ success: boolean }> {
  return apiClient('/damage/' + encodeURIComponent(listingId) + '/save', {
    method: 'POST',
    body: JSON.stringify(buildDamageSavePayload(detections, context)),
  })
}
