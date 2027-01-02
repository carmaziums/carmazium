import { workspaceRequestHeader } from './dashboardWorkspace';
import { ensureWorkspaceSupport } from './workspaceCompatibility';
import { getAccessToken, refreshAccessToken, supabase } from './supabase';
import { fetchWithRetry } from './fetchWithRetry';
import { damageSchemaReadHeaders } from './damageModelContract';
import { isSessionTokenForUser } from './supabaseSessionIdentity';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'https://carmazium-hjoh9w.fly.dev';

/** Optional transaction scope for forms that must not cross an account/workspace change. */
export type ApiRequestScope = Readonly<{
    ownerId: string;
    workspace: string;
    isCurrent: () => boolean;
}>;

const SCOPE_CHANGED = 'Your account or workspace changed. Reopen the listing form before continuing.';

function assertRequestScope(scope: ApiRequestScope | undefined, token: string | null, headers?: HeadersInit): void {
    if (!scope) return;
    // This is a consistency check, not authentication. The server still verifies
    // the token and authorises the action. Do not trust a React owner ref alone:
    // token acquisition can complete for the next account before React commits.
    if (!scope.isCurrent() || !token || !isSessionTokenForUser(token, scope.ownerId)
        || (workspaceRequestHeader(token)['X-Carmazium-Workspace'] ?? 'default') !== scope.workspace) {
        throw new Error(SCOPE_CHANGED);
    }
    if (headers) {
        const outgoing = new Headers(headers);
        if (outgoing.get('Authorization') !== `Bearer ${token}`
            || (outgoing.get('X-Carmazium-Workspace') ?? 'default') !== scope.workspace) {
            throw new Error(SCOPE_CHANGED);
        }
    }
}

/**
 * Redirect unauthenticated users to the login page,
 * preserving the current URL so they return after logging in.
 */
function redirectToLogin(reason?: 'session-expired') {
    if (typeof window === 'undefined') return;
    
    // Prevent redirect loops if we are already on an auth page
    const path = window.location.pathname;
    if (
        path.includes('/auth/login') ||
        path.includes('/auth/signup') ||
        path.includes('/auth/register') ||
        path.includes('/auth/forgot-password') ||
        path.includes('/auth/reset-password') ||
        path.includes('/auth/callback')
    ) {
        return;
    }

    const redirect = encodeURIComponent(window.location.pathname + window.location.search + window.location.hash);
    window.location.href = `/auth/login?redirect=${redirect}${reason ? '&reason=session-expired' : ''}`;
}

/**
 * Returns true if a non-2xx response looks like an auth/CSRF failure
 * that should redirect to login rather than throw a raw API error.
 */
function isAuthError(status: number, message: string): boolean {
    if (status === 401) return true;
    if (status !== 403) return false;

    const lower = message.toLowerCase();
    // Only redirect on explicit authentication/session failures.
    // Do not treat all 403 responses as "logged out" because many
    // role/permission checks intentionally return 403.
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
        // NestJS class-validator returns message as a string[] — join them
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

export async function apiClient<T>(
    endpoint: string,
    options: RequestInit = {},
    requestScope?: ApiRequestScope,
): Promise<T> {
    const scope = requestScope ? { ...requestScope } : undefined;
    if (scope && !scope.isCurrent()) throw new Error(SCOPE_CHANGED);
    const token = await getAccessToken();
    assertRequestScope(scope, token);

    // FormData has to set its own Content-Type — it carries the multipart
    // boundary, and forcing application/json here leaves the server unable to
    // parse the body at all.
    const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;

    const headers = {
        ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
        ...workspaceRequestHeader(token),
        ...(token && { 'Authorization': `Bearer ${token}` }),
        ...options.headers,
        ...damageSchemaReadHeaders(endpoint, options.method),
    };

    const workspace = workspaceRequestHeader(token)['X-Carmazium-Workspace'];
    assertRequestScope(scope, token, headers);
    if (token && workspace && endpoint !== '/users/me' && !endpoint.startsWith('/auth/')) {
        await ensureWorkspaceSupport(API_URL, token, workspace, options.signal);
    }
    assertRequestScope(scope, token, headers);
    const method = (options.method || 'GET').toUpperCase();
    const config: RequestInit = {
        ...options,
        headers,
        credentials: 'include' as RequestCredentials,
    };
    const requestUrl = `${API_URL}${endpoint}`;

    // Desktop browser connections to Fly can stall/reset even after TLS connects.
    // Use the existing fixed, authenticated same-origin route FIRST for this one
    // profile read, rather than after three failed direct attempts. The backend
    // still validates the bearer identity and supplies all roles/permissions.
    // Writes, payments, bids and unauthenticated requests retain their own routes.
    const canRecoverProfile = endpoint === '/users/me' && method === 'GET'
        && typeof window !== 'undefined' && Boolean(token);
    const readProfileFromSameOrigin = (accessToken = token) => fetchWithRetry('/api/account-profile', {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
        credentials: 'same-origin',
        cache: 'no-store',
        signal: options.signal,
    }, {
        timeoutMs: 16000, retries: 0,
        beforeAttempt: scope ? () => assertRequestScope(scope, accessToken) : undefined,
    });
    let triedDirectProfile = false;
    const readProfileDirectly = () => {
        triedDirectProfile = true;
        return fetchWithRetry(requestUrl, config, {
            timeoutMs: 4000, retries: 0,
            beforeAttempt: scope ? () => assertRequestScope(scope, token, headers) : undefined,
        });
    };

    let response: Response;
    try {
        // The DVLA lookup uses POST but only reads vehicle information.
        // It can safely retry once after a transient Fly.io socket reset or
        // HTTP 503 without retrying *any* listing/payment mutation or optional
        // paid live-web specification research.
        const isReadOnlyDvlaLookup = method === 'POST' && endpoint === '/dvla/lookup';
        const isQuoteHistory = method === 'GET' && endpoint.startsWith('/analytics/valuations/history?');
        const isValuationReport = method === 'GET' && endpoint === '/analytics/valuations/live';
        if (canRecoverProfile) {
            response = await readProfileFromSameOrigin();
        } else if (method === 'GET' || method === 'HEAD' || isReadOnlyDvlaLookup) {
            response = await fetchWithRetry(requestUrl, config, {
                timeoutMs: isReadOnlyDvlaLookup ? 18000 : (isQuoteHistory || isValuationReport) ? 30000 : 10000,
                retries: isReadOnlyDvlaLookup || isQuoteHistory || isValuationReport ? 1 : 2,
                retryDelayMs: 400,
                retryReadOnlyPost: isReadOnlyDvlaLookup,
                beforeAttempt: scope ? () => assertRequestScope(scope, token, headers) : undefined,
            });
        } else {
            // Keep mutations single-attempt. The optional browser cookie bridge
            // gets a shorter wait: /users/me can authenticate independently using
            // the same verified bearer token. Never replay an ambiguous POST.
            const controller = new AbortController();
            const timer = setTimeout(
                () => controller.abort(new Error('Request timed out')),
                endpoint === '/ai/chat' ? 190000
                    : endpoint === '/auth/supabase-session' && typeof window !== 'undefined' ? 5000 : 30000,
            );

            try {
                assertRequestScope(scope, token, headers);
                response = await fetch(requestUrl, {
                    ...config,
                    signal: controller.signal,
                });
            } finally {
                clearTimeout(timer);
            }
        }
    } catch (err: any) {
        if (err?.message === SCOPE_CHANGED) throw err;
        let recovered: Response | null = null;
        if (canRecoverProfile && !options.signal?.aborted) {
            try {
                recovered = await readProfileDirectly();
            } catch {
                // Preserve the initial network failure for diagnostics.
            }
        }
        if (!recovered) {
            const msg = err?.message || String(err);
            throw new Error(
                msg.includes('aborted') || msg.includes('timed out') || err?.name === 'AbortError'
                    ? 'Request timed out — the server took too long to respond. Please try again.'
                    : msg,
            );
        }
        response = recovered;
    }
    assertRequestScope(scope, token, headers);

    // An upstream gateway error is also a transport outage, not a 401 or
    // permission denial. Try the read-only alternate network path once.
    if (canRecoverProfile && !triedDirectProfile && !options.signal?.aborted && [502, 503, 504].includes(response.status)) {
        try {
            const recovered = await readProfileDirectly();
            if (recovered.ok) response = recovered;
        } catch {
            // Keep the original upstream status if the relay is also down.
        }
    }

    // Admin mutations have a server-side step-up check: a session cookie is not
    // enough; the request must also carry a current Supabase Bearer token. A
    // mobile browser can still have a perfectly valid CarMazium session while
    // its Supabase access token has just expired or is being refreshed. In that
    // case the first mutation gets a 401 before the controller runs.
    //
    // Refresh once and retry only that authentication failure. We do NOT retry
    // network failures or 5xx responses because a write may already have
    // reached the application and replaying it could duplicate a mutation.
    const isAdminMutation =
        endpoint.startsWith('/admin/')
        && !['GET', 'HEAD', 'OPTIONS'].includes(method);

    // Plain reads are safe to replay, so they get the same one-shot refresh: an
    // access token that expired a moment ago should not bounce a signed-in user
    // to Login. Auth endpoints are excluded - they manage the session themselves.
    const isIdempotentRead =
        ['GET', 'HEAD'].includes(method) && !endpoint.startsWith('/auth/');

    if (response.status === 401 && (isAdminMutation || isIdempotentRead)) {
        const freshToken = await refreshAccessToken();
        const retryHeaders = { ...headers, Authorization: `Bearer ${freshToken}` };
        assertRequestScope(scope, freshToken, retryHeaders);
        if (freshToken) {
            const retryController = new AbortController();
            const retryTimer = setTimeout(
                () => retryController.abort(new Error('Request timed out after 30 s')),
                30000,
            );

            try {
                assertRequestScope(scope, freshToken, retryHeaders);
                response = canRecoverProfile
                    ? await readProfileFromSameOrigin(freshToken)
                    : await fetch(requestUrl, {
                    ...config,
                    headers: retryHeaders,
                    signal: retryController.signal,
                });
            } catch (err: any) {
                const msg = err?.message || String(err);
                throw new Error(
                    msg.includes('aborted') || msg.includes('timed out') || err?.name === 'AbortError'
                        ? 'Request timed out — the server took too long to respond. Please try again.'
                        : msg,
                );
            } finally {
                clearTimeout(retryTimer);
            }
        }
    }

    if (!response.ok) {
        const rawBody = await response.text().catch(() => '');
        assertRequestScope(scope, token, headers);
        let parsedBody: any = rawBody;
        try {
            parsedBody = rawBody ? JSON.parse(rawBody) : null;
        } catch {
            // Keep raw text body when it is not valid JSON
        }
        const message = normalizeErrorMessage(parsedBody, response.status, response.statusText);

        if (response.status === 401 && message === 'SESSION_EXPIRED_24H') {
            // This is an absolute login expiry, not a temporary Fly outage.
            // Clear the locally cached refresh token before sending the user
            // to Login, otherwise a stale Supabase session can immediately
            // re-authenticate and bounce between the dashboard and Login.
            try {
                await Promise.race([
                    supabase.auth.signOut({ scope: 'local' }),
                    new Promise(resolve => setTimeout(resolve, 3000)),
                ]);
            } catch {
                // Redirect regardless; retry on the Login screen is safe.
            }
            redirectToLogin('session-expired');
            throw new Error('AUTH_REDIRECT');
        }

        if (endpoint === '/auth/logout') {
            // Sign-out is best-effort. A 401 here means the session is already
            // gone, which is the goal; redirecting would abort the Supabase
            // sign-out that follows in AuthContext.signOut().
            throw new Error(`Logout failed (HTTP ${response.status})`);
        }

        if (response.status === 401 && endpoint === '/auth/supabase-session') {
            // A bridge token can be invalidated before its local expiry. Do not
            // force a browser redirect in the middle of explicit recovery;
            // the caller may refresh the Supabase token once and try again.
            throw new Error('AUTH_BRIDGE_UNAUTHORIZED');
        }
        if (isAuthError(response.status, message)) {
            // Redirect to login and preserve the return URL
            redirectToLogin();
            // Throw a sentinel — callers can catch this but should not show it as a UI error
            throw new Error('AUTH_REDIRECT');
        }

        throw new Error(message);
    }

    return response.json();
}

/**
 * Downloads a binary (e.g. PDF) endpoint that requires auth and triggers a
 * browser download — via an authenticated `fetch` + blob, not `window.open`.
 *
 * `window.open(url)` navigates the backend's own domain directly as a fresh
 * top-level page load. Since the frontend and backend are on separate
 * domains, that request has no Authorization header (browsers don't let you
 * attach one to a plain navigation) and depends entirely on the session
 * cookie surviving a cross-site top-level navigation — which mobile Safari's
 * ITP and Chrome's third-party-cookie restrictions can silently drop. Every
 * other authenticated call in this app goes through `apiClient`'s
 * `fetch(..., credentials:'include')` + Bearer token, which works reliably;
 * this mirrors that so downloads authenticate the same way.
 */
export async function downloadAuthenticatedFile(endpoint: string, filename: string): Promise<void> {
    const token = await getAccessToken();
    const workspace = workspaceRequestHeader(token)['X-Carmazium-Workspace'];
    if (token && workspace) await ensureWorkspaceSupport(API_URL, token, workspace);

    const response = await fetch(`${API_URL}${endpoint}`, {
        credentials: 'include',
        headers: {
            ...workspaceRequestHeader(token),
            ...(token && { Authorization: `Bearer ${token}` }),
        },
    });

    if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
            redirectToLogin();
            throw new Error('AUTH_REDIRECT');
        }
        throw new Error(`Download failed (HTTP ${response.status})`);
    }

    const blob = await response.blob();
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
}
