import { useCallback, useEffect, useRef, useState } from 'react';
import { useWorkspaceStore } from '../store/workspaceStore';
import {
  DealerAccess,
  DealerPermission,
  getDealerAccess,
} from '../lib/dealerAccessApi';

export function useDealerAccess(enabled = true) {
  const generation = useWorkspaceStore(state => state.generation);
  const request = useRef(0);
  const [access, setAccess] = useState<DealerAccess | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (force = false) => {
    const sequence = ++request.current;
    if (!enabled) {
      setAccess(null);
      setError(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setAccess(null);
    setError(null);
    try {
      const result = await getDealerAccess(force);
      if (sequence === request.current) setAccess(result);
    } catch (err: any) {
      if (sequence !== request.current) return;
      setAccess(null);
      setError(err?.message || 'Unable to load dealership permissions.');
    } finally {
      if (sequence === request.current) setLoading(false);
    }
  }, [enabled, generation]);

  useEffect(() => {
    refresh();
    return () => { request.current += 1; };
  }, [refresh]);

  const hasPermission = useCallback(
    (permission: DealerPermission) => !!access?.permissions?.includes(permission),
    [access],
  );

  return { access, loading, error, hasPermission, refresh };
}
