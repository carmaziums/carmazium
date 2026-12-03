export type DashboardMenuLink = { href: string; section?: string; activePrefixes?: string[] }

/** Group once, preserving the order of the first group and each group's tools. */
export function groupDashboardMenu<T extends DashboardMenuLink>(links: T[]): T[] {
  const groups = new Map<string, T[]>()
  for (const link of links) {
    const key = link.section || ''
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(link)
  }
  return [...groups.values()].flat()
}

/** Exactly one destination owns the current page, including legacy deep links. */
export function activeDashboardMenuHref(links: DashboardMenuLink[], pathname: string, search: string): string | undefined {
  const params = new URLSearchParams(search)
  const url = (href: string) => new URL(href, 'https://www.carmazium.com')
  const exact = links.filter(link => url(link.href).pathname === pathname)
  if (pathname === '/dashboard/user') {
    return exact.find(link => (url(link.href).searchParams.get('tab') || 'overview') === (params.get('tab') || 'overview'))?.href
  }
  if (pathname === '/dashboard/service/jobs') {
    return exact.find(link => (url(link.href).searchParams.get('tab') === 'mine') === (params.get('tab') === 'mine'))?.href
  }
  if (exact.length) return ([...exact].sort((a,b) => url(b.href).searchParams.size - url(a.href).searchParams.size).find(link => [...url(link.href).searchParams].every(([key,value]) => params.get(key) === value)) || exact[0]).href
  return links.flatMap(link => (link.activePrefixes || [])
    .filter(prefix => pathname === prefix || pathname.startsWith(prefix + '/'))
    .map(prefix => ({ href: link.href, length: prefix.length })))
    .sort((a,b) => b.length - a.length)[0]?.href
}
