/**
 * Listing engineSize is recorded in cubic centimetres. Tiny legacy values
 * may have been entered in litres, but their unit cannot be inferred safely.
 * Leave the saved value unchanged and do not publish a guessed conversion.
 */
export function engineDisplacementCc(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) && value > 10 ? value : null
}

export function formatEngineDisplacement(value: unknown): string | null {
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null
    const cc = engineDisplacementCc(value)
    return cc === null ? "Awaiting confirmation" : `${cc} cc`
}
