"use client"
import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '@/context/AuthContext'
import { isSavedProviderId, loadSavedProviders, saveProvider, removeSavedProvider } from './tradeMarketplace'

type Snapshot = { generation: number; actorId: string | null; ready: boolean; loading: boolean; ids: Set<string>; pending: Set<string>; uncertain: Set<string>; error: string; version: number }
type Scope = Snapshot & { active: boolean; read: number }
const initial = (actorId: string | null, generation = 0): Scope => ({ actorId, generation, ready: false, loading: false, ids: new Set(), pending: new Set(), uncertain: new Set(), error: '', version: 0, active: true, read: 0 })
const snapshot = (scope: Scope): Snapshot => ({ ...scope, ids: new Set(scope.ids), pending: new Set(scope.pending), uncertain: new Set(scope.uncertain) })

/** One controller per marketplace page: duplicate service cards share one personal-account bookmark. */
export function useSavedProviders() {
    const auth = useAuth()
    const actorId = !auth.loading && auth.user?.id === auth.profile?.id && isSavedProviderId(auth.profile?.id) ? auth.profile.id : null
    const scope = useRef<Scope>(initial(actorId))
    if (scope.current.actorId !== actorId) { scope.current.active = false; scope.current = initial(actorId, scope.current.generation + 1) }
    const [state, setState] = useState<Snapshot>(() => snapshot(scope.current))
    const publish = (current: Scope) => { if (scope.current === current && current.active) setState(snapshot(current)) }
    const renderedScope = scope.current
    const isCurrent = (id: string) => scope.current === renderedScope && renderedScope.active && renderedScope.actorId === id
    const refresh = useCallback(async () => {
        const current = scope.current
        if (!current.active || !current.actorId || current.loading || current.pending.size) return
        const ticket = ++current.read
        current.loading = true; current.ready = false; current.error = ''; publish(current)
        try {
            const result = await loadSavedProviders(current.actorId)
            if (scope.current !== current || !current.active || current.read !== ticket) return
            current.ids = new Set(result.businessIds); current.uncertain.clear(); current.ready = true; current.version++
        } catch (error) {
            if (scope.current === current && current.active && current.read === ticket)
                current.error = error instanceof Error ? error.message : 'Saved providers could not be loaded. Refresh to try again.'
        } finally {
            if (scope.current === current && current.active && current.read === ticket) { current.loading = false; publish(current) }
        }
    }, [])
    useEffect(() => {
        const current = scope.current
        current.active = true
        void refresh()
        return () => { current.active = false; current.read++; current.loading = false }
    }, [actorId, refresh])
    async function setSaved(businessId: string, desired: boolean, expectedActorId: string) {
        if (scope.current !== renderedScope || !renderedScope.active) return
        const current = renderedScope
        if (!current.active || current.actorId !== expectedActorId || !current.ready || current.loading ||
            !isSavedProviderId(businessId) || current.pending.has(businessId) || current.uncertain.has(businessId) ||
            current.ids.has(businessId) === desired) return
        if (desired && current.ids.size >= 500) { current.error = 'You can save up to 500 providers. Remove one before saving another.'; publish(current); return }
        current.pending.add(businessId); current.error = ''; publish(current)
        try {
            const result = await (desired ? saveProvider : removeSavedProvider)(businessId, expectedActorId)
            if (scope.current !== current || !current.active) return
            if (result.saved) current.ids.add(businessId); else current.ids.delete(businessId)
            current.version++
        } catch (error) {
            if (scope.current === current && current.active) {
                current.uncertain.add(businessId)
                current.error = (error instanceof Error ? error.message + ' ' : '') + 'Refresh saved providers before changing this provider again.'
            }
        } finally {
            current.pending.delete(businessId)
            publish(current)
        }
    }
    const visible = state.actorId === actorId && state.generation === scope.current.generation ? state : snapshot(scope.current)
    return { ...visible, authLoading: auth.loading, actorId, refresh, setSaved, isCurrent }
}
export type SavedProvidersController = ReturnType<typeof useSavedProviders>
