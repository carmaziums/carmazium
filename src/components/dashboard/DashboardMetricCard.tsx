import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { dashboardThemeColors } from '@/lib/dashboardPreferences'
import type { ReactNode, ComponentType } from 'react'

// The same visual shell used by the existing administration and business cards.
export function DashboardMetricCard({href,label,value,detail,icon:Icon,cardClass,glowClass,iconClass,compact=false,compactDetail,ariaLabel,solidColor}: {
  href:string; label:string; value:ReactNode; detail?:string; icon:ComponentType<{size?:number;className?:string}>; cardClass:string; glowClass:string; iconClass:string; compact?:boolean; compactDetail?:string; ariaLabel?:string; solidColor?:string
}) {
  return <Link href={href} aria-label={ariaLabel || `Open ${label}${compact && detail ? `: ${detail}` : ''}`} style={solidColor ? { backgroundColor: solidColor, color: '#ffffff' } : undefined} className={`group relative block h-full min-w-0 overflow-hidden ${compact ? 'rounded-2xl' : 'rounded-[22px]'} border ${solidColor ? '' : 'bg-gradient-to-br bg-[var(--bg-card)]'} ${cardClass} ${compact ? 'p-3' : 'p-4 sm:p-5'} ${compact ? 'shadow-[0_4px_12px_rgba(15,23,42,0.06)]' : 'shadow-[0_14px_32px_rgba(15,23,42,0.08)]'} motion-safe:hover:-translate-y-1 hover:shadow-[0_20px_42px_rgba(15,23,42,0.14)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg-page)] motion-safe:transition-all duration-300`}>
    {!solidColor && <div aria-hidden="true" className={`pointer-events-none absolute -right-8 -top-8 h-24 w-24 rounded-full ${glowClass} blur-2xl`} />}
    <div className={`relative flex items-start justify-between gap-2 ${compact ? 'mb-1.5' : 'mb-4'}`}><span className={`flex ${compact ? 'h-8 w-8' : 'h-10 w-10'} shrink-0 items-center justify-center rounded-xl border border-white/30 ${solidColor ? '' : 'bg-gradient-to-br'} ${iconClass} text-white`}><Icon size={compact ? 18 : 20} aria-hidden="true" /></span><ChevronRight size={18} aria-hidden="true" /></div>
    <div className="relative"><p className="break-words text-sm font-bold leading-5">{label}</p>{value != null && <p className={`${compact ? 'mt-1 text-xl sm:text-2xl' : 'mt-2 text-2xl'} break-words font-black tracking-tight`}>{value}</p>}{compact && compactDetail && <p className="mt-1 text-xs leading-4">{compactDetail}</p>}{detail && <p className={compact ? 'sr-only' : 'mt-2 text-sm leading-5'}>{detail}</p>}</div>
  </Link>
}

export const businessCardThemes: Record<string, {cardClass:string;glowClass:string;iconClass:string;solidColor:string}> = Object.fromEntries(
  Object.entries(dashboardThemeColors).map(([theme, solidColor]) => [theme, {
    cardClass: 'border-white/20 text-white', glowClass: '', iconClass: 'bg-white/15', solidColor,
  }]),
)
