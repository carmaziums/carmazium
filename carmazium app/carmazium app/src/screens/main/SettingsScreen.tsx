import { finishConfirmedDeletion } from '../../components/DeletionNotice';
import { createNativeWorkspaceScope, bindNativeWorkspaceOperations, bindNativeWorkspaceAlert } from '../../lib/nativeWorkspaceScope';
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  StatusBar, Alert, TextInput, ActivityIndicator, Switch, AppState, useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@/components/BrandIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuthStore } from '../../store/authStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { WorkspaceSelector } from '../../components/WorkspaceSelector';
import { useGuidedTourStore } from '../../store/guidedTourStore';
import {FontFamily, FontSize } from '../../constants/typography';
import { Radius } from '../../constants/spacing';
import { apiClient } from '../../lib/apiClient';
import { convertAndCompress, uploadToStorage } from '../../lib/storageHelper';
import { startAddressVerification, confirmAddressVerification } from '../../lib/addressVerificationApi';
import { MainStackParamList } from '../../navigation/MainStackNavigator';
import { Colors, themeMode, themeStatusBarStyle } from '../../constants/colors';
import { getThemePreference, promptThemeChange, type ThemePreference } from '../../lib/themePreference';

import { IconButton } from '../../components/IconButton';
import { BottomSheet } from '../../components/BottomSheet';
import { ErrorBanner } from '../../components/ui/ErrorBanner';
import { PresentedProfileImage, ProfileImageAdjustment } from '../../components/ProfileImagePresentation';
import { WebsiteTopBar } from '../../components/WebsiteTopBar';
import { AndroidUpdateSettings } from '../../components/AndroidUpdateSettings';
import { useSingleColumnSettings } from '../../lib/nativeLayoutParity';
import { getOrCreateSupportRoom } from '../../lib/chatApi';
type NavProp = NativeStackNavigationProp<MainStackParamList>;
const BUSINESS_DAYS = ['monday','tuesday','wednesday','thursday','friday','saturday','sunday'] as const;
const THEME_OPTIONS: { id: ThemePreference; label: string; icon: string }[] = [
  { id: 'light', label: 'Light', icon: 'sunny-outline' },
  { id: 'dark', label: 'Dark', icon: 'moon-outline' },
  { id: 'system', label: 'System', icon: 'phone-portrait-outline' },
];
// Fixed for the life of the bundle: a change reloads the app.
const themePreference = getThemePreference();

type SettingsCategory = 'personal' | 'business' | 'verification' | 'notifications' | 'payouts' | 'appearance' | 'security' | 'reviews' | 'account';
const isSettingsCategory = (value: unknown): value is SettingsCategory =>
  typeof value === 'string' &&
  ['personal', 'business', 'verification', 'notifications', 'payouts', 'appearance', 'security', 'reviews', 'account'].includes(value);

// ─────────────────────────── helpers ──────────────────────────────

type PublicProfileSummary = {
  badges: { key: string; label: string; verified: boolean }[];
  rating: { average: number; count: number };
};

type ReviewItem = {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  reviewer?: { displayName?: string };
  target?: { displayName?: string };
};

const SectionHeader: React.FC<{ icon: string; label: string }> = ({ icon, label }) => (
  <View style={styles.sectionHeader}>
    <View style={styles.sectionIconWrap}>
      <Ionicons name={icon as any} size={14} color={Colors.accent} />
    </View>
    <Text style={styles.sectionLabel}>{label}</Text>
  </View>
);

const FieldLabel: React.FC<{ label: string }> = ({ label }) => (
  <Text style={styles.fieldLabel}>{label}</Text>
);

// ══════════════════════════ COMPONENT ════════════════════════════

const SETTINGSSCREEN_WORKSPACE_OPERATIONS = { apiClient, convertAndCompress, uploadToStorage, startAddressVerification, confirmAddressVerification, getOrCreateSupportRoom };
const SETTINGSSCREEN_NATIVE_ALERT = Alert;

export const SettingsScreen: React.FC = () => {
  const workspaceScope = useRef(createNativeWorkspaceScope()).current;
  const Alert = useMemo(() => bindNativeWorkspaceAlert(workspaceScope, SETTINGSSCREEN_NATIVE_ALERT), [workspaceScope]);
  const { apiClient, convertAndCompress, uploadToStorage, startAddressVerification, confirmAddressVerification, getOrCreateSupportRoom } = useMemo(() =>
    bindNativeWorkspaceOperations(workspaceScope, SETTINGSSCREEN_WORKSPACE_OPERATIONS), [workspaceScope]);
  const insets = useSafeAreaInsets();
  const { width: viewportWidth, fontScale } = useWindowDimensions();
  const singleColumnSettings = useSingleColumnSettings(viewportWidth, fontScale);
  // Optional shortcuts have more text than the website's category buttons.
  // On normal phones, use full-width rows so Notifications never splits mid-word.
  const stackAccountTools = singleColumnSettings || viewportWidth < 420;
  const navigation = useNavigation<NavProp>();
  const route = useRoute<RouteProp<MainStackParamList, 'Settings'>>();
  const { user, accountRole, updateUser, initializeAuth, logout } = useAuthStore();
  const isDealerAccount = accountRole === 'dealer';
  const isDealerStaff = !!user?.isDealerStaff;
  const workspace = useWorkspaceStore(state => state.selected);
  const employeeWorkspace = workspace?.kind === 'dealer' && workspace.isOwner === false;
  // A team member may edit their OWN personal settings, but is not the dealer owner.
  // Do not display ownership-sensitive business forms or KYC entry points to staff.
  const canManageBusiness = isDealerAccount && !employeeWorkspace;
  const setPreviewRole = useAuthStore((st) => st.setRole);
  const [roleSwitching, setRoleSwitching] = useState(false);
  const [publicSummary, setPublicSummary] = useState<PublicProfileSummary | null>(null);
  // The website shows reputation and verified service badges above the settings tabs.
  // Retrieve those from the same public profile endpoint instead of guessing from role.
  useEffect(() => {
    if (!user?.id) { setPublicSummary(null); return; }
    let active = true;
    setPublicSummary(null);
    void apiClient<{ success: boolean; data: PublicProfileSummary }>(`/profiles/${user.id}`)
      .then((response) => { if (active && response?.data) setPublicSummary(response.data); })
      .catch(() => { /* A failed reputation request must not fabricate verification badges. */ });
    return () => { active = false; };
  }, [user?.id]);

  // Same as the website's Account Type section (profile/page.tsx
  // handleRoleElevation): POST /users/elevate. Verification/KYC records are
  // kept by the backend, so switching back to Partner never repeats KYC.
  const switchAccountType = (newRole: 'BUYER' | 'DEALER') => {
    const toPersonal = newRole === 'BUYER';
    Alert.alert(
      toPersonal ? 'Switch to Personal Account?' : 'Create Partner Account?',
      toPersonal
        ? 'Your dealer tools will be hidden until you switch back. Your business details and verification are kept.'
        : 'One business login with Dealer, Delivery, Inspection and Warranty add-ons. Finance providers must contact the team directly. Dealer features unlock after business verification.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: toPersonal ? 'Switch' : 'Create',
          onPress: async () => {
            setRoleSwitching(true);
            try {
              await apiClient('/users/elevate', { method: 'POST', body: JSON.stringify({ newRole }) });
              await initializeAuth();
              setPreviewRole(toPersonal ? 'buyer' : 'dealer');
              if (toPersonal) {
                Alert.alert('Account updated', 'Your account is now set up as a Personal Account.');
              } else {
                navigation.navigate('PartnerDashboard');
              }
            } catch (err: any) {
              Alert.alert('Could not change your account type', err?.message || 'Please try again.');
            } finally {
              setRoleSwitching(false);
            }
          },
        },
      ],
    );
  };
  const requestedSection = route.params?.section;
  const resolveCategory = (section: unknown): SettingsCategory =>
    isSettingsCategory(section) && (section !== 'business' || canManageBusiness)
      && (section !== 'payouts' || !employeeWorkspace)
      ? section : 'personal';
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>(() =>
    resolveCategory(requestedSection)
  );
  const [supportLoading, setSupportLoading] = useState(false);
  const [ratingSummary, setRatingSummary] = useState<{ average: number; count: number } | null>(null);
  const [ratingReceived, setRatingReceived] = useState<ReviewItem[]>([]);
  const [ratingGiven, setRatingGiven] = useState<ReviewItem[]>([]);
  const [ratingLoading, setRatingLoading] = useState(false);
  const [ratingError, setRatingError] = useState<string | null>(null);
  useEffect(() => {
    // A deep link is external input: unknown and dealer-only categories must
    // never land other roles on an empty settings page.
    if (requestedSection) setActiveCategory(resolveCategory(requestedSection));
  }, [requestedSection, canManageBusiness, employeeWorkspace]);
  useEffect(() => {
    if (!canManageBusiness && activeCategory === 'business') setActiveCategory('personal');
  }, [canManageBusiness, activeCategory]);
  const scrollRef = React.useRef<ScrollView>(null);
  // Match the website's /profile Account Settings nine-section hierarchy,
  // while keeping native-specific account verification functionality.
  const categories: { id: SettingsCategory; label: string; icon: string }[] = [
    { id: 'personal', label: 'Personal details', icon: 'person-outline' },
    ...(canManageBusiness ? [{ id: 'business' as const, label: 'Business profile', icon: 'business-outline' }] : []),
    { id: 'verification', label: 'Verification', icon: 'shield-checkmark-outline' },
    { id: 'notifications', label: 'Notifications & privacy', icon: 'notifications-outline' },
    ...(!employeeWorkspace ? [{ id: 'payouts' as const, label: 'Payouts', icon: 'wallet-outline' }] : []),
    { id: 'appearance', label: 'Appearance', icon: 'color-palette-outline' },
    { id: 'security', label: 'Security', icon: 'lock-closed-outline' },
    { id: 'reviews', label: 'Ratings & reviews', icon: 'star-outline' },
    { id: 'account', label: 'Account type', icon: 'settings-outline' },
  ];
  const handleContactSupport = async () => {
    if (supportLoading) return;
    setSupportLoading(true);
    try {
      // Same real in-app support room as the existing navigation drawer.
      const room = await getOrCreateSupportRoom();
      navigation.navigate('ChatScreen', { threadId: room.id });
    } catch (error: any) {
      Alert.alert('Support unavailable', error?.message || 'Please try again.');
    } finally {
      setSupportLoading(false);
    }
  };

  useEffect(() => {
    if (activeCategory !== 'reviews' || !user?.id) return;
    let active = true;
    setRatingLoading(true);
    setRatingError(null);
    // Website /profile uses these same read-only reputation endpoints.
    Promise.all([
      apiClient<{ success: boolean; data: { rating: { average: number; count: number } } }>(`/profiles/${user.id}`),
      apiClient<{ success: boolean; data: { data: ReviewItem[] } }>(`/profiles/${user.id}/reviews?limit=20`),
      apiClient<{ success: boolean; data: { data: ReviewItem[] } }>(`/profiles/me/reviews/given?limit=20`),
    ]).then(([summary, received, given]) => {
      if (!active) return;
      if (!summary?.data?.rating || !Array.isArray(received?.data?.data)
        || !Array.isArray(given?.data?.data)) throw new Error('Reputation details are unavailable');
      setRatingSummary(summary.data.rating);
      setRatingReceived(received.data.data);
      setRatingGiven(given.data.data);
    }).catch(() => {
      if (active) setRatingError('Reviews could not be loaded. Previously shown information may be out of date.');
    }).finally(() => { if (active) setRatingLoading(false); });
    return () => { active = false; };
  }, [activeCategory, user?.id]);

  const selectCategory = (category: SettingsCategory) => {
    setActiveCategory(category);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  // ── Profile state ──────────────────────────────────────────────
  const [profileEmail] = useState(user?.email ?? '');
  const [profilePhone, setProfilePhone] = useState(user?.phone ?? '');
  const [profilePostcode,setProfilePostcode]=useState('');
  const [profileLocation,setProfileLocation]=useState('');
  const [profileLoaded,setProfileLoaded]=useState(false);
  const [profileLoadError,setProfileLoadError]=useState<string|null>(null);
  const [openingHours,setOpeningHours]=useState<Record<string,string>>({});
  const [firstName, setFirstName] = useState(user?.firstName ?? '');
  const [lastName, setLastName] = useState(user?.lastName ?? '');
  const [profileImage, setProfileImage] = useState(user?.profileImage ?? '');
  const [adjustImage,setAdjustImage]=useState<'profile'|'business'|null>(null);
  // Preferences default to on, matching web's seller settings page defaults
  // before the real values load — same fields, same PATCH /users/me shape.
  const [notifyOnSale, setNotifyOnSale] = useState(true);
  const [showPublicProfile, setShowPublicProfile] = useState(true);
  const [preferencesSaving, setPreferencesSaving] = useState(false);
  // Do not overwrite privacy preferences with defaults if /users/me fails.
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [preferencesFetchComplete, setPreferencesFetchComplete] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [isProtectedAdmin, setIsProtectedAdmin] = useState<boolean | undefined>(undefined);
  const [isAdminProfile, setIsAdminProfile] = useState(false);
  // Older API releases omit the protection flag. Do not expose deletion for an
  // administrator until the server explicitly identifies an unprotected account.
  const deletionRestricted = isProtectedAdmin === true || (isAdminProfile && isProtectedAdmin !== false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // ── Load full profile (fields not carried on the lightweight auth-store User) ──
  const loadProfile=useCallback(async()=>{
      setProfileLoadError(null);
      try {
        const res = await apiClient<{ success: boolean; data: any }>('/users/me');
        if (res?.success && res.data) {
          const p = res.data;
          setIsProtectedAdmin(typeof p.isProtectedAdmin === 'boolean' ? p.isProtectedAdmin : undefined);
          setIsAdminProfile(p.role === 'ADMIN');
          setFirstName(p.firstName ?? '');
          setLastName(p.lastName ?? '');
          setProfileImage(p.profileImage ?? '');
          setProfilePhone(p.phone??'');setProfilePostcode(p.postcode??'');setProfileLocation(p.location??'');
          if (typeof p.notifyOnSale === 'boolean') setNotifyOnSale(p.notifyOnSale);
          if (typeof p.showPublicProfile === 'boolean') setShowPublicProfile(p.showPublicProfile);
          // /users/me also returns the saved payout fallback. A blank bank
          // form previously looked like the user's details had been lost and
          // could overwrite a known account on the next save.
          setBankName(p.bankAccountName ?? '');
          setSortCode(p.bankSortCode ?? '');
          setAccountNumber(p.bankAccountNumber ?? '');
          if (typeof p.notifyOnSale === 'boolean' && typeof p.showPublicProfile === 'boolean') {
            setPreferencesLoaded(true);
          }
          if (p.dealerProfile) {
            const dp = p.dealerProfile;
            setDealerCompanyName(dp.companyName ?? '');
            setDealerVatNumber(/^(PENDING-|SOLE-TRADER-NOT-VAT-)/.test(dp.vatNumber||'')?'':dp.vatNumber??'');
            setOpeningHours(dp.openingHours && typeof dp.openingHours==='object'?dp.openingHours:{});
            setDealerRegNumber(dp.registrationNumber ?? '');
            setDealerAddress(dp.businessAddress ?? '');
            setDealerPhone(dp.phone ?? '');
            setDealerWebsite(dp.website ?? '');
            setDealerDescription(dp.description ?? '');
            setDealerWarrantyOffered(dp.warrantyOffered !== false);
            setDealerWarrantyDetails(dp.warrantyDetails ?? '');
            setDealerFinanceOffered(dp.financeOffered !== false);
            setDealerFinanceDetails(dp.financeDetails ?? '');
            setDealerLogo(dp.logo ?? '');
            setDealerBusinessType(dp.kyc?.businessType === 'SOLE_PROPRIETORSHIP' ? 'SOLE_PROPRIETORSHIP' : 'PRIVATE_LIMITED');
            setDealerKycStatus(dp.kyc?.status ?? null);
          }
          setProfileLoaded(true);
        } else throw new Error('Could not load account details.');
      } catch { setProfileLoadError('Could not load account details. Retry before editing your profile.');setProfileLoaded(false); }
      finally { setPreferencesFetchComplete(true); }
  },[]);
  useEffect(()=>{void loadProfile();},[loadProfile]);

  const initials = (firstName ? firstName[0] : profileEmail ? profileEmail[0] : '?').toUpperCase();

  const handlePickProfilePhoto = async () => {
    if(!profileLoaded||uploadingPhoto)return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: 'images' as any,
      allowsMultipleSelection: false,
      quality: 1.0,
    });
    if (!workspaceScope.isCurrent() || result.canceled || !result.assets?.[0]) return;
    setUploadingPhoto(true);
    try {
      const jpegUri = await convertAndCompress(result.assets[0].uri);
      const userId = user?.id ?? 'anon';
      const url = await uploadToStorage(jpegUri, 'listings', `${userId}/profile/${Date.now()}.jpg`, 'image/jpeg');
      // Auto-save immediately, same as web — a photo shouldn't need a
      // separate "Save" tap to stick.
      await apiClient('/users/me', { method: 'PATCH', body: JSON.stringify({ profileImage: url }) });
      setProfileImage(url);
      updateUser({ profileImage: url });
      setAdjustImage('profile');
    } catch (err: any) {
      Alert.alert('Error', err?.message ?? 'Could not upload photo. Please try again.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  // ── Dealership profile state (dealers only) ─────────────────────
  // Web lets dealers edit their company info anytime after onboarding
  // (src/app/dashboard/dealer/settings/page.tsx); mobile's
  // DealerOnboardingScreen only ever wrote these once with no way back in.
  // Same PATCH /users/dealer-profile endpoint, same field set.
  const [dealerCompanyName, setDealerCompanyName] = useState('');
  const [dealerVatNumber, setDealerVatNumber] = useState('');
  const [dealerRegNumber, setDealerRegNumber] = useState('');
  const [dealerAddress, setDealerAddress] = useState('');
  const [dealerPhone, setDealerPhone] = useState('');
  const [dealerWebsite, setDealerWebsite] = useState('');
  const [dealerDescription, setDealerDescription] = useState('');
  const [dealerWarrantyOffered, setDealerWarrantyOffered] = useState(true);
  const [dealerWarrantyDetails, setDealerWarrantyDetails] = useState('');
  const [dealerFinanceOffered, setDealerFinanceOffered] = useState(true);
  const [dealerFinanceDetails, setDealerFinanceDetails] = useState('');
  const [dealerLogo, setDealerLogo] = useState('');
  const [dealerSaving, setDealerSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [dealerFieldErrors, setDealerFieldErrors] = useState<{ companyName?: string; vatNumber?: string }>({});
  const [dealerBusinessType, setDealerBusinessType] = useState<'PRIVATE_LIMITED' | 'SOLE_PROPRIETORSHIP'>('PRIVATE_LIMITED');
  const [dealerKycStatus, setDealerKycStatus] = useState<string | null>(null);
  const isSoleTraderDealer = dealerBusinessType === 'SOLE_PROPRIETORSHIP';

  const handlePickDealerLogo = async () => {
    if(!profileLoaded||uploadingLogo)return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: 'images' as any,
      allowsMultipleSelection: false,
      quality: 1.0,
    });
    if (!workspaceScope.isCurrent() || result.canceled || !result.assets?.[0]) return;
    setUploadingLogo(true);
    try {
      const jpegUri = await convertAndCompress(result.assets[0].uri);
      const userId = user?.id ?? 'anon';
      const url = await uploadToStorage(jpegUri, 'listings', `${userId}/dealer-logo/${Date.now()}.jpg`, 'image/jpeg');
      await apiClient('/users/dealer-profile',{method:'PATCH',body:JSON.stringify({logo:url})});
      setDealerLogo(url);
      setAdjustImage('business');
    } catch (err: any) {
      Alert.alert('Error', err?.message ?? 'Could not upload logo. Please try again.');
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSaveDealerProfile = async () => {
    if(!profileLoaded||dealerSaving)return;
    const trimmedCompany = dealerCompanyName.trim();
    const trimmedVat = dealerVatNumber.trim();
    const nextFieldErrors: { companyName?: string; vatNumber?: string } = {};
    if (!trimmedCompany) nextFieldErrors.companyName = isSoleTraderDealer ? 'Trading name is required' : 'Company name is required';
    setDealerFieldErrors(nextFieldErrors);
    if (Object.keys(nextFieldErrors).length > 0) return;
    setDealerSaving(true);
    try {
      await apiClient('/users/dealer-profile', {
        method: 'PATCH',
        body: JSON.stringify({
          companyName: trimmedCompany,
          ...(!isSoleTraderDealer ? {
            ...(trimmedVat?{vatNumber:trimmedVat}:{}),
            ...(dealerRegNumber.trim()?{registrationNumber:dealerRegNumber.trim()}:{}),
          } : {}),
          businessAddress: dealerAddress.trim(),
          phone: dealerPhone.trim(),
          website: dealerWebsite.trim(),
          description: dealerDescription.trim(),
          financeOffered: dealerFinanceOffered,
          warrantyOffered: dealerWarrantyOffered,
          warrantyDetails: dealerWarrantyOffered ? dealerWarrantyDetails.trim() : null,
          logo: dealerLogo,
          openingHours:Object.fromEntries(Object.entries(openingHours).map(([day,hours])=>[day,hours.trim()]).filter(([,hours])=>hours)),
        }),
      });
      Alert.alert('Saved', 'Dealership profile updated successfully.');
    } catch (err: any) {
      Alert.alert('Error', err?.message ?? 'Could not update dealership profile.');
    } finally {
      setDealerSaving(false);
    }
  };

  const removeImage=(business:boolean)=>{
    if(!profileLoaded||uploadingPhoto||uploadingLogo)return;
    Alert.alert(business?'Remove business logo?':'Remove profile photo?','You can upload another image later.',[{text:'Keep image',style:'cancel'},{text:'Remove image',style:'destructive',onPress:async()=>{
      const setBusy=business?setUploadingLogo:setUploadingPhoto;setBusy(true);
      try{await apiClient(business?'/users/dealer-profile':'/users/me',{method:'PATCH',body:JSON.stringify(business?{logo:''}:{profileImage:''})});if(business)setDealerLogo('');else{setProfileImage('');updateUser({profileImage:''});}}
      catch(err){Alert.alert('Could not remove image',err instanceof Error?err.message:'Please try again.');}finally{setBusy(false);}
    }}]);
  };

  // ── Password state ─────────────────────────────────────────────
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [pwdSaving, setPwdSaving] = useState(false);
  const [showCurrentPwd, setShowCurrentPwd] = useState(false);
  const [showNewPwd, setShowNewPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);

  // ── Stripe Connect state ───────────────────────────────────────
  const [stripeStatus, setStripeStatus] = useState<{
    accountId?: string;
    detailsSubmitted?: boolean;
    chargesEnabled?: boolean;
    payoutsEnabled?: boolean;
  } | null>(null);
  const [stripeLoading, setStripeLoading] = useState(true);
  const [stripeConnecting, setStripeConnecting] = useState(false);

  // ── Bank details state ─────────────────────────────────────────
  const [bankName, setBankName] = useState('');
  const [sortCode, setSortCode] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [bankSaving, setBankSaving] = useState(false);
  // ── Account deletion (AUTH-033 / DASH-030) ──
  // App-store policy generally requires in-app deletion for any app that lets
  // you create an account. A grep of mobile src/ for deleteAccount previously
  // returned nothing at all.
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deletionInFlight = React.useRef(false);

  // ── Trader (address) verification state ─────────────────────────
  // Ported from the dead ProfileScreen.tsx (main/ProfileScreen.tsx), which was
  // fully built but unreachable from anywhere in the app — this was the only
  // genuinely real, backend-wired feature in it that SettingsScreen didn't
  // already cover (the rest duplicated this screen or was mock UI: fake
  // payment-method picker, fake local "help chat"). Moved the real feature
  // here instead of wiring up the dead screen as-is.
  const isAddressVerified = !!user?.isAddressVerified;
  const [verifyModalVisible, setVerifyModalVisible] = useState(false);
  const [verifyStage, setVerifyStage] = useState<'address' | 'code'>('address');
  const [verifyAddressInput, setVerifyAddressInput] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [verifySending, setVerifySending] = useState(false);
  const [verifyConfirming, setVerifyConfirming] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const handleSendVerificationCode = async () => {
    const address = verifyAddressInput.trim();
    setVerifyError(null);
    if (address.length < 5) {
      setVerifyError('Please enter your full residential address to continue.');
      return;
    }
    setVerifySending(true);
    try {
      const result = await startAddressVerification(address);
      setVerificationCode('');
      setVerifyStage('code');
      Alert.alert('Code sent', result.message || 'Verification code sent to your email');
    } catch (err: any) {
      setVerifyError(err?.message || 'Something went wrong. Please try again.');
    } finally {
      setVerifySending(false);
    }
  };

  const handleConfirmVerificationCode = async () => {
    setVerifyError(null);
    if (verificationCode.trim().length !== 6) {
      setVerifyError('Please enter the 6-digit code we emailed you.');
      return;
    }
    setVerifyConfirming(true);
    try {
      await confirmAddressVerification(verificationCode.trim());
      await initializeAuth();
      setVerifyModalVisible(false);
      Alert.alert('Address verified', 'Your address verification has been saved. Other required account checks remain separate.');
    } catch (err: any) {
      setVerifyError(err?.message || 'Incorrect or expired code. Please try again.');
    } finally {
      setVerifyConfirming(false);
    }
  };

  // Read current server payout eligibility, including after returning from
  // Stripe's browser onboarding. Submission alone does not guarantee payouts
  // are enabled; only the provider's payoutsEnabled state is authoritative.
  const refreshStripeStatus = useCallback(async () => {
    setStripeLoading(true);
    try {
      const res = await apiClient<{ success: boolean; data: any }>('/users/stripe-connect/status');
      if (res?.success) setStripeStatus(res.data);
    } catch { /* retain last known status; no success is invented */ }
    finally { setStripeLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => {
    if (activeCategory === 'payouts') void refreshStripeStatus();
  }, [activeCategory, refreshStripeStatus]));
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active' && activeCategory === 'payouts') void refreshStripeStatus();
    });
    return () => subscription.remove();
  }, [activeCategory, refreshStripeStatus]);

  // ── Save profile ──
  const handleSaveProfile = async () => {
    if(!profileLoaded||profileSaving)return;
    if (!firstName.trim() || !lastName.trim()) {
      Alert.alert('Missing fields', 'First and last name are required.');
      return;
    }
    setProfileSaving(true);
    try {
      await apiClient('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          phone: profilePhone,
          postcode:profilePostcode.trim(),
          location:profileLocation.trim(),
        }),
      });
      updateUser({ firstName: firstName.trim(), lastName: lastName.trim(), phone: profilePhone });
      Alert.alert('Saved', 'Profile updated successfully.');
    } catch (err: any) {
      Alert.alert('Error', err?.message ?? 'Could not update profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleSavePreferences = async () => {
    if (!preferencesLoaded || preferencesSaving) return;
    setPreferencesSaving(true);
    try {
      await apiClient('/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ notifyOnSale, showPublicProfile }),
      });
      Alert.alert('Saved', 'Notification and privacy preferences updated.');
    } catch (err: any) {
      Alert.alert('Error', err?.message ?? 'Could not update your preferences.');
    } finally {
      setPreferencesSaving(false);
    }
  };

  // ── Update password ──
  const handleUpdatePassword = async () => {
    if (!currentPwd || !newPwd || !confirmPwd) {
      Alert.alert('Missing fields', 'Please fill in all password fields.');
      return;
    }
    if (newPwd !== confirmPwd) {
      Alert.alert('Passwords do not match', 'New password and confirmation must match.');
      return;
    }
    if (newPwd.length < 8) {
      Alert.alert('Too short', 'Password must be at least 8 characters.');
      return;
    }
    setPwdSaving(true);
    try {
      await apiClient('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: currentPwd, newPassword: newPwd }),
      });
      setCurrentPwd('');
      setNewPwd('');
      setConfirmPwd('');
      Alert.alert('Password updated', 'Your password has been changed successfully.');
    } catch (err: any) {
      Alert.alert('Error', err?.message ?? 'Could not update password.');
    } finally {
      setPwdSaving(false);
    }
  };

  // ── Stripe Connect onboard ──
  const handleConnectStripe = async () => {
    setStripeConnecting(true);
    try {
      const res = await apiClient<{ success: boolean; data: { url: string } }>(
        '/users/stripe-connect/onboard',
        {
          method: 'POST',
          body: JSON.stringify({
            returnUrl: 'carmazium://settings?section=payouts',
            refreshUrl: 'carmazium://settings?section=payouts',
          }),
        }
      );
      if (res?.success && res.data?.url) {
        const { Linking } = require('react-native');
        await Linking.openURL(res.data.url);
      }
    } catch (err: any) {
      Alert.alert('Error', err?.message ?? 'Could not start Stripe onboarding.');
    } finally {
      setStripeConnecting(false);
    }
  };

  // ── Save bank details ──
  const handleSaveBank = async () => {
    if (!bankName || !sortCode || !accountNumber) {
      Alert.alert('Missing fields', 'Please fill in all bank detail fields.');
      return;
    }
    setBankSaving(true);
    try {
      await apiClient('/users/me/bank-details', {
        method: 'PATCH',
        body: JSON.stringify({
          bankAccountName: bankName,
          bankSortCode: sortCode,
          bankAccountNumber: accountNumber,
          payoutPreference: 'BANK',
        }),
      });
      Alert.alert('Saved', 'Bank details saved successfully.');
    } catch (err: any) {
      Alert.alert('Error', err?.message ?? 'Could not save bank details.');
    } finally {
      setBankSaving(false);
    }
  };

  const stripeOnboarded = stripeStatus?.payoutsEnabled === true;
  const stripePartial = !!stripeStatus?.accountId && !stripeOnboarded;

  // ────────────────────────── render ────────────────────────────

  // Typed confirmation is not decoration: the backend independently rejects
  // anything other than DELETE (`users.controller.ts:241-243`), so the client
  // check keeps the user from a pointless round trip rather than being the
  // only gate.
  const canConfirmDelete = profileLoaded && !deletionRestricted && deleteConfirmText.trim().toUpperCase() === 'DELETE';

  const openDeleteAccount = () => {
    if (!profileLoaded || deletionRestricted || deletionInFlight.current) return;
    setDeleteConfirmText('');
    setDeleteError(null);
    setDeleteModalOpen(true);
  };

  const handleDeleteAccount = async () => {
    // State updates do not synchronously disable a second tap. Hold the lock
    // through sign-out so the destructive request can only be sent once.
    if (!canConfirmDelete || deletionInFlight.current) return;
    deletionInFlight.current = true;
    setDeleting(true);
    setDeleteError(null);
    try {
      const result = await apiClient<{ success: boolean }>('/users/me', {
        method: 'DELETE',
        body: JSON.stringify({ confirmation: 'DELETE' }),
      });
      if (result?.success !== true) {
        throw new Error('Account deletion was not confirmed. Please try again.');
      }
    } catch (err: any) {
      // Surface the server's own message. The backend blocks deletion during a
      // live auction you are selling in or actively bidding on
      // (`users.service.ts:117-136`), and those reasons are specific and
      // actionable — replacing them with a generic failure would strand the
      // user with no idea what to do.
      setDeleteError(err?.message || 'Could not delete your account. Please try again.');
      deletionInFlight.current = false;
      setDeleting(false);
      return;
    }

    setDeleteModalOpen(false);
    await finishConfirmedDeletion(logout);
  };
  return (
    <View style={styles.container}>
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />
      <LinearGradient
        colors={[Colors.accentAlpha04, Colors.groundClear, Colors.bgPrimary]}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 0.6 }}
        style={StyleSheet.absoluteFillObject}
      />

      <WebsiteTopBar />
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {/* Page title scrolls with the settings; fixed above the scroll view
            it took a large share of a small screen with larger system fonts. */}
        <View style={[styles.settingsPageHeader, styles.settingsPageHeaderBleed]}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Back to dashboard"
            onPress={() => navigation.navigate('Tabs', { screen: workspace?.kind === 'dealer' ? 'DealerHome' : 'Profile' })}
            style={styles.settingsBackLink}>
            <Ionicons name="arrow-back" size={16} color={Colors.accent} />
            <Text style={styles.settingsBackText}>Back to dashboard</Text>
          </TouchableOpacity>
          <Text style={styles.settingsPageTitle}>Account Settings</Text>
          <WorkspaceSelector/>
          {employeeWorkspace && <Text style={styles.settingsPageSubtitle}>These are your personal account details. Business setup and payouts belong to the workplace owner. Choose Personal to manage your own payouts.</Text>}
          <Text style={styles.settingsPageSubtitle}>
            {isDealerAccount ? 'One place for your profile, business, notifications, payouts and security.' : 'Manage your personal profile, notifications, payouts and security.'}
          </Text>
          {(isDealerAccount || accountRole === 'contractor') && (
            <TouchableOpacity accessibilityRole="link" accessibilityLabel="Business Partner Agreement"
              onPress={() => navigation.navigate('PartnerAgreementInfo')} style={styles.agreementLink}>
              <Text style={styles.agreementLinkText}>Business Partner Agreement</Text>
            </TouchableOpacity>
          )}
          <View style={styles.settingsHeaderActions}>
            {!!user?.id && <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Replay App Tour"
              onPress={() => { if (user?.id) useGuidedTourStore.getState().replay(user.id); }}
              style={styles.replayTourButton}
            >
              <Ionicons name="play-circle-outline" size={21} color={Colors.onAccent} />
              <Text style={styles.replayTourButtonText}>Replay App Tour</Text>
            </TouchableOpacity>}
            {!!user?.id && <TouchableOpacity accessibilityRole="button"
              accessibilityLabel="View Public Profile"
              style={styles.publicProfileButton}
              onPress={() => navigation.navigate('SellerProfile', { sellerId: user.id })}>
              <Text style={styles.publicProfileButtonText}>View Public Profile</Text>
            </TouchableOpacity>}
            {!!user?.id && profileLoaded && !deletionRestricted && <TouchableOpacity accessibilityRole="button"
              accessibilityLabel="Delete account"
              accessibilityHint="Opens the permanent account deletion confirmation"
              style={styles.publicProfileButton}
              disabled={deleting}
              onPress={openDeleteAccount}>
              <Text style={[styles.publicProfileButtonText, styles.deleteAccountShortcutText]}>Delete account</Text>
            </TouchableOpacity>}
          </View>
        </View>

        {!!profileLoadError && <ErrorBanner message={profileLoadError} onRetry={() => void loadProfile()}/>}
        <View style={styles.profileSummaryCard}>
          <View style={styles.profileSummaryRow}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Change profile photo"
              disabled={uploadingPhoto} onPress={handlePickProfilePhoto} style={styles.profileSummaryPhoto}>
              {profileImage
                ? <PresentedProfileImage uri={profileImage} style={styles.profileSummaryImage} />
                : <Text style={styles.profileSummaryInitials}>{initials}</Text>}
            </TouchableOpacity>
            <View style={styles.profileSummaryInfo}>
              <Text style={styles.profileSummaryName}>{[firstName, lastName].filter(Boolean).join(' ') || 'Your profile'}</Text>
              <Text style={styles.profileSummaryEmail} numberOfLines={2}>{user?.email}</Text>
              <View style={styles.profileBadges}>
                <View style={styles.profilePartnerBadge}>
                  <Ionicons name="shield-checkmark-outline" size={14} color={Colors.textPrimary} />
                  <Text style={styles.profilePartnerBadgeText}>{isDealerAccount || accountRole === 'contractor' ? 'Partner Account' : 'Personal Account'}</Text>
                </View>
                {publicSummary?.badges?.map(badge => (
                  <View key={badge.key} style={styles.profileServiceBadge}>
                    <Text style={styles.profileServiceBadgeText}>{badge.label}{badge.verified ? '  ✓' : ''}</Text>
                  </View>
                ))}
              </View>
              <View style={styles.profileRatingRow}>
                {Array.from({ length: 5 }, (_, index) => (
                  <Ionicons key={index}
                    name={index < Math.round(publicSummary?.rating?.average ?? 0) ? 'star' : 'star-outline'}
                    size={14} color={Colors.warning} />
                ))}
                <Text style={styles.profileSummaryRating}>
                  {publicSummary?.rating ? `${Number(publicSummary.rating.average).toFixed(1)} (${publicSummary.rating.count} reviews)` : 'Reviews unavailable'}
                </Text>
              </View>
            </View>
          </View>
        </View>
        <View style={styles.categoryGrid} accessibilityLabel="Account settings categories">
          {categories.map(category => {
            const selected = activeCategory === category.id;
            return (
              <TouchableOpacity
                key={category.id}
                style={[styles.categoryButton, singleColumnSettings && styles.fullWidthCategory, selected && styles.categoryButtonSelected]}
                onPress={() => selectCategory(category.id)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={category.label}
                activeOpacity={0.8}
              >
                <Ionicons
                  name={category.icon as any}
                  size={19}
                  color={selected ? Colors.onAccent : Colors.textSecondary}
                />
                <Text style={[styles.categoryLabel, selected && styles.categoryLabelSelected]}>
                  {category.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {activeCategory === 'personal' && (
          <>
        {/* ── 1. PROFILE INFORMATION ── */}
        <SectionHeader icon="person-circle-outline" label="PROFILE INFORMATION" />
        <View style={styles.card}>
          <TouchableOpacity
            style={styles.avatarRow}
            activeOpacity={0.8}
            onPress={handlePickProfilePhoto}
            disabled={uploadingPhoto}
          >
            <View style={styles.avatarCircle}>
              {uploadingPhoto ? (
                <ActivityIndicator size="small" color={Colors.accent} />
              ) : profileImage ? (
                <PresentedProfileImage uri={profileImage} style={styles.avatarImage}/>
              ) : (
                <Text style={styles.avatarInitials}>{initials}</Text>
              )}
            </View>
            <View>
              <Text style={styles.avatarChangeText}>Change photo</Text>
              <Text style={styles.avatarHintText}>JPG or PNG, square works best</Text>
            </View>
          </TouchableOpacity>

          {!!profileImage&&<TouchableOpacity accessibilityRole="button" onPress={()=>setAdjustImage('profile')} disabled={!profileLoaded||uploadingPhoto}><Text style={styles.avatarChangeText}>Adjust profile display</Text></TouchableOpacity>}
          {!!profileImage&&<TouchableOpacity accessibilityRole="button" onPress={()=>removeImage(false)} disabled={!profileLoaded||uploadingPhoto}><Text style={styles.avatarChangeText}>Remove profile photo</Text></TouchableOpacity>}
          <View style={styles.fieldRow}>
            <View style={styles.fieldWrap}>
              <FieldLabel label="FIRST NAME" />
              <TextInput
                style={styles.fieldInput}
                value={firstName}
                onChangeText={setFirstName}
                placeholder="First name"
                placeholderTextColor={Colors.iconMuted}
              />
            </View>
            <View style={styles.fieldDividerV} />
            <View style={styles.fieldWrap}>
              <FieldLabel label="LAST NAME" />
              <TextInput
                style={styles.fieldInput}
                value={lastName}
                onChangeText={setLastName}
                placeholder="Last name"
                placeholderTextColor={Colors.iconMuted}
              />
            </View>
          </View>

          <View style={styles.fieldRow}>
            <View style={styles.fieldWrap}>
              <FieldLabel label="EMAIL ADDRESS" />
              <Text style={styles.fieldValueReadonly}>{profileEmail || '—'}</Text>
            </View>
            <View style={styles.fieldDividerV} />
            <View style={styles.fieldWrap}>
              <FieldLabel label="PHONE NUMBER" />
              <TextInput
                style={styles.fieldInput}
                value={profilePhone}
                onChangeText={setProfilePhone}
                placeholder="Not set"
                placeholderTextColor={Colors.iconMuted}
                keyboardType="phone-pad"
              />
            </View>
          </View>

          <View style={{gap:12,paddingVertical:16}}><FieldLabel label="POSTCODE"/><TextInput accessibilityLabel="Postcode" style={styles.fieldInput} value={profilePostcode} onChangeText={setProfilePostcode} autoCapitalize="characters" maxLength={12}/><FieldLabel label="LOCATION / AREA"/><TextInput accessibilityLabel="Location / area" style={styles.fieldInput} value={profileLocation} onChangeText={setProfileLocation} maxLength={200}/></View>
          <View style={styles.cardDivider} />
          <TouchableOpacity
            style={[styles.saveBtn, profileSaving && { opacity: 0.6 }]}
            activeOpacity={0.8}
            onPress={handleSaveProfile}
            disabled={profileSaving||!profileLoaded}
          >
            {profileSaving
              ? <ActivityIndicator size="small" color={Colors.onAccent} />
              : <Text style={styles.saveBtnText}>SAVE PROFILE</Text>}
          </TouchableOpacity>
        </View>
          </>
        )}

        {activeCategory === 'notifications' && (
          <>
            <SectionHeader icon="notifications-outline" label="NOTIFICATIONS & PRIVACY" />
            <TouchableOpacity
          style={styles.notificationShortcut}
          onPress={() => navigation.navigate('NotificationSettings')}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Manage notification preferences"
        >
          <View style={styles.notificationShortcutIcon}>
            <Ionicons name="notifications-outline" size={22} color={Colors.accent} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.notificationShortcutTitle}>Notification preferences</Text>
            <Text style={styles.notificationShortcutHint}>Choose auction, offer and email alerts</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={Colors.textSecondary} />
        </TouchableOpacity>
            <View style={styles.card}>
          {!preferencesFetchComplete && (
            <Text style={styles.preferenceNotice}>Loading your saved notification and privacy preferences…</Text>
          )}
          {preferencesFetchComplete && !preferencesLoaded && (
            <Text style={styles.preferenceNotice}>Your saved preferences could not be confirmed. They will not be changed until they can be loaded.</Text>
          )}
          <View style={styles.toggleRow}>
            <View style={styles.toggleTextWrap}>
              <Text style={styles.toggleTitle}>Email me when a listing is sold</Text>
            </View>
            <Switch
              value={notifyOnSale}
              onValueChange={setNotifyOnSale}
              disabled={!preferencesLoaded}
              accessibilityLabel="Email me when a listing is sold"
              trackColor={{ false: Colors.whiteAlpha10, true: Colors.accent }}
              thumbColor={Colors.onAccent}
              ios_backgroundColor={Colors.whiteAlpha10}
            />
          </View>
          <View style={styles.toggleRow}>
            <View style={styles.toggleTextWrap}>
              <Text style={styles.toggleTitle}>Show my profile publicly</Text>
            </View>
            <Switch
              value={showPublicProfile}
              onValueChange={setShowPublicProfile}
              disabled={!preferencesLoaded}
              accessibilityLabel="Show my profile publicly"
              trackColor={{ false: Colors.whiteAlpha10, true: Colors.accent }}
              thumbColor={Colors.onAccent}
              ios_backgroundColor={Colors.whiteAlpha10}
            />
          </View>
              <View style={styles.cardDivider} />
              <TouchableOpacity
                style={[styles.saveBtn, (preferencesSaving || !preferencesLoaded) && { opacity: 0.55 }]}
                activeOpacity={0.8}
                onPress={handleSavePreferences}
                disabled={preferencesSaving || !preferencesLoaded}
                accessibilityRole="button"
                accessibilityLabel="Save notification and privacy preferences"
              >
                {preferencesSaving
                  ? <ActivityIndicator size="small" color={Colors.onAccent} />
                  : <Text style={styles.saveBtnText}>SAVE PREFERENCES</Text>}
              </TouchableOpacity>
            </View>
          </>
        )}

        {activeCategory === 'business' && (
          <>
        {/* ── 2. DEALERSHIP PROFILE (dealers only) ── */}
        {canManageBusiness && (
          <>
            <SectionHeader icon="storefront-outline" label="DEALERSHIP PROFILE" />
            <View style={styles.card}>
              <TouchableOpacity
                style={styles.avatarRow}
                activeOpacity={0.8}
                onPress={handlePickDealerLogo}
                disabled={uploadingLogo}
              >
                <View style={styles.avatarCircle}>
                  {uploadingLogo ? (
                    <ActivityIndicator size="small" color={Colors.accent} />
                  ) : dealerLogo ? (
                    <PresentedProfileImage uri={dealerLogo} style={styles.avatarImage} fallbackFit="contain"/>
                  ) : (
                    <Ionicons name="storefront-outline" size={22} color={Colors.iconMuted} />
                  )}
                </View>
                <View>
                  <Text style={styles.avatarChangeText}>Change logo</Text>
                  <Text style={styles.avatarHintText}>JPG or PNG, square works best</Text>
                </View>
              </TouchableOpacity>

              {!!dealerLogo&&<TouchableOpacity accessibilityRole="button" onPress={()=>setAdjustImage('business')} disabled={!profileLoaded||uploadingLogo}><Text style={styles.avatarChangeText}>Adjust logo display</Text></TouchableOpacity>}
              {!!dealerLogo&&<TouchableOpacity accessibilityRole="button" onPress={()=>removeImage(true)} disabled={!profileLoaded||uploadingLogo}><Text style={styles.avatarChangeText}>Remove business logo</Text></TouchableOpacity>}
              <View>
                <FieldLabel label={isSoleTraderDealer ? "TRADING NAME" : "COMPANY NAME"} />
                <TextInput
                  style={styles.inputField}
                  value={dealerCompanyName}
                  onChangeText={v => { setDealerCompanyName(v); if (dealerFieldErrors.companyName) setDealerFieldErrors(prev => ({ ...prev, companyName: undefined })); }}
                  placeholder={isSoleTraderDealer ? "e.g. Smith Motors" : "e.g. Knightsbridge Motors Ltd"}
                  placeholderTextColor={Colors.iconMuted}
                />
                {dealerFieldErrors.companyName ? <Text style={styles.fieldErrorText}>{dealerFieldErrors.companyName}</Text> : null}
              </View>

              {!isSoleTraderDealer ? (
                <>
                  <View>
                    <FieldLabel label="VAT NUMBER" />
                    <TextInput
                      style={styles.inputField}
                      value={dealerVatNumber}
                      onChangeText={v => { setDealerVatNumber(v); if (dealerFieldErrors.vatNumber) setDealerFieldErrors(prev => ({ ...prev, vatNumber: undefined })); }}
                      placeholder="e.g. GB 123 456 789"
                      placeholderTextColor={Colors.iconMuted}
                    />
                    {dealerFieldErrors.vatNumber ? <Text style={styles.fieldErrorText}>{dealerFieldErrors.vatNumber}</Text> : null}
                  </View>

                  <View>
                    <FieldLabel label="COMPANIES HOUSE REG" />
                    <TextInput
                      style={styles.inputField}
                      value={dealerRegNumber}
                      onChangeText={setDealerRegNumber}
                      keyboardType="numeric"
                      placeholder="e.g. 12345678"
                      placeholderTextColor={Colors.iconMuted}
                    />
                  </View>
                </>
              ) : null}

              <View>
                <FieldLabel label="BUSINESS ADDRESS" />
                <TextInput
                  style={styles.inputField}
                  value={dealerAddress}
                  onChangeText={setDealerAddress}
                  placeholder="e.g. 42 Sloane St, SW1X 9LT"
                  placeholderTextColor={Colors.iconMuted}
                />
              </View>

              <View style={styles.bankRow}>
                <View style={{ flex: 1 }}>
                  <FieldLabel label="BUSINESS PHONE" />
                  <TextInput
                    style={styles.inputField}
                    value={dealerPhone}
                    onChangeText={setDealerPhone}
                    keyboardType="phone-pad"
                    placeholder="e.g. +44 20 7123 4567"
                    placeholderTextColor={Colors.iconMuted}
                  />
                </View>
                <View style={{ width: 12 }} />
                <View style={{ flex: 1 }}>
                  <FieldLabel label="WEBSITE" />
                  <TextInput
                    style={styles.inputField}
                    value={dealerWebsite}
                    onChangeText={setDealerWebsite}
                    autoCapitalize="none"
                    keyboardType="url"
                    placeholder="e.g. yourdealer.co.uk"
                    placeholderTextColor={Colors.iconMuted}
                  />
                </View>
              </View>

              <View>
                <FieldLabel label="ABOUT YOUR DEALERSHIP" />
                <TextInput
                  style={[styles.inputField, { height: 72, paddingTop: 12, textAlignVertical: 'top' }]}
                  value={dealerDescription}
                  onChangeText={setDealerDescription}
                  placeholder="Introduce your business and what you do for customers"
                  placeholderTextColor={Colors.iconMuted}
                  multiline
                />
              </View>

              <Text style={styles.payoutDesc}>MaziuM can add your business introduction and verified location to future vehicle descriptions. The dealer profile is the source of truth; AI will not invent your policies.</Text>
              <Text style={styles.payoutDesc}>These options default to on for new dealer accounts. Badges apply only to your listings. Buyers should contact you for details.</Text>
              {([
                ['Finance badge', dealerFinanceOffered, setDealerFinanceOffered],
                ['Warranty badge', dealerWarrantyOffered, setDealerWarrantyOffered],
              ] as const).map(([label, value, setValue]) => <View key={label} style={styles.toggleRow}>
                <Text style={styles.toggleTitle}>{label}</Text><Switch accessibilityLabel={label} value={value} onValueChange={setValue} />
              </View>)}
              <Text style={styles.payoutDesc}>Collection, delivery, recovery and inspection are managed in TradeXchange. Saving business details here will not change your service choices.</Text>
              <TouchableOpacity accessibilityRole="button" onPress={()=>navigation.navigate('FinancePreferences')}><Text style={styles.toggleTitle}>Show finance calculator</Text></TouchableOpacity>
              <SectionHeader icon="time-outline" label="OPENING HOURS"/>
              {BUSINESS_DAYS.map(day=><View key={day}><FieldLabel label={day.toUpperCase()}/><TextInput accessibilityLabel={`${day} opening hours`} style={styles.inputField} value={openingHours[day]||''} onChangeText={hours=>setOpeningHours(old=>({...old,[day]:hours}))} placeholder="e.g. 09:00–17:30 or Closed" placeholderTextColor={Colors.iconMuted} maxLength={100}/></View>)}
              <Text style={styles.payoutDesc}>Review generated descriptions before publishing.</Text>
              <View style={styles.cardDivider} />
              <TouchableOpacity
                style={[styles.saveBtn, dealerSaving && { opacity: 0.6 }]}
                activeOpacity={0.8}
                onPress={handleSaveDealerProfile}
                disabled={dealerSaving||!profileLoaded}
              >
                {dealerSaving
                  ? <ActivityIndicator size="small" color={Colors.onAccent} />
                  : <Text style={styles.saveBtnText}>SAVE DEALERSHIP PROFILE</Text>}
              </TouchableOpacity>
            </View>
          </>
        )}

          </>
        )}

        {activeCategory === 'verification' && (
          <>
        {canManageBusiness && (
          <>
            <SectionHeader icon="shield-checkmark-outline" label="BUSINESS VERIFICATION" />
            <View style={styles.card}>
              <Text style={styles.payoutDesc}>
                Legal type: {isSoleTraderDealer ? 'Sole Trader' : 'Registered Company'}
                {dealerKycStatus ? ` • Status: ${dealerKycStatus}` : ''}
              </Text>
              <Text style={[styles.payoutDesc, { marginTop: 8 }]}>
                Change your legal business type or update an application under review. If your £1 verification fee has
                already been paid, CarMazium will not charge it again. An approved account stays verified until a
                different legal type is submitted; it then returns to Pending until the new identity is approved.
              </Text>
              <TouchableOpacity
                style={[styles.stripeBtn, { marginTop: 16 }]}
                activeOpacity={0.8}
                onPress={() => navigation.navigate('DealerKYC', { reverify: dealerKycStatus === 'APPROVED' })}
              >
                <Text style={styles.stripeBtnText}>
                  {dealerKycStatus === 'APPROVED' ? 'CHANGE BUSINESS TYPE / RE-VERIFY' : 'OPEN BUSINESS VERIFICATION'}
                </Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* ── Dealer team invite entry point (non-dealers only) ── */}
        {/* Web's invite email links to a plain https:// page mobile can't
            intercept (no Universal/App Links configured) — this gives
            invited users a reachable way in: paste the link/code here. */}
        {!isDealerAccount && !isDealerStaff && (
          <TouchableOpacity
            style={styles.inviteRow}
            activeOpacity={0.8}
            onPress={() => navigation.navigate('AcceptInvite')}
          >
            <View style={styles.inviteIconWrap}>
              <Ionicons name="mail-open-outline" size={16} color={Colors.accent} />
            </View>
            <Text style={styles.inviteRowText}>Have a dealer team invite? Accept it here</Text>
            <Ionicons name="chevron-forward" size={16} color={Colors.iconMuted} />
          </TouchableOpacity>
        )}

        {/* ── 3. TRADER VERIFICATION ── */}
        <SectionHeader icon={isAddressVerified ? 'shield-checkmark-outline' : 'shield-outline'} label="TRADER VERIFICATION" />
        <View style={styles.card}>
          <Text style={styles.payoutDesc}>
            {isAddressVerified
              ? 'Your address is verified. Dealer KYC and other account verification checks are tracked separately.'
              : 'Verify your address to complete this part of account verification. Other checks may still be required.'}
          </Text>
          {isAddressVerified ? (
            <View style={styles.stripeConnected}>
              <Ionicons name="checkmark-circle" size={18} color={Colors.success} />
              <Text style={styles.stripeConnectedText}>Address verified</Text>
            </View>
          ) : (
            <TouchableOpacity
              style={styles.stripeBtn}
              activeOpacity={0.8}
              onPress={() => {
                setVerifyStage('address');
                setVerifyAddressInput('');
                setVerificationCode('');
                setVerifyError(null);
                setVerifyModalVisible(true);
              }}
            >
              <Text style={styles.stripeBtnText}>VERIFY ADDRESS</Text>
            </TouchableOpacity>
          )}
        </View>
          </>
        )}

        {activeCategory === 'security' && (
          <>
        {/* ── 4. SECURITY & PASSWORD ── */}
        <SectionHeader icon="lock-closed-outline" label="SECURITY & PASSWORD" />
        <View style={styles.card}>
          <FieldLabel label="CURRENT PASSWORD" />
          <View style={styles.pwdInputWrap}>
            <TextInput
              style={styles.pwdInput}
              value={currentPwd}
              onChangeText={setCurrentPwd}
              placeholder="••••••••"
              placeholderTextColor={Colors.iconMuted}
              secureTextEntry={!showCurrentPwd}
              autoCapitalize="none"
            />
            <IconButton icon={<Ionicons name={showCurrentPwd ? 'eye-off-outline' : 'eye-outline'} size={18} color={Colors.iconMuted} />} onPress={() => setShowCurrentPwd(v => !v)} accessibilityLabel={showCurrentPwd ? 'Hide password' : 'Show password'} />
          </View>

          <View style={styles.pwdRow}>
            <View style={{ flex: 1 }}>
              <FieldLabel label="NEW PASSWORD" />
              <View style={styles.pwdInputWrap}>
                <TextInput
                  style={styles.pwdInput}
                  value={newPwd}
                  onChangeText={setNewPwd}
                  placeholder="Min. 8 characters"
                  placeholderTextColor={Colors.iconMuted}
                  secureTextEntry={!showNewPwd}
                  autoCapitalize="none"
                />
                <IconButton icon={<Ionicons name={showNewPwd ? 'eye-off-outline' : 'eye-outline'} size={18} color={Colors.iconMuted} />} onPress={() => setShowNewPwd(v => !v)} accessibilityLabel={showNewPwd ? 'Hide password' : 'Show password'} />
              </View>
            </View>
            <View style={{ width: 12 }} />
            <View style={{ flex: 1 }}>
              <FieldLabel label="CONFIRM NEW PASSWORD" />
              <View style={styles.pwdInputWrap}>
                <TextInput
                  style={styles.pwdInput}
                  value={confirmPwd}
                  onChangeText={setConfirmPwd}
                  placeholder="••••••••"
                  placeholderTextColor={Colors.iconMuted}
                  secureTextEntry={!showConfirmPwd}
                  autoCapitalize="none"
                />
                <IconButton icon={<Ionicons name={showConfirmPwd ? 'eye-off-outline' : 'eye-outline'} size={18} color={Colors.iconMuted} />} onPress={() => setShowConfirmPwd(v => !v)} accessibilityLabel={showConfirmPwd ? 'Hide password' : 'Show password'} />
              </View>
            </View>
          </View>

          <View style={styles.cardDivider} />
          <TouchableOpacity
            style={[styles.updatePwdBtn, pwdSaving && { opacity: 0.6 }]}
            activeOpacity={0.8}
            onPress={handleUpdatePassword}
            disabled={pwdSaving}
          >
            {pwdSaving
              ? <ActivityIndicator size="small" color={Colors.white} />
              : <Text style={[styles.saveBtnText, styles.saveBtnTextOnGround]}>UPDATE PASSWORD</Text>}
          </TouchableOpacity>
        </View>
          </>
        )}

        {activeCategory === 'payouts' && (
          <>
        {/* ── 5. PAYOUTS ── */}
        <SectionHeader icon="card-outline" label="PAYOUTS" />
        <View style={styles.card}>
          <Text style={styles.payoutDesc}>
            Connect a bank account to receive your £100 seller bonus after a successful auction handover is verified.
          </Text>

          {stripeLoading ? (
            <ActivityIndicator size="small" color={Colors.accent} style={{ marginVertical: 16 }} />
          ) : stripeOnboarded ? (
            <View style={styles.stripeConnected}>
              <Ionicons name="checkmark-circle" size={18} color={Colors.success} />
              <Text style={styles.stripeConnectedText}>Stripe payouts enabled</Text>
            </View>
          ) : (
            <>
              {stripePartial && (
                <View style={styles.stripeWarning}>
                  <Ionicons name="alert-circle-outline" size={14} color={Colors.warning} />
                  <Text style={styles.stripeWarningText}>
                    Stripe payout setup is not yet enabled. Review any outstanding verification or onboarding requirements below.
                  </Text>
                </View>
              )}
              <TouchableOpacity
                style={[styles.stripeBtn, stripeConnecting && { opacity: 0.6 }]}
                activeOpacity={0.8}
                onPress={handleConnectStripe}
                disabled={stripeConnecting}
              >
                {stripeConnecting
                  ? <ActivityIndicator size="small" color={Colors.onAccent} />
                  : <>
                      <Ionicons name="arrow-redo-outline" size={16} color={Colors.onAccent} />
                      <Text style={styles.stripeBtnText}>{stripePartial ? 'REVIEW PAYOUT ONBOARDING' : 'CONNECT PAYOUT ACCOUNT'}</Text>
                    </>}
              </TouchableOpacity>
              <Text style={styles.stripeNote}>
                You will be taken to Stripe's secure onboarding — this takes about 2 minutes.
              </Text>
            </>
          )}
        </View>

        {/* ── 6. BANK ACCOUNT DETAILS ── */}
        <SectionHeader icon="business-outline" label="BANK ACCOUNT DETAILS" />
        <View style={styles.card}>
          <Text style={styles.payoutDesc}>
            Provide your UK bank details as a fallback. CarMazium can manually transfer your £100 bonus if Stripe Connect isn't available.
          </Text>

          <FieldLabel label="ACCOUNT HOLDER NAME" />
          <TextInput
            style={styles.inputField}
            value={bankName}
            onChangeText={setBankName}
            placeholder="e.g. John Smith"
            placeholderTextColor={Colors.iconMuted}
            autoCapitalize="words"
          />

          <View style={styles.bankRow}>
            <View style={{ flex: 1 }}>
              <FieldLabel label="SORT CODE" />
              <TextInput
                style={styles.inputField}
                value={sortCode}
                onChangeText={setSortCode}
                placeholder="e.g. 00-00-00"
                placeholderTextColor={Colors.iconMuted}
                keyboardType="numbers-and-punctuation"
              />
            </View>
            <View style={{ width: 12 }} />
            <View style={{ flex: 1 }}>
              <FieldLabel label="ACCOUNT NUMBER" />
              <TextInput
                style={styles.inputField}
                value={accountNumber}
                onChangeText={setAccountNumber}
                placeholder="e.g. 12345678"
                placeholderTextColor={Colors.iconMuted}
                keyboardType="numeric"
                maxLength={8}
              />
            </View>
          </View>

          <View style={styles.cardDivider} />
          <TouchableOpacity
            style={[styles.bankSaveBtn, bankSaving && { opacity: 0.6 }]}
            activeOpacity={0.8}
            onPress={handleSaveBank}
            disabled={bankSaving}
          >
            {bankSaving
              ? <ActivityIndicator size="small" color={Colors.onAccent} />
              : <Text style={styles.saveBtnText}>SAVE BANK DETAILS</Text>}
          </TouchableOpacity>
        </View>
          </>
        )}

        {activeCategory === 'security' && profileLoaded && (
          <>
        {deletionRestricted ? (
          <View style={styles.accountSectionCard}>
            <SectionHeader icon="shield-checkmark-outline" label={isProtectedAdmin === true ? 'PROTECTED OWNER ADMINISTRATOR' : 'ADMINISTRATOR ACCOUNT'} />
            <Text style={styles.accountSectionText}>
              {isProtectedAdmin === true
                ? 'This account keeps owner access to CarMazium. Account deletion and removal of administrator access are disabled. '
                : 'Self-service account deletion is unavailable for this administrator account. '}
              You can still update your password and security settings.
            </Text>
          </View>
        ) : (
        <View style={styles.dangerCard}>
          <SectionHeader icon="warning-outline" label="DANGER ZONE" />
          <Text style={styles.dangerCopy}>
            Deleting your account is permanent. Your CarMazium sign-in account and profile
            details are removed, and active listings are withdrawn. Some transaction,
            payment and dispute records are retained.
          </Text>
          <TouchableOpacity
            style={styles.deleteBtn}
            activeOpacity={0.8}
            onPress={openDeleteAccount}
            disabled={deleting || !profileLoaded}
            accessibilityRole="button"
            accessibilityLabel="Delete account"
          >
            <Ionicons name="trash-outline" size={15} color={Colors.error} />
            <Text style={styles.deleteBtnText}>DELETE ACCOUNT</Text>
          </TouchableOpacity>
        </View>
        )}
          </>
        )}

        {activeCategory === 'appearance' && (
          <View style={styles.accountSectionCard}>
            <SectionHeader icon="color-palette-outline" label="APPEARANCE" />
            <Text style={styles.accountSectionTitle}>Theme</Text>
            <Text style={styles.accountSectionText}>
              Choose light or dark, or follow your device setting. Light is the default,
              matching carmazium.com. The app restarts to apply a new theme.
            </Text>
            <View style={styles.themeOptions} accessibilityRole="radiogroup" accessibilityLabel="Theme">
              {THEME_OPTIONS.map(option => {
                const selected = themePreference === option.id;
                return (
                  <TouchableOpacity
                    key={option.id}
                    style={[styles.themeOption, selected && styles.themeOptionSelected]}
                    onPress={() => promptThemeChange(option.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${option.label} theme`}
                    activeOpacity={0.8}
                  >
                    <Ionicons name={option.icon} size={18} color={selected ? Colors.onAccent : Colors.textSecondary} />
                    <Text style={[styles.themeOptionLabel, selected && styles.themeOptionLabelSelected]}>{option.label}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            {themePreference === 'system' && (
              <Text style={styles.accountSectionText}>
                Currently {themeMode}. A change to your device setting applies the next time CarMazium opens.
              </Text>
            )}
          </View>
        )}

        {activeCategory === 'reviews' && (
          <View style={styles.accountSectionCard}>
            <SectionHeader icon="star-outline" label="RATINGS & REVIEWS" />
            <Text style={styles.accountSectionText}>See what others have written about you and the reviews you have given.</Text>
            {ratingLoading && <ActivityIndicator color={Colors.accent} style={{ marginVertical: 10 }} />}
            {!!ratingError && (
              <Text style={styles.accountErrorText}>{ratingError}</Text>
            )}
            {!!ratingSummary && (
              <View style={styles.reviewSummary}>
                <Ionicons name="star" size={20} color={Colors.warning} />
                <Text style={styles.reviewScore}>
                  {Number(ratingSummary.average).toFixed(1)}
                </Text>
                <Text style={styles.accountSectionText}>
                  ({ratingSummary.count.toLocaleString('en-GB')} reviews)
                </Text>
              </View>
            )}
            {!ratingLoading && !ratingError && (
              <>
                {([
                  { label: 'Reviews received', items: ratingReceived, from: 'reviewer' as const },
                  { label: 'Reviews given', items: ratingGiven, from: 'target' as const },
                ]).map(group => (
                  <View key={group.label} style={styles.reviewGroup}>
                    <Text style={styles.accountSectionTitle}>{group.label}</Text>
                    {group.items.length === 0 && (
                      <Text style={styles.accountSectionText}>No {group.label.toLowerCase()} yet.</Text>
                    )}
                    {group.items.map(review => (
                      <View key={review.id} style={styles.reviewRow}>
                        <View style={styles.reviewRowHeading}>
                          <Text style={styles.reviewName}>
                            {group.from === 'reviewer'
                              ? review.reviewer?.displayName || 'CarMazium user'
                              : review.target?.displayName || 'CarMazium user'}
                          </Text>
                          <Text style={styles.reviewStars}>
                            {Number(review.rating).toFixed(1)} / 5
                          </Text>
                        </View>
                        {!!review.comment && <Text style={styles.accountSectionText}>{review.comment}</Text>}
                        <Text style={styles.reviewDate}>
                          {Number.isFinite(new Date(review.createdAt).getTime())
                            ? new Date(review.createdAt).toLocaleDateString('en-GB')
                            : ''}
                        </Text>
                      </View>
                    ))}
                  </View>
                ))}
              </>
            )}
          </View>
        )}

        {activeCategory === 'account' && (
          <View style={styles.accountSectionCard}>
            <SectionHeader icon="settings-outline" label="ACCOUNT TYPE" />
            <Text style={styles.accountSectionTitle}>
              {isDealerStaff ? 'Dealer team member' : isDealerAccount ? 'Partner Account' : 'Personal Account'}
            </Text>
            <Text style={styles.accountSectionText}>
              Personal accounts let individuals buy and sell vehicles.
              Partner accounts manage verified trade and business services.
              Changing your dashboard view does not change your verified account permissions.
            </Text>
            {(isDealerAccount || accountRole === 'contractor') && <TouchableOpacity style={[styles.accountAction, styles.accountActionSecondary]}
              accessibilityRole="button" accessibilityLabel="Review signed Business Partner Agreement"
              onPress={() => navigation.navigate('PartnerAgreementInfo')}>
              <Text style={[styles.accountActionText, styles.accountActionSecondaryText]}>Business Partner Agreement & signature record</Text>
              <Ionicons name="document-text-outline" size={17} color={Colors.accent}/>
            </TouchableOpacity>}
            {canManageBusiness ? (
              <>
                <TouchableOpacity style={styles.accountAction}
                  accessibilityRole="button" accessibilityLabel="Review business verification"
                  onPress={() => selectCategory('verification')}>
                  <Text style={styles.accountActionText}>Review business verification</Text>
                  <Ionicons name="chevron-forward" size={17} color={Colors.onAccent} />
                </TouchableOpacity>
                <TouchableOpacity style={[styles.accountAction, styles.accountActionSecondary]}
                  accessibilityRole="button" accessibilityLabel="Switch to Personal Account"
                  disabled={roleSwitching}
                  onPress={() => switchAccountType('BUYER')}>
                  <Text style={[styles.accountActionText, styles.accountActionSecondaryText]}>Switch to Personal Account</Text>
                  {roleSwitching
                    ? <ActivityIndicator size="small" color={Colors.accent} />
                    : <Ionicons name="swap-horizontal-outline" size={17} color={Colors.accent} />}
                </TouchableOpacity>
              </>
            ) : !employeeWorkspace ? (
              <TouchableOpacity style={styles.accountAction}
                accessibilityRole="button" accessibilityLabel="Create Partner Account"
                disabled={roleSwitching}
                onPress={() => switchAccountType('DEALER')}>
                <Text style={styles.accountActionText}>Create Partner Account</Text>
                {roleSwitching
                  ? <ActivityIndicator size="small" color={Colors.onAccent} />
                  : <Ionicons name="chevron-forward" size={17} color={Colors.onAccent} />}
              </TouchableOpacity>
            ) : (
              <Text style={styles.accountSectionText}>
                Business ownership, legal type and verification changes must be made by the dealership owner.
              </Text>
            )}
          </View>
        )}

        {/* Supplemental shortcuts below the website-matching settings sections. */}
        <View style={styles.accountToolsPanel}>
          <Text style={styles.accountToolsHeading}>YOUR ACCOUNT TOOLS</Text>
          <Text style={styles.accountToolsSub}>Quick access to the same conversations and saved vehicles on web and app.</Text>
          <View style={styles.accountToolsGrid}>
            {[
              { id: 'finance', label: 'Listing finance calculator', icon: 'calculator-outline',
                action: () => navigation.navigate('FinancePreferences') },
              { id: 'saved', label: 'Saved Cars', icon: 'heart-outline',
                action: () => navigation.navigate('Tabs', { screen: 'Saved' }) },
              { id: 'messages', label: 'Messages', icon: 'chatbubbles-outline',
                action: () => navigation.navigate('Messages') },
              { id: 'notifications', label: 'Notifications', icon: 'notifications-outline',
                action: () => navigation.navigate('Notifications') },
            ].map(tool => (
              <TouchableOpacity key={tool.id} style={[styles.accountToolButton, stackAccountTools && styles.fullWidthTool]}
                accessibilityRole="button" accessibilityLabel={tool.label}
                onPress={tool.action}>
                <Ionicons name={tool.icon as any} size={19} color={Colors.accent} />
                <Text style={styles.accountToolLabel}>{tool.label}</Text>
                <Ionicons name="chevron-forward" size={14} color={Colors.textMuted} />
              </TouchableOpacity>
            ))}
            <TouchableOpacity style={[styles.accountToolButton, stackAccountTools && styles.fullWidthTool]} accessibilityRole="button"
              accessibilityLabel="Contact Support" disabled={supportLoading}
              onPress={() => { void handleContactSupport(); }}>
              <Ionicons name="help-circle-outline" size={19} color={Colors.accent} />
              <Text style={styles.accountToolLabel}>
                {supportLoading ? 'Opening support…' : 'Contact Support'}
              </Text>
              <Ionicons name="chevron-forward" size={14} color={Colors.textMuted} />
            </TouchableOpacity>
            <TouchableOpacity style={[styles.accountToolButton, stackAccountTools && styles.fullWidthTool]} accessibilityRole="button"
              accessibilityLabel="Report a problem"
              onPress={() => navigation.navigate('ReportProblem', { fromScreen: 'Settings' })}>
              <Ionicons name="bug-outline" size={19} color={Colors.accent} />
              <Text style={styles.accountToolLabel}>Report a problem</Text>
              <Ionicons name="chevron-forward" size={14} color={Colors.textMuted} />
            </TouchableOpacity>
          </View>
        </View>
        <AndroidUpdateSettings />

      </ScrollView>

      {/* Delete account — typed confirmation, mirroring web
          (DeleteAccountSection.tsx:73-97). The backend rejects anything but
          DELETE independently, so this is a guard, not the only gate. */}
      <BottomSheet
        visible={deleteModalOpen}
        onClose={() => { if (!deleting) { setDeleteModalOpen(false); setDeleteError(null); } }}
        title="Delete your account?"
        avoidKeyboard
      >
        <View style={styles.verifyModalBody}>
          {deleteError ? (
            <View style={{ marginBottom: 16 }}>
              <ErrorBanner message={deleteError} />
            </View>
          ) : null}
          <Text style={styles.dangerCopy}>
            This is permanent and cannot be undone. Your CarMazium sign-in account and
            profile details will be removed, and active listings withdrawn. Some transaction,
            payment and dispute records are retained. Type DELETE below to confirm.
          </Text>
          <FieldLabel label="CONFIRMATION" />
          <TextInput
            style={styles.inputField}
            value={deleteConfirmText}
            onChangeText={setDeleteConfirmText}
            placeholder="Type DELETE"
            accessibilityLabel="Account deletion confirmation"
            placeholderTextColor={Colors.iconMuted}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={!deleting}
          />
          <TouchableOpacity
            style={[styles.deleteConfirmBtn, (!canConfirmDelete || deleting) && { opacity: 0.4 }]
            }
            activeOpacity={0.8}
            onPress={handleDeleteAccount}
            disabled={!canConfirmDelete || deleting}
            accessibilityRole="button"
            accessibilityLabel="Permanently delete my account"
          >
            {deleting
              ? <ActivityIndicator size="small" color={Colors.onAccent} />
              : <Text style={styles.deleteConfirmBtnText}>DELETE MY ACCOUNT</Text>}
          </TouchableOpacity>
          <TouchableOpacity
            style={{ alignItems: 'center', marginTop: 14 }}
            onPress={() => { if (!deleting) { setDeleteModalOpen(false); setDeleteError(null); } }}
            disabled={deleting}
          >
            <Text style={styles.resendLinkText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </BottomSheet>

      <BottomSheet visible={!!adjustImage} onClose={()=>setAdjustImage(null)} title="Adjust display" maxHeightPercent={90} fillHeight>
        <ScrollView>{adjustImage&&<ProfileImageAdjustment key={adjustImage} uri={adjustImage==='business'?dealerLogo:profileImage} fallbackFit={adjustImage==='business'?'contain':'cover'} onClose={()=>setAdjustImage(null)} onSave={async value=>{const business=adjustImage==='business';await apiClient(business?'/users/dealer-profile':'/users/me',{method:'PATCH',body:JSON.stringify(business?{logo:value}:{profileImage:value})});if(business)setDealerLogo(value);else{setProfileImage(value);updateUser({profileImage:value});}}}/>}</ScrollView>
      </BottomSheet>
      {/* Address Verification Stepper Modal */}
      <BottomSheet
        visible={verifyModalVisible}
        onClose={() => { setVerifyModalVisible(false); setVerifyError(null); }}
        title={`Trader Verification (Step ${verifyStage === 'address' ? 1 : 2}/2)`}
        avoidKeyboard
      >
        <View style={styles.verifyModalBody}>
          {verifyError ? (
            <View style={{ marginBottom: 16 }}>
              <ErrorBanner message={verifyError} />
            </View>
          ) : null}
          {verifyStage === 'address' && (
            <View>
              <Text style={styles.verifyStepTitle}>Confirm Your Address</Text>
              <Text style={styles.verifyStepSub}>
                Enter your current residential address. We'll email a 6-digit verification code to {user?.email || 'your account email'}.
              </Text>
              <TextInput
                style={[styles.inputField, { height: 72, paddingTop: 12, textAlignVertical: 'top' }]}
                value={verifyAddressInput}
                onChangeText={setVerifyAddressInput}
                placeholder="Enter your full address"
                placeholderTextColor={Colors.iconMuted}
                autoCapitalize="words"
                multiline
              />
              <TouchableOpacity
                style={[styles.stripeBtn, { marginTop: 16 }, verifySending && { opacity: 0.6 }]}
                onPress={handleSendVerificationCode}
                disabled={verifySending}
              >
                {verifySending
                  ? <ActivityIndicator size="small" color={Colors.onAccent} />
                  : <Text style={styles.stripeBtnText}>SEND VERIFICATION CODE</Text>}
              </TouchableOpacity>
            </View>
          )}
          {verifyStage === 'code' && (
            <View>
              <Text style={styles.verifyStepTitle}>Enter Verification Code</Text>
              <Text style={styles.verifyStepSub}>
                We've emailed a 6-digit code to {user?.email || 'your account email'}. Enter it below to verify {verifyAddressInput.trim()}.
              </Text>
              <TextInput
                style={styles.inputField}
                value={verificationCode}
                onChangeText={setVerificationCode}
                placeholder="Enter 6-digit code"
                placeholderTextColor={Colors.iconMuted}
                keyboardType="number-pad"
                maxLength={6}
              />
              <TouchableOpacity
                style={[styles.stripeBtn, { marginTop: 16 }, verifyConfirming && { opacity: 0.6 }]}
                onPress={handleConfirmVerificationCode}
                disabled={verifyConfirming}
              >
                {verifyConfirming
                  ? <ActivityIndicator size="small" color={Colors.onAccent} />
                  : <Text style={styles.stripeBtnText}>CONFIRM & VERIFY</Text>}
              </TouchableOpacity>
              <TouchableOpacity style={{ alignItems: 'center', marginTop: 14 }} onPress={() => { setVerifyStage('address'); setVerifyError(null); }}>
                <Text style={styles.resendLinkText}>Wrong address? Go back</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </BottomSheet>
    </View>
  );
};

// ══════════════════════════ STYLES ════════════════════════════════

const styles = StyleSheet.create({
  profileSummaryCard: { marginBottom: 17, backgroundColor: Colors.bgCard, borderWidth: 1, borderColor: Colors.borderSubtle, borderRadius: 18, padding: 18 },
  profileSummaryRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 14 },
  profileSummaryPhoto: { width: 72, height: 72, borderRadius: 36, backgroundColor: Colors.bgElevated, borderWidth: 1, borderColor: Colors.borderSubtle, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  profileSummaryImage: { width: 72, height: 72, borderRadius: 36 },
  profileSummaryInitials: { color: Colors.textPrimary, fontFamily: FontFamily.bold, fontSize: FontSize.xl },
  profileSummaryInfo: { flex: 1, minWidth: 0, gap: 6 },
  profileSummaryName: { fontFamily: FontFamily.extraBold, fontSize: FontSize.lg, color: Colors.textPrimary },
  profileSummaryEmail: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, color: Colors.textMuted },
  profileBadges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 5 },
  profilePartnerBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderColor: Colors.borderSubtle, backgroundColor: Colors.accentAlpha10, borderRadius: 22, paddingVertical: 6, paddingHorizontal: 9 },
  profilePartnerBadgeText: { color: Colors.textPrimary, fontFamily: FontFamily.bold, fontSize: FontSize.xs },
  profileServiceBadge: { borderWidth: 1, borderColor: Colors.borderSubtle, backgroundColor: Colors.bgElevated, borderRadius: 22, paddingVertical: 6, paddingHorizontal: 9 },
  profileServiceBadgeText: { color: Colors.textPrimary, fontFamily: FontFamily.semiBold, fontSize: FontSize.xs },
  profileRatingRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 3, marginTop: 5 },
  profileSummaryRating: { color: Colors.textMuted, fontFamily: FontFamily.medium, fontSize: FontSize.xs, marginLeft: 4 },
  agreementLink: { minHeight: 38, alignSelf: 'flex-start', justifyContent: 'center', marginTop: 8 },
  agreementLinkText: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.accent, textDecorationLine: 'underline' },
  settingsHeaderActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 8 },
  publicProfileButton: { minHeight: 50, borderRadius: 12, borderWidth: 1, borderColor: Colors.border, paddingHorizontal: 14, justifyContent: 'center', backgroundColor: Colors.bgCard },
  publicProfileButtonText: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.textPrimary },
  deleteAccountShortcutText: { color: Colors.error },
  replayTourButton: {
    minHeight: 52, marginHorizontal: 20, marginBottom: 14,
    borderRadius: 14, backgroundColor: Colors.accent,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    paddingHorizontal: 18, paddingVertical: 13,
  },
  replayTourButtonText: {
    color: Colors.onAccent, fontFamily: FontFamily.bold, fontSize: FontSize.base,
  },
  settingsPageHeader: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 14 },
  // Inside the 20pt-padded scroll content; keeps its own gutters.
  settingsPageHeaderBleed: { marginHorizontal: -20 },
  settingsPageTitle: { fontFamily: FontFamily.extraBold, color: Colors.textPrimary,
    fontSize: FontSize['2xl'] + 1, lineHeight: 32 },
  settingsPageSubtitle: { fontFamily: FontFamily.medium, color: Colors.textMuted,
    fontSize: FontSize.sm - 1, lineHeight: 18, marginTop: 3 },
  settingsBackLink: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingTop: 8,
    minHeight: 44, alignSelf: 'flex-start' },
  settingsBackText: { color: Colors.accent, fontFamily: FontFamily.bold, fontSize: FontSize.sm - 1 },
  accountToolsPanel: { borderWidth: 1, borderColor: Colors.borderSubtle,
    backgroundColor: Colors.bgCard, borderRadius: 16, padding: 13, marginBottom: 11 },
  accountToolsHeading: { fontFamily: FontFamily.extraBold, color: Colors.textPrimary,
    fontSize: FontSize.sm - 1, letterSpacing: 0.7 },
  accountToolsSub: { fontFamily: FontFamily.regular, color: Colors.textMuted,
    fontSize: FontSize.xs, lineHeight: 16, marginTop: 4, marginBottom: 10 },
  accountToolsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fullWidthTool: { width: '100%', flexBasis: '100%' },
  fullWidthCategory: { flexBasis: '100%' },
  accountToolButton: { width: '47%', flexGrow: 1, flexDirection: 'row', alignItems: 'center',
    gap: 8, minHeight: 48, paddingHorizontal: 10, borderRadius: 10,
    backgroundColor: Colors.bgElevated, borderWidth: 1, borderColor: Colors.borderSubtle },
  accountToolLabel: { color: Colors.textPrimary, fontFamily: FontFamily.bold,
    fontSize: FontSize.xs, flex: 1 },
  accountSectionCard: { backgroundColor: Colors.bgCard, padding: 15, marginTop: 8,
    borderWidth: 1, borderColor: Colors.borderSubtle, borderRadius: 15, gap: 10 },
  accountSectionTitle: { color: Colors.textPrimary, fontFamily: FontFamily.extraBold, fontSize: FontSize.base },
  accountSectionText: { color: Colors.textSecondary, fontFamily: FontFamily.regular,
    fontSize: FontSize.sm - 1, lineHeight: 19 },
  accountErrorText: { color: Colors.warning, fontFamily: FontFamily.medium, fontSize: FontSize.sm - 1 },
  reviewSummary: { flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 5 },
  reviewScore: { fontFamily: FontFamily.extraBold, color: Colors.textPrimary, fontSize: FontSize.xl },
  reviewGroup: { gap: 10, marginTop: 11 },
  reviewRow: { padding: 11, gap: 5, backgroundColor: Colors.bgElevated, borderRadius: 10 },
  reviewRowHeading: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  reviewName: { color: Colors.textPrimary, fontFamily: FontFamily.bold, fontSize: FontSize.sm - 1, flex: 1 },
  reviewStars: { color: Colors.warning, fontFamily: FontFamily.bold, fontSize: FontSize.sm - 1 },
  reviewDate: { color: Colors.textMuted, fontFamily: FontFamily.medium, fontSize: FontSize.xs - 1 },
  accountAction: { backgroundColor: Colors.accent, borderRadius: 11, minHeight: 46,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 13 },
  accountActionText: { color: Colors.onAccent, fontFamily: FontFamily.bold, fontSize: FontSize.sm - 1 },
  accountActionSecondary: { marginTop: 10, backgroundColor: Colors.bgCard, borderWidth: 1.5, borderColor: Colors.accent },
  accountActionSecondaryText: { color: Colors.accent },
  container: { flex: 1, backgroundColor: Colors.bgPrimary },
  dangerCard: {
    backgroundColor: Colors.errorAlpha08,
    borderWidth: 1,
    borderColor: Colors.errorAlpha20,
    borderRadius: Radius.card,
    padding: 16,
    marginTop: 8,
  },
  dangerCopy: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    lineHeight: 18,
    marginTop: 10,
    marginBottom: 14,
  },
  deleteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.errorAlpha30,
    backgroundColor: Colors.errorAlpha10,
  },
  deleteBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.error,
    letterSpacing: 1.1,
  },
  deleteConfirmBtn: {
    marginTop: 16,
    paddingVertical: 14,
    borderRadius: Radius.inline,
    backgroundColor: Colors.error,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteConfirmBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.onAccent,
    letterSpacing: 1.1,
  },
  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 24, marginBottom: 16,
  },
  backBtn: {
    width: 36, height: 36, borderRadius: 18,
    backgroundColor: Colors.whiteAlpha04, borderWidth: 1, borderColor: Colors.whiteAlpha07,
    alignItems: 'center', justifyContent: 'center',
  },
  title: { fontFamily: FontFamily.bold, fontSize: FontSize.lg, color: Colors.white },
  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: 20, gap: 8 },
  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  categoryButton: { flexGrow: 1, flexBasis: '46%', minHeight: 56, flexDirection: 'row', gap: 9, alignItems: 'center', backgroundColor: Colors.bgCardSolid, borderColor: Colors.borderHi, borderWidth: 1, borderRadius: Radius.inline, paddingHorizontal: 13, paddingVertical: 10 },
  categoryButtonSelected: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  themeOptions: { flexDirection: 'row', gap: 8 },
  themeOption: { flex: 1, minHeight: 48, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.bgCardSolid, borderColor: Colors.borderHi, borderWidth: 1, borderRadius: Radius.inline, paddingHorizontal: 8 },
  themeOptionSelected: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  themeOptionLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.textSecondary },
  themeOptionLabelSelected: { color: Colors.onAccent },
  categoryLabel: { flex: 1, fontFamily: FontFamily.bold, fontSize: FontSize.xs, lineHeight: 18, color: Colors.textSecondary },
  categoryLabelSelected: { color: Colors.onAccent },
  notificationShortcut: { flexDirection: 'row', alignItems: 'center', minHeight: 68, padding: 14, borderRadius: Radius.card, borderWidth: 1, borderColor: Colors.borderHi, backgroundColor: Colors.bgCardSolid, gap: 12, marginBottom: 6 },
  notificationShortcutIcon: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: Colors.accentAlpha10 },
  notificationShortcutTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.md, color: Colors.white, marginBottom: 3 },
  notificationShortcutHint: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary, lineHeight: 17 },
  preferenceNotice: { fontFamily: FontFamily.medium, fontSize: FontSize.xs, lineHeight: 18, color: Colors.warning },

  // Dealer invite entry point
  inviteRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    backgroundColor: Colors.bgSecondary, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha07,
    padding: 14, marginTop: 16,
  },
  inviteIconWrap: {
    width: 28, height: 28, borderRadius: 9,
    backgroundColor: Colors.accentAlpha10, alignItems: 'center', justifyContent: 'center',
  },
  inviteRowText: { flex: 1, fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.white },

  // Section header
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 16, marginBottom: 10 },
  sectionIconWrap: {
    width: 26, height: 26, borderRadius: 8,
    backgroundColor: Colors.accentAlpha10, alignItems: 'center', justifyContent: 'center',
  },
  sectionLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.white, letterSpacing: 1.2 },

  // Card
  card: {
    backgroundColor: Colors.bgSecondary, borderRadius: Radius.card, borderWidth: 1, borderColor: Colors.whiteAlpha07,
    padding: 18, gap: 14,
  },
  cardDivider: { height: 1, backgroundColor: Colors.whiteAlpha07, marginHorizontal: -2 },

  // Field label
  fieldLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.iconMuted, letterSpacing: 1, marginBottom: 6 },
  fieldErrorText: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.error, marginTop: 6 },

  // Mobile forms get a full-width field each, not two narrow desktop columns.
  fieldRow: { flexDirection: 'column', gap: 14 },
  fieldWrap: { flex: 1 },
  fieldDividerV: { display: 'none' },
  fieldValueReadonly: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, color: Colors.textSecondary, paddingVertical: 10 },
  fieldInput: {
    fontFamily: FontFamily.regular, fontSize: FontSize.sm, color: Colors.white,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: Colors.whiteAlpha07,
  },

  // Avatar / photo upload
  avatarRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  avatarCircle: {
    width: 56, height: 56, borderRadius: 28,
    backgroundColor: Colors.whiteAlpha04, borderWidth: 1, borderColor: Colors.whiteAlpha10,
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  avatarImage: { width: 56, height: 56, borderRadius: 28 },
  avatarInitials: { fontFamily: FontFamily.bold, fontSize: FontSize.lg, color: Colors.textSecondary },
  avatarChangeText: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.accent },
  avatarHintText: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.iconMuted, marginTop: 2 },

  // Preference toggles
  toggleRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 4,
  },
  toggleTextWrap: { flex: 1, paddingRight: 12 },
  toggleTitle: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, color: Colors.textSecondary },

  // Password
  pwdInputWrap: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: Colors.whiteAlpha04, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha07,
    paddingHorizontal: 14, paddingVertical: 12, gap: 8,
  },
  pwdInput: { flex: 1, fontFamily: FontFamily.regular, fontSize: FontSize.size14, color: Colors.white },
  pwdRow: { flexDirection: 'row' },

  // Buttons
  saveBtn: {
    backgroundColor: Colors.accent, borderRadius: Radius.inline, height: 44,
    alignItems: 'center', justifyContent: 'center',
  },
  updatePwdBtn: {
    backgroundColor: Colors.darkBlue_1d2030, borderRadius: Radius.inline, height: 44,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1, borderColor: Colors.accent,
  },
  saveBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.onAccent, letterSpacing: 0.5 },
  saveBtnTextOnGround: { color: Colors.textPrimary },

  // Stripe
  payoutDesc: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, color: Colors.textSecondary, lineHeight: 18 },
  stripeConnected: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 },
  stripeConnectedText: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.success },
  stripeWarning: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 8,
    backgroundColor: Colors.warningAlpha08, borderRadius: Radius.inline, borderWidth: 1,
    borderColor: Colors.warningAlpha25, padding: 12,
  },
  stripeWarningText: { flex: 1, fontFamily: FontFamily.regular, fontSize: FontSize.size12, color: Colors.warning, lineHeight: 17 },
  stripeBtn: {
    backgroundColor: Colors.accent, borderRadius: Radius.inline, height: 44,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  stripeBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.onAccent, letterSpacing: 0.5 },
  stripeNote: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.iconMuted, textAlign: 'center', marginTop: -4 },

  // Bank details
  inputField: {
    backgroundColor: Colors.whiteAlpha04, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha07,
    paddingHorizontal: 14, paddingVertical: 12,
    fontFamily: FontFamily.regular, fontSize: FontSize.size14, color: Colors.white,
  },
  bankRow: { flexDirection: 'row' },
  bankSaveBtn: {
    backgroundColor: Colors.warning, borderRadius: Radius.inline, height: 44,
    alignItems: 'center', justifyContent: 'center',
  },

  // Address verification modal
  verifyModalBody: { padding: 20 },
  verifyStepTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.lg, color: Colors.white, marginBottom: 8 },
  verifyStepSub: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, color: Colors.textSecondary, lineHeight: 20, marginBottom: 20 },
  resendLinkText: { fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.textSecondary, textDecorationLine: 'underline' },
});
