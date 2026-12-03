import { selectedWorkspace, type WorkspaceProfile } from "./dashboardWorkspace"

export const TRADE_EXCHANGE_ROLES: readonly string[] = ['DEALER', 'ADMIN']

export function canAccessTradeExchange(role?: string | null): boolean {
    return !!role && TRADE_EXCHANGE_ROLES.includes(role)
}

type TradeProfile = {
    id?: string
    role?: string | null
    dealerProfile?: { id?: string; companyName?: string; isVerified?: boolean } | null
    dealerStaffMemberships?: WorkspaceProfile["dealerStaffMemberships"]
}

function selectedBusiness(profile: TradeProfile) {
    if (!profile.id) return profile.role === 'DEALER' ? profile.dealerProfile : null
    const workspace = selectedWorkspace(profile as WorkspaceProfile)
    if (workspace.id === 'personal' || workspace.id === 'provider') return null
    if (workspace.id === 'dealer') return { isVerified: false }
    if (workspace.id === 'dealer:' + profile.dealerProfile?.id && profile.role === 'DEALER') return profile.dealerProfile
    return profile.dealerStaffMemberships?.find(member => workspace.id === 'dealer:' + member.dealerProfile.id)?.dealerProfile
}

/** Presentation only: the backend independently validates current membership,
 * dealer verification and action permissions for the selected workspace. */
export function canAccessTradeStock(profile?: TradeProfile | null): boolean {
    if (!profile?.role) return false
    if (profile.role === 'ADMIN') return true
    return selectedBusiness(profile)?.isVerified === true
}

export function isUnverifiedDealer(profile?: TradeProfile | null): boolean {
    if (!profile || profile.role === 'ADMIN') return false
    if (!profile.id) return profile.role === 'DEALER' && profile.dealerProfile?.isVerified !== true
    const business = selectedBusiness(profile)
    return !!business && business.isVerified !== true
}
