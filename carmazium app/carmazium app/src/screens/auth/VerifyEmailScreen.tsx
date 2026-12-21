import React, { useEffect, useState } from 'react';
import {
  View,
  ScrollView,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@/components/BrandIcon';
import { supabase } from '../../lib/supabase';
import { subscribeDeferredAuthChanges } from '../../lib/authSubscription';
import { apiClient } from '../../lib/apiClient';
import { useAuthStore } from '../../store/authStore';
import { Colors } from '../../constants/colors';
import { FontFamily, FontSize } from '../../constants/typography';
import { Radius } from '../../constants/spacing';
import { Logo } from '../../components/Logo';

export const VerifyEmailScreen: React.FC<{ onExit: (screen: 'Login' | 'ForgotPassword' | 'Signup') => void }> = ({ onExit }) => {
  const insets = useSafeAreaInsets();
  const { user, initializeAuth } = useAuthStore();
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [resendError, setResendError] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkFailed, setCheckFailed] = useState(false);
  const [noSession, setNoSession] = useState(false);
  // Match EmailDeliveryService.claimVerification's ten-minute interval.
  const [cooldownSec, setCooldownSec] = useState(0);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setTimeout(() => setCooldownSec((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldownSec]);

  // Listen for Supabase SIGNED_IN event (fired when the user clicks the
  //    verification link and the deep-link hands control back to the app).
  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeDeferredAuthChanges(
      async (event) => {
        if (event === 'SIGNED_IN') {
          setCheckFailed(false);
          setNoSession(false);
          setChecking(true);
          try {
            await initializeAuth();
          } catch {
            if (active) setCheckFailed(true);
          } finally {
            if (active) setChecking(false);
          }
        }
      }
    );
    return () => { active = false; unsubscribe(); };
  }, [initializeAuth]);

  const handleResend = async () => {
    if (!user?.email || resending || cooldownSec > 0) return;
    setNoSession(false);
    setCheckFailed(false);
    setResending(true);
    setResendError(false);
    setResent(false);
    try {
      await apiClient('/auth/send-verification', {
        method: 'POST',
        body: JSON.stringify({
          email: user.email,
          redirectTo: 'carmazium://auth/callback',
        }),
      });
      setResent(true);
      setCooldownSec(600);
    } catch {
      setResendError(true);
    } finally {
      setResending(false);
    }
  };

  const handleCheckNow = async () => {
    setCheckFailed(false);
    setNoSession(false);
    setChecking(true);
    try {
      const { data: { session }, error } = await supabase.auth.getSession();
      if (error) throw error;
      if (!session) {
        setNoSession(true);
        return;
      }
      await initializeAuth();
    } catch {
      setCheckFailed(true);
    } finally {
      setChecking(false);
    }
  };

  return (
    <View style={[styles.page, { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={styles.nav}>
        <TouchableOpacity accessibilityRole="button" style={styles.navButton} onPress={() => onExit('Login')}>
          <Text style={styles.navText}>Back to sign in</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityHint="Return to registration to enter a corrected email address" style={styles.navButton} onPress={() => onExit('Signup')}>
          <Text style={styles.navText}>Change email</Text>
        </TouchableOpacity>
      </View>
      <ScrollView style={styles.page} contentContainerStyle={[styles.root, { paddingTop: 16, paddingBottom: insets.bottom + 24 }]}>
        <Logo style={styles.logo} />

        <View style={styles.iconWrap}>
          <Ionicons name="mail" size={56} color={Colors.accentText} />
        </View>

        <Text accessibilityRole="header" style={styles.title}>Verify your email or sign in</Text>
        <Text style={styles.email}>{user?.email}</Text>
        <Text style={styles.sub}>
          Already verified on this or another device? Tap Back to sign in and use your password. Signing up again will not send a new link.
        </Text>
        <TouchableOpacity accessibilityRole="button" style={styles.backBtn} onPress={() => onExit('ForgotPassword')}>
          <Text style={styles.backBtnText}>Forgot password?</Text>
        </TouchableOpacity>

        <Text style={styles.hint}>
          New account? Check your inbox and spam folder. Open the newest link. If the address above is wrong, tap Change email to start again.
        </Text>
        {resendError && <Text accessibilityRole="alert" style={styles.alert}>Could not request a new link. Please try again shortly or contact support.</Text>}
        {resent && <Text accessibilityLiveRegion="polite" style={styles.sub}>Request received. Only addresses that still need verification can receive a link. Repeat requests are limited.</Text>}
        {checkFailed && <Text accessibilityRole="alert" style={styles.alert}>Could not check your session. Please try again or sign in.</Text>}
        {checking && (
          <View style={styles.checkingRow}>
            <ActivityIndicator size="small" color={Colors.accentText} />
            <Text style={styles.checkingText}>Checking…</Text>
          </View>
        )}

        {noSession && !checking && (
          <View style={styles.notVerifiedRow}>
            <Ionicons name="alert-circle-outline" size={16} color={Colors.warningLight} />
            <Text style={styles.notVerifiedText}>
              No sign-in session was found on this device. If you already opened the link, sign in with your password.
            </Text>
          </View>
        )}

        <TouchableOpacity
          accessibilityRole="button"
          style={styles.secondaryBtn}
          onPress={handleCheckNow}
          disabled={checking}
          activeOpacity={0.8}
        >
          <Text style={styles.secondaryBtnText}>Check verification</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.secondaryBtn, (resending || cooldownSec > 0) && styles.secondaryBtnDisabled]}
          accessibilityRole="button"
          onPress={handleResend}
          disabled={resending || cooldownSec > 0}
          activeOpacity={0.8}
        >
          {resending ? (
            <ActivityIndicator size="small" color={Colors.textSecondary} />
          ) : (
            <Text style={styles.secondaryBtnText}>
              {cooldownSec > 0
                ? `Request again in ${Math.ceil(cooldownSec / 60)} min`
                : 'Request verification email'}
            </Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: Colors.bgPrimary },
  alert: { color: Colors.warningLight, textAlign: 'center', marginBottom: 12 },
  root: {
    flexGrow: 1,
    backgroundColor: Colors.bgPrimary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  logo: {
    marginBottom: 16,
  },
  iconWrap: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: Colors.accentAlpha12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  title: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize['2xl'],
    color: Colors.textPrimary,
    textAlign: 'center',
    marginBottom: 12,
  },
  sub: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.base,
    color: Colors.textSecondary,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 16,
  },
  email: {
    textAlign: 'center',
    marginBottom: 12,
    fontFamily: FontFamily.semiBold,
    color: Colors.textPrimary,
  },
  hint: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 16,
  },
  checkingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    gap: 8,
  },
  checkingText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
  },
  notVerifiedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: 'rgba(255,170,0,0.08)',
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: 'rgba(255,170,0,0.2)',
  },
  notVerifiedText: {
    flex: 1,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.warningLight,
    lineHeight: 18,
  },
  nav: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    gap: 8,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: Colors.glassBorder,
  },
  navButton: {
    flex: 1,
    minHeight: 48,
    padding: 6,
    justifyContent: 'center',
    borderRadius: Radius.inline,
    backgroundColor: Colors.accentAlpha12,
  },
  navText: {
    fontFamily: FontFamily.semiBold,
    fontSize: FontSize.sm,
    color: Colors.textPrimary,
    textAlign: 'center',
  },
  secondaryBtn: {
    width: '100%',
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    borderRadius: Radius.inline,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 10,
  },
  secondaryBtnDisabled: {
    backgroundColor: Colors.bgCard,
    borderStyle: 'dashed',
  },
  secondaryBtnText: {
    textAlign: 'center',
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
  },
  backBtn: {
    minHeight: 48,
    justifyContent: 'center',
    marginBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  backBtnText: {
    textDecorationLine: 'underline',
    textAlign: 'center',
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
  },
});
