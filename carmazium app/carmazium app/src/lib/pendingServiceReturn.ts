type AccountScope = { actorId: string; workspace: string | null };
type ServiceReturn = AccountScope & { name: 'CustomerServiceJobDetail'; params: { jobId: string } };

/** A bounded in-memory return route, never a URL, token, or payment assertion. */
export function createPendingServiceReturn() {
  let pending: (AccountScope & { jobId: string }) | null = null;
  return {
    capture(url: string, scope: AccountScope) {
      if (!scope.actorId || url.length > 2048) return false;
      try {
        const parsed = new URL(url);
        if (parsed.username || parsed.password || parsed.port || parsed.hash) return false;
        if (['access_token', 'refresh_token', 'code'].some(key => parsed.searchParams.has(key))) return false;
        let pathname: string;
        if (parsed.protocol === 'carmazium:' && parsed.hostname === 'services') pathname = '/services' + parsed.pathname;
        else if (parsed.protocol === 'https:' && ['carmazium.com', 'www.carmazium.com'].includes(parsed.hostname)) pathname = parsed.pathname;
        else return false;
        const match = /^\/services\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i.exec(pathname);
        if (!match) return false;
        pending = { actorId: scope.actorId, workspace: scope.workspace, jobId: match[1] };
        return true;
      } catch { return false; }
    },
    take(scope: AccountScope): ServiceReturn | null {
      const next = pending;
      pending = null;
      return next && next.actorId === scope.actorId && next.workspace === scope.workspace
        ? { name: 'CustomerServiceJobDetail', params: { jobId: next.jobId }, actorId: next.actorId, workspace: next.workspace } : null;
    },
    clear() { pending = null; },
  };
}
