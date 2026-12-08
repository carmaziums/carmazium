import { clearWorkspace, hydrateWorkspaceProfile, getWorkspaceSnapshot, selectPreviewWorkspace, selectWorkspace, suspendWorkspace, assertWorkspaceVersion } from '../lib/nativeWorkspace';
import { create } from 'zustand';
import { supabase, hybridStorageAdapter } from '../lib/supabase';
import { subscribeDeferredAuthChanges } from '../lib/authSubscription';

// See logout(): blocks automatic re-authentication while signing out.
let signingOutUntil = 0;
const isSigningOut = () => Date.now() < signingOutUntil;
let authGeneration = 0;
let passwordRecoveryActive = false;
const assertAuthAttempt = (generation: number, workspaceVersion: number) => {
  if (generation !== authGeneration || isSigningOut()) throw Error('AUTH_STATE_CHANGED');
  assertWorkspaceVersion(workspaceVersion);
};
const verifySessionActor = async (expectedId: string, current: () => void) => {
  const latest = await supabase.auth.getSession();
  current();
  if (latest.error) throw latest.error;
  if (!latest.data.session) throw Error('NO_SESSION');
  if (latest.data.session.user.id !== expectedId) throw Error('AUTH_STATE_CHANGED');
};
import { apiClient } from '../lib/apiClient';
import * as SecureStore from 'expo-secure-store';
import { setAuthRedirectHandler, resetAuthRedirectLatch } from '../lib/authEvents';
import { navigationRef } from '../lib/navigationRef';
import { detachSellWizardDraft } from '../lib/sellWizardStore';

/** Post-signup wizard only: name -> verify -> postcode -> preferences.
 *  Key deliberately unchanged so existing installs that already have it are not
 *  re-prompted (OQ-3). */
const ONBOARDING_KEY = 'czm_onboarding_complete';
/** Pre-auth marketing carousel only. Separate key because the carousel used to
 *  write ONBOARDING_KEY: a signed-out user tapping through three marketing
 *  slides thereby marked the post-signup wizard complete, so after signing up
 *  they were never asked for their name, postcode or preferences (AUTH-003).
 *  Absent on existing installs, which correctly means "not seen yet" — the
 *  worst case is one extra viewing of the carousel, never a skipped wizard. */
const INTRO_SEEN_KEY = 'czm_intro_seen';
export type AccountRole =
  | 'buyer'
  | 'seller'
  | 'dealer'
  | 'contractor'
  | 'finance_partner'
  | 'insurance_partner'
  | 'admin';

type PreviewRole = 'buyer' | 'seller' | 'dealer';
type SignupRole = 'BUYER' | 'DEALER';
type PostLoginTarget = { name: string; params?: object; actorId?: string; workspace?: string | null };

const mapAccountRole = (role?: string | null): AccountRole => {
  switch ((role ?? '').toUpperCase()) {
    case 'SELLER': return 'seller';
    case 'DEALER': return 'dealer';
    case 'CONTRACTOR': return 'contractor';
    case 'FINANCE_PARTNER': return 'finance_partner';
    case 'INSURANCE_PARTNER': return 'insurance_partner';
    case 'ADMIN': return 'admin';
    case 'BUYER':
    default:
      return 'buyer';
  }
};

const previewRoleForAccount = (role: AccountRole): PreviewRole => {
  if (role === 'dealer') return 'dealer';
  if (role === 'seller') return 'seller';
  return 'buyer';
};

const hasRequiredAccountDetails = (profile: {
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  location?: string | null;
  postcode?: string | null;
} | null | undefined): boolean =>
  Boolean(
    profile?.firstName?.trim() &&
    profile?.lastName?.trim() &&
    profile?.phone?.trim() &&
    profile?.location?.trim() &&
    profile?.postcode?.trim()
  );

interface User {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  phone?: string | null;
  profileImage?: string | null;
  location?: string | null;
  /** Mandatory on the backend since 53c5acca, but accounts created before that
   *  can still be missing it — LocationPromptSheet exists to collect it. */
  postcode?: string | null;
  isAddressVerified?: boolean;
  isEmailVerified?: boolean;
  isVerified?: boolean; // true if dealer KYC approved
  /**
   * True when this user is active staff on someone else's verified dealership.
   * Such a user has no dealerProfile of their own, so `isVerified` is false for
   * them — gating dealer features on `isVerified` alone would lock out every
   * employee of a verified dealer. Web accounts for this the same way
   * (dashboard/dealer/layout.tsx: `isVerifiedDealer = dealerProfile.isVerified
   * || isStaffMember`).
   */
  isDealerStaff?: boolean;
  /** Own dealer profile, including pending verification; independent of staff memberships. */
  hasDealerProfile?: boolean;
}

interface UserProfileResponse {
  success: boolean;
  data: {
    id: string;
    email: string;
    role: string;
    firstName?: string;
    lastName?: string;
    phone?: string;
    profileImage?: string;
    location?: string;
    postcode?: string;
    isAddressVerified?: boolean;
    isEmailVerified?: boolean;
    dealerProfile?: {
      id?: string;
      companyName?: string;
      isVerified?: boolean;
    };
    /** Active memberships only — the backend filters on isActive
     *  (users.service.ts getProfile). */
    dealerStaffMemberships?: unknown[];
  };
}

interface AuthState {
  isAuthenticated: boolean;
  hasCompletedOnboarding: boolean;
  pendingEmailVerification: boolean;
  user: User | null;
  isLoading: boolean;
  role: PreviewRole;
  /** False until initializeAuth has finished once. RootNavigator must not
   *  decide which stack to show before this is true, or a signed-in user
   *  sees the Login screen flash while the session is still being restored
   *  (AUTH-035). `isLoading` cannot serve this purpose: it starts false, so
   *  there is a window before initializeAuth runs where both it and
   *  isAuthenticated are false and the app looks signed out. */
  authInitialized: boolean;
  /** Saved credentials may still be valid, but private UI/actions must wait. */
  authRecovery: 'checking' | 'retry' | null;
  /** Where to send the user once they sign back in — captured at the moment
   *  the session died, so an expiry does not silently dump them at the root
   *  of the app having lost what they were looking at (AUTH-034). Web does
   *  this with `?redirect=`. */
  postLoginRedirect: PostLoginTarget | null;
  // The real, backend-sourced account role — unlike `role`, this is never
  // touched by setRole()'s "preview as buyer" toggle (DealerProfileScreen's
  // "VIEW MY PROFILE"). Screens that need to know whether the underlying
  // account actually is a dealer/seller (not just how it's currently being
  // previewed) must read this instead of `role`
  // (mobile-production-readiness-plan.md F38 — a dealer previewing as buyer
  // could no longer be told apart from a real buyer using `role` alone).
  accountRole: AccountRole;

  completeOnboarding: () => Promise<void>;
  /** Tear down the local session without asking the backend — the session is
   *  already gone, which is why we are here. Called from apiClient's 401
   *  path via authEvents (AUTH-014 / OQ-6). */
  forceLogout: () => Promise<void>;
  preparePasswordRecovery: () => void;
  /** Subscribe to Supabase auth changes for the life of the app (AUTH-013).
   *  Returns an unsubscribe function. */
  subscribeToAuthChanges: () => () => void;
  consumePostLoginRedirect: () => PostLoginTarget | null;
  /** Remember where a guest was when they tapped Sign In, so RootNavigator
   *  can return them there once they are signed in. */
  setPostLoginRedirect: (target: PostLoginTarget | null) => void;
  /** Marks the pre-auth carousel as seen. Deliberately NOT completeOnboarding —
   *  see INTRO_SEEN_KEY. */
  completeIntro: () => Promise<void>;
  hasSeenIntro: boolean;
  initializeAuth: (signupRole?: SignupRole) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  signup: (email: string, password: string, fullName: string, role?: SignupRole) => Promise<void>;
  logout: () => Promise<void>;
  setLoading: (loading: boolean) => void;
  setRole: (role: PreviewRole) => void;
  chooseWorkspace: (id: string) => void;
  updateUser: (updates: Partial<User>) => void;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  isAuthenticated: false,
  authInitialized: false,
  authRecovery: null,
  postLoginRedirect: null,
  hasCompletedOnboarding: false,
  // Starts false and is hydrated by initializeAuth. A fresh install has not
  // seen the carousel; an install that has will skip it after that first read.
  hasSeenIntro: false,
  pendingEmailVerification: false,
  user: null,
  isLoading: false,
  role: 'buyer' as PreviewRole,
  accountRole: 'buyer' as AccountRole,

  completeOnboarding: async () => {
    if (!hasRequiredAccountDetails(get().user)) {
      throw new Error('Complete your name, phone, location and postcode before continuing.');
    }
    await SecureStore.setItemAsync(ONBOARDING_KEY, '1').catch(() => {});
    set({ hasCompletedOnboarding: true });
  },

  completeIntro: async () => {
    await SecureStore.setItemAsync(INTRO_SEEN_KEY, '1').catch(() => {});
    set({ hasSeenIntro: true });
  },

  forceLogout: async () => {
    // Already signed out — nothing to tear down, and navigating would yank a
    // user who is legitimately sitting on the Login screen.
    if (!get().isAuthenticated && !get().authRecovery && !get().isLoading) return;
    const attempt = ++authGeneration;

    // Remember where they were before the stacks swap. getCurrentRoute() is
    // read now because RootNavigator is about to unmount the whole Main stack.
    let target: PostLoginTarget | null = null;
    try {
      if (navigationRef.isReady()) {
        const route = navigationRef.getCurrentRoute();
        // Auth screens are never a sensible destination to return to.
        if (route?.name && !['Login', 'Signup', 'Onboarding', 'ForgotPassword', 'ResetPassword'].includes(route.name)) {
          target = { name: route.name, params: route.params as object | undefined };
        }
      }
    } catch {
      // Navigation not ready — losing the destination is acceptable; failing
      // to sign the user out is not.
    }

    signingOutUntil = Date.now() + 15_000;
    clearWorkspace();

    set({
      isAuthenticated: false,
      authRecovery: null,
      authInitialized: true,
      pendingEmailVerification: false,
      user: null,
      role: 'buyer',
      accountRole: 'buyer',
      hasCompletedOnboarding: false,
      isLoading: false,
      postLoginRedirect: target,
    });

    // Deliberately no POST /auth/logout: the session this would authenticate
    // with is the one that just failed. Supabase signOut is still worth doing
    // so the dead refresh token is cleared from SecureStore rather than being
    // retried on next launch.
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch {
      // Offline or already invalid — the local reset above is what matters.
    }
    if (attempt === authGeneration)
      await detachSellWizardDraft().catch(error => console.warn('Seller draft detach failed:', error));
  },

  preparePasswordRecovery: () => {
    passwordRecoveryActive = true;
    ++authGeneration;
    clearWorkspace();
    set({ isAuthenticated: false, authRecovery: null, authInitialized: true, isLoading: false,
      pendingEmailVerification: false, user: null, role: 'buyer', accountRole: 'buyer',
      hasCompletedOnboarding: false, postLoginRedirect: null });
  },

  setPostLoginRedirect: (target) => set({ postLoginRedirect: target }),

  consumePostLoginRedirect: () => {
    const target = get().postLoginRedirect;
    if (target) set({ postLoginRedirect: null });
    if (target?.actorId && (target.actorId !== get().user?.id || target.workspace !== getWorkspaceSnapshot().selected)) return null;
    return target;
  },

  subscribeToAuthChanges: () => {
    // The only app-wide subscription (AUTH-013). Mobile previously had none:
    // the sole subscriber repo-wide was VerifyEmailScreen, scoped to SIGNED_IN
    // and alive only while that screen was mounted — so a remote sign-out or a
    // failed token refresh was never observed anywhere else.
    return subscribeDeferredAuthChanges(async (event, session) => {
      const state = get();

      if (event === 'SIGNED_OUT') {
        // Removing an unconfirmed session must retain the verification screen.
        if (state.pendingEmailVerification) return;
        // Fired by a remote sign-out, or by our own logout()/forceLogout().
        // Guarded so it is a no-op in the latter case rather than a second
        // teardown racing the first.
        if (state.isAuthenticated || state.authRecovery || state.isLoading) await get().forceLogout();
        return;
      }

      if (event === 'PASSWORD_RECOVERY') {
        get().preparePasswordRecovery();
        // Recovery tokens are restricted; bridging them to the backend 401s.
        // Web skips the bridge for exactly this reason (AuthContext.tsx:124-129).
        // Routing to the reset screen is already handled by App.tsx's deep-link
        // branch, so this only needs to not make things worse.
        return;
      }

      if (event === 'SIGNED_IN') {
        if (passwordRecoveryActive) return;
        if (isSigningOut()) return;
        resetAuthRedirectLatch();
        // VerifyEmailScreen runs its own SIGNED_IN handler so it can show a
        // spinner while the account is confirmed. Standing aside here avoids
        // two initializeAuth() calls racing over the same profile fetch.
        if (state.pendingEmailVerification) return;
        // Explicit login/startup already owns hydration while loading.
        if ((!state.isAuthenticated || state.authRecovery || (session?.user?.id && session.user.id !== state.user?.id)) && !state.isLoading) await get().initializeAuth();
        return;
      }

      if (event === 'TOKEN_REFRESHED') {
        if (passwordRecoveryActive) return;
        if (isSigningOut()) return;
        // The backend session outlives a token refresh, so there is nothing to
        // re-bridge in the normal case. The one case worth catching is a
        // refresh arriving while local state thinks it is signed out — a cold
        // restore that lost the race — where rehydrating is right.
        resetAuthRedirectLatch();
        if (session?.access_token && (!state.isAuthenticated || state.authRecovery) && !state.isLoading) await get().initializeAuth();
        return;
      }
    });

  },

  setLoading: (loading: boolean) => set({ isLoading: loading }),
  setRole: (role: PreviewRole) => { selectPreviewWorkspace(role); set({ role }); },
  chooseWorkspace: (id: string) => {
    const user = get().user;
    if (get().authRecovery) throw Error('Retry account verification before choosing an account.');
    if (!user || !get().isAuthenticated) throw Error('Sign in before choosing an account.');
    selectWorkspace(user.id, id);
    set({ role: id.startsWith('dealer:') ? 'dealer' : get().accountRole === 'seller' ? 'seller' : 'buyer' });
  },
  updateUser: (updates) => set((state) => ({ user: state.user ? { ...state.user, ...updates } : state.user })),

  initializeAuth: async (signupRole) => {
    if (isSigningOut()) return;
    passwordRecoveryActive = false;
    const attempt = ++authGeneration;
    suspendWorkspace();
    let workspaceVersion = getWorkspaceSnapshot().version;
    const current = () => assertAuthAttempt(attempt, workspaceVersion);
    set({ isLoading: true, authRecovery: 'checking' });
    try {
      const introSeen = await SecureStore.getItemAsync(INTRO_SEEN_KEY).catch(() => null);
      current();
      set({ hasSeenIntro: introSeen === '1' });
      const { data: { session }, error } = await supabase.auth.getSession();
      current();
      if (error) throw error;
      if (!session?.user || !session.access_token) {
        clearWorkspace();
        set({ isAuthenticated: false, authRecovery: null, pendingEmailVerification: false,
          user: null, role: 'buyer', accountRole: 'buyer', hasCompletedOnboarding: false });
        return;
      }
      // Never display the previous account while hydrating a different saved session.
      if (get().user?.id && get().user?.id !== session.user.id) {
        clearWorkspace();
        workspaceVersion = getWorkspaceSnapshot().version;
        set({ isAuthenticated: false, user: null, role: 'buyer', accountRole: 'buyer',
          hasCompletedOnboarding: false });
      }
      if (!session.user.email_confirmed_at) {
        const pendingUser = session.user;
        set({ pendingEmailVerification: true });
        await supabase.auth.signOut().catch(() => {});
        current();
        clearWorkspace();
        set({ isAuthenticated: false, authRecovery: null, pendingEmailVerification: true,
          hasCompletedOnboarding: false, user: { id: pendingUser.id, email: pendingUser.email ?? '',
            firstName: pendingUser.user_metadata?.first_name || null,
            lastName: pendingUser.user_metadata?.last_name || null } });
        return;
      }
      // Bearer authentication works independently of the cookie bridge. A
      // transient bridge failure may recover through the authenticated profile.
      try {
        await apiClient('/auth/supabase-session', {
          method: 'POST', body: JSON.stringify({ token: session.access_token }),
        });
      } catch (bridgeErr) {
        current();
        if (['AUTH_REDIRECT', 'NO_SESSION', 'WORKSPACE_CHANGED', 'AUTH_STATE_CHANGED'].includes((bridgeErr as Error)?.message)
          || [401, 403].includes((bridgeErr as {status?: number})?.status ?? 0)) throw bridgeErr;
      }
      current();
      let response = await apiClient<UserProfileResponse>('/users/me');
      current();
      if (!response.success || !response.data) throw Error('INVALID_API_RESPONSE');
      let profile = response.data;
      if (profile.id !== session.user.id) {
        await verifySessionActor(session.user.id, current);
        throw Error('AUTH_IDENTITY_MISMATCH');
      }
      if (signupRole === 'DEALER' && (profile.role === 'BUYER' || profile.role === 'SELLER')) {
        try {
          await apiClient('/users/elevate', { method: 'POST', expectedActorId: session.user.id, body: JSON.stringify({ newRole: 'DEALER' }) });
          current();
          response = await apiClient<UserProfileResponse>('/users/me');
          current();
          if (!response.success || !response.data) throw Error('INVALID_API_RESPONSE');
          profile = response.data;
        } catch (roleErr) {
          current();
          if (['AUTH_REDIRECT', 'NO_SESSION', 'WORKSPACE_CHANGED', 'AUTH_STATE_CHANGED'].includes((roleErr as Error)?.message)
            || [401].includes((roleErr as {status?: number})?.status ?? 0)) throw roleErr;
          console.warn('Could not apply Partner Account role from OAuth callback.');
        }
      }
      // A late old-account response must not hydrate after a new login/logout.
      const latest = await supabase.auth.getSession();
      current();
      if (latest.error) throw latest.error;
      if (!latest.data.session) throw Error('NO_SESSION');
      if (latest.data.session.user.id !== session.user.id) throw Error('AUTH_STATE_CHANGED');
      if (profile.id !== session.user.id) throw Error('AUTH_IDENTITY_MISMATCH');
      const accountRole = mapAccountRole(profile.role);
      hydrateWorkspaceProfile(profile);
      const selected = getWorkspaceSnapshot().selected;
      const mappedRole = selected?.startsWith('dealer:') ? 'dealer' : selected === 'personal'
        ? (accountRole === 'seller' ? 'seller' : 'buyer') : previewRoleForAccount(accountRole);
      resetAuthRedirectLatch();
      set({
        isAuthenticated: true, authRecovery: null, pendingEmailVerification: false,
        hasCompletedOnboarding: hasRequiredAccountDetails(profile), role: mappedRole, accountRole,
        user: {
          id: profile.id, email: profile.email, firstName: profile.firstName || null,
          lastName: profile.lastName || null, phone: profile.phone || null,
          profileImage: profile.profileImage || null, location: profile.location || null,
          postcode: profile.postcode || null, isAddressVerified: profile.isAddressVerified || false,
          isEmailVerified: profile.isEmailVerified || false, isVerified: profile.dealerProfile?.isVerified ?? false,
          isDealerStaff: (profile.dealerStaffMemberships?.length ?? 0) > 0,
          hasDealerProfile: !!profile.dealerProfile,
        },
      });
    } catch (err) {
      if (attempt !== authGeneration) return;
      const message = (err as Error)?.message;
      if (['AUTH_REDIRECT', 'NO_SESSION', 'AUTH_IDENTITY_MISMATCH'].includes(message)
        || [401, 403].includes((err as {status?: number})?.status ?? 0)) {
        await get().forceLogout();
        return;
      }
      // Network errors, timeouts and malformed responses are not proof that a
      // saved session expired. Keep it for retry, with all private work paused.
      suspendWorkspace();
      set({ authRecovery: 'retry' });
      console.warn('Account verification is paused; retry when the connection is available.');
    } finally {
      if (attempt === authGeneration) set({ isLoading: false, authInitialized: true });
    }
  },

  login: async (email, password) => {
    signingOutUntil = 0;
    passwordRecoveryActive = false;
    const attempt = ++authGeneration;
    clearWorkspace();
    const workspaceVersion = getWorkspaceSnapshot().version;
    const current = () => assertAuthAttempt(attempt, workspaceVersion);
    set({ isLoading: true, authRecovery: null, isAuthenticated: false, user: null, pendingEmailVerification: false,
      role: 'buyer', accountRole: 'buyer', hasCompletedOnboarding: false });
    let sessionEstablished = false;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      current();
      // Supabase rejects unverified logins when email confirmation is required
      if (error?.message?.toLowerCase().includes('email not confirmed')) {
        clearWorkspace();
        set({
          isAuthenticated: false,
          pendingEmailVerification: true,
          user: { id: '', email, firstName: null, lastName: null },
        });
        return;
      }

      if (error) throw error;

      // Frontend guard: block unverified users when Supabase allows optional confirmation
      const supabaseUser = data.user;
      if (supabaseUser && !supabaseUser.email_confirmed_at) {
        set({ pendingEmailVerification: true });
        await supabase.auth.signOut();
        current();
        clearWorkspace();
        set({
          isAuthenticated: false,
          pendingEmailVerification: true,
          user: {
            id: supabaseUser.id,
            email,
            firstName: supabaseUser.user_metadata?.first_name || null,
            lastName: supabaseUser.user_metadata?.last_name || null,
          },
        });
        return;
      }

      current();
      const session = data.session;
      if (!session) throw new Error('No session returned from Supabase');
      sessionEstablished = true;

      // Bridge session to NestJS backend
      await apiClient('/auth/supabase-session', {
        method: 'POST',
        body: JSON.stringify({ token: session.access_token }),
      });

      current();
      // Hydrate user profile from backend
      const response = await apiClient<UserProfileResponse>('/users/me');
      current();
      if (!response.success || !response.data) throw Error('INVALID_API_RESPONSE');
      if (response.success && response.data) {
        const profile = response.data;
        if (!supabaseUser) throw Error('NO_SESSION');
        await verifySessionActor(supabaseUser.id, current);
        if (profile.id !== supabaseUser.id) throw Error('WORKSPACE_CHANGED');
        const accountRole = mapAccountRole(profile.role);
        hydrateWorkspaceProfile(profile);
        const selected = getWorkspaceSnapshot().selected;
        const mappedRole = selected?.startsWith('dealer:') ? 'dealer' : selected === 'personal'
          ? (accountRole === 'seller' ? 'seller' : 'buyer') : previewRoleForAccount(accountRole);
        const hasCompletedOnboarding = hasRequiredAccountDetails(profile);

        // A fresh session — re-arm the 401 latch so a later expiry in this
        // same app run is acted on rather than swallowed.
        resetAuthRedirectLatch();
        set({
          isAuthenticated: true,
          hasCompletedOnboarding,
          role: mappedRole,
          accountRole,
          user: {
            id: profile.id,
            email: profile.email,
            firstName: profile.firstName || null,
            lastName: profile.lastName || null,
            phone: profile.phone || null,
            profileImage: profile.profileImage || null,
            location: profile.location || null,
              postcode: profile.postcode || null,
            isAddressVerified: profile.isAddressVerified || false,
            isEmailVerified: profile.isEmailVerified || false,
            isVerified: profile.dealerProfile?.isVerified ?? false,
            isDealerStaff: (profile.dealerStaffMemberships?.length ?? 0) > 0,
            hasDealerProfile: !!profile.dealerProfile,
          },
        });
      }
    } catch (err) {
      if (attempt !== authGeneration) throw Error('AUTH_STATE_CHANGED');
      if (err instanceof Error && err.message === 'WORKSPACE_CHANGED') throw err;
      if (sessionEstablished && !['AUTH_REDIRECT', 'NO_SESSION', 'WORKSPACE_CHANGED'].includes((err as Error)?.message)
        && ![401, 403].includes((err as {status?: number})?.status ?? 0)) {
        suspendWorkspace();
        set({ authRecovery: 'retry', authInitialized: true });
        return;
      }
      // Reset role on a failed login too — see comment in initializeAuth's
      // catch block: a stale 'dealer' preview-toggle value must never survive
      // an interrupted auth flow into the next login/signup attempt.
      clearWorkspace();
      set({ isAuthenticated: false, user: null, role: 'buyer', accountRole: 'buyer' });
      throw err;
    } finally {
      if (attempt === authGeneration) set({ isLoading: false });
    }
  },

  signup: async (email, password, fullName, selectedRole = 'BUYER') => {
    signingOutUntil = 0;
    passwordRecoveryActive = false;
    const attempt = ++authGeneration;
    clearWorkspace();
    const workspaceVersion = getWorkspaceSnapshot().version;
    const current = () => assertAuthAttempt(attempt, workspaceVersion);
    set({ isLoading: true, authRecovery: null, isAuthenticated: false, user: null, pendingEmailVerification: false,
      role: 'buyer', accountRole: 'buyer', hasCompletedOnboarding: false });
    let sessionEstablished = false;
    try {
      const parts = fullName.trim().split(/\s+/);
      const firstName = parts[0] || '';
      const lastName = parts.slice(1).join(' ') || '';
      // The role the user explicitly picked on the signup form — BUYER or
      // DEALER only (AUTH-005).
      //
      // Read the distinction carefully, because this used to be hardcoded to
      // 'BUYER' for a good reason. The original bug was reading `get().role`,
      // the local "preview as dealer" toggle, which silently wrote
      // `role: DEALER` into the database for people who never asked to be
      // dealers. An explicit choice made on this screen is the opposite of
      // that: it is the user's stated intent, it is one of exactly two values,
      // and it is never sourced from in-memory preview state. Do not
      // reintroduce `get().role` here.
      //
      // DEALER here sets the account role only. It does not confer
      // verification: `dealerProfile.isVerified` still comes from KYC, and
      // withDealerGate still blocks dealer screens until then. The backend
      // validates this against its own UserRole enum
      // (`users.service.ts:320`), so an unexpected value is dropped rather
      // than trusted.
      const role = selectedRole;

      // 1. Supabase Signup
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: 'carmazium://auth/callback',
          data: {
            first_name: firstName,
            last_name: lastName,
            role,
          },
        },
      });

      current();
      if (error) throw error;

      const user = data.user;
      if (!user) throw new Error('No user returned from Supabase signup');

      // 2. Sync to NestJS backend
      try {
        await apiClient('/users/sync', {
          method: 'POST',
          body: JSON.stringify({
            id: user.id,
            email,
            firstName,
            lastName,
            role,
          }),
        });
      } catch (syncErr) {
        console.error('Backend sync failed:', syncErr);
      }

      // 3. Bridge session (if active immediately)
      current();
      const session = data.session;
      if (session) {
        sessionEstablished = true;
        await apiClient('/auth/supabase-session', {
          method: 'POST',
          body: JSON.stringify({ token: session.access_token }),
        });

        current();
        // 4. Hydrate profile
        const response = await apiClient<UserProfileResponse>('/users/me');
        current();
        if (response.success && response.data) {
          const profile = response.data;
          await verifySessionActor(user.id, current);
          if (profile.id !== user.id) throw Error('WORKSPACE_CHANGED');
          const accountRole = mapAccountRole(profile.role);
          hydrateWorkspaceProfile(profile);
          const selected = getWorkspaceSnapshot().selected;
          const mappedRole = selected?.startsWith('dealer:') ? 'dealer' : selected === 'personal'
            ? (accountRole === 'seller' ? 'seller' : 'buyer') : previewRoleForAccount(accountRole);
          set({
            isAuthenticated: true,
            hasCompletedOnboarding: false,
            role: mappedRole,
            accountRole,
            user: {
              id: profile.id,
              email: profile.email,
              firstName: profile.firstName || null,
              lastName: profile.lastName || null,
              phone: profile.phone || null,
              profileImage: profile.profileImage || null,
              location: profile.location || null,
              postcode: profile.postcode || null,
              isAddressVerified: profile.isAddressVerified || false,
              isEmailVerified: profile.isEmailVerified || false,
              isVerified: profile.dealerProfile?.isVerified ?? false,
              isDealerStaff: (profile.dealerStaffMemberships?.length ?? 0) > 0,
              hasDealerProfile: !!profile.dealerProfile,
            },
          });
        }
      } else {
        // Email verification is required — Supabase won't return a session
        // until the user clicks the link. Do NOT set isAuthenticated: true
        // here; doing so causes ChatContext to fire API calls with no token,
        // producing 401 → AUTH_REDIRECT errors in the dev overlay.
        // Instead, route the user to the VerifyEmail screen and wait.
        clearWorkspace();
        set({
          isAuthenticated: false,
          pendingEmailVerification: true,
          hasCompletedOnboarding: false,
          // Reflect what they signed up as. Not load-bearing — nothing routes
          // on role while unauthenticated, and initializeAuth re-hydrates from
          // the backend once the email is verified — but leaving a DEALER
          // signup showing 'buyer' here is just a lie waiting to be read.
          role: selectedRole === 'DEALER' ? 'dealer' : 'buyer',
          accountRole: selectedRole === 'DEALER' ? 'dealer' : 'buyer',
          user: {
            id: user.id,
            email,
            firstName,
            lastName,
            location: null,
          },
        });
      }
    } catch (err) {
      if (attempt !== authGeneration) throw Error('AUTH_STATE_CHANGED');
      if (err instanceof Error && err.message === 'WORKSPACE_CHANGED') throw err;
      if (sessionEstablished && !['AUTH_REDIRECT', 'NO_SESSION', 'WORKSPACE_CHANGED'].includes((err as Error)?.message)
        && ![401, 403].includes((err as {status?: number})?.status ?? 0)) {
        suspendWorkspace();
        set({ authRecovery: 'retry', authInitialized: true });
        return;
      }
      // Reset role on failure too — an interrupted signup must never leave a
      // stale 'dealer' preview-toggle value sitting in memory to leak into
      // whatever auth flow the user lands on next.
      clearWorkspace();
      set({ isAuthenticated: false, user: null, role: 'buyer', accountRole: 'buyer' });
      throw err;
    } finally {
      if (attempt === authGeneration) set({ isLoading: false });
    }
  },

  logout: async () => {
    passwordRecoveryActive = false;
    const attempt = ++authGeneration;
    // Signed out in the UI immediately. Previously the state only flipped at
    // the end of network calls, and a SIGNED_IN / TOKEN_REFRESHED event
    // arriving meanwhile re-ran initializeAuth, so the user stayed signed in
    // until the app restarted (owner report). While `signingOutUntil` is in
    // the future, automatic re-authentication is ignored.
    signingOutUntil = Date.now() + 15_000;
    clearWorkspace();
    set({
      isAuthenticated: false,
      authRecovery: null,
      authInitialized: true,
      pendingEmailVerification: false,
      user: null,
      role: 'buyer',
      accountRole: 'buyer',
      hasCompletedOnboarding: false,
      isLoading: false,
      // A deliberate sign-out is not a session expiry: there is no
      // destination to come back to.
      postLoginRedirect: null,
    });
    await detachSellWizardDraft().catch(error => console.warn('Seller draft detach failed:', error));
    if (attempt !== authGeneration) return;
    const withTimeout = <T,>(p: Promise<T>, ms: number) =>
      Promise.race([p, new Promise<void>((resolve) => setTimeout(resolve, ms))]);
    // Destroy the backend session (the stale "sid" cookie would otherwise let
    // the next login on this device inherit it). The Supabase token is still
    // stored at this point, so the request is authenticated.
    try {
      await withTimeout(apiClient('/auth/logout', { method: 'POST', timeoutMs: 4000 }), 4500);
    } catch (e) {
      console.warn('Backend logout failed:', e);
    }
    if (attempt !== authGeneration) return;
    // 'local' clears this device's session even if the network revoke fails.
    try {
      await withTimeout(supabase.auth.signOut({ scope: 'local' }), 5000);
    } catch (e) {
      console.warn('Supabase local sign-out error:', e);
    }
    if (attempt !== authGeneration) return;
    // Belt and braces: remove the persisted session directly in case signOut
    // timed out behind a pending token refresh.
    try {
      const storageKey = (supabase.auth as unknown as { storageKey?: string }).storageKey;
      if (storageKey) await hybridStorageAdapter.removeItem(storageKey);
    } catch {
      // Nothing persisted — fine.
    }
  },
}));

// Wire apiClient's 401 path to the store. Done here, at module scope, so it
// is live before any screen can fire a request — and so apiClient never has
// to import this store (see lib/authEvents.ts on the require cycle).
setAuthRedirectHandler(() => {
  void useAuthStore.getState().forceLogout();
});
