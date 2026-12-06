export const REQUEST_FILTERS = [
    ["all", "All requests"], ["quotes", "Quotes"], ["action", "Action needed"], ["progress", "In progress"], ["past", "Past requests"],
] as const
export type RequestFilter = typeof REQUEST_FILTERS[number][0]
type RequestRow = {
    status: string; _count?: { quotes?: number } | null
    directBooking?: boolean; directBookingStatus?: string | null
}
const pendingDirectBooking = (job: RequestRow) => job.status === "ACCEPTED" && (job.directBooking === true || job.directBookingStatus != null)
const knownDirectStatus = (job: RequestRow) => job.directBooking !== false && (job.directBookingStatus === "AWAITING_PROVIDER" || job.directBookingStatus === "AWAITING_PAYMENT")

/** Reuse the server's direct-booking metadata: ACCEPTED alone does not mean provider confirmation. */
export function requestStatusLabel(job: RequestRow): string {
    if (pendingDirectBooking(job)) {
        if (!knownDirectStatus(job)) return "Booking status unavailable"
        if (job.directBookingStatus === "AWAITING_PROVIDER") return "Waiting for provider confirmation"
        if (job.directBookingStatus === "AWAITING_PAYMENT") return "Provider confirmed — awaiting payment"
        return "Booking status unavailable"
    }
    const labels: Record<string, string> = {
        OPEN: "Open for quotes", ACCEPTED: "Awaiting payment", PAID: "Paid — ready",
        IN_PROGRESS: "In progress", COMPLETED: "Awaiting confirmation", RELEASED: "Complete",
        CANCELLED: "Cancelled", EXPIRED: "Expired", DISPUTED: "Disputed",
    }
    return Object.prototype.hasOwnProperty.call(labels, job.status) ? labels[job.status] : "Status unavailable"
}
export function requestMatches(job: RequestRow, filter: RequestFilter): boolean {
    if (filter === "all") return true
    if (filter === "quotes") return job.status === "OPEN"
    if (filter === "action") {
        if (pendingDirectBooking(job)) return knownDirectStatus(job) && job.directBookingStatus === "AWAITING_PAYMENT"
        return ["ACCEPTED", "COMPLETED", "DISPUTED"].includes(job.status) || (job.status === "OPEN" && (job._count?.quotes ?? 0) > 0)
    }
    if (filter === "progress") return ["PAID", "IN_PROGRESS"].includes(job.status)
    return ["RELEASED", "CANCELLED", "EXPIRED"].includes(job.status)
}
export function requestNextStep(job: RequestRow): string {
    // Lists do not carry checkout eligibility. Detail must refresh the authoritative booking before payment.
    if (pendingDirectBooking(job)) return knownDirectStatus(job) ? "View booking status" : "Check booking status"
    switch (job.status) {
        case "OPEN": return (job._count?.quotes ?? 0) > 0 ? "Review quotes" : "Waiting for quotes"
        case "ACCEPTED": return "Continue to payment"
        case "PAID": return "Awaiting provider start"
        case "IN_PROGRESS": return "Track progress"
        case "COMPLETED": return "Review completion"
        case "DISPUTED": return "View dispute"
        default: return "View request"
    }
}
