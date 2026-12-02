import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from './apiClient';
import { defaultPreferences, type BusinessDashboardData, type DashboardPreferences } from './dashboardPreferences';

// Shared by web and native; the authenticated server resolves business context.
export function useBusinessDashboard() {
  const [data, setData] = useState<BusinessDashboardData | null>(null);
  const [draft, setDraft] = useState<DashboardPreferences>(defaultPreferences);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const editingRef = useRef(false), inFlight = useRef(false), alive = useRef(true);
  const load = useCallback(async () => {
    if (editingRef.current || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try { const result = await apiClient<{data:BusinessDashboardData}>('/dashboard/business'); if (alive.current) { setData(result.data); setDraft(result.data.preferences); } }
    catch(e) { if (alive.current) setError(e instanceof Error ? e.message : 'Dashboard could not be loaded.'); }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  }, []);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);
  const begin = () => { if (!data || inFlight.current) return; setDraft(data.preferences); editingRef.current = true; setEditing(true); setNotice(''); };
  const cancel = () => { if (inFlight.current) return; editingRef.current = false; setEditing(false); if (data) setDraft(data.preferences); setError(''); };
  const save = async () => {
    if (!data || inFlight.current) return;
    inFlight.current = true; setBusy(true); setError('');
    try {
      const result = await apiClient<{data:BusinessDashboardData}>('/dashboard/business/layout', {method:'PUT',body:JSON.stringify({businessId:data.businessId,expectedRevision:data.revision,preferences:draft})});
      if (alive.current) { setData(result.data); setDraft(result.data.preferences); editingRef.current = false; setEditing(false); setNotice('Dashboard saved to your account.'); }
    } catch(e) { if (alive.current) setError(e instanceof Error ? e.message : 'Your layout was not saved.'); }
    finally { inFlight.current = false; if (alive.current) setBusy(false); }
  };
  return {data,draft,setDraft,editing,busy,error,notice,load,begin,cancel,save};
}
