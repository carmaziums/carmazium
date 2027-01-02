import * as WebBrowser from 'expo-web-browser';
import { supabase } from './supabase';
import { useAuthStore } from '../store/authStore';

export type NativeOAuthProvider = 'google' | 'apple';
type SignupRole = 'BUYER' | 'DEALER';
type SignInResult = 'signed-in' | 'verification-required';
type NativeOAuthResult = SignInResult | 'cancelled' | 'busy';
type AuthCallbackResult = SignInResult | 'recovery' | 'ignored';

const CALLBACK_URL = 'carmazium://auth/callback';
const RECOVERY_URL = 'carmazium://reset-password';
const CALLBACK_DEDUPLICATION_MS = 60_000;
let activeSession = false;
// Android can deliver the same callback to Linking as well as the auth-session
// promise. Keep a small, short-lived in-memory record; never log or persist URLs
// because their fragments contain credentials.
const handledCallbacks = new Map<string, ReturnType<typeof setTimeout>>();

function callbackParameters(url: string) {
  const [beforeHash, hash = ''] = url.split('#', 2);
  return {
    query: new URLSearchParams(beforeHash.includes('?') ? beforeHash.split('?')[1] : ''),
    hash: new URLSearchParams(hash),
  };
}

function callbackRoute(url: string): string {
  return url.split(/[?#]/, 1)[0];
}

function isNativeAuthCallback(url: string): boolean {
  const route = callbackRoute(url);
  return route === CALLBACK_URL || route === RECOVERY_URL;
}

/** One session owns authentication at a time. App.tsx handles email/recovery
 * and cold-start links when no browser auth sheet is active. */
export function shouldDeferNativeOAuthCallback(url: string): boolean {
  return handledCallbacks.has(url) || (activeSession && isNativeAuthCallback(url));
}

function rememberCallback(url: string) {
  const previous = handledCallbacks.get(url);
  if (previous) clearTimeout(previous);
  if (!previous && handledCallbacks.size >= 4) {
    const oldest = handledCallbacks.keys().next().value;
    if (oldest !== undefined) {
      clearTimeout(handledCallbacks.get(oldest));
      handledCallbacks.delete(oldest);
    }
  }
  handledCallbacks.set(url, setTimeout(() => handledCallbacks.delete(url), CALLBACK_DEDUPLICATION_MS));
}

interface AuthCallback {
  accessToken: string | null;
  refreshToken: string | null;
  code: string | null;
  recovery: boolean;
  providerRefresh: string | null;
  provider?: NativeOAuthProvider;
}

function parseCallback(url: string, requireOAuth: boolean): AuthCallback {
  if (!isNativeAuthCallback(url)) {
    throw new Error('The sign-in service returned an unexpected address. Please try again.');
  }
  const { query, hash } = callbackParameters(url);
  const errorCode = query.get('error') || hash.get('error') || query.get('error_code') || hash.get('error_code');
  if (errorCode) {
    // URLSearchParams decodes once; decoding again can throw on an ordinary
    // percent sign in a provider's error description.
    throw new Error(query.get('error_description') || hash.get('error_description') || 'Sign-in was not completed. Please try again.');
  }
  const type = query.get('type') || hash.get('type');
  const recovery = type === 'recovery' || callbackRoute(url) === RECOVERY_URL;
  if (requireOAuth && (type || recovery)) {
    throw new Error('This link is for an email action. Please finish signing in again.');
  }

  const accessToken = hash.get('access_token');
  const refreshToken = hash.get('refresh_token');
  const code = query.get('code');
  if ((accessToken || refreshToken) && (!accessToken || !refreshToken)) {
    throw new Error('The sign-in response was incomplete. Please try again.');
  }
  if (code && (accessToken || refreshToken)) {
    throw new Error('The sign-in response was invalid. Please try again.');
  }
  if (!code && (!accessToken || !refreshToken)) {
    throw new Error('The sign-in response was incomplete. Please try again.');
  }
  return { accessToken, refreshToken, code, recovery, providerRefresh: requireOAuth ? hash.get('provider_refresh_token') : null };
}

async function withAuthOwnership<T>(work: () => Promise<T>): Promise<T> {
  try {
    await useAuthStore.getState().beginOAuthSignIn();
    return await work();
  } finally {
    useAuthStore.getState().endOAuthSignIn();
  }
}

async function finishCallback(callback: AuthCallback, signupRole?: SignupRole): Promise<Exclude<AuthCallbackResult, 'ignored'>> {
  let installedAccountId: string | null = null;
  try {
    // Keep the project's implicit flow and also support a PKCE code. Both
    // paths check the returned error; an unrelated saved session is never
    // evidence that an invalid/expired callback succeeded.
    const result = callback.code
      ? await supabase.auth.exchangeCodeForSession(callback.code)
      : await supabase.auth.setSession({
        access_token: callback.accessToken!, refresh_token: callback.refreshToken!,
      });
    if (result.error) throw result.error;
    if (!result.data.session) throw new Error('Sign-in did not create a session. Please try again.');
    installedAccountId = result.data.session.user.id;

    // Recovery sessions belong to ResetPassword, not the dashboard bridge.
    if (callback.recovery) return 'recovery';
    await useAuthStore.getState().initializeAuth(signupRole);
    const state = useAuthStore.getState();
    if (state.user?.id && state.user.id !== installedAccountId) {
      throw new Error('Another account replaced this sign-in. Continue with the current account.');
    }
    if (!state.isAuthenticated && !state.pendingEmailVerification) {
      throw new Error('You signed in, but your account could not be loaded. Please try again.');
    }
    if (callback.provider === 'apple' && state.isAuthenticated && process.env.EXPO_PUBLIC_APPLE_GRANTS === 'true') {
      const grant = callback.providerRefresh || result.data.session.provider_refresh_token;
      if (grant) {
        const base = (process.env.EXPO_PUBLIC_API_URL || 'https://carmazium-hjoh9w.fly.dev').replace(/\/$/, '');
        if (base.startsWith('https://')) {
          for (let attempt = 0; attempt < 2; attempt++) {
            if (useAuthStore.getState().user?.id !== installedAccountId) break;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 4500);
            try {
              const response = await fetch(base + '/auth/apple-grant', {
                method: 'POST', credentials: 'omit', redirect: 'error', signal: controller.signal,
                headers: { Authorization: 'Bearer ' + result.data.session.access_token, 'Content-Type': 'application/json' },
                body: JSON.stringify({ refreshToken: grant }),
              });
              if (response.ok) break;
              if (response.status < 500 || attempt) {
                console.warn('Apple authorisation storage deferred.');
                break;
              }
            } catch {
              if (attempt) console.warn('Apple authorisation storage unavailable.');
            } finally { clearTimeout(timer); }
          }
        }
      } else console.warn('Apple did not supply a provider refresh token.');
    }
    return state.isAuthenticated ? 'signed-in' : 'verification-required';
  } catch (error) {
    // A failed profile/Partner setup must not leave a session that later logs
    // in silently under TOKEN_REFRESHED or after restarting the app.
    if (installedAccountId) {
      const state = useAuthStore.getState();
      if (!state.isAuthenticated || state.user?.id === installedAccountId) {
        const { data } = await supabase.auth.getSession();
        if (data.session?.user.id === installedAccountId) await useAuthStore.getState().logout();
      }
    }
    throw error;
  }
}

/** Strict fallback for App.tsx. Only the two redirects configured by native
 * signup/recovery are accepted. A URL cannot supply an account-role change;
 * the in-app signup flow passes its own locally captured choice instead. */
export async function completeNativeAuthCallback(url: string): Promise<AuthCallbackResult> {
  if (!isNativeAuthCallback(url) || shouldDeferNativeOAuthCallback(url)) return 'ignored';
  rememberCallback(url);
  const callback = parseCallback(url, false);
  return withAuthOwnership(() => finishCallback(callback));
}

/** Shared by login and registration. ASWebAuthenticationSession keeps iOS
 * authentication in a system-controlled sheet; Android uses a Custom Tab. */
export async function signInWithNativeOAuth(
  provider: NativeOAuthProvider,
  signupRole?: SignupRole,
): Promise<NativeOAuthResult> {
  // React state alone cannot stop two taps in the same render tick.
  if (activeSession) return 'busy';
  activeSession = true;
  const redirectTo = signupRole
    ? `${CALLBACK_URL}?role=${encodeURIComponent(signupRole)}`
    : CALLBACK_URL;

  try {
    return await withAuthOwnership(async () => {
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: { redirectTo, skipBrowserRedirect: true },
      });
      if (error) throw error;
      if (!data.url || !/^https:\/\//i.test(data.url)) {
        throw new Error('The sign-in service is unavailable. Please try again.');
      }

      const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
      if (result.type === 'cancel' || result.type === 'dismiss') return 'cancelled';
      if (result.type !== 'success') throw new Error('Sign-in did not finish. Please try again.');

      rememberCallback(result.url);
      // The provider and signup role come from this in-app attempt only.
      const callback = { ...parseCallback(result.url, true), provider };
      const completion = await finishCallback(callback, signupRole);
      // parseCallback(requireOAuth) excludes recovery links for this path.
      if (completion === 'recovery') throw new Error('Please finish signing in again.');
      return completion;
    });
  } finally {
    activeSession = false;
  }
}
