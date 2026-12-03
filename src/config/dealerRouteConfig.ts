import type { DealerPermission } from "@/lib/dealerAccess"
import {
    LayoutDashboard,
    ClipboardList,
    Car,
    Kanban,
    Tag,
    Gavel,
    DollarSign,
    MessageSquare,
    BarChart3,
    Users,
    Settings,
    Heart,
    Trophy,
    Receipt,
    ShieldCheck,
    ShoppingBag,
    History,
    LucideIcon
} from "lucide-react"

export interface DealerRoute {
    href: string
    label: string
    title: string
    subHeader: string
    icon: LucideIcon
    hidden?: boolean
    /** Legacy/detail route owned by a canonical menu destination. */
    menuParent?: string
    section?: string
    requiredPermission?: DealerPermission
    /**
     * Other dealer pages that belong to this menu item. While the dealer is on
     * one of them, this item stays highlighted so they never lose their place.
     */
    activePrefixes?: string[]
}

/**
 * Keep the persistent dealer navigation intentionally small.
 * Secondary tools remain visible in both desktop and mobile menus.
 * menuParent excludes legacy aliases already available inside a canonical page.
 * The route metadata remains available for titles and old links.
 */
export const DEALER_ROUTE_CONFIG: DealerRoute[] = [
    { href: "/dashboard/warranties", label: "My Warranties", title: "My Warranties", subHeader: "Your warranty orders and documents", icon: ShieldCheck, section: "Services" },
    { href: "/dashboard/enquiries", label: "Guest enquiries", title: "Guest enquiries", subHeader: "Reply to email-confirmed buyer enquiries", icon: MessageSquare, section: "Sell", requiredPermission: "MANAGE_CRM", hidden: true },
    {
        href: "/dashboard/dealer",
        label: "Home",
        title: "Dealer Command Centre",
        subHeader: "Run your dealership from one place",
        icon: LayoutDashboard,
        section: "Dashboard"
    },
    {
        href: "/dashboard/dealer/inventory",
        requiredPermission: "VIEW_INVENTORY",
        label: "Stock",
        title: "Stock",
        subHeader: "Manage live, draft and sold stock",
        icon: Car,
        section: "Sell",
        activePrefixes: ["/dashboard/dealer/add-listing", "/dashboard/dealer/put-on-auction"]
    },
    {
        href: "/dashboard/dealer/crm",
        requiredPermission: "MANAGE_CRM",
        label: "Customers",
        title: "Customers",
        subHeader: "Enquiries, offers and buyer follow-up",
        icon: Kanban,
        section: "Sell",
        activePrefixes: ["/dashboard/dealer/offers"]
    },
    {
        href: "/dashboard/dealer/offers",
        requiredPermission: "MANAGE_OFFERS",
        label: "Offers received",
        title: "Offers received",
        subHeader: "Review offers buyers made on your vehicles",
        icon: Tag,
        hidden: true,
        section: "Sell"
    },
    {
        href: "/dashboard/dealer/auctions",
        requiredPermission: "VIEW_TRADE",
        label: "My Auctions",
        title: "My Auctions",
        subHeader: "Manage auctions and handovers for your own stock.",
        icon: Gavel,
        section: "Sell"
    },
    {
        href: "/auctions/browse",
        requiredPermission: "VIEW_TRADE",
        label: "Live Auctions",
        title: "Live Auctions",
        subHeader: "Find cars available to bid on.",
        icon: Gavel,
        section: "Buy"
    },
    {
        href: "/dashboard/dealer/wishlist",
        label: "Saved",
        title: "Saved",
        subHeader: "Auctions and retail cars you've saved.",
        icon: Heart,
        section: "Buy",
        activePrefixes: ["/dashboard/dealer/auctions/shortlisted"]
    },
    {
        // Either VIEW_TRADE or MANAGE_OFFERS is sufficient; the sidebar
        // resolves the permitted initial tab without granting the other role.
        href: "/dashboard/dealer/bids",
        label: "Bids & Offers",
        title: "Bids & Offers",
        subHeader: "Your auction bids and retail offers.",
        icon: Tag,
        section: "Buy",
        activePrefixes: ["/dashboard/dealer/my-offers"]
    },
    {
        href: "/dashboard/dealer/purchases",
        requiredPermission: "VIEW_PURCHASES",
        label: "Purchases",
        title: "Purchases",
        subHeader: "Cars you've bought or agreed to buy.",
        icon: ShoppingBag,
        section: "Buy",
        activePrefixes: ["/dashboard/dealer/purchases", "/dashboard/dealer/auctions/won", "/dashboard/cancellations"]
    },
    {
        href: "/dashboard/dealer/purchases/retail",
        menuParent: "/dashboard/dealer/purchases",
        requiredPermission: "VIEW_PURCHASES",
        label: "Retail Purchases",
        title: "Retail Purchases",
        subHeader: "Accepted retail offers and recorded retail purchases",
        icon: ShoppingBag,
        hidden: true,
        section: "Buy"
    },
    {
        href: "/dashboard/dealer/purchases/history",
        menuParent: "/dashboard/dealer/purchases",
        requiredPermission: "VIEW_PURCHASES",
        label: "Purchase History",
        title: "Purchase History",
        subHeader: "Completed purchases and cancelled sales",
        icon: History,
        hidden: true,
        section: "Buy"
    },
    {
        href: "/dashboard/dealer/auctions/won",
        menuParent: "/dashboard/dealer/purchases",
        requiredPermission: "VIEW_PURCHASES",
        label: "Purchases",
        title: "Auction Wins",
        subHeader: "Auction wins and next handover steps",
        icon: Trophy,
        hidden: true,
        section: "Buy"
    },
    {
        href: "/dashboard/cancellations",
        label: "Cancellation requests",
        title: "Cancellation requests",
        subHeader: "Review buyer and seller cancellation requests",
        icon: ShieldCheck,
        section: "Business",
        hidden: true
    },
    {
        href: "/dashboard/dealer/messages",
        label: "Messages",
        title: "Messages",
        subHeader: "Customer and support conversations",
        icon: MessageSquare,
        section: "Business"
    },
    {
        href: "/dashboard/dealer/team",
        requiredPermission: "MANAGE_TEAM",
        label: "Team",
        title: "Team",
        subHeader: "Manage staff and permissions",
        icon: Users,
        section: "Business"
    },
    {
        href: "/profile?section=business",
        label: "Account Settings",
        title: "Settings",
        subHeader: "Business profile and preferences",
        icon: Settings,
        section: "Business"
    },

    {
        href: "/services/jobs", label: "My Service Requests", title: "My Service Requests", subHeader: "Quotes and services requested by your account", icon: ClipboardList, section: "Services"
    },
    {
        href: "/dashboard/service/jobs",
        label: "Service work",
        title: "Service work",
        subHeader: "Find jobs, manage your work and review earnings",
        icon: LayoutDashboard,
        section: "Services",
        activePrefixes: ["/dashboard/service/jobs", "/dashboard/service/messages"]
    },
    {
        href: "/dashboard/partner",
        requiredPermission: "MANAGE_KYC",
        label: "Service Setup",
        title: "Service Setup",
        subHeader: "Business details, payouts and service status",
        icon: LayoutDashboard,
        hidden: true,
        section: "Services"
    },
    {
        href: "/dashboard/dealer/finance",
        menuParent: "/profile?section=business",
        label: "Finance display settings",
        title: "Finance display settings",
        subHeader: "Choose whether to show finance on your listings",
        icon: DollarSign,
        hidden: true,
        section: "Business"
    },
    {
        href: "/dashboard/dealer/analytics",
        requiredPermission: "VIEW_ANALYTICS",
        label: "Analytics",
        title: "Analytics",
        subHeader: "Dealership performance and insights",
        icon: BarChart3,
        hidden: true,
        section: "Business"
    },
    {
        href: "/dashboard/dealer/earnings",
        requiredPermission: "VIEW_ANALYTICS",
        label: "Earnings",
        title: "Revenue & Earnings",
        subHeader: "Revenue and platform sales history",
        icon: Receipt,
        hidden: true,
        section: "Business"
    }
]

/**
 * Menu groups, in display order. The website sidebar and the CarMazium app
 * drawer use the same groups and order (checked by check-product-parity.mjs):
 * Sell, then Buy, then Business, then Services. Each group heading appears
 * once; less-used tools sit inside their group under "More tools".
 */
export const DEALER_SECTION_ORDER = ["Dashboard", "Sell", "Buy", "Business", "Services"] as const

/** Stable sort of menu entries into DEALER_SECTION_ORDER. */
export function sortBySection<T extends { section?: string }>(items: T[]): T[] {
    const rank = (section?: string) => {
        const i = DEALER_SECTION_ORDER.indexOf(section as (typeof DEALER_SECTION_ORDER)[number])
        return i === -1 ? DEALER_SECTION_ORDER.length : i
    }
    return items.map((item, i) => ({ item, i }))
        .sort((a, b) => rank(a.item.section) - rank(b.item.section) || a.i - b.i)
        .map(({ item }) => item)
}

/** The dealer menu item that owns `pathname` (exact match first, then its related pages). */
export function dealerRouteIsActive(route: Pick<DealerRoute, "href" | "activePrefixes">, pathname: string): boolean {
    const path = route.href.split("?")[0]
    if (pathname === path) return true
    return (route.activePrefixes ?? []).some(prefix => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

/**
 * Look a dealer route up by its address. Prefer this to DEALER_ROUTE_CONFIG[n]:
 * positional lookups drift when the list changes (the Messages and Finance
 * pages were showing the titles of the Cancellations and Auction Wins routes).
 */
export function getDealerRoute(href: string): DealerRoute {
    const route = DEALER_ROUTE_CONFIG.find(r => r.href === href)
    if (!route) throw new Error(`Unknown dealer route: ${href}`)
    return route
}
