import { useCallback, useEffect, useRef, useState } from 'react';
import { DealerAccess, DealerPermission, getDealerAccess } from '../lib/dealerAccessApi';
import { getWorkspaceSnapshot } from '../lib/nativeWorkspace';
import { useNativeWorkspace } from '../lib/useNativeWorkspace';

export function useDealerAccess(enabled = true) {
  const { version } = useNativeWorkspace();
  const generation = useRef(0);
  const [result, setResult] = useState<{ version: number; access: DealerAccess | null; loading: boolean; error: string | null }>({
    version, access: null, loading: enabled, error: null,
  });
  const refresh = useCallback(async (force = false) => {
    const request = ++generation.current;
    const current = () => request === generation.current && getWorkspaceSnapshot().version === version;
    setResult({ version, access: null, loading: enabled, error: null });
    if (!enabled) return;
    try {
      const access = await getDealerAccess(force);
      if (current()) setResult({ version, access, loading: false, error: null });
    } catch (err: any) {
      if (current()) setResult({ version, access: null, loading: false, error: err?.message || 'Unable to load dealership permissions.' });
    }
  }, [enabled, version]);
  useEffect(() => {
    void refresh();
    return () => { generation.current++; };
  }, [refresh]);
  const access = enabled && result.version === version ? result.access : null;
  const loading = enabled && (result.version !== version || result.loading);
  const error = enabled && result.version === version ? result.error : null;
  const hasPermission = useCallback(
    (permission: DealerPermission) => !!access?.permissions?.includes(permission), [access],
  );
  return { access, loading, error, hasPermission, refresh };
}
