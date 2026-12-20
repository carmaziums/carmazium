import React, { useEffect, useRef, useState } from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { NavigatorScreenParams } from '@react-navigation/native';
import { useAuthStore } from '../store/authStore';
import { useWorkspaceStore } from '../store/workspaceStore';
import { AuthNavigator, AuthStackParamList } from './AuthNavigator';
import { MainStackNavigator, MainStackParamList } from './MainStackNavigator';
import { PostSignupOnboardingScreen } from '../screens/auth/PostSignupOnboardingScreen';
import { VerifyEmailScreen } from '../screens/auth/VerifyEmailScreen';
import { Colors } from '../constants/colors';
import { navigationRef } from '../lib/navigationRef';
import { fetchPartnerAgreementStatus } from '../lib/partnerAgreementApi';
import { PartnerAgreementScreen } from '../screens/main/PartnerAgreementScreen';

export type RootStackParamList = {
  Auth: NavigatorScreenParams<AuthStackParamList> | undefined;
  VerifyEmail: undefined;
  PostSignupOnboarding: undefined;
  PartnerAgreement: undefined;
  Main: NavigatorScreenParams<MainStackParamList> | undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export const RootNavigator: React.FC = () => {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const accountRole = useAuthStore(s => s.accountRole);
  const actorId = useAuthStore(s => s.user?.id);
  const workspace = useWorkspaceStore(state => state.selected);
  const isPartner = (accountRole === 'dealer' && workspace?.kind === 'dealer' && workspace.isOwner === true)
    || (accountRole === 'contractor' && workspace?.kind === 'provider');
  const [agreementState, setAgreementState] = useState<'checking' | 'accepted' | 'required'>('checking');
  const hasCompletedOnboarding = useAuthStore((s) => s.hasCompletedOnboarding);
  const requiresAgreementCheck = isAuthenticated && hasCompletedOnboarding && isPartner;
  const pendingEmailVerification = useAuthStore((s) => s.pendingEmailVerification);
  const postLoginRedirect = useAuthStore((s) => s.postLoginRedirect);
  const consumePostLoginRedirect = useAuthStore((s) => s.consumePostLoginRedirect);
  const hasSeenIntro = useAuthStore((s) => s.hasSeenIntro);
  // Like carmazium.com, signed-out visitors browse the app as guests once the
  // intro has been seen. Account-only screens show <SignInRequired /> (see
  // MainStackNavigator's screenLayout) and Login/Signup open over the app.
  const guestBrowsing = !isAuthenticated && hasSeenIntro;

  // The pending-verification stack has no Auth route. Keep only the intended
  // screen until the signed-out navigator mounts, never an email or password.
  const verificationExit = useRef<'Login' | 'ForgotPassword' | 'Signup' | 'DealerSignup' | null>(null);
  useEffect(() => {
    if (pendingEmailVerification) return;
    const screen = verificationExit.current;
    verificationExit.current = null;
    if (!screen || isAuthenticated) return;
    if (navigationRef.isReady()) {
      if (screen === 'DealerSignup') {
        navigationRef.navigate('Auth', { screen: 'Signup', initial: false, params: { initialRole: 'DEALER' } });
      } else {
        navigationRef.navigate('Auth', { screen, initial: screen === 'Login' });
      }
    }
  }, [pendingEmailVerification, isAuthenticated]);

  // After an explicit sign-out (no saved destination), start again on Home
  // rather than leaving the visitor on an account screen's sign-in prompt.
  const wasAuthenticated = useRef(isAuthenticated);
  useEffect(() => {
    const signedOut = wasAuthenticated.current && !isAuthenticated;
    wasAuthenticated.current = isAuthenticated;
    if (!signedOut || postLoginRedirect || !hasSeenIntro) return;
    const id = setTimeout(() => {
      try {
        if (navigationRef.isReady()) {
          navigationRef.reset({ index: 0, routes: [{ name: 'Main' as never }] });
        }
      } catch {
        // Navigation not ready: the guest stack still mounts on its default route.
      }
    }, 0);
    return () => clearTimeout(id);
  }, [isAuthenticated, postLoginRedirect, hasSeenIntro]);

  // Restore the screen the user was on when their session expired, once the
  // Main stack actually exists to navigate within (AUTH-034). Web does this
  // with `?redirect=`; here the destination is captured in forceLogout() and
  // consumed exactly once.
  useEffect(() => {
    if (!requiresAgreementCheck || !actorId) {
      setAgreementState('checking');
      return;
    }
    let active = true;
    setAgreementState('checking');
    fetchPartnerAgreementStatus()
      .then(status => {if(active) setAgreementState(status.accepted ? 'accepted' : 'required')})
      .catch(() => {if(active) setAgreementState('required')});
    return () => {active = false};
  }, [requiresAgreementCheck, actorId]);

  const canRestore = isAuthenticated && hasCompletedOnboarding && (!isPartner || agreementState === 'accepted') && !!postLoginRedirect;
  useEffect(() => {
    if (!canRestore) return;
    // One frame after the stack swap: navigating in the same tick targets the
    // navigator that is being unmounted. The existing deep-link handler in
      // App.tsx defers for the same reason.
    const id = setTimeout(() => {
      const target = consumePostLoginRedirect();
      if (!target) return;
      try {
        if (navigationRef.isReady()) {
          (navigationRef.navigate as (name: string, params?: object) => void)('Main', { screen: target.name, params: target.params });
        }
      } catch {
        // A route that no longer exists must not strand the user on a blank
        // screen — they are signed in, and Main's default route is a fine
        // place to be.
      }
    }, 300);
    return () => clearTimeout(id);
  }, [canRestore, consumePostLoginRedirect]);

  return (
    <Stack.Navigator
      // Remount once when the intro finishes, so the guest app opens on Main
      // instead of keeping the intro's Auth route on top.
      key={!isAuthenticated && !hasSeenIntro && !pendingEmailVerification ? 'intro' : 'app'}
      screenOptions={{
        headerShown: false,
        animation: 'fade',
        contentStyle: { backgroundColor: Colors.bgPrimary },
      }}
    >
      {pendingEmailVerification ? (
        // Signed up but email not yet verified — no real Supabase session exists.
        // Show VerifyEmail screen; it subscribes to onAuthStateChange and calls
        // initializeAuth() automatically when the user clicks the link.
        <Stack.Screen name="VerifyEmail">
          {() => <VerifyEmailScreen onExit={screen => {
            verificationExit.current = screen === 'Signup' && accountRole === 'dealer' ? 'DealerSignup' : screen;
            void useAuthStore.getState().logout();
          }} />}
        </Stack.Screen>
      ) : guestBrowsing ? (
        <>
          <Stack.Screen name="Main" component={MainStackNavigator} />
          <Stack.Screen
            name="Auth"
            component={AuthNavigator}
            options={{ presentation: 'modal', animation: 'slide_from_bottom' }}
          />
        </>
      ) : !isAuthenticated ? (
        <Stack.Screen name="Auth" component={AuthNavigator} />
      ) : !hasCompletedOnboarding ? (
        <Stack.Screen name="PostSignupOnboarding" component={PostSignupOnboardingScreen} />
      ) : isPartner && agreementState !== 'accepted' ? (
        <Stack.Screen name="PartnerAgreement" options={{animation:'fade'}}>
          {() => <PartnerAgreementScreen onAccepted={() => setAgreementState('accepted')}/>}
        </Stack.Screen>
      ) : (
        <Stack.Screen name="Main" component={MainStackNavigator} />
      )}
    </Stack.Navigator>
  );
};
