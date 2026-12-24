import { getAccessToken } from './supabase';
import { emitAuthRedirect } from './authEvents';
import { isOnline } from './network';
import { captureWorkspace, useWorkspaceStore, workspaceChangedError, workspaceIsCurrent } from '../store/workspaceStore';
import { ensureNativeWorkspaceSupport } from './workspaceCompatibility';
import { decode } from 'base64-arraybuffer';

const API_URL = process.env.EXPO_PUBLIC_API_URL || 'https://carmazium-hjoh9w.fly.dev';

// This is an identity consistency check only. The server verifies the JWT and
// membership on every request; decoding a claim never authorises a workspace.
function tokenSubject(token: string): string | null {
  try {
    const segment = token.split('.')[1];
    if (!segment || segment.length > 32_768) return null;
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = new Uint8Array(decode(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')));
    const body = JSON.parse(Array.from(bytes, byte => String.fromCharCode(byte)).join(''));
    return typeof body.sub === 'string' ? body.sub : null;
  } catch { return null; }
}

function isAuthError(status: number, message: string): boolean {
  if (status === 401) return true;
  if (status !== 403) return false;

  const lower = message.toLowerCase();
  return (
    lower.includes('csrf') ||
    lower.includes('x-csrf-token') ||
    lower.includes('not authenticated') ||
    lower.includes('session invalid') ||
    lower.includes('please log in')
  );
}

function normalizeErrorMessage(body: any, status: number, statusText: string): string {
  if (typeof body === 'string' && body.trim()) return body;

  if (body && typeof body === 'object') {
    if (Array.isArray(body.message) && body.message.length > 0) {
      return body.message.join(', ');
    }

    const possible = [
      body.message,
      body.error,
      body.details,
      body.reason,
    ].find((value) => typeof value === 'string' && value.trim().length > 0);
    if (possible) return possible as string;
  }

  return statusText || `HTTP ${status}`;
}

// Endpoints that are always public (no Bearer token required)
const PUBLIC_ENDPOINTS = ['/auth/supabase-session', '/users/sync', '/auth/logout', '/dvla/lookup'];

// Read-only endpoints the backend serves without a session (no guard, or
// OptionalSessionAuthGuard). Signed-out visitors can browse these exactly as on
// carmazium.com; everything else still requires an account.
const GUEST_READABLE_GET: RegExp[] = [
  /^\/warranties\/orders\/[0-9a-f-]{36}$/,
  /^\/finance\/referrals\/listing\/[^/?]+$/,
  /^\/listings(\?|$)/,
  /^\/listings\/featured(\?|$)/,
  /^\/listings\/facets\/makes(\?|$)/,
  /^\/listings\/valuation(\?|$)/,
  // /listings/:slug ÔÇö static siblings (my, stats, earningsÔÇª) are guarded and
  // excluded so a guest never fires a request that can only 401.
  /^\/listings\/(?!my(\b|-)|stats|performance|earnings|retail-conversion-candidate)[^/?]+(\?|$)/,
  /^\/damage\/[^/?]+(\?|$)/,
  /^\/sellers\//,
  /^\/profiles\/[^/?]+(\/reviews(\/given)?)?(\?|$)/,
  /^\/blog(\/|\?|$)/,
  /^\/marketing-popup(\?|$)/,
  /^\/health(\/|\?|$)/,
];

// A pending signup has no bearer token. Only the exact, server-throttled
// verification POST may be called for that flow, never other auth routes.
const GUEST_POST = [/^\/auth\/send-verification$/, /^\/warranties\/quotes$/, /^\/warranties\/orders\/[0-9a-f-]{36}\/checkout$/, /^\/finance\/referrals$/, /^\/ai\/search$/, /^\/ai\/chat$/, /^\/ai\/report$/, /^\/analytics\/event$/, /^\/analytics\/problem-report$/, /^\/analytics\/heartbeat$/];

export function isGuestReadable(endpoint: string, method = 'GET'): boolean {
  const m = method.toUpperCase();
  if (m === 'GET') return GUEST_READABLE_GET.some((re) => re.test(endpoint));
  if (m === 'POST') return GUEST_POST.some((re) => re.test(endpoint));
  return false;
}

type ApiClientOptions = RequestInit & { timeoutMs?: number; expectedActorId?: string };

export async function apiClient<T>(
  endpoint: string,
  options: ApiClientOptions = {}
): Promise<T> {
  // Build 7's separately installed CarMazium QA package is a read-only
  // visual review build, not a safe payment/bid testing environment. The
  // bundled flag is false for every normal production/preview build.
  // Session bootstrap is allowed so existing test accounts can sign in.
  if (process.env.EXPO_PUBLIC_QA_READ_ONLY === '1') {
    const method = (options.method || 'GET').toUpperCase();
    const sessionBootstrap = ['/auth/supabase-session', '/users/sync', '/auth/logout']
      .some(path => endpoint.startsWith(path));
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !sessionBootstrap) {
      throw new Error('QA_READ_ONLY: This installer is for visual review only. Use the website for transactions.');
    }
  }

  const snapshot = captureWorkspace();
  const path = endpoint.split('?')[0];
  // Account bootstrap must work before the authenticated profile supplies the
  // available workspaces. These endpoints do not act on a selected business.
  const accountRequest = path.startsWith('/auth/') || ['/users/me', '/users/sync', '/users/elevate'].includes(path);
  let requestSubject: string | null = null;
  const current = () => accountRequest
    ? snapshot.userId ? useWorkspaceStore.getState().userId === snapshot.userId
      : !useWorkspaceStore.getState().userId || useWorkspaceStore.getState().userId === requestSubject
    : workspaceIsCurrent(snapshot);
  const assertCurrent = () => { if (!current()) throw workspaceChangedError(); };
  const token = await getAccessToken();
  requestSubject = token ? tokenSubject(token) : null;
  if (options.expectedActorId && requestSubject !== options.expectedActorId) throw workspaceChangedError();
  if (path === '/auth/supabase-session' && typeof options.body === 'string') {
    const bridge = JSON.parse(options.body);
    if (!token || bridge.token !== token) throw workspaceChangedError();
  }
  const assertToken = async () => {
    const latest = await getAccessToken();
    assertCurrent();
    if (latest !== token) throw workspaceChangedError();
  };
  assertCurrent();
  if (token && !accountRequest && snapshot.userId && tokenSubject(token) !== snapshot.userId) {
    throw new Error('Your signed-in account changed. Refresh your account before continuing.');
  }

  // If there's no session and this isn't a public endpoint, bail out early
  // rather than firing an unauthenticated request that will return 401.
  // This prevents ChatContext from triggering AUTH_REDIRECT when a newly
  // signed-up user is still on the VerifyEmail screen.
  const isPublic = PUBLIC_ENDPOINTS.some((p) => endpoint.startsWith(p));
  const guestRead = !token && isGuestReadable(endpoint, options.method || 'GET');
  if (!token && !isPublic && !guestRead) {
    throw new Error('NO_SESSION');
  }
  if (token && !accountRequest && !snapshot.profileVerified) throw new Error('AUTH_RECOVERY_REQUIRED');
  if (token && !accountRequest && !snapshot.userId && !isPublic && !isGuestReadable(endpoint, options.method || 'GET')) {
    throw new Error('Your account workspace is still loading. Please try again in a moment.');
  }


  const { timeoutMs = 10_000, signal: callerSignal, expectedActorId: _expectedActorId, ...fetchOptions } = options;

  // FormData has to set its own Content-Type because it carries the multipart
  // boundary, and overriding it makes the server unable to parse the body.
  const isFormData = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData;

  const headers = new Headers(fetchOptions.headers);
  // React Native cache flags add an unexpected query parameter; use headers instead.
  if (fetchOptions.cache === 'no-store' || fetchOptions.cache === 'no-cache') {
    headers.set('Cache-Control', fetchOptions.cache);
    headers.set('Pragma', 'no-cache');
    delete fetchOptions.cache;
  }
  if (!isFormData && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  // Call sites cannot manufacture a workplace or retain an old header.
  headers.delete('X-Carmazium-Workspace');
  if (token && !accountRequest && snapshot.header) headers.set('X-Carmazium-Workspace', snapshot.header);

  const config = {
    ...fetchOptions,
    headers,
  };

  // 10 seconds by default. Expensive read-only operations such as DVLA +
  // live specification research can opt into a longer request budget.
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const abortFromCaller = () => controller.abort();
  if (callerSignal?.aborted) controller.abort();
  callerSignal?.addEventListener('abort', abortFromCaller);
  const unsubscribe = useWorkspaceStore.subscribe(() => { if (!current()) controller.abort(); });
  try {
    if (token && !accountRequest && path !== '/dealers/workspace-context') {
      await ensureNativeWorkspaceSupport(API_URL, token, snapshot, controller.signal);
    }
    assertCurrent();
    if (token) await assertToken();
    const response = await fetch(`${API_URL}${endpoint}`, { ...config, signal: controller.signal });
    assertCurrent();

    if (!response.ok) {
      const rawBody = await response.text().catch(() => '');
      assertCurrent();
      let parsedBody: any = rawBody;
      try { parsedBody = rawBody ? JSON.parse(rawBody) : null; } catch { /* Keep the server's text. */ }
      const message = normalizeErrorMessage(parsedBody, response.status, response.statusText);
      if (!token && isAuthError(response.status, message)) throw new Error('NO_SESSION');
      if (isAuthError(response.status, message)) {
        // A stale response from the previous workspace must never sign out the
        // current one. The generation check above runs before this side effect.
        await assertToken();
        emitAuthRedirect();
        throw new Error('AUTH_REDIRECT');
      }
      throw Object.assign(new Error(message), { status: response.status });
    }

    // Never retry a mutation, including a successful empty response.
    if (response.status === 204 || response.status === 205 || options.method?.toUpperCase() === 'HEAD') return undefined as T;
    const body = await response.text();
    assertCurrent();
    if (!body.trim()) return undefined as T;
    try { return JSON.parse(body) as T; } catch { throw new Error('INVALID_API_RESPONSE'); }
  } catch (err: any) {
    if (err?.message === 'AUTH_REDIRECT') throw err;
    if (err?.code === 'WORKSPACE_SESSION_EXPIRED') {
      // A scope probe is not authority to log out a newly selected session.
      await assertToken();
      emitAuthRedirect();
      throw new Error('AUTH_REDIRECT');
    }
    assertCurrent();
    if (err?.name === 'AbortError') throw new Error(callerSignal?.aborted ? 'REQUEST_CANCELLED' : 'REQUEST_TIMEOUT');
    // OFFLINE joins NO_SESSION / REQUEST_TIMEOUT / AUTH_REDIRECT as a
    // sentinel screens can branch on (CROSS-015). Checked here rather than
    // before the request: NetInfo can be wrong, and a request that actually
    // succeeds should never be blocked by a stale reachability flag. Only
    // once fetch has genuinely failed is 'you are offline' worth saying.
    if (err instanceof TypeError && !isOnline()) throw new Error('OFFLINE');
    throw err;
  } finally {
    clearTimeout(timeoutId);
    unsubscribe();
    callerSignal?.removeEventListener('abort', abortFromCaller);
  }
}
