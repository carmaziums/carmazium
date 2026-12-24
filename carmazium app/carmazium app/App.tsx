import { useNativeWorkspace } from './src/lib/useNativeWorkspace';
import { DeletionNotice } from './src/components/DeletionNotice';
import { createPendingServiceReturn } from './src/lib/pendingServiceReturn';
import React, { useEffect, useRef } from 'react';
import { reportFirstOpenOnce, sendOnlineHeartbeat } from './src/lib/appInsights';
import { AppUpdatePrompt } from './src/components/AppUpdatePrompt';
import { AppState } from 'react-native';
import { NativeGuidedTour } from './src/components/NativeGuidedTour';
import { Alert } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { NavigationContainer } from '@react-navigation/native';
import * as Linking from 'expo-linking';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { StripeProvider } from '@stripe/stripe-react-native';
import { completeNativeAuthCallback } from './src/lib/nativeOAuth';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { AuthRecoveryBoundary } from './src/components/AuthRecoveryBoundary';
import { RootNavigator } from './src/navigation/RootNavigator';
import { linking } from './src/navigation/linking';
import { OfflineBanner } from './src/components/OfflineBanner';
import { startNetworkMonitor } from './src/lib/network';
import { GlobalToastProvider } from './src/components/GlobalToastProvider';
import { DrawerProvider } from './src/context/DrawerContext';
import { GlobalDrawer } from './src/components/GlobalDrawer';
import { LocationPromptSheet } from './src/components/LocationPromptSheet';
import { ProfileCompletionPromptSheet } from './src/components/ProfileCompletionPromptSheet';
import { Colors, themeMode, themeStatusBarExpoStyle } from './src/constants/colors';
import { ChatProvider } from './src/context/ChatContext';
import { LocationProvider } from './src/context/LocationContext';
import { useAuthStore } from './src/store/authStore';
import { useWorkspaceStore } from './src/store/workspaceStore';
import { installWorkspaceAlertGuard } from './src/lib/workspaceAlertGuard';
import * as Notifications from 'expo-notifications';
import { addNotificationListeners, registerForPushNotifications } from './src/lib/pushNotifications';
import { navigationRef } from './src/lib/navigationRef';
import { markNotificationRead } from './src/lib/notificationsApi';
import { resolveMobileNotificationTarget } from './src/lib/notificationRouting';

import { SplashScreen as AppSplashScreen } from './src/screens/loading/SplashScreen';

import { GlobalAIChatBot } from './src/components/GlobalAIChatBot';

SplashScreen.preventAutoHideAsync();
installWorkspaceAlertGuard();

// navigationRef is now a module-level singleton from src/lib/navigationRef.ts
// so it can be imported by GlobalAIChatBot and other non-screen components safely.

export default function App() {
  const initializeAuth = useAuthStore((state) => state.initializeAuth);
  const authInitialized = useAuthStore((state) => state.authInitialized);
  const authRecovery = useAuthStore((state) => state.authRecovery);
  const logout = useAuthStore((state) => state.logout);
  const actorId = useAuthStore((state) => state.user?.id);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const workspace = useNativeWorkspace();
  const pendingServiceReturn = useRef(createPendingServiceReturn());

  // The private navigation tree is unmounted during recovery. Keep only a
  // canonical job identifier, bound to the same actor and selected workspace.
  useEffect(() => {
    const sub = Linking.addEventListener('url', ({ url }) => {
      const auth = useAuthStore.getState();
      // The presentation adapter hides identity during recovery. Capture only
      // the retained account-bound scope from the canonical store, never a URL identity.
      const scope = useWorkspaceStore.getState();
      if (auth.authRecovery && auth.user?.id && scope.userId === auth.user.id)
        pendingServiceReturn.current.capture(url, { actorId: auth.user.id, workspace: scope.selected?.id ?? null });
    });
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (authRecovery) return;
    if (!isAuthenticated || !actorId) { pendingServiceReturn.current.clear(); return; }
    if (workspace.userId !== actorId) return;
    const target = pendingServiceReturn.current.take({ actorId, workspace: workspace.selected });
    if (target) useAuthStore.getState().setPostLoginRedirect(target);
  }, [authRecovery, isAuthenticated, actorId, workspace.userId, workspace.selected]);
  const workspaceGeneration = useWorkspaceStore(state => state.generation);
  const subscribeToAuthChanges = useAuthStore.getState().subscribeToAuthChanges;

  // AppUpdatePrompt checks for optional updates: Google Play on Android,
  // compatible OTA on iOS. It waits for the user's choice before opening
  // the store or applying an iOS update.

  // ── Push Notification listeners ─────────────────────────────────
  useEffect(() => {
    const handleNotificationResponse = (
      response: Notifications.NotificationResponse | null,
    ) => {
      if (!response) return;
      const rawData = response.notification.request.content.data as
        | Record<string, any>
        | undefined;
      if (!rawData) return;

      let attempts = 0;

      const resolveAndNavigate = async () => {
        const auth = useAuthStore.getState();

        if (!navigationRef.isReady() || !auth.authInitialized) {
          attempts += 1;
          if (attempts <= 120) {
            setTimeout(() => { void resolveAndNavigate(); }, 100);
          }
          return;
        }

        if (!auth.isAuthenticated || auth.authRecovery) return;

        if (typeof rawData.notifId === 'string') {
          markNotificationRead(rawData.notifId).catch(() => {});
        }

        const target = await resolveMobileNotificationTarget(
          rawData,
          auth.role,
        ).catch(() => null);

        const resolved = target ?? { screen: 'Notifications' };

        (navigationRef.current as any)?.navigate('Main', {
          screen: resolved.screen,
          params: resolved.params,
        });
      };

      void resolveAndNavigate();
    };

    const cleanup = addNotificationListeners(
      (_notification) => {
        // Foreground presentation is handled by GlobalToastProvider. Taps still
        // enter through the shared response handler above.
      },
      handleNotificationResponse,
    );

    // Cold-start: Expo retains the response that launched the app.
    Notifications.getLastNotificationResponseAsync()
      .then(handleNotificationResponse)
      .catch(() => {});

    return cleanup;
  }, []);


  // Register this device for push once the user is authenticated.
  //
  // registerForPushNotifications() was fully implemented but never called from
  // anywhere in the app, so no device was ever registered and no user has ever
  // received a push. It has to run after auth because the token is stored on
  // the user's profile — before sign-in there is nobody to store it against.
  //
  // Keyed on the user id so switching accounts on one device re-registers the
  // token against the account that's now signed in, rather than leaving the
  // previous user's profile holding this device's token.
  const authedUserId = useAuthStore((s) => (s.isAuthenticated && !s.authRecovery ? s.user?.id : undefined));
  useEffect(() => {
    if (!authedUserId) return;
    // Fire-and-forget: it already swallows its own failures, and a failed
    // registration must never block the app from starting.
    registerForPushNotifications(authedUserId);
  }, [authedUserId]);

  // Load the nine referenced variants: Inter body/controls, Poppins headings
  // and JetBrains Mono for numeric/technical text. Keep FontFamily in sync.
  const [fontsLoaded, fontLoadError] = useFonts({
    'Poppins_600SemiBold': require('@expo-google-fonts/poppins/600SemiBold/Poppins_600SemiBold.ttf'),
    'Poppins_700Bold': require('@expo-google-fonts/poppins/700Bold/Poppins_700Bold.ttf'),
    'Poppins_800ExtraBold': require('@expo-google-fonts/poppins/800ExtraBold/Poppins_800ExtraBold.ttf'),
    'Inter_400Regular': require('@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf'),
    'Inter_500Medium': require('@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf'),
    'Inter_600SemiBold': require('@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf'),
    'Inter_700Bold': require('@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf'),
    'Inter_900Black': require('@expo-google-fonts/inter/900Black/Inter_900Black.ttf'),
    'Poppins_900Black': require('@expo-google-fonts/poppins/900Black/Poppins_900Black.ttf'),
    'JetBrainsMono_400Regular': require('@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf'),
    'JetBrainsMono_700Bold': require('@expo-google-fonts/jetbrains-mono/700Bold/JetBrainsMono_700Bold.ttf'),
    'JetBrainsMono_800ExtraBold': require('@expo-google-fonts/jetbrains-mono/800ExtraBold/JetBrainsMono_800ExtraBold.ttf'),
  });

  // A damaged/missing font asset must not leave users permanently stuck on
  // the splash screen. When font loading fails, React Native uses system-font
  // fallback while authentication can still initialise normally.
  const fontAssetsSettled = fontsLoaded || !!fontLoadError;
  useEffect(() => {
    if (fontAssetsSettled) {
      initializeAuth().finally(() => {
        void SplashScreen.hideAsync();
        // Counts this installation once (anonymous install id) for admin stats.
        void reportFirstOpenOnce();
      });
    }
  }, [fontAssetsSettled, initializeAuth]);

  // "Online now" for the admin dashboard: ping about once a minute while the
  // app is in the foreground; nothing is sent in the background.
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const beat = () => { const auth = useAuthStore.getState(); if (!auth.authRecovery) void sendOnlineHeartbeat(auth.isAuthenticated); };
    const start = () => { if (!timer) { beat(); timer = setInterval(beat, 60_000); } };
    const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
    if (AppState.currentState === 'active') start();
    const sub = AppState.addEventListener('change', (state) => (state === 'active' ? start() : stop()));
    return () => { stop(); sub.remove(); };
  }, []);

  // One app-wide Supabase auth subscription (AUTH-013). Mounted here rather
  // than inside a screen so it observes a remote sign-out or a failed token
  // refresh wherever the user happens to be.
  useEffect(() => subscribeToAuthChanges(), [subscribeToAuthChanges]);

  // Reachability monitor (CROSS-015). Started once, for the life of the app,
  // so apiClient's OFFLINE sentinel and the banner share one source of truth.
  useEffect(() => startNetworkMonitor(), []);

  useEffect(() => {
    // The shared handler validates the native callback/reset routes and owns
    // session completion once. OAuth sheets use the same code; duplicate
    // Linking events and unrelated URLs never install another session.
    let active = true;
    let recoveryTimer: ReturnType<typeof setTimeout> | undefined;
    const handleDeepLink = async (url: string | null) => {
      if (!url) return;
      try {
        const result = await completeNativeAuthCallback(url);
        if (result === 'recovery' && active) {
          recoveryTimer = setTimeout(() => {
            if (active) (navigationRef.current as any)?.navigate('Auth', { screen: 'ResetPassword' });
          }, 300);
        }
      } catch (error: any) {
        if (active) Alert.alert('Could not complete sign-in', error?.message ?? 'Please try again.');
      }
    };

    void Linking.getInitialURL().then(handleDeepLink).catch(() => {});
    const sub = Linking.addEventListener('url', ({ url }) => { void handleDeepLink(url); });
    return () => {
      active = false;
      if (recoveryTimer !== undefined) clearTimeout(recoveryTimer);
      sub.remove();
    };
  }, []);

  // Wait for the session check as well as the fonts. Gating on fonts alone
  // mounted RootNavigator while initializeAuth was still running, with
  // isAuthenticated still at its initial false — so a signed-in user saw the
  // Login screen flash before their session was restored (AUTH-035).
  if (!fontAssetsSettled || !authInitialized) {
    return <AppSplashScreen />;
  }

  return (
    <AuthRecoveryBoundary state={authRecovery} onRetry={() => { void initializeAuth(); }} onSignOut={() => { void logout(); }}>
    <GestureHandlerRootView style={{ flex: 1 }}>
    <StripeProvider
      publishableKey={process.env.EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? ''}
      urlScheme="carmazium"
    >
    <SafeAreaProvider>
      <NavigationContainer
        ref={navigationRef}
        // AUTH-020: the container had no `linking` prop at all, so React
        // Navigation never routed an inbound URL and every deep link fell to
        // the ad-hoc listener above, which only understood Supabase tokens.
        linking={linking}
        theme={{
          dark: themeMode === 'dark',
          colors: {
            primary: Colors.accent,
            background: Colors.bgPrimary,
            card: Colors.bgSecondary,
            text: Colors.textPrimary,
            border: Colors.glassBorder,
            notification: Colors.accent,
          },
          fonts: {
            regular: { fontFamily: 'System', fontWeight: 'normal' },
            medium: { fontFamily: 'System', fontWeight: '500' },
            bold: { fontFamily: 'System', fontWeight: 'bold' },
            heavy: { fontFamily: 'System', fontWeight: '900' },
          } as any,
        }}
      >
        <DrawerProvider key={`workspace:${workspaceGeneration}`}>
          <LocationProvider>
            <ChatProvider>
              <GlobalToastProvider>
                <RootNavigator />
                {/* "New version available" for the Android app from carmazium.com */}
                <AppUpdatePrompt />
                <NativeGuidedTour />
              </GlobalToastProvider>
            </ChatProvider>
          </LocationProvider>
          {/* GlobalDrawer sits inside DrawerProvider but renders as a Modal,
              so it overlays every screen automatically */}
          <GlobalDrawer />
          {/* Global AI Chat Bot floating over every screen */}
          <GlobalAIChatBot />
          {/* Asks accounts predating the mandatory location/postcode fields
              (backend 53c5acca) to supply them — those users never went
              through a step that collects them. Renders itself only when
              genuinely missing, and gates internally on being authenticated
              and past onboarding. */}
          <LocationPromptSheet />
          {/* Same nudge pattern for name/phone (DASH-003). Defers to the
              location prompt when both would fire, so two bottom sheets never
              stack. */}
          <ProfileCompletionPromptSheet />
          {/* Above everything and outside the navigator, so it covers every
              route including ones added later. Renders null when online. */}
          <OfflineBanner />
        </DrawerProvider>
        <StatusBar style={themeStatusBarExpoStyle} />
      </NavigationContainer>
      <DeletionNotice />
    </SafeAreaProvider>
    </StripeProvider>
    </GestureHandlerRootView>
    </AuthRecoveryBoundary>
  );
}
