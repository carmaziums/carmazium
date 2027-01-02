/** Screen-space layout only. Saved model coordinates and evidence never change. */
export interface ProjectedDamageMarker {
  id: string
  x: number
  y: number
  visible: boolean
}

export interface DamageMarkerGroup {
  key: string
  ids: string[]
  /** Center of a complete 44px hit target, in viewport pixels. */
  x: number
  y: number
  /** Original projected center; a displaced target can show a leader line. */
  anchorX: number
  anchorY: number
}

export const DAMAGE_MARKER_TARGET_SIZE = 44
const SEPARATION = DAMAGE_MARKER_TARGET_SIZE + 2

/** Merge overlapping targets instead of sending later marks beyond the edge.
 * Every visible, unique ID appears once, either in a group or the list fallback. */
export function layoutDamageMarkers(
  markers: readonly ProjectedDamageMarker[], width: number, height: number,
): { groups: DamageMarkerGroup[]; listIds: string[] } {
  const counts = new Map<string, number>()
  for (const marker of markers) counts.set(marker.id, (counts.get(marker.id) ?? 0) + 1)
  const visible = markers.filter(marker => typeof marker.id === 'string' && marker.id.length > 0
    && counts.get(marker.id) === 1 && marker.visible === true && Number.isFinite(marker.x) && Number.isFinite(marker.y))
    .sort((left, right) => left.id.localeCompare(right.id))
  if (!Number.isFinite(width) || !Number.isFinite(height)
    || width < DAMAGE_MARKER_TARGET_SIZE || height < DAMAGE_MARKER_TARGET_SIZE) {
    return { groups: [], listIds: visible.map(marker => marker.id) }
  }
  const radius = DAMAGE_MARKER_TARGET_SIZE / 2
  const clampX = (x: number) => Math.max(radius, Math.min(width - radius, x))
  const clampY = (y: number) => Math.max(radius, Math.min(height - radius, y))
  const groups = visible.map(marker => ({ ids: [marker.id], anchorX: marker.x, anchorY: marker.y,
    x: clampX(marker.x), y: clampY(marker.y) }))
  // Merging can move a group's center into another target. Restart until every
  // pair is separated; each merge reduces the number of groups by one.
  let merged = true
  while (merged) {
    merged = false
    for (let left = 0; left < groups.length && !merged; left++) {
      for (let right = left + 1; right < groups.length; right++) {
        const a = groups[left], b = groups[right]
        if (Math.abs(a.x - b.x) >= SEPARATION || Math.abs(a.y - b.y) >= SEPARATION) continue
        const count = a.ids.length + b.ids.length
        const anchorX = (a.anchorX * a.ids.length + b.anchorX * b.ids.length) / count
        const anchorY = (a.anchorY * a.ids.length + b.anchorY * b.ids.length) / count
        groups[left] = { ids: [...a.ids, ...b.ids].sort(), anchorX, anchorY, x: clampX(anchorX), y: clampY(anchorY) }
        groups.splice(right, 1)
        merged = true
        break
      }
    }
  }
  return { groups: groups.map(group => ({ ...group, key: JSON.stringify(group.ids) })), listIds: [] }
}
