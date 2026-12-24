export const dashboardThemes = ['ocean', 'teal', 'emerald', 'amber', 'violet', 'rose'] as const;
// Solid category colours approved by the director. White foregrounds are fixed
// in both appearance modes; saved theme choices still override category defaults.
export const dashboardThemeColors = { ocean: '#1e40af', teal: '#0f766e', emerald: '#166534', amber: '#92400e', violet: '#6b21a8', rose: '#9d174d' } as const;
export const dashboardSizes = ['compact', 'standard', 'wide'] as const;
export type DashboardTheme = typeof dashboardThemes[number];
export type DashboardSize = typeof dashboardSizes[number];
export interface DashboardPreferences { order: string[]; hidden: string[]; removed?: string[]; appearance?: Record<string, { theme?: DashboardTheme; size?: DashboardSize; metric?: string }> }
export type BusinessDashboardCard = { id: string; label: string; icon: string; href: string; stackScreen?: string; tabName?: string; stackParams?: Record<string, unknown>; theme: string; metrics: string[]; value?: string | number; detail?: string; error?: boolean };
export type BusinessDashboardData = { businessId: string; businessName: string; revision: number; preferences: DashboardPreferences; cards: BusinessDashboardCard[]; alerts: { id: string; label: string; href: string; stackScreen?: string; tabName?: string; stackParams?: Record<string, unknown> }[] };

export const defaultPreferences = (): DashboardPreferences => ({ order: [], hidden: [] });

export function parseDashboardPreferences(raw: string | null): DashboardPreferences {
  try {
    const value = JSON.parse(raw || '{}');
    const strings = (input: unknown): string[] => Array.isArray(input)
      ? [...new Set(input.filter((id): id is string => typeof id === 'string'))] : [];
    const result: DashboardPreferences = { order: strings(value?.order), hidden: strings(value?.hidden) };
    if (Array.isArray(value?.removed)) result.removed = strings(value.removed);
    if (value?.appearance && typeof value.appearance === 'object' && !Array.isArray(value.appearance)) {
      result.appearance = Object.fromEntries(Object.entries(value.appearance).filter(([id]) => /^[a-z0-9-]{1,80}$/.test(id)).slice(0,100).map(([id, raw]) => {
        const item = raw as any;
        return [id, { ...(dashboardThemes.includes(item?.theme) ? {theme:item.theme}:{}), ...(dashboardSizes.includes(item?.size) ? {size:item.size}:{}), ...(typeof item?.metric === 'string' && /^[a-zA-Z]{1,40}$/.test(item.metric) ? {metric:item.metric}:{}) }];
      }));
    }
    return result;
  } catch { return defaultPreferences(); }
}

// Resolve against today's permitted items. Saved preferences never grant access.
export function orderDashboardItems<T extends { id: string }>(items: T[], preferences: DashboardPreferences): T[] {
  const byId = new Map(items.map(item => [item.id, item]));
  return [...new Set([...preferences.order, ...items.map(item => item.id)])]
    .flatMap(id => byId.has(id) ? [byId.get(id)!] : []);
}

export function moveDashboardItem(preferences: DashboardPreferences, visibleIds: string[], id: string, direction: -1 | 1): DashboardPreferences {
  const index = visibleIds.indexOf(id), next = index + direction;
  if (index < 0 || next < 0 || next >= visibleIds.length) return preferences;
  const order = [...visibleIds];
  [order[index], order[next]] = [order[next], order[index]];
  return { ...preferences, order: [...order, ...preferences.order.filter(key => !order.includes(key))] };
}

/** Available grid width, not physical device width; large accessibility text may use one column. */
export function dashboardColumnCount(width: number, fontScale = 1, editing = false): number {
  if (fontScale >= 1.6) return 1;
  if (editing) return width >= 800 ? 3 : width >= 600 ? 2 : 1;
  return width >= 1000 ? 5 : width >= 800 ? 4 : width >= 600 ? 3 : 2;
}
