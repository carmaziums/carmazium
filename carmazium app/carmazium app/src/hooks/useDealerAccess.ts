import { useCallback, useEffect, useRef, useState } from 'react';
import { DealerAccess, DealerPermission, getDealerAccess } from '../lib/dealerAccessApi';
import { useWorkspaceStore } from '../store/workspaceStore';

export function useDealerAccess(enabled = true) {
  const generation = useWorkspaceStore(state => state.generation);
  const request = useRef(0);
  const [result, setResult] = useState<{ generation: number; access: DealerAccess | null; loading: boolean; error: string | null }>({
    generation, access: null, loading: enabled, error: null,
  });
  const refresh = useCallback(async (force = false) => {
    const sequence = ++request.current;
    const current = () => sequence === request.current && useWorkspaceStore.getState().generation === generation;
    setResult({ generation, access: null, loading: enabled, error: null });
    if (!enabled) return;
    try {
      const access = await getDealerAccess(force);
      if (current()) setResult({ generation, access, loading: false, error: null });
    } catch (err: any) {
      if (current()) setResult({ generation, access: null, loading: false, error: err?.message || 'Unable to load dealership permissions.' });
    }
  }, [enabled, generation]);
  useEffect(() => {
    void refresh();
    return () => { request.current++; };
  }, [refresh]);
  const access = enabled && result.generation === generation ? result.access : null;
  const loading = enabled && (result.generation !== generation || result.loading);
  const error = enabled && result.generation === generation ? result.error : null;
  const hasPermission = useCallback(
    (permission: DealerPermission) => !!access?.permissions?.includes(permission), [access],
  );
  return { access, loading, error, hasPermission, refresh };
}
