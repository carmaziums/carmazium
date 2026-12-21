import React, { useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Platform,
  ScrollView,
  Keyboard,
  StatusBar,
  ActivityIndicator,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Linking from 'expo-linking';
import { Ionicons, GoogleIcon, AppleIcon } from '@/components/BrandIcon';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { AuthStackParamList } from '../../navigation/AuthNavigator';
import { useAuthStore } from '../../store/authStore';
import { signInWithNativeOAuth, type NativeOAuthProvider } from '../../lib/nativeOAuth';
import { PrimaryCTA } from '../../components/PrimaryCTA';
import { KeyboardStickyView } from '../../components/KeyboardStickyView';
import { ErrorBanner } from '../../components/ui/ErrorBanner';
import { Colors, themeStatusBarStyle } from '../../constants/colors';
import { FontFamily, FontSize } from '../../constants/typography';
import { Elevation, Radius } from '../../constants/spacing';

import { IconButton } from '../../components/IconButton';
type Props = NativeStackScreenProps<AuthStackParamList, 'Signup'>;

const rolePrompt = 'Select your account type...';
const signupRoles = [
  { value: 'BUYER' as const, label: 'Personal Account', hint: 'Buy and sell vehicles as an individual. Auction bidding is for verified motor traders only.', icon: 'person-outline' as const },
  { value: 'DEALER' as const, label: 'Dealer / Sole Trader / Partner Account', hint: 'For motor dealers, sole traders and automotive businesses. List stock immediately; bidding requires business/KYC verification and service tools require the relevant approval.', icon: 'business-outline' as const },
];

export const SignupScreen: React.FC<Props> = ({ navigation, route }) => {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const name = [firstName.trim(), lastName.trim()].join(' ');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [reviewedBusinessAgreement, setReviewedBusinessAgreement] = useState(false);
  const partnerAgreementSignupEnabled = process.env.EXPO_PUBLIC_PARTNER_AGREEMENT_SIGNING_ENABLED === 'true';
  // Public account choice matches web: Personal Account (BUYER) or Partner
  // Account (DEALER compatibility role). SELLER is not a separate signup type:
  // a Personal Account may both buy and sell. Additional Partner capabilities
  // are additive and are granted/verified after signup.
  //
  // Choosing Partner Account does not make a dealer verified. Dealer bidding
  // and other protected trade tools still require the normal KYC approval.
  const [role, setRole] = useState<'BUYER' | 'DEALER' | ''>(route?.params?.initialRole === 'DEALER' ? 'DEALER' : '');
  const [roleOpen, setRoleOpen] = useState(false);
  const selectedRole = signupRoles.find(option => option.value === role);
  const lastNameRef = useRef<TextInput>(null);

  const [focusedField, setFocusedField] = useState<string | null>(null);

  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);
  const confirmPasswordRef = useRef<TextInput>(null);

  const signup = useAuthStore(state => state.signup);
  const isLoading = useAuthStore(state => state.isLoading);
  const oauthPending = useRef(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [isAppleLoading, setIsAppleLoading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const busy = isGoogleLoading || isAppleLoading || isLoading;
  const passwordsMatch = confirmPassword.length > 0 && confirmPassword === password;
  const isFormValid = !!(role && firstName.trim() && lastName.trim() && email.trim() && password.length >= 8 && passwordsMatch && agreeTerms && (role !== 'DEALER' || !partnerAgreementSignupEnabled || reviewedBusinessAgreement));

  const handleOAuthSignIn = async (provider: NativeOAuthProvider) => {
    if (oauthPending.current || busy) return;
    if (!role) {
      setRoleOpen(true);
      setFormError(provider === 'google' ? 'Please select an account type before continuing with Google.' : 'Please select an account type before continuing with Apple.');
      return;
    }
    if (partnerAgreementSignupEnabled && role === 'DEALER' && !reviewedBusinessAgreement) {setFormError('Review the Business Partner Agreement before continuing.');return;}
    oauthPending.current = true;
    setFormError(null);
    const setProviderLoading = provider === 'google' ? setIsGoogleLoading : setIsAppleLoading;
    setProviderLoading(true);
    try {
      await signInWithNativeOAuth(provider, role);
    } catch (err: any) {
      setFormError(err.message || `Unable to start ${provider === 'google' ? 'Google' : 'Apple'} sign-in.`);
    } finally {
      oauthPending.current = false;
      setProviderLoading(false);
    }
  };

  const getPasswordStrength = (): { activeBars: number; label: string; color: string } => {
    const len = password.length;
    if (len === 0) return { activeBars: 0, label: '', color: Colors.errorLight };
    if (len <= 5) return { activeBars: 1, label: 'WEAK', color: Colors.errorLight };
    if (len <= 7) return { activeBars: 2, label: 'FAIR', color: Colors.warningLight };
    if (len <= 10) return { activeBars: 3, label: 'STRONG', color: Colors.successLight };
    return { activeBars: 4, label: 'VERY STRONG', color: Colors.successLight };
  };

  const passwordStrength = getPasswordStrength();

  const handleSignup = async () => {
    if (!role || !isFormValid || busy || oauthPending.current) return;
    setFormError(null);
    if (password !== confirmPassword) {
      setFormError('Passwords do not match. Please try again.');
      return;
    }
    try {
      await signup(email.trim(), password, name, role);
    } catch (err: any) {
      setFormError(err.message || 'An error occurred during account creation.');
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />

      {/* Background gradient with top glow */}
      <LinearGradient
        colors={[Colors.accentAlpha08, Colors.bgPrimary, Colors.bgPrimary]}
        locations={[0, 0.4, 1]}
        style={StyleSheet.absoluteFillObject}
      />

      <KeyboardStickyView behavior="padding" style={styles.flex}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* Back button with circle border */}
          <IconButton style={styles.backBtn} icon={<Ionicons name="chevron-back" size={20} color={Colors.white} />} onPress={() => navigation.goBack()} accessibilityLabel="Go back" />

          {/* Header section */}
          <View style={styles.headerSection}>
            <Text style={styles.titleText}>
              Create <Text style={styles.titleRed}>Account</Text>
            </Text>
            <Text style={styles.subtitleText}>
              Choose Personal Account, or Dealer / Sole Trader / Partner Account for motor trade and business use
            </Text>
          </View>

          {/* Form Fields */}
          <View style={styles.formContainer}>
            {formError ? (
              <View style={{ marginBottom: 16 }}>
                <ErrorBanner message={formError} />
              </View>
            ) : null}
            {/* First Name */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>FIRST NAME</Text>
              <View
                style={[
                  styles.inputWrapper,
                  focusedField === 'firstName' && styles.inputFocused,
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={20}
                  color={focusedField === 'firstName' ? Colors.accentText : Colors.textMuted}
                  style={styles.inputIcon}
                />
                <TextInput
                  autoComplete="given-name"
                  style={styles.input}
                  value={firstName}
                  onChangeText={setFirstName}
                  placeholder="John"
                  placeholderTextColor={Colors.inputPlaceholder}
                  autoCapitalize="words"
                  returnKeyType="next"
                  onFocus={() => setFocusedField('firstName')}
                  onBlur={() => setFocusedField(null)}
                  onSubmitEditing={() => lastNameRef.current?.focus()}
                />
              </View>
            </View>

            {/* Last Name */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>LAST NAME</Text>
              <View
                style={[
                  styles.inputWrapper,
                  focusedField === 'lastName' && styles.inputFocused,
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={20}
                  color={focusedField === 'lastName' ? Colors.accentText : Colors.textMuted}
                  style={styles.inputIcon}
                />
                <TextInput
                  ref={lastNameRef}
                  autoComplete="family-name"
                  style={styles.input}
                  value={lastName}
                  onChangeText={setLastName}
                  placeholder="Doe"
                  placeholderTextColor={Colors.inputPlaceholder}
                  autoCapitalize="words"
                  returnKeyType="next"
                  onFocus={() => setFocusedField('lastName')}
                  onBlur={() => setFocusedField(null)}
                  onSubmitEditing={() => emailRef.current?.focus()}
                />
              </View>
            </View>

            {/* Email Address */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>EMAIL ADDRESS</Text>
              <View
                style={[
                  styles.inputWrapper,
                  focusedField === 'email' && styles.inputFocused,
                ]}
              >
                <Ionicons
                  name="mail-outline"
                  size={20}
                  color={focusedField === 'email' ? Colors.accentText : Colors.textMuted}
                  style={styles.inputIcon}
                />
                <TextInput
                  ref={emailRef}
                  style={styles.input}
                  value={email}
                  onChangeText={setEmail}
                  placeholder="john@example.com"
                  placeholderTextColor={Colors.inputPlaceholder}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  returnKeyType="next"
                  onFocus={() => setFocusedField('email')}
                  onBlur={() => setFocusedField(null)}
                  onSubmitEditing={() => passwordRef.current?.focus()}
                />
              </View>
            </View>

            {/* Password */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>PASSWORD</Text>
              <View
                style={[
                  styles.inputWrapper,
                  focusedField === 'password' && styles.inputFocused,
                ]}
              >
                <Ionicons
                  name="lock-closed-outline"
                  size={20}
                  color={focusedField === 'password' ? Colors.accentText : Colors.textMuted}
                  style={styles.inputIcon}
                />
                <TextInput
                  ref={passwordRef}
                  style={styles.input}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Create a password"
                  placeholderTextColor={Colors.inputPlaceholder}
                  secureTextEntry={!showPassword}
                  returnKeyType="next"
                  onFocus={() => setFocusedField('password')}
                  onBlur={() => setFocusedField(null)}
                  onSubmitEditing={() => confirmPasswordRef.current?.focus()}
                />
                <IconButton style={styles.eyeBtn} icon={<Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={Colors.textMuted} />} onPress={() => setShowPassword(!showPassword)} accessibilityLabel={showPassword ? 'Hide password' : 'Show password'} />
              </View>
            </View>

            {/* Password Strength Indicator */}
            <View style={styles.strengthContainer}>
              <View style={styles.strengthBars}>
                {[1, 2, 3, 4].map((bar) => (
                  <View
                    key={bar}
                    style={[
                      styles.strengthBar,
                      bar <= passwordStrength.activeBars && {
                        backgroundColor: passwordStrength.color,
                      },
                    ]}
                  />
                ))}
              </View>
              {passwordStrength.label ? (
                <Text style={[styles.strengthText, { color: passwordStrength.color }]}>
                  {passwordStrength.label}
                </Text>
              ) : null}
            </View>

            {/* Confirm Password */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>CONFIRM PASSWORD</Text>
              <View
                style={[
                  styles.inputWrapper,
                  focusedField === 'confirmPassword' && styles.inputFocused,
                  confirmPassword.length > 0 && !passwordsMatch && styles.inputError,
                ]}
              >
                <Ionicons
                  name="lock-closed-outline"
                  size={20}
                  color={focusedField === 'confirmPassword' ? Colors.accentText : Colors.textMuted}
                  style={styles.inputIcon}
                />
                <TextInput
                  ref={confirmPasswordRef}
                  style={styles.input}
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  placeholder="••••••••"
                  placeholderTextColor={Colors.inputPlaceholder}
                  secureTextEntry={!showConfirmPassword}
                  returnKeyType="done"
                  onFocus={() => setFocusedField('confirmPassword')}
                  onBlur={() => setFocusedField(null)}
                  onSubmitEditing={handleSignup}
                />
                <IconButton style={styles.eyeBtn} icon={<Ionicons name={showConfirmPassword ? 'eye-off-outline' : 'eye-outline'} size={20} color={Colors.textMuted} />} onPress={() => setShowConfirmPassword(!showConfirmPassword)} accessibilityLabel={showConfirmPassword ? 'Hide password' : 'Show password'} />
              </View>
              {confirmPassword.length > 0 && !passwordsMatch && (
                <Text style={styles.fieldError}>Passwords do not match</Text>
              )}
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>ACCOUNT TYPE</Text>
              <TouchableOpacity
                style={styles.roleToggle}
                accessibilityRole="button"
                accessibilityLabel="Account Type"
                accessibilityValue={{ text: selectedRole?.label ?? rolePrompt }}
                accessibilityHint={selectedRole?.hint ?? 'Choose an account type before registering.'}
                accessibilityState={{ expanded: roleOpen, disabled: busy }}
                disabled={busy}
                onPress={() => {
                  Keyboard.dismiss();
                  setRoleOpen(open => !open);
                }}
              >
                <View style={styles.roleCopy}>
                  <Text style={styles.roleCardLabel}>{selectedRole?.label ?? rolePrompt}</Text>
                  {selectedRole && <Text style={styles.roleCardHint}>{selectedRole.hint}</Text>}
                </View>
                <Ionicons name={roleOpen ? 'chevron-up' : 'chevron-down'} size={20} color={Colors.textSecondary} />
              </TouchableOpacity>
              {roleOpen && <View style={styles.roleRow} accessibilityRole="radiogroup">
                {signupRoles.map(opt => {
                  const selected = role === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      style={[styles.roleCard, selected && styles.roleCardActive]}
                      onPress={() => {
                        if (role !== opt.value) setReviewedBusinessAgreement(false);
                        setRole(opt.value);
                        setFormError(null);
                        setRoleOpen(false);
                      }}
                      disabled={busy}
                      activeOpacity={0.8}
                      accessibilityRole="radio"
                      accessibilityState={{ selected, checked: selected, disabled: busy }}
                      accessibilityLabel={opt.label + '. ' + opt.hint}
                    >
                      <Ionicons name={selected ? 'checkmark' : opt.icon} size={18} color={Colors.textPrimary} />
                      <View style={styles.roleCopy}>
                        <Text style={[styles.roleCardLabel, selected && styles.roleCardLabelActive]}>{opt.label}</Text>
                        <Text style={styles.roleCardHint}>{opt.hint}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>}
              {role === 'DEALER' && (
                <Text style={styles.roleGuidance}>Create your account, confirm your email, then complete the business verification appropriate to your business type. Auction bidding needs KYC approval; delivery and inspection work need separate service approval. Sole traders do not need Companies House registration.</Text>
              )}
            </View>

            {/* Terms checkbox */}
            <TouchableOpacity
              accessibilityRole="checkbox"
              accessibilityState={{ checked: agreeTerms }}
              style={styles.checkboxContainer}
              activeOpacity={0.8}
              onPress={() => setAgreeTerms(!agreeTerms)}
            >
              <View style={[styles.checkbox, agreeTerms && styles.checkboxChecked]}>
                {agreeTerms && <Ionicons name="checkmark" size={12} color={Colors.onAccent} />}
              </View>
              <Text style={styles.checkboxLabel}>
                By creating or continuing with an account, you acknowledge the{' '}
                <Text style={styles.boldText} onPress={() => navigation.navigate('PrivacyPolicy')}>Privacy Policy</Text> and agree to the{' '}
                <Text style={styles.boldText} onPress={() => navigation.navigate('Terms')}>Terms &amp; Conditions</Text>.
              </Text>
            </TouchableOpacity>

            {role === 'DEALER' && partnerAgreementSignupEnabled ? <View>
              <Text style={styles.checkboxLabel}>All Partner Accounts must sign the full Master Business Partner Agreement after authenticated registration, before trading or adding paid services.</Text>
              <Text style={styles.boldText} onPress={() => void Linking.openURL('https://www.carmazium.com/business-partner-agreement')}>Read and download the complete agreement</Text>
              <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{checked:reviewedBusinessAgreement}}
                style={styles.checkboxContainer} onPress={() => setReviewedBusinessAgreement(!reviewedBusinessAgreement)}>
                <View style={[styles.checkbox, reviewedBusinessAgreement && styles.checkboxChecked]}>{reviewedBusinessAgreement && <Ionicons name="checkmark" size={12} color={Colors.onAccent}/>}</View>
                <Text style={styles.checkboxLabel}>I understand that a business owner must review and electronically sign this agreement with their legal name and authority before using Partner services.</Text>
              </TouchableOpacity>
            </View> : null}

            <Text style={styles.confirmationNotice}>Please verify an email/password signup within 30 days. Unused, unverified signups are then automatically removed; you can register again.</Text>

            {/* CTA Button */}
            <View style={styles.ctaWrapper}>
              <PrimaryCTA
                label="Create Account"
                onPress={handleSignup}
                isLoading={isLoading}
                disabled={!isFormValid || isGoogleLoading || isAppleLoading}
                hasChamfer={true}
                icon={<Ionicons name="arrow-forward" size={16} color={Colors.onAccent} />}
                iconPosition="right"
              />
            </View>

            {/* Divider */}
            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>OR CONTINUE WITH</Text>
              <View style={styles.dividerLine} />
            </View>

            {/* Google Sign-Up */}
            <TouchableOpacity
              style={[styles.googleBtn, isGoogleLoading && styles.googleBtnDisabled]}
              activeOpacity={0.8}
              onPress={() => handleOAuthSignIn('google')}
              disabled={busy}
            >
              {isGoogleLoading ? (
                <ActivityIndicator size="small" color={Colors.white} />
              ) : (
                <GoogleIcon size={18} />
              )}
              <Text style={styles.googleBtnText}>Google</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.googleBtn, isAppleLoading && styles.googleBtnDisabled]}
              activeOpacity={0.8}
              onPress={() => handleOAuthSignIn('apple')}
              disabled={busy}
            >
              {isAppleLoading ? (
                <ActivityIndicator size="small" color={Colors.white} />
              ) : (
                <AppleIcon size={18} color={Colors.white} />
              )}
              <Text style={styles.googleBtnText}>Apple</Text>
            </TouchableOpacity>

            <Text style={styles.confirmationNotice}>Motor dealers, sole traders and automotive service businesses use one Partner Account and add services from the Partner Dashboard.</Text>

            {/* Login Link */}
            <View style={styles.loginRow}>
              <Text style={styles.loginText}>Already have an account? </Text>
              <TouchableOpacity onPress={() => navigation.navigate('Login')}>
                <Text style={styles.loginLink}>Log In</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.bottomSpacer} />
        </ScrollView>
      </KeyboardStickyView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bgPrimary,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 24,
    paddingTop: Platform.OS === 'ios' ? 60 : 44,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha15,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 32,
    backgroundColor: Colors.whiteAlpha03,
  },
  headerSection: {
    marginBottom: 32,
  },
  stepIndicator: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.accentText,
    letterSpacing: 2,
    marginBottom: 12,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  titleText: {
    fontFamily: FontFamily.extraBold,
    fontSize: FontSize['4xl'],
    color: Colors.white,
    letterSpacing: -0.5,
  },
  titleRed: {
    fontFamily: FontFamily.extraBold,
    fontSize: FontSize['4xl'],
    color: Colors.accentText,
    letterSpacing: -0.5,
  },
  subtitleText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.base,
    lineHeight: 22,
    color: Colors.textSecondary,
  },
  formContainer: {
    width: '100%',
  },
  fieldGroup: {
    marginBottom: 20,
  },
  fieldLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    letterSpacing: 1.5,
    marginBottom: 8,
  },
  roleRow: { gap: 8, marginTop: 8 },
  roleToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    gap: 10,
    padding: 12,
    borderRadius: Radius.inline,
    borderColor: Colors.inputBorder,
    borderWidth: 1,
    backgroundColor: Colors.bgSecondary,
  },
  roleCopy: { flex: 1, gap: 4 },
  roleGuidance: { fontSize: 14, lineHeight: 20, color: Colors.textSecondary, marginTop: 12 },
  confirmationNotice: { fontSize: 14, lineHeight: 20, color: Colors.textSecondary, marginBottom: 20 },
  roleCard: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.inputBorder,
    backgroundColor: Colors.bgCard,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  roleCardActive: {
    borderColor: Colors.accent,
    backgroundColor: Colors.bgCard,
  },
  roleCardLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.textSecondary,
  },
  roleCardLabelActive: { color: Colors.white },
  roleCardHint: {
    fontFamily: FontFamily.regular,
    fontSize: 14,
    lineHeight: 20,
    color: Colors.textSecondary,
  },
  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.bgSecondary,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radius.inline,
    paddingHorizontal: 16,
    height: 54,
  },
  inputFocused: {
    borderColor: Colors.accent,
  },
  inputError: {
    borderColor: Colors.error,
  },
  fieldError: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.errorLight,
    marginTop: 6,
  },
  inputIcon: {
    marginRight: 12,
  },
  input: {
    flex: 1,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.base,
    color: Colors.white,
    height: '100%',
  },
  eyeBtn: {
    padding: 4,
  },
  // Password Strength
  strengthContainer: {
    marginBottom: 24,
  },
  strengthBars: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  strengthBar: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.borderSubtle,
  },
  strengthText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.successLight,
    letterSpacing: 1.5,
  },
  // Checkbox
  checkboxContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 28,
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.bgSecondary,
  },
  checkboxChecked: {
    backgroundColor: Colors.actionFill,
    borderColor: Colors.accent,
  },
  checkboxLabel: {
    flexShrink: 1,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size14,
    color: Colors.textSecondary,
  },
  boldText: {
    color: Colors.white,
    fontFamily: FontFamily.semiBold,
  },
  // CTA
  ctaWrapper: {
    marginBottom: 28,
  },
  // Divider
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 16,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: Colors.whiteAlpha08,
  },
  dividerText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    letterSpacing: 1,
  },
  // Google button
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha08,
    marginBottom: 24,
    minHeight: 52,
    backgroundColor: Colors.bgCard,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  googleBtnDisabled: {
    opacity: 0.6,
  },
  googleBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.white,
    letterSpacing: 1,
  },
  // Login link
  loginRow: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loginText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.base,
    color: Colors.textSecondary,
  },
  loginLink: {
    textDecorationLine: 'underline',
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
    color: Colors.accentText,
  },
  bottomSpacer: {
    height: 60,
  },
});
