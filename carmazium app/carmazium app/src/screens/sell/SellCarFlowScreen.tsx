import { PARTNER_DISCLOSURE, PARTNER_DISCLOSURE_SHA256 } from '../../lib/partnerDisclosure';
import { orderedVehicleImages, selectAutomaticVehicleCover } from '../../lib/vehicleCoverSelection';
import { faultDeclarationError, isNoKnownFaults, isUndeclaredFaults, NO_KNOWN_FAULTS } from '../../lib/sellerFaultDeclaration';
import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { useScrollLocked } from '../../lib/scrollLock';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  StatusBar, TextInput, ActivityIndicator, Alert,
  Switch, Dimensions, Platform, BackHandler, Linking,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons, MaterialCommunityIcons } from '@/components/BrandIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { FontFamily, FontSize } from '../../constants/typography';
import { Elevation, Radius } from '../../constants/spacing';
import { Colors, themeStatusBarStyle } from '../../constants/colors';
import { BODY_TYPE_ICONS } from '../../constants/bodyTypes';
import { VEHICLE_FEATURE_GROUPS } from '../../data/vehicleFeatures';
import { normalizeNativeTransmission, normalizeNativeBodyType, normalizeNativeRegistration, type NativeVehicleType } from '../../lib/sellerVehicleSpecs';
import { IconButton } from '../../components/IconButton';
import { KeyboardStickyView } from '../../components/KeyboardStickyView';
import { apiClient } from '../../lib/apiClient';
import { createNativeWorkspaceScope, bindNativeWorkspaceOperations, bindNativeWorkspaceAlert } from '../../lib/nativeWorkspaceScope';
import { useAuthStore } from '../../store/authStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { convertAndCompress, deletePublicStorageObject, uploadToStorage } from '../../lib/storageHelper';
import { useSellWizardStore, loadSellWizardDraftForUser, recoverPreviousSellerDraftForUser, bindSellWizardDraftToWorkspace, hasNativeSellerDraft, EMPTY_SELL_DRAFT, type SellWizardDraft } from '../../lib/sellWizardStore';
import { nativeDraftStepOneComplete } from '../../lib/nativeSellerDraftReadiness';
import { parseNativeAuctionLocalStart, nativeScheduledStartIsValid, nativeAuctionDraftReady } from '../../lib/nativeAuctionDraft';
import { haptics } from '../../lib/haptics';
import { useStripe } from '@stripe/stripe-react-native';
import { createPaymentSheet } from '../../lib/paymentsApi';
import { SellerDamageEditor } from '../../components/damage/SellerDamageEditor';
import {
  restoreNativeDamageDraft, nativeDamageDraftFields,
  assertNativeDamageBinding, prepareNativeDamageSave, getNativeDamageCreateFields,
  type DamageEntry, type NativeDamageDraftState,
} from '../../lib/nativeDamageRecords';
import { getDamageCapabilities, getDamageReport } from '../../lib/damageApi';
import {
  resolveDamageDraftProvenance, damageSchemaKind, withoutDamageCreateIntent,
  type DamageCapabilities,
} from '../../lib/damageModelContract';
import { validateNativeSellerCanonicalDamage, inspectNativeSellerCreateResponse, resolveNativeSellerCreatedDamage, buildNativeSellerSavedDraft } from '../../lib/nativeSellerDamageFlow';
import {
  convertAuctionToRetail,
  getRawListingById,
  getRetailConversionCandidate,
  type RetailConversionCandidate,
} from '../../lib/listingsApi';
import { CAR_MAKES, getModelsForMake } from '../../data/carData';
import type { OfficialVehicleData } from '../../data/listings';
import { BottomSheet } from '../../components/BottomSheet';
import * as Location from 'expo-location';
import { getAuctionOpeningBid, getAuctionReserveGuide } from '../../lib/auctionPricing';
import { getVehicleValuation, type VehicleValuation } from '../../lib/valuationApi';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Layout } from '../../constants/layout';
import {
  encodeVehicleImageCategory,
  parseVehicleImageMetadata,
  type VehicleImageCategory,
} from '../../lib/vehicleImageMetadata';

// ─── Types ────────────────────────────────────────────────────────────────────

type Step = 1 | 2 | 3 | 4 | 5;

interface DvlaData {
  officialVehicleData?: OfficialVehicleData;
  make?: string; model?: string; colour?: string; primaryColour?: string; year?: number;
  engineSize?: number; fuelType?: string; transmission?: string;
  variant?: string; bodyType?: string; driveType?: string;
  doors?: number; seats?: number; bhp?: number; engineDescription?: string;
  specEnrichment?: {
    confidence: 'LOW' | 'MEDIUM' | 'HIGH';
    matchBasis: 'EXACT_REGISTRATION' | 'PROFILE_CONSENSUS' | 'NONE';
    evidenceCount: number;
    source: 'AI_LIVE_WEB';
  };
  euroStandard?: string; co2Emissions?: number; motStatus?: string;
  taxStatus?: string; motExpiryDate?: string; taxDueDate?: string;
  markedForExport?: boolean; monthOfFirstRegistration?: string;
  wheelplan?: string; typeApproval?: string; dateOfLastV5CIssued?: string; firstUsedDate?: string;
  motHistory?: Array<{
    completedDate: string;
    testResult: 'PASSED' | 'FAILED';
    expiryDate?: string;
    odometerValue?: string;
    odometerUnit?: string;
    motTestNumber: string;
    defects?: Array<{ text: string; type: 'ADVISORY' | 'MINOR' | 'MAJOR' | 'DANGEROUS'; dangerous: boolean }>;
  }>;
}

function createValuationJourneyId(): string {
  // This is a correlation key, not an authentication secret. Keep UUID-v4
  // shape so the shared backend DTO validates web and native consistently.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, char => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}


// ─── Constants ────────────────────────────────────────────────────────────────

// Full parity with web's FuelType enum (ListingWizard.tsx) — was missing 9 of
// 14 values, silently blocking sellers with e.g. an LPG or hydrogen car from
// listing accurately.
/** Hard upload maximum shared by web, mobile and CreateListingDto. */
const MAX_PHOTOS = 100;
/** The count worth coaching sellers toward, which is a different number and
 *  should not double as the tracker's maximum. */
const RECOMMENDED_PHOTOS = 20;
/** Hard minimum before a listing can be published. The backend rejects publish
 *  with a 400 below this (`listings.service.ts:940-945`) and the guard runs
 *  before the badge-tier branch, so it applies to auctions too, not just paid
 *  classifieds. Web enforces the same number at its Media step
 *  (`ListingWizard.tsx:611`). Mobile previously only blocked at zero, so a
 *  seller with 1-9 photos was charged the listing fee and *then* had publish
 *  400 on them (SELL-005). */
const MIN_PHOTOS = 10;

function nativeQuoteKey(input: {
  vrm?: string; make?: string; model?: string; year?: string | number;
  mileage?: string | number; listingId?: string | null;
}): string {
  return [
    (input.vrm ?? '').replace(/\s/g, '').toUpperCase(),
    (input.make ?? '').trim().toUpperCase(),
    (input.model ?? '').trim().toUpperCase(),
    String(input.year ?? ''),
    String(input.mileage ?? '').replace(/[^0-9]/g, ''),
    input.listingId ?? '',
  ].join('|');
}

function validServerQuote(quote?: VehicleValuation): quote is VehicleValuation {
  return !!quote
    && Number.isFinite(quote.auction?.marketValue)
    && quote.auction.marketValue > 0
    && Number.isFinite(quote.retail?.suggestedAsking)
    && quote.retail.suggestedAsking > 0;
}

/** Shape returned by `POST /listings/:id/publish`
 *  (`backend/src/listings/listings.service.ts:933`). `activated` is only true
 *  when the listing was already ACTIVE — a DRAFT that publishes successfully
 *  comes back as `{ activated: false, pendingReview: true }`. */
type PublishResult = { activated: boolean; requiresPayment?: boolean; pendingReview?: boolean; paymentConfirmationPending?: boolean };

const FUEL_TYPES = [
  { v: 'PETROL', l: 'Petrol' }, { v: 'DIESEL', l: 'Diesel' },
  { v: 'ELECTRIC', l: 'Electric' }, { v: 'HYBRID', l: 'Hybrid' },
  { v: 'PETROL_HYBRID', l: 'Petrol Hybrid' }, { v: 'DIESEL_HYBRID', l: 'Diesel Hybrid' },
  { v: 'PLUGIN_HYBRID', l: 'Plug-in Hybrid' },
  { v: 'PETROL_PLUGIN_HYBRID', l: 'Petrol Plug-in Hybrid' },
  { v: 'DIESEL_PLUGIN_HYBRID', l: 'Diesel Plug-in Hybrid' },
  { v: 'LPG', l: 'LPG' }, { v: 'BI_FUEL', l: 'Bi Fuel' },
  { v: 'NATURAL_GAS', l: 'Natural Gas' }, { v: 'HYDROGEN_CELL', l: 'Hydrogen' },
  { v: 'UNLISTED', l: 'Unlisted' },
];
const TRANSMISSIONS = [
  { v: 'AUTOMATIC', l: 'Automatic' }, { v: 'MANUAL', l: 'Manual' },
  // Was 'SEMI_AUTO' — the backend's Transmission enum only accepts
  // SEMI_AUTOMATIC, so selecting this used to fail listing submission.
  { v: 'SEMI_AUTOMATIC', l: 'Semi-Auto' }, { v: 'CVT', l: 'CVT' },
];
// Values match web's ListingWizard.tsx exactly (raw display strings, not
// enum codes — the backend DTO has no enum for either field, just
// @IsString(), so web's literal strings are the real contract). Mobile used
// to send '4x4'/'FULL_MAIN_DEALER'-style values that never matched what web
// wrote, silently breaking edit-prefill pill highlighting and any
// buyer-facing display expecting web's format.
const DRIVE_TYPES = [
  { v: 'FWD', l: 'FWD' }, { v: 'RWD', l: 'RWD' },
  { v: 'AWD', l: 'AWD' }, { v: '4WD', l: '4WD' },
];
const SERVICE_HISTORY_OPTS = [
  { v: 'Full Main Dealer', l: 'Full Main Dealer' },
  { v: 'Full Independent', l: 'Full Independent' },
  { v: 'Partial', l: 'Partial' }, { v: 'None', l: 'None' },
];
const CONDITIONS = [
  { v: 'EXCELLENT', l: 'Excellent' }, { v: 'GOOD', l: 'Good' },
  { v: 'FAIR', l: 'Fair' }, { v: 'POOR', l: 'Poor' },
];
const OWNERS_OPTIONS = [
  { v: '1', l: '1 Owner' }, { v: '2', l: '2 Owners' }, { v: '3', l: '3 Owners' },
  { v: '4', l: '4 Owners' }, { v: '5+', l: '5+ Owners' },
];
const BANNER_LABELS = [
  'Special Offer', 'Limited Time Offer', "Manager's Special", 'Below Market Value',
  'Weekend Deal', '5% Discount', '10% Discount', '15% Discount', 'Save £500', 'Save £1,000',
];
const RELATIONSHIP_OPTIONS = [
  'Son', 'Daughter', 'Sibling', 'Spouse', 'Executor of Will', 'Solicitor', 'Other',
];
// Matches web's NOT_OWNER_RELATIONSHIP_OPTIONS exactly (ListingWizard.tsx) —
// distinct from RELATIONSHIP_OPTIONS above, which is for the departed/estate
// sale case, a different question with a different option set.
const NOT_OWNER_RELATIONSHIP_OPTIONS = [
  'Family member', 'Friend', 'Employer', "Selling with owner's permission", 'Other',
];
const EURO_STANDARDS = ['EURO_4', 'EURO_5', 'EURO_6', 'EURO_6D'];
const WRITE_OFF_CATS = [
  { v: 'NONE', l: 'None' }, { v: 'CAT_S', l: 'Cat S' },
  { v: 'CAT_N', l: 'Cat N' }, { v: 'CAT_B', l: 'Cat B' },
  { v: 'CAT_A', l: 'Cat A' },
];
// Source of truth for body-type icons app-wide — see src/constants/bodyTypes.ts
const BODY_TYPES = BODY_TYPE_ICONS.map(b => ({ v: b.value, l: b.label, icon: b.icon }));
const HGV_BODY_TYPES = [
  { v: 'HGV_TRACTOR_UNIT', l: 'Tractor Unit', icon: 'van-utility' },
  { v: 'HGV_BOX', l: 'Box', icon: 'van-utility' },
  { v: 'HGV_CURTAIN_SIDER', l: 'Curtain Sider', icon: 'van-utility' },
  { v: 'HGV_FLATBED', l: 'Flatbed', icon: 'car-pickup' },
  { v: 'HGV_TIPPER', l: 'Tipper', icon: 'car-pickup' },
  { v: 'HGV_DROPSIDE', l: 'Dropside', icon: 'car-pickup' },
  { v: 'HGV_TANKER', l: 'Tanker', icon: 'van-utility' },
  { v: 'HGV_REFRIGERATED', l: 'Refrigerated', icon: 'van-utility' },
  { v: 'HGV_CAR_TRANSPORTER', l: 'Car Transporter', icon: 'car-pickup' },
];

const BADGES = [
  {
    id: 'FREE' as const, label: 'Auction', price: 'Free',
    sub: '£0 seller listing fee',
    listingType: 'AUCTION' as const,
    features: ['24-hour auction', 'Verified Traders can bid', '£100 seller reward after approved handover'],
    negative: [],
    accent: Colors.lightOrange_f97316,
  },
  {
    id: 'BASIC' as const, label: 'Basic', price: '£1',
    sub: 'One-off · advertised until sold',
    listingType: 'CLASSIFIED' as const,
    features: ['Public marketplace listing', 'Offer range system', 'Vehicle history check optional'],
    negative: [],
    accent: Colors.white,
  },
  {
    id: 'STANDARD' as const, label: 'Standard', price: '£10',
    sub: 'Vehicle history report included',
    listingType: 'CLASSIFIED' as const,
    features: ['Everything in Basic', 'Vehicle history report included', 'Standard package badge'],
    negative: [],
    accent: Colors.infoBlue,
  },
  {
    id: 'PREMIUM' as const, label: 'Premium', price: '£25',
    sub: 'Vehicle history report + 28-day Featured Boost included',
    listingType: 'CLASSIFIED' as const,
    features: ['Everything in Standard, including a vehicle history report', 'Premium listing badge and presentation', 'Featured Boost included for 28 days'],
    negative: [],
    accent: Colors.warning,
  },
];

type BadgeTier = 'FREE' | 'BASIC' | 'STANDARD' | 'PREMIUM';
const { width: SW } = Dimensions.get('window');

// ─── Small helper components ──────────────────────────────────────────────────

const SL = ({ label, required }: { label: string; required?: boolean }) => (
  <Text style={s.sectionLabel}>{label}{required ? ' *' : ''}</Text>
);

function FieldInput({
  label, value, onChange, placeholder, keyboardType, multiline, required, hint, error
}: {
  label: string; value: string; onChange: (v: string) => void;
  placeholder?: string; keyboardType?: any; multiline?: boolean;
  required?: boolean; hint?: string; error?: string;
}) {
  return (
    <View style={{ marginBottom: 16 }}>
      <SL label={label} required={required} />
      {hint ? <Text style={s.fieldHint}>{hint}</Text> : null}
      <TextInput
        style={[s.input, multiline && { height: 100, textAlignVertical: 'top', paddingTop: 12 }, error ? { borderColor: Colors.error } : null]}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={Colors.inputPlaceholder}
        keyboardType={keyboardType}
        multiline={multiline}
        autoCorrect={false}
      />
      {error ? <Text style={s.inlineError}>{error}</Text> : null}
    </View>
  );
}

// Searchable select-or-type field — used for Make/Model (mobile-production-
// readiness-plan.md F26). Web's equivalent is an HTML <select> with an
// "__other__" sentinel that reveals a free-text input; this adapts the same
// pick-from-list-or-type-your-own idea to a touch UI: a BottomSheet with a
// search box, a filtered list of known options, and an always-available
// "Use '<query>'" row so a value that isn't in the list (or an empty
// options list entirely, e.g. Model before Make is set to something with no
// known models) can still be entered directly.
function PickerField({
  label, value, onChange, options, placeholder, required, hint, error, disabled,
}: {
  label: string; value: string; onChange: (v: string) => void;
  options: string[]; placeholder?: string; required?: boolean;
  hint?: string; error?: string; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const filtered = query.trim()
    ? options.filter(o => o.toLowerCase().includes(query.trim().toLowerCase()))
    : options;
  const exactMatch = options.some(o => o.toLowerCase() === query.trim().toLowerCase());

  const openSheet = () => {
    if (disabled) return;
    setQuery('');
    setOpen(true);
  };

  const select = (v: string) => {
    onChange(v);
    setOpen(false);
  };

  return (
    <View style={{ marginBottom: 16 }}>
      <SL label={label} required={required} />
      {hint ? <Text style={s.fieldHint}>{hint}</Text> : null}
      <TouchableOpacity
        style={[s.input, s.pickerFieldInput, error ? { borderColor: Colors.error } : null, disabled && { opacity: 0.5 }]}
        onPress={openSheet}
        activeOpacity={0.7}
        disabled={disabled}
      >
        <Text style={value ? s.pickerFieldValue : s.pickerFieldPlaceholder} numberOfLines={1}>
          {value || placeholder}
        </Text>
        <Ionicons name="chevron-down" size={16} color={Colors.textSecondary} />
      </TouchableOpacity>
      {error ? <Text style={s.inlineError}>{error}</Text> : null}

      <BottomSheet visible={open} onClose={() => setOpen(false)} title={label.replace(' *', '')} avoidKeyboard>
        <TextInput
          style={s.pickerSearchInput}
          value={query}
          onChangeText={setQuery}
          placeholder={options.length ? 'Search or type your own…' : 'Type it in…'}
          placeholderTextColor={Colors.inputPlaceholder}
          autoCorrect={false}
          autoFocus
        />
        <ScrollView style={{ maxHeight: 320 }} keyboardShouldPersistTaps="handled">
          {!!query.trim() && !exactMatch && (
            <TouchableOpacity style={s.pickerOptionRow} onPress={() => select(query.trim())} activeOpacity={0.7}>
              <Ionicons name="add-circle-outline" size={16} color={Colors.accent} />
              <Text style={[s.pickerOptionText, { color: Colors.accent }]}>Use "{query.trim()}"</Text>
            </TouchableOpacity>
          )}
          {filtered.map(opt => (
            <TouchableOpacity key={opt} style={s.pickerOptionRow} onPress={() => select(opt)} activeOpacity={0.7}>
              <Text style={s.pickerOptionText}>{opt}</Text>
              {value === opt && <Ionicons name="checkmark" size={16} color={Colors.accent} />}
            </TouchableOpacity>
          ))}
          {!filtered.length && !query.trim() && (
            <Text style={s.pickerEmptyText}>No preset list for this — type your own above.</Text>
          )}
        </ScrollView>
      </BottomSheet>
    </View>
  );
}

function PillRow<T extends string>({
  label, options, value, onSelect, required, error
}: {
  label: string; options: { v: T; l: string }[]; value: T | '';
  onSelect: (v: T) => void; required?: boolean; error?: string;
}) {
  return (
    <View style={{ marginBottom: 16 }}>
      <SL label={label} required={required} />
      <ScrollView horizontal
        style={Layout.hScroll} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {options.map(o => (
          <TouchableOpacity
            key={o.v}
            style={[s.pill, value === o.v && s.pillActive]}
            onPress={() => onSelect(o.v)}
            activeOpacity={0.7}
          >
            <Text style={[s.pillText, value === o.v && s.pillTextActive]}>{o.l}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
      {error ? <Text style={s.inlineError}>{error}</Text> : null}
    </View>
  );
}

function FaultDeclarationField({ kind, value, onChange, error }: {
  kind: 'mechanical' | 'electrical'; value: string; onChange: (value: string) => void; error?: string;
}) {
  const [detailsRequested, setDetailsRequested] = useState(false);
  const noFaults = isNoKnownFaults(value);
  const undeclared = isUndeclaredFaults(value);
  const showDetails = !noFaults && (detailsRequested || (!!value.trim() && !undeclared));
  return (
    <View>
      {undeclared && <Text>This older listing says “Not declared by seller”. Please answer the question when updating it.</Text>}
      <PillRow label={`KNOWN ${kind.toUpperCase()} PROBLEMS`} required
        options={[{ v: 'NO', l: 'No known faults' }, { v: 'YES', l: 'Yes — describe faults' }]}
        value={noFaults ? 'NO' : showDetails ? 'YES' : ''}
        onSelect={answer => {
          setDetailsRequested(answer === 'YES');
          if (answer === 'NO') onChange(NO_KNOWN_FAULTS);
          else if (noFaults || undeclared) onChange('');
        }} error={!showDetails ? error : undefined} />
      {showDetails && <FieldInput label={`DESCRIBE KNOWN ${kind.toUpperCase()} FAULTS`} required
        value={value} onChange={text => { setDetailsRequested(true); onChange(text.slice(0, 2000)); }} multiline
        placeholder={kind === 'mechanical'
          ? 'e.g. clutch judder, suspension knock, oil leak or gearbox noise'
          : 'e.g. warning light, parking sensor, battery, window or infotainment fault'}
        error={error} />}
    </View>
  );
}

function YesNoRow({
  label, value, onChange, required, error
}: {
  label: string; value: boolean | null;
  onChange: (v: boolean) => void; required?: boolean; error?: string;
}) {
  return (
    <View style={{ marginBottom: 16 }}>
      <SL label={label} required={required} />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {[true, false].map(b => (
          <TouchableOpacity
            key={String(b)}
            style={[s.yesno, value === b && s.yesnoActive]}
            onPress={() => onChange(b)}
            activeOpacity={0.7}
          >
            <Text style={[s.yesnoText, value === b && s.yesnoTextActive]}>{b ? 'Yes' : 'No'}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {error ? <Text style={s.inlineError}>{error}</Text> : null}
    </View>
  );
}

function DVLAField({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.dvlaField}>
      <Text style={s.dvlaFieldLabel}>{label}</Text>
      <Text style={s.dvlaFieldValue}>{value || '—'}</Text>
    </View>
  );
}

function SectionBox({ title, children, accent, action, onLayout }: {
  title: string; children: React.ReactNode; accent?: string; action?: React.ReactNode;
  onLayout?: (event: any) => void;
}) {
  return (
    <View style={s.sectionBox} onLayout={onLayout}>
      <View style={[s.sectionBoxHeader, accent ? { borderLeftColor: accent } : {}]}>
        <Text style={s.sectionBoxTitle}>{title}</Text>
        {action && <View style={{ marginLeft: 'auto' }}>{action}</View>}
      </View>
      <View style={s.sectionBoxBody}>{children}</View>
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

const SELL_NATIVE_ALERT = Alert;
const SELL_WORKSPACE_OPERATIONS = { apiClient, convertAndCompress, uploadToStorage,
  deletePublicStorageObject, convertAuctionToRetail, getRawListingById,
  getRetailConversionCandidate, createPaymentSheet, selectAutomaticVehicleCover, getDamageCapabilities, getDamageReport };

export const SellCarFlowScreen: React.FC<{ navigation?: any; route?: any }> = props => {
  const ownerId = useAuthStore(state => state.isAuthenticated ? state.user?.id ?? null : null);
  const authLoading = useAuthStore(state => state.isLoading);
  const generation = useWorkspaceStore(state => state.generation);
  const workspaceOwner = useWorkspaceStore(state => state.userId);
  if (authLoading || !ownerId || workspaceOwner !== ownerId) return <View style={s.editLoadingWrap}>
    <ActivityIndicator color={Colors.accent} /><Text style={s.editLoadingText}>Preparing your listing workspace…</Text>
  </View>;
  const identityKey = JSON.stringify([ownerId, generation, props.route?.key, props.route?.params?.listingId ?? 'fresh']);
  return <SellCarFlowContent key={identityKey} {...props} />;
};

const SellCarFlowContent: React.FC<{ navigation?: any; route?: any }> = ({ navigation, route }) => {
  const workspaceScope = useRef(createNativeWorkspaceScope()).current;
  const sellerMountedRef = useRef(true);
  useLayoutEffect(() => {
    sellerMountedRef.current = true;
    return () => { sellerMountedRef.current = false; };
  }, []);
  const sellerIsCurrent = useCallback(() => {
    const auth = useAuthStore.getState();
    return sellerMountedRef.current && workspaceScope.isCurrent() && auth.isAuthenticated && !auth.isLoading
      && auth.user?.id === workspaceScope.snapshot.userId;
  }, [workspaceScope]);
  const assertSellerCurrent = useCallback(() => {
    workspaceScope.assertCurrent();
    if (!sellerIsCurrent()) throw new Error('This listing form or account has changed. Reopen the saved draft to continue.');
  }, [workspaceScope, sellerIsCurrent]);
  const sellerScope = useMemo(() => ({ ...workspaceScope, isCurrent: sellerIsCurrent, assertCurrent: assertSellerCurrent }),
    [workspaceScope, sellerIsCurrent, assertSellerCurrent]);
  const Alert = useMemo(() => {
    const bound = bindNativeWorkspaceAlert(sellerScope, SELL_NATIVE_ALERT);
    return { ...bound, alert: (...args: Parameters<typeof SELL_NATIVE_ALERT.alert>) => {
      const [alertTitle, message, buttons, options] = args;
      bound.alert(alertTitle, message, buttons?.map(button => ({ ...button,
        onPress: button.onPress ? () => { if (sellerScope.isCurrent()) button.onPress?.(); } : undefined,
      })), options);
    } };
  }, [sellerScope]);
  const { apiClient, convertAndCompress, uploadToStorage, deletePublicStorageObject,
    convertAuctionToRetail, getRawListingById, getRetailConversionCandidate, createPaymentSheet, selectAutomaticVehicleCover, getDamageCapabilities, getDamageReport } =
    useMemo(() => bindNativeWorkspaceOperations(sellerScope, SELL_WORKSPACE_OPERATIONS), [sellerScope]);
  // Paused while a finger is on the 3D damage viewer (lib/scrollLock.ts).
  const scrollLocked = useScrollLocked();
  const insets = useSafeAreaInsets();
  const stripe = useStripe();
  const { initPaymentSheet, presentPaymentSheet } = useMemo(() => bindNativeWorkspaceOperations(sellerScope, {
    initPaymentSheet: stripe.initPaymentSheet, presentPaymentSheet: stripe.presentPaymentSheet,
  }), [sellerScope, stripe.initPaymentSheet, stripe.presentPaymentSheet]);
  const [step, setStep] = useState<Step>(1);
  const [showDvlaDetails, setShowDvlaDetails] = useState(false);
  // Show the same two safe choices as web when this registration already has
  // a running Auction. Cancellation is never the default.
  const [auctionRetailChoice, setAuctionRetailChoice] = useState<RetailConversionCandidate | null>(null);
  const [auctionRetailConfirmCancel, setAuctionRetailConfirmCancel] = useState(false);
  const retailChoiceResolverRef = useRef<((choice: 'KEEP_BOTH' | 'CONVERT' | null) => void) | null>(null);
  const [showExtraSpecs, setShowExtraSpecs] = useState(false);
  const currentUserId = useAuthStore(state => state.isAuthenticated ? state.user?.id : null);
  const [accountNoticeState,setAccountNoticeState] = useState<{userId:string;accepted:boolean}|null>(null);
  const accountNoticeRoute = !!accountNoticeState && accountNoticeState.userId === currentUserId;
  useEffect(()=>{
    let active=true;setAccountNoticeState(null);
    if(currentUserId) apiClient<{data:{accountNotice?:{accepted:boolean}|null}}>('/legal/terms/status')
      .then(r=>{if(active&&r.data.accountNotice)setAccountNoticeState({userId:currentUserId,accepted:r.data.accountNotice.accepted});}).catch(()=>{});
    return()=>{active=false;};
  },[currentUserId]);


  // Route-derived edit identity is needed by valuation as well as draft save.
  // Keep it above effects that may reference the current listing id.
  const editListingId: string | null = route?.params?.listingId ?? null;
  const editMode = !!editListingId;
  // Carry the website-style valuation prefill into the existing wizard.
  // Never override a listing being edited or the seller's saved draft flow.
  const landingPrefill = editListingId ? undefined : route?.params?.prefill;
  const landingListingType = !editListingId ? route?.params?.listingType : undefined;

  // ── Step 1 — Vehicle Details ──
  const [vehicleType, setVehicleType] = useState<'CAR' | 'HGV' | 'MOTORCYCLE'>('CAR');
  const [vrm, setVrm] = useState(() => landingPrefill?.vrm || '');
  const [dvlaLoading, setDvlaLoading] = useState(false);
  const [dvlaFetched, setDvlaFetched] = useState(false);
  const lookupRequestRef = useRef(0);
  const currentVrmRef = useRef('');
  const vehicleTypeRef = useRef<NativeVehicleType>('CAR');
  // DVLA / Registration & Compliance
  const [vin, setVin] = useState('');
  const [make, setMake] = useState(() => landingPrefill?.make || '');
  const [model, setModel] = useState(() => landingPrefill?.model || '');
  const [year, setYear] = useState(() => landingPrefill?.year ? String(landingPrefill.year) : '');
  const [motStatus, setMotStatus] = useState(() => landingPrefill?.motStatus || '');
  const [motExpiry, setMotExpiry] = useState(() => landingPrefill?.motExpiryDate || '');
  const [taxStatus, setTaxStatus] = useState(() => landingPrefill?.taxStatus || '');
  const [taxDue, setTaxDue] = useState(() => landingPrefill?.taxDueDate || '');
  const [firstRegistered, setFirstRegistered] = useState(() => landingPrefill?.monthOfFirstRegistration || '');
  const [firstUsedDate, setFirstUsedDate] = useState(() => landingPrefill?.firstUsedDate || '');
  const [lastV5C, setLastV5C] = useState(() => landingPrefill?.dateOfLastV5CIssued || '');
  const [wheelplan, setWheelplan] = useState(() => landingPrefill?.wheelplan || '');
  const [typeApproval, setTypeApproval] = useState(() => landingPrefill?.typeApproval || '');
  // DVSA MOT history is saved to the listing for buyer viewing. Historical
  // MOT mileage must never replace seller-entered current mileage.
  const [officialVehicleData, setOfficialVehicleData] = useState<OfficialVehicleData | undefined>(() => landingPrefill?.officialVehicleData);
  const [motHistory, setMotHistory] = useState<import('../../data/listings').NativeMotTest[]>(
    () => landingPrefill?.motHistory ?? [],
  );
  // Model Details
  const [variant, setVariant] = useState(() => landingPrefill?.variant || '');
  const [driveType, setDriveType] = useState(() => landingPrefill?.driveType || '');
  const [serviceHistory, setServiceHistory] = useState('');
  const [mechanicalIssues, setMechanicalIssues] = useState('');
  const [electricalIssues, setElectricalIssues] = useState('');
  const [numberOfKeys, setNumberOfKeys] = useState('');
  // Performance
  const [zeroTo60, setZeroTo60] = useState('');
  const [topSpeed, setTopSpeed] = useState('');
  const [torque, setTorque] = useState('');
  const [combinedMpg, setCombinedMpg] = useState('');
  const [extraUrbanMpg, setExtraUrbanMpg] = useState('');
  // Body & Location
  const [bodyType, setBodyType] = useState(
    () => normalizeNativeBodyType(landingPrefill?.bodyType, 'CAR') || '',
  );
  const isCaravan = bodyType === 'CARAVAN';
  const isLeisure = isCaravan || bodyType === 'CAMPERVAN' || bodyType === 'MOTORHOME';

  const selectCaravanBodyType = () => {
    if (bodyType === 'CARAVAN') return;
    if (editListingId || hpiDraftListingId) {
      Alert.alert('Saved vehicle identity', 'Start a fresh listing to enter a different vehicle.');
      return;
    }
    if (!chooseVehicleShape('CAR', 'CARAVAN')) return;
    // Clear motor-vehicle lookup data; never invent a caravan registration.
    setVrm('');
    setVin('');
    setMake('');
    setModel('');
    setYear('');
    setPriceAsking('');
    setPriceMin('');
    currentVrmRef.current = '';
    setMileage('');
    setFuelType('');
    setTransmission('');
    setEngineSize('');
    setBhp('');
    setMotStatus('');
    setMotExpiry('');
    setTaxStatus('');
    setTaxDue('');
    setMotHistory([]);
    setOfficialVehicleData(undefined);
    setBaseValuation(null);
    setValuation(null);
    setValuationError(null);
    setValuationLoading(false);
    setBadgeTier('BASIC');
  };
  const [location, setLocation] = useState('');
  const [locatingMe, setLocatingMe] = useState(false);
  // Technical Specs
  const [mileage, setMileage] = useState(() => landingPrefill?.mileage != null ? String(landingPrefill.mileage) : '');
  const [fuelType, setFuelType] = useState(() => landingPrefill?.fuelType || '');
  const [transmission, setTransmission] = useState(() => normalizeNativeTransmission(landingPrefill?.transmission) || '');
  const [colour, setColour] = useState(() => landingPrefill?.color || '');
  const [engineSize, setEngineSize] = useState(() => landingPrefill?.engineSize != null ? String(landingPrefill.engineSize) : '');
  const [bhp, setBhp] = useState(() => landingPrefill?.bhp != null ? String(landingPrefill.bhp) : '');
  const [doors, setDoors] = useState(() => landingPrefill?.doors != null ? String(landingPrefill.doors) : '');
  const [seats, setSeats] = useState(() => landingPrefill?.seats != null ? String(landingPrefill.seats) : '');
  // UK Compliance
  const [ulezCompliant, setUlezCompliant] = useState<boolean | null>(null);
  const [euroStandard, setEuroStandard] = useState(() => landingPrefill?.euroStandard || '');
  const [co2Emissions, setCo2Emissions] = useState(() => landingPrefill?.co2Emissions != null ? String(landingPrefill.co2Emissions) : '');
  // Features & Description
  const [features, setFeatures] = useState<string[]>([]);
  const [featureSearch, setFeatureSearch] = useState('');
  const [title, setTitle] = useState(() => landingPrefill?.make && landingPrefill?.model
    ? [landingPrefill.year, landingPrefill.make, landingPrefill.model, landingPrefill.variant].filter(Boolean).join(' ')
    : '');
  const [description, setDescription] = useState('');
  const [aiGenerating, setAiGenerating] = useState(false);
  // Ownership
  const [owners, setOwners] = useState('');
  const [isImported, setIsImported] = useState(false);
  const [markedForExport, setMarkedForExport] = useState<boolean | null>(() => landingPrefill?.markedForExport ?? null);
  const [condition, setCondition] = useState('');
  const [isDepartedSale, setIsDepartedSale] = useState(false);
  const [departedRelSelect, setDepartedRelSelect] = useState('');
  const [departedRelOther, setDepartedRelOther] = useState('');
  const departedRelationship = departedRelSelect === 'Other' ? departedRelOther : departedRelSelect;
  // Legal declarations
  const [writeOffCat, setWriteOffCat] = useState('');
  const [stolenRecovered, setStolenRecovered] = useState<boolean | null>(null);
  const [outstandingFinance, setOutstandingFinance] = useState<boolean | null>(null);
  const [isLegalKeeper, setIsLegalKeeper] = useState<boolean | null>(null);
  const [notOwnerRelSelect, setNotOwnerRelSelect] = useState('');
  const [notOwnerRelOther, setNotOwnerRelOther] = useState('');
  const notOwnerRelationship = notOwnerRelSelect === 'Other' ? notOwnerRelOther : notOwnerRelSelect;
  const [declAcknowledged, setDeclAcknowledged] = useState(false);

  // ── Step 2 — Media ──
  const [photoTab, setPhotoTab] = useState<'Exterior' | 'Interior' | 'Damage'>('Exterior');
  const [exteriorImages, setExteriorImages] = useState<string[]>([]);
  const [interiorImages, setInteriorImages] = useState<string[]>([]);
  const [damageImages, setDamageImages] = useState<string[]>([]);
  const [damageRecords, setDamageRecords] = useState<DamageEntry[]>([]);
  const [damageDraft, setDamageDraft] = useState<NativeDamageDraftState>(() => restoreNativeDamageDraft({}));
  const [damageReady, setDamageReady] = useState(false);
  const [damageSetupError, setDamageSetupError] = useState<string | null>(null);
  const [damageInitAttempt, setDamageInitAttempt] = useState(0);
  const [damageCapabilities, setDamageCapabilities] = useState<DamageCapabilities | null>(null);
  const damageBoundListingIdRef = useRef<string | undefined>(undefined);
  const damageCompletedRef = useRef(false);
  const currentDamageState: NativeDamageDraftState = { ...damageDraft, records: damageRecords };

  const [damageLoadFailed,setDamageLoadFailed]=useState(false);
  const [damageEditorPending,setDamageEditorPending]=useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoOrder, setPhotoOrder] = useState<string[]>([]);
  const [coverSelectionMessage, setCoverSelectionMessage] = useState('');
  const [videoUrls, setVideoUrls] = useState<string[]>([]);
  const [videoInput, setVideoInput] = useState('');

  // URLs already referenced by a saved/HPI draft listing are staged for
  // deletion: remove them from the form first, then the nightly orphan cleanup
  // deletes the physical object only after the listing PATCH no longer references it.
  const backendReferencedPhotoSourcesRef = useRef<Set<string>>(new Set());
  const newlyUploadedPhotoSourcesRef = useRef<Set<string>>(new Set());

  // ── Step 3 — Pricing ──
  const [priceMin, setPriceMin] = useState('');
  const [priceAsking, setPriceAsking] = useState('');
  const [bannerLabel, setBannerLabel] = useState('');
  const [deliveryAvailable, setDeliveryAvailable] = useState(false);
  const [deliveryMaxMiles, setDeliveryMaxMiles] = useState('');
  const [deliveryPricePerMile, setDeliveryPricePerMile] = useState('');
  const [badgeTier, setBadgeTier] = useState<BadgeTier>(landingListingType === 'AUCTION' ? 'FREE' : !editListingId && ['BASIC','STANDARD','PREMIUM'].includes(route?.params?.badgeTier || '') ? route.params.badgeTier as BadgeTier : 'BASIC');
  const [listingType, setListingType] = useState<'CLASSIFIED' | 'AUCTION'>(
    landingListingType === 'AUCTION' ? 'AUCTION' : 'CLASSIFIED',
  );
  // Reuse the exact server-issued quote from SellLanding for this vehicle.
  // Revalidate its identity in Step 3 if the seller edits vehicle details.
  const initialServerQuote = validServerQuote(landingPrefill?.valuation) ? landingPrefill!.valuation! : null;
  const [baseValuation, setBaseValuation] = useState<VehicleValuation | null>(initialServerQuote);
  const [valuation, setValuation] = useState<VehicleValuation | null>(initialServerQuote);
  const valuationBaseKeyRef = useRef<string | null>(initialServerQuote ? nativeQuoteKey({
    vrm: landingPrefill?.vrm,
    make: landingPrefill?.make,
    model: landingPrefill?.model,
    year: landingPrefill?.year,
    mileage: landingPrefill?.mileage,
  }) : null);
  const autoAppliedQuoteRef = useRef<{ key: string; method: 'AUCTION' | 'CLASSIFIED'; price: string } | null>(null);
  const valuationJourneyIdRef = useRef<string | null>(null);
  const valuationJourneyBaseKeyRef = useRef<string | null>(null);
  const [valuationLoading, setValuationLoading] = useState(false);
  const [valuationError, setValuationError] = useState<string | null>(null);
  const valuationRequestId = useRef(0);

  // ── HPI Report unlock (Review step) — mirrors web's HpiPaymentModal ──
  // A listing has to exist before an HPI check can be run against it. If the
  // user hasn't published yet, unlocking HPI creates a DRAFT listing early
  // (same as web does) and remembers its id here — kept separate from
  // editListingId/editMode so it doesn't retrigger the heavy edit-prefill
  // effect. handlePublish below treats this draft the same way it treats an
  // existing edit target: PATCH it rather than creating a second listing.
  const [hpiDraftListingId, setHpiDraftListingId] = useState<string | null>(null);
  const savedAuctionCreatedRef = useRef(false);
  const [hpiUnlocking, setHpiUnlocking] = useState(false);
  const hpiUnlockingRef = useRef(false);
  const [hpiUnlocked, setHpiUnlocked] = useState(false);
  const [hpiSummary, setHpiSummary] = useState<{ isClear?: boolean } | null>(null);

  // ── Step 4 — Auction Schedule (only when listingType=AUCTION) ──
  const [auctionStartMode, setAuctionStartMode] = useState<'NOW' | 'SCHEDULED'>('NOW');
  const [auctionStartDate, setAuctionStartDate] = useState('');
  const [reservePrice, setReservePrice] = useState('');
  const [startingBid, setStartingBid] = useState('');
  const [minIncrement, setMinIncrement] = useState('100');
  const [buyItNowPrice, setBuyItNowPrice] = useState('');


  const auctionMarketValue = listingType === 'AUCTION'
    ? (parseFloat(priceAsking.replace(/[^0-9.]/g, '')) || 0)
    : 0;
  const platformOpeningBid = getAuctionOpeningBid(auctionMarketValue);
  const reserveGuide = getAuctionReserveGuide(auctionMarketValue);

  useEffect(() => {
    if (listingType !== 'AUCTION' || platformOpeningBid <= 0) return;
    setStartingBid(String(platformOpeningBid));
  }, [listingType, platformOpeningBid]);

  useEffect(() => {
    if (step !== 3 || vehicleType !== 'CAR' || isLeisure) {
      if (isLeisure) {
        valuationRequestId.current += 1;
        setBaseValuation(null);
        setValuation(null);
        setValuationError(null);
        setValuationLoading(false);
      }
      return;
    }

    const yearNumber = Number(year);
    const mileageNumber = Number(String(mileage).replace(/[^0-9]/g, ''));
    if (!make.trim() || !model.trim() || !Number.isFinite(yearNumber) || yearNumber < 1950 || !Number.isFinite(mileageNumber) || mileageNumber < 0) {
      setBaseValuation(null);
      valuationBaseKeyRef.current = null;
      setValuation(null);
      setValuationError(null);
      return;
    }

    const baseKey = nativeQuoteKey({
      vrm, make, model, year: yearNumber, mileage: mileageNumber, listingId: editListingId,
    });

    if (baseValuation && valuationBaseKeyRef.current === baseKey) return;

    const requestId = ++valuationRequestId.current;
    let cancelled = false;
    setBaseValuation(null);
    valuationBaseKeyRef.current = null;
    setValuation(null);
    setValuationLoading(true);
    setValuationError(null);

    // One market request establishes the base. The backend freezes it
    // against this journey ID, so retries/re-renders cannot pick up a different
    // set of live-market adverts.
    if (
      !valuationJourneyIdRef.current
      || valuationJourneyBaseKeyRef.current !== baseKey
    ) {
      valuationJourneyIdRef.current = createValuationJourneyId();
      valuationJourneyBaseKeyRef.current = baseKey;
    }

    getVehicleValuation({
      make: make.trim(),
      model: model.trim(),
      year: yearNumber,
      mileage: mileageNumber,
      excludeListingId: editListingId || undefined,
      valuationId: valuationJourneyIdRef.current,
      registration: vrm.replace(/\s/g, '').toUpperCase() || undefined,
    })
      .then(result => {
        if (cancelled || valuationRequestId.current !== requestId) return;
        valuationBaseKeyRef.current = baseKey;
        setBaseValuation(result);
      })
      .catch(error => {
        if (cancelled || valuationRequestId.current !== requestId) return;
        setBaseValuation(null);
        setValuation(null);
        setValuationError(
          error?.message === 'VALUATION_TIMEOUT'
            ? 'Live market valuation is taking longer than expected. You can enter your own price or retry.'
            : 'Valuation is temporarily unavailable. You can still enter your own price.',
        );
      })
      .finally(() => {
        if (!cancelled && valuationRequestId.current === requestId) {
          setValuationLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    step,
    vehicleType,
    isLeisure,
    vrm,
    make,
    model,
    year,
    mileage,
    editListingId,
    baseValuation,
  ]);

  // Always show the server's 24-hour locked quote. Local specification
  // adjustments would make a different price appear in the listing wizard.
  // Sellers can still edit their own asking price and auction reserve.
  useEffect(() => {
    setValuation(baseValuation);
  }, [baseValuation]);

  // Use the saved quotation automatically when Pricing opens. Never overwrite
  // a manually set price or a resumed/edited existing listing.
  useEffect(() => {
    if (step !== 3 || editMode || !valuation || valuationLoading) return;
    const currentKey = nativeQuoteKey({ vrm, make, model, year, mileage, listingId: editListingId });
    if (valuationBaseKeyRef.current !== currentKey) return;
    const suggested = listingType === 'AUCTION'
      ? valuation.auction.marketValue : valuation.retail.suggestedAsking;
    if (!Number.isFinite(suggested) || suggested <= 0) return;
    const previous = autoAppliedQuoteRef.current;
    const canReplace = !priceAsking.trim()
      || (!!previous && priceAsking === previous.price
        && (previous.key !== currentKey || previous.method !== listingType));
    if (!canReplace) return;
    const suggestedPrice = String(suggested);
    if (priceAsking !== suggestedPrice) setPriceAsking(suggestedPrice);
    autoAppliedQuoteRef.current = { key: currentKey, method: listingType, price: suggestedPrice };
    if (listingType === 'AUCTION' && !reservePrice.trim()) {
      setReservePrice(String(valuation.auction.suggestedReserve));
    }
  }, [step, editMode, valuation, valuationLoading, vrm, make, model, year,
      mileage, editListingId, listingType, priceAsking, reservePrice]);

  function applyValuationGuide() {
    if (!valuation) return;
    const selectedPrice = String(listingType === 'AUCTION'
      ? valuation.auction.marketValue : valuation.retail.suggestedAsking);
    setPriceAsking(selectedPrice);
    autoAppliedQuoteRef.current = {
      key: nativeQuoteKey({ vrm, make, model, year, mileage, listingId: editListingId }),
      method: listingType, price: selectedPrice,
    };
    if (listingType === 'AUCTION') {
      setReservePrice(String(valuation.auction.suggestedReserve));
      setStartingBid(String(valuation.auction.openingBid));
      return;
    }

    // Do not silently introduce a second auto-valued customer price.
    setPriceMin('');
  }

  // ── Per-image upload progress ──
  const [uploadProgress, setUploadProgress] = useState<Record<string, number>>({});

  // ── Publishing ──
  const [isPublishing, setIsPublishing] = useState(false);
  // Disabled state renders on the next tick. Guard duplicate taps synchronously
  // so one seller cannot accidentally create two records or start two checkouts.
  const publishingInFlightRef = useRef(false);
  // editListingId/editMode are derived above from route.params rather than
  // useState so a reused screen instance always follows the current route.
  // Gates the form while the existing listing loads in edit mode — without this,
  // editing a listing used to open a blank form and Save would silently overwrite
  // the real listing with defaults (mobile-audit.md, critical finding).
  const [editLoading, setEditLoading] = useState<boolean>(!!(route?.params?.listingId));

  // ── Draft persistence ──
  const { updateDraft, clearDraft } = useMemo(() => bindSellWizardDraftToWorkspace(workspaceScope.snapshot), [workspaceScope]);

  function captureSellerDraft(nextStep: number = step): Partial<SellWizardDraft> {
    return {
      vrm, vin, vehicleType, make, model, year, mileage, title, fuelType, transmission, bodyType, colour, doors, seats,
      variant, driveType, engineSize, bhp, zeroTo60, topSpeed, torque, combinedMpg, extraUrbanMpg,
      ulezCompliant, euroStandard, co2Emissions, features, videoUrls, isImported, markedForExport,
      bannerLabel, deliveryAvailable, deliveryMaxMiles, deliveryPricePerMile, badgeTier,
      motStatus, motExpiry, taxStatus, taxDue, firstRegistered, firstUsedDate, lastV5C, wheelplan, typeApproval,
      officialVehicleData, motHistory, dvlaFetched,
      price: priceAsking, priceMin, listingType, location, description, condition, owners, writeOffCat,
      serviceHistory, numberOfKeys, mechanicalIssues, electricalIssues,
      stolenRecovered, outstandingFinance, isLegalKeeper, notOwnerRelationship, notOwnerRelSelect, notOwnerRelOther,
      isDepartedSale, departedRelationship, departedRelSelect, departedRelOther, declAcknowledged,
      exteriorImages, interiorImages, damageImages, photoOrder: allImages,
      auctionStartMode, auctionStartDate, reservePrice, startingBid, minIncrement, buyItNowPrice,
      ...nativeDamageDraftFields(currentDamageState), damageDraftWasChosen: true,
      savedListingId: hpiDraftListingId ?? undefined,
      savedAuctionCreated: savedAuctionCreatedRef.current,
      ...(damageBoundListingIdRef.current !== undefined ? { damageBoundListingId: damageBoundListingIdRef.current } : {}),
      lastStep: nextStep,
    };
  }

  function applySavedSellerForm(store: Omit<SellWizardDraft, 'clearDraft' | 'updateDraft'>, restored: NativeDamageDraftState, savedId?: string) {
    const normalizedVrm = normalizeNativeRegistration(store.vrm);
    currentVrmRef.current = normalizedVrm;
    setVrm(normalizedVrm);
    setVin(store.vin ?? '');
    setVariant(store.variant ?? ''); setDriveType(store.driveType ?? '');
    setEngineSize(store.engineSize ?? ''); setBhp(store.bhp ?? '');
    setZeroTo60(store.zeroTo60 ?? ''); setTopSpeed(store.topSpeed ?? ''); setTorque(store.torque ?? '');
    setCombinedMpg(store.combinedMpg ?? ''); setExtraUrbanMpg(store.extraUrbanMpg ?? '');
    setUlezCompliant(store.ulezCompliant ?? null); setEuroStandard(store.euroStandard ?? ''); setCo2Emissions(store.co2Emissions ?? '');
    setFeatures(store.features ?? []); setVideoUrls(store.videoUrls ?? []);
    setIsImported(store.isImported ?? false); setMarkedForExport(store.markedForExport ?? null);
    setBannerLabel(store.bannerLabel ?? ''); setDeliveryAvailable(store.deliveryAvailable ?? false);
    setDeliveryMaxMiles(store.deliveryMaxMiles ?? ''); setDeliveryPricePerMile(store.deliveryPricePerMile ?? '');
    setBadgeTier(store.badgeTier ?? (store.listingType === 'AUCTION' ? 'FREE' : 'BASIC'));
    setMotStatus(store.motStatus ?? ''); setMotExpiry(store.motExpiry ?? ''); setTaxStatus(store.taxStatus ?? ''); setTaxDue(store.taxDue ?? '');
    setFirstRegistered(store.firstRegistered ?? ''); setFirstUsedDate(store.firstUsedDate ?? ''); setLastV5C(store.lastV5C ?? '');
    setWheelplan(store.wheelplan ?? ''); setTypeApproval(store.typeApproval ?? '');
    setOfficialVehicleData(store.officialVehicleData); setMotHistory(store.motHistory ?? []); setDvlaFetched(store.dvlaFetched ?? false);
    const draftVehicleType = store.vehicleType || 'CAR';
    vehicleTypeRef.current = draftVehicleType;
    setVehicleType(draftVehicleType);
    setMake(store.make);
    setModel(store.model);
    setYear(store.year);
    setMileage(store.mileage);
    setTitle(store.title);
    setHpiDraftListingId(store.savedListingId ?? null);
    savedAuctionCreatedRef.current = store.savedAuctionCreated === true;
    setFuelType(store.fuelType);
    setTransmission(normalizeNativeTransmission(store.transmission));
    setBodyType(normalizeNativeBodyType(store.bodyType, draftVehicleType));
    setColour(store.colour);
    setDoors(store.doors ?? '');
    setSeats(store.seats ?? '');
    setPriceAsking(store.price);
    setPriceMin(store.priceMin);
    setListingType(store.listingType === 'AUCTION' ? 'AUCTION' : 'CLASSIFIED');
    setLocation(store.location);
    setDescription(store.description);
    setCondition(store.condition);
    setOwners(store.owners);
    setServiceHistory(store.serviceHistory ?? '');
    setNumberOfKeys(store.numberOfKeys ?? '');
    setMechanicalIssues(store.mechanicalIssues ?? '');
    setElectricalIssues(store.electricalIssues ?? '');
    setWriteOffCat(store.writeOffCat);
    setStolenRecovered(store.stolenRecovered);
    setOutstandingFinance(store.outstandingFinance);
    setIsLegalKeeper(store.isLegalKeeper);
    setNotOwnerRelSelect(store.notOwnerRelSelect);
    setNotOwnerRelOther(store.notOwnerRelOther);
    setIsDepartedSale(store.isDepartedSale);
    setDepartedRelSelect(store.departedRelSelect);
    setDepartedRelOther(store.departedRelOther);
    setDeclAcknowledged(false); // A restored draft must review the current disclosure.
    setExteriorImages(store.exteriorImages ?? []);
    setPhotoOrder(store.photoOrder ?? []);
    setInteriorImages(store.interiorImages ?? []);
    setDamageImages(store.damageImages ?? []);
    applyCanonicalDamage(restored, savedId);
    setAuctionStartMode(store.auctionStartMode || 'NOW');
    setAuctionStartDate(store.auctionStartDate || '');
    setReservePrice(store.reservePrice || '');
    setStartingBid(store.startingBid || '');
    setMinIncrement(store.minIncrement || '100');
    setBuyItNowPrice(store.buyItNowPrice || '');
    const detailsReady = nativeDraftStepOneComplete(store,
      normalizeNativeTransmission, normalizeNativeBodyType);
    const wantedStep = Math.min(Math.max(store.lastStep || 1, 1), store.listingType === 'AUCTION' ? 5 : 4);
    const auctionReady = store.listingType !== 'AUCTION' || nativeAuctionDraftReady(store);
    if (!detailsReady) {
      setStep(1);
      setTouched(prev => ({
        ...prev, vrm: true, make: true, model: true, year: true,
        mileage: true, title: true, location: true, fuelType: true,
        transmission: true, bodyType: draftVehicleType !== 'MOTORCYCLE',
        condition: true, owners: true, description: true,
        serviceHistory: true, numberOfKeys: true, mechanicalIssues: true, electricalIssues: true,
        writeOffCat: true, stolenRecovered: true, outstandingFinance: true,
        isLegalKeeper: true, notOwnerRelationship: true,
        departedRelationship: true, declAcknowledged: true,
      }));
    } else if (!auctionReady && wantedStep > 3) {
      setStep(4);
      setTouched(prev => ({
        ...prev, auctionStartDate: true, reservePrice: true,
        startingBid: true, minIncrement: true, buyItNowPrice: true,
      }));
    } else {
      setStep(wantedStep as Step);
    }

  }

  function persistSellerDraft(nextStep: number = step) {
    assertSellerCurrent();
    if (editMode || damageCompletedRef.current || !damageReady) return;
    updateDraft(captureSellerDraft(nextStep));
  }

  function requireDamageReady() {
    assertSellerCurrent();
    if (!damageReady || damageLoadFailed || editLoading) {
      throw new Error(damageSetupError || 'Wait for this vehicle’s saved condition report to load before continuing.');
    }
    if (damageEditorPending || uploadingPhoto) throw new Error('Save or cancel the current damage entry and finish photo uploads before continuing.');
    // Even an empty report must have a verified model identity.
    prepareNativeDamageSave(damageRecords, currentDamageState, currentDamageState);
    getNativeDamageCreateFields(currentDamageState, { vehicleType, bodyType });
  }

  function chooseVehicleShape(nextVehicleType: NativeVehicleType, nextBodyType: string): boolean {
    if (nextVehicleType === vehicleType && nextBodyType === bodyType) return true;
    if (!sellerIsCurrent() || !damageReady || damageLoadFailed || damageEditorPending || uploadingPhoto || hpiUnlocking || isPublishing) {
      Alert.alert('Finish the current step', 'Wait for the saved report and uploads, then save or cancel any open damage entry.');
      return false;
    }
    try {
      if (damageDraft.readOnlyReason) throw new Error(damageDraft.readOnlyReason);
      const bound = !!(editListingId || hpiDraftListingId || damageBoundListingIdRef.current);
      if (damageSchemaKind(damageDraft.damageSchemaVersion) === 'v2') {
        if (bound || damageRecords.length) {
          getNativeDamageCreateFields(currentDamageState, { vehicleType: nextVehicleType, bodyType: nextBodyType });
        } else {
          if (!damageCapabilities) throw new Error('The vehicle shape catalogue could not be loaded. Reopen the draft before changing its shape.');
          const next = resolveDamageDraftProvenance({ kind: 'fresh',
            capabilities: { ...damageCapabilities, activeSchemaVersion: 2 },
            vehicleType: nextVehicleType, bodyType: nextBodyType });
          setDamageDraft(restoreNativeDamageDraft({ ...next, damageRecords: [] }));
        }
      } else if (damageRecords.length) {
        throw new Error('This vehicle already has a condition report. Keep its existing shape, or start a fresh listing for a different vehicle.');
      }
      setVehicleType(nextVehicleType);
      vehicleTypeRef.current = nextVehicleType;
      setBodyType(nextBodyType);
      return true;
    } catch (error) {
      Alert.alert('Keep the saved vehicle shape', error instanceof Error ? error.message : 'Review the condition report before changing this shape.');
      return false;
    }
  }

  function handleVinChange(value: string) {
    if (value === vin) return;
    if (editListingId || hpiDraftListingId || damageBoundListingIdRef.current || damageEditorPending || uploadingPhoto) {
      Alert.alert('Saved vehicle identity', 'Keep this saved vehicle’s VIN or chassis number. Start a fresh listing for a different vehicle.');
      return;
    }
    setVin(value);
  }

  async function loadCanonicalDamage(listingId: string, snapshot: Partial<SellWizardDraft> = captureSellerDraft(), sourceState?: NativeDamageDraftState) {
    assertSellerCurrent();
    const listing = await getRawListingById(listingId);
    assertSellerCurrent();
    if (!listing || listing.id !== listingId) throw new Error('The saved listing could not be verified. Reopen it before changing its condition report.');
    const report = await getDamageReport(listingId);
    assertSellerCurrent();
    const state = validateNativeSellerCanonicalDamage({ listingId, snapshot, listing, report, sourceState, assertCurrent: assertSellerCurrent });
    return { listing, report, state };
  }

  function applyCanonicalDamage(state: NativeDamageDraftState, listingId?: string) {
    assertSellerCurrent();
    setDamageDraft(state);
    setDamageRecords(state.records);
    damageBoundListingIdRef.current = listingId;
    setDamageLoadFailed(false);
    setDamageSetupError(null);
    setDamageReady(true);
  }

  async function acceptCreatedDraft(response: unknown, snapshot: Partial<SellWizardDraft>, sourceState: NativeDamageDraftState,
    savedAuctionCreated: boolean): Promise<{ listingId: string; state: NativeDamageDraftState } | null> {
    assertSellerCurrent();
    const receipt = inspectNativeSellerCreateResponse(response);
    const listing = await getRawListingById(receipt.listingId);
    assertSellerCurrent();
    const report = await getDamageReport(receipt.listingId);
    assertSellerCurrent();
    const result = resolveNativeSellerCreatedDamage({ receipt, snapshot, listing, report, sourceState, assertCurrent: assertSellerCurrent });
    if (result.kind === 'review') {
      // Preserve this new form separately. A reused draft is never authority to
      // replace the condition report already attached to the saved vehicle.
      updateDraft(snapshot);
      Alert.alert('Review the saved vehicle', 'An existing condition report was found. Your current form is preserved. Open the saved listing to review its original report before continuing.', [
        { text: 'Keep current form', style: 'cancel' },
        { text: 'Open saved listing', onPress: () => { if (sellerIsCurrent()) navigation?.replace('SellCarFlow', { listingId: receipt.listingId }); } },
      ]);
      return null;
    }
    applyCanonicalDamage(result.state, receipt.listingId);
    setHpiDraftListingId(receipt.listingId);
    savedAuctionCreatedRef.current = savedAuctionCreated;
    updateDraft(buildNativeSellerSavedDraft(snapshot, receipt.listingId, result.state, { savedAuctionCreated }));
    return { listingId: receipt.listingId, state: result.state };
  }

  async function saveVerifiedDamage(listingId: string, state: NativeDamageDraftState, snapshot: Partial<SellWizardDraft>) {
    const canonical = await loadCanonicalDamage(listingId, snapshot, state);
    assertSellerCurrent();
    const payload = prepareNativeDamageSave(state.records, state, canonical.state);
    const result = await apiClient<{ success: boolean }>(`/damage/${encodeURIComponent(listingId)}/save`, {
      method: 'POST', body: JSON.stringify(payload),
    });
    assertSellerCurrent();
    if (!result?.success) throw new Error('The condition report was not saved. Your draft is preserved; retry before publishing.');
  }

  function editCheckoutDraftKey(listingId: string): string {
    const owner = workspaceScope.snapshot.userId;
    if (!owner || !listingId) throw new Error('A signed-in owner and saved listing are required.');
    return `czm-seller-edit-checkout-v1:${encodeURIComponent(owner)}:${encodeURIComponent(workspaceScope.snapshot.id ?? 'personal')}:${encodeURIComponent(listingId)}`;
  }

  async function preserveEditCheckout(listingId: string, snapshot: Partial<SellWizardDraft>) {
    assertSellerCurrent();
    await AsyncStorage.setItem(editCheckoutDraftKey(listingId), JSON.stringify(snapshot));
    assertSellerCurrent();
  }

  async function readEditCheckout(listingId: string): Promise<Omit<SellWizardDraft, 'clearDraft' | 'updateDraft'> | null> {
    assertSellerCurrent();
    const raw = await AsyncStorage.getItem(editCheckoutDraftKey(listingId));
    assertSellerCurrent();
    if (!raw) return null;
    let value: unknown;
    try { value = JSON.parse(raw); } catch { throw new Error('The saved checkout edit could not be read. Its local copy is preserved.'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The saved checkout edit is unreadable. Its local copy is preserved.');
    const saved = value as Record<string, unknown>;
    // Damage metadata has its own lossless reader. Validate the surrounding
    // UI field shapes without coercing malformed saved data into empty values.
    for (const [key, empty] of Object.entries(EMPTY_SELL_DRAFT)) {
      if (key.startsWith('damage') || saved[key] === undefined) continue;
      if ((typeof empty === 'string' && typeof saved[key] !== 'string')
        || (typeof empty === 'boolean' && typeof saved[key] !== 'boolean')
        || (Array.isArray(empty) && !Array.isArray(saved[key]))) {
        throw new Error('The saved checkout edit contains unreadable fields. Its local copy is preserved.');
      }
    }
    const unreadable = () => { throw new Error('The saved checkout edit contains unreadable fields. Its local copy is preserved.'); };
    for (const key of ['exteriorImages', 'interiorImages', 'damageImages', 'photoOrder', 'features', 'videoUrls']) {
      if (saved[key] !== undefined && (!Array.isArray(saved[key]) || (saved[key] as unknown[]).some(item => typeof item !== 'string'))) unreadable();
    }
    if (saved.motHistory !== undefined && (!Array.isArray(saved.motHistory)
      || saved.motHistory.some(item => !item || typeof item !== 'object' || Array.isArray(item)))) unreadable();
    if (saved.officialVehicleData !== undefined && (!saved.officialVehicleData
      || typeof saved.officialVehicleData !== 'object' || Array.isArray(saved.officialVehicleData))) unreadable();
    for (const key of ['ulezCompliant', 'markedForExport', 'stolenRecovered', 'outstandingFinance', 'isLegalKeeper']) {
      if (saved[key] !== undefined && saved[key] !== null && typeof saved[key] !== 'boolean') unreadable();
    }
    if (saved.badgeTier !== undefined && (typeof saved.badgeTier !== 'string' || !['FREE', 'BASIC', 'STANDARD', 'PREMIUM'].includes(saved.badgeTier))) unreadable();
    return { ...EMPTY_SELL_DRAFT, ...saved } as Omit<SellWizardDraft, 'clearDraft' | 'updateDraft'>;
  }

  function clearCompletedDraft() {
    assertSellerCurrent();
    damageCompletedRef.current = true;
    damageBoundListingIdRef.current = undefined;
    clearDraft();
  }

  useEffect(() => {
    if (!damageReady || damageLoadFailed || damageEditorPending || !damageCapabilities
      || damageDraft.damageSchemaVersion !== 2 || damageDraft.readOnlyReason
      || editListingId || hpiDraftListingId || damageBoundListingIdRef.current || damageRecords.length) return;
    const selected = resolveDamageDraftProvenance({ kind: 'fresh',
      capabilities: { ...damageCapabilities, activeSchemaVersion: 2 }, vehicleType, bodyType });
    if (selected.damageModelId !== damageDraft.damageModelId) {
      setDamageDraft(restoreNativeDamageDraft({ ...selected, damageRecords: [] }));
    }
  }, [damageReady, damageLoadFailed, damageEditorPending, damageCapabilities, damageDraft.damageSchemaVersion,
    damageDraft.damageModelId, damageDraft.readOnlyReason, editListingId, hpiDraftListingId, damageRecords.length, vehicleType, bodyType]);

  // ── Inline validation (Step 1 user-entered fields, Step 3 pricing) ──
  // Touched tracks whether user has interacted with a field (blur or change after focus)
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const fieldTouched = (key: string) => () => setTouched(prev => ({ ...prev, [key]: true }));
  // Shared across steps since only one step's ScrollView is ever mounted at a time.
  const stepScrollRef = useRef<ScrollView>(null);
  // Positions are measured in the currently mounted step's ScrollView.
  const validationSectionYRef = useRef<Record<string, number>>({});
  const validationFieldOffsetsRef = useRef<Record<string, { section: string; offset: number }>>({});
  const [validationIssue, setValidationIssue] = useState<{ field: string; message: string } | null>(null);
  const rememberValidationSection = (section: string) => (event: any) => {
    validationSectionYRef.current[section] = event.nativeEvent.layout.y;
  };
  // Controls inside a long section can be located more precisely than merely
  // landing at the section title. Layout is relative to SectionBox body.
  const rememberNestedField = (section: string, field: string) => (event: any) => {
    validationFieldOffsetsRef.current[field] = {
      section,
      offset: event.nativeEvent.layout.y + 48 + 14,
    };
  };
  const scrollToMissingField = (field: string) => {
    const sections: Record<string, string> = {
      vrm: 'registration', make: 'identity', model: 'identity', year: 'identity',
      bodyType: 'body', location: 'location', serviceHistory: 'model-details', numberOfKeys: 'model-details',
      mechanicalIssues: 'model-details', electricalIssues: 'model-details',
      mileage: 'technical', fuelType: 'technical', transmission: 'technical', doors: 'technical', seats: 'technical',
      title: 'description', description: 'description',
      condition: 'ownership', owners: 'ownership', departedRelationship: 'ownership',
      writeOffCat: 'declarations', stolenRecovered: 'declarations', outstandingFinance: 'declarations',
      isLegalKeeper: 'declarations', notOwnerRelationship: 'declarations', declAcknowledged: 'declarations',
      priceAsking: 'pricing', priceMin: 'pricing',
      auctionStartDate: 'start', reservePrice: 'auction-pricing', startingBid: 'auction-pricing',
      minIncrement: 'auction-pricing', buyItNowPrice: 'auction-pricing', photos: 'photos',
    };
    const section = sections[field];
    // Wait for inline field error/layout update; never force every error to y=0.
    setTimeout(() => {
      const base = validationSectionYRef.current[section];
      const nested = validationFieldOffsetsRef.current[field];
      const y = Number.isFinite(base)
        ? base + (nested?.section === section ? nested.offset : 0)
        : 0;
      stepScrollRef.current?.scrollTo({ y: Math.max(0, y - 12), animated: true });
    }, 100);
  };

  // Choose provenance once per genuinely fresh draft. A recovered draft keeps
  // its saved version even when the server activates new models later.
  useEffect(() => {
    if (!currentUserId || editMode) return;
    let cancelled = false;
    const current = () => !cancelled && sellerIsCurrent();
    setDamageReady(false);
    setDamageSetupError(null);
    void (async () => {
      const loaded = await loadSellWizardDraftForUser(currentUserId);
      if (!loaded || !current()) return;
      await recoverPreviousSellerDraftForUser(currentUserId, ({ workspaceLabel, vehicle }) => new Promise(resolve => {
        if (!current()) { resolve(false); return; }
        Alert.alert('Previous saved draft', `${vehicle}\n\nThis draft was saved before Personal and Work were separate. Use it in ${workspaceLabel}?`, [
          { text: 'Keep for later', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Use previous draft', onPress: () => resolve(current()) },
        ], { cancelable: true, onDismiss: () => resolve(false) });
      }));
      if (!current()) return;
      // Detach the snapshot: an asynchronous read must never pick up a second
      // vehicle or another workspace's later store contents.
      const store = { ...useSellWizardStore.getState() };
      const resume = hasNativeSellerDraft(store) ? await new Promise<boolean>(resolve => {
        Alert.alert('Resume draft?', 'Continue with the saved vehicle details and condition report?', [
          { text: 'Start fresh', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Resume', onPress: () => resolve(true) },
        ], { cancelable: false });
      }) : false;
      if (!current()) return;
      if (!resume) {
        clearDraft();
        const capabilities = await getDamageCapabilities();
        if (!current()) return;
        setDamageCapabilities(capabilities);
        const fresh = restoreNativeDamageDraft({ ...resolveDamageDraftProvenance({ kind: 'fresh', capabilities, vehicleType, bodyType }), damageRecords: [] });
        applyCanonicalDamage(fresh);
        damageCompletedRef.current = false;
        updateDraft({ ...nativeDamageDraftFields(fresh), damageDraftWasChosen: true });
        return;
      }
      const restored = restoreNativeDamageDraft(store);
      const savedId = store.savedListingId;
      if (savedId !== undefined) {
        if (typeof savedId !== 'string' || !savedId || /\s/.test(savedId)) throw new Error('This draft has an unreadable saved listing identity. Its data is still preserved.');
        const canonical = await loadCanonicalDamage(savedId, store, restored);
        if (!current()) return;
        // A bound local draft may contain deliberate unsaved edits. Validate
        // against the canonical envelope without replacing those edits.
        assertNativeDamageBinding(restored, canonical.state, restored.records);
      } else if (store.damageBoundListingId !== undefined) {
        throw new Error('This draft has a saved model identity without its listing. Reopen the correct listing.');
      }
      if (!current()) return;
      applySavedSellerForm(store, restored, savedId);
      // Catalogue refresh never changes a restored draft's schema or binding.
      void getDamageCapabilities().then(value => { if (current()) setDamageCapabilities(value); }).catch(() => {});
    })().catch(error => {
      if (!current()) return;
      setDamageLoadFailed(true);
      setDamageSetupError(error instanceof Error ? error.message : 'This saved draft could not be restored. Its data is preserved.');
    });
    return () => { cancelled = true; };
  }, [editMode, currentUserId, clearDraft, damageInitAttempt]);

  // ── Edit mode — prefill the form from the existing listing ─────────────────
  // Mirrors ListingWizard.tsx's edit-prefill effect (web). Without this, opening
  // an existing listing for edit showed a blank form and Save (a real PATCH)
  // silently overwrote the listing with defaults.
  useEffect(() => {
    if (!editMode || !editListingId) return;
    let cancelled = false;
    const current = () => !cancelled && sellerIsCurrent();
    setEditLoading(true);
    setDamageReady(false);
    setDamageSetupError(null);

    (async () => {
      try {
        const l = await getRawListingById(editListingId);
        if (!current()) return;
        if (!l || l.id !== editListingId) throw new Error('The saved listing could not be verified.');
        const report = await getDamageReport(editListingId);
        if (!current()) return;
        const canonical = validateNativeSellerCanonicalDamage({ listingId: editListingId,
          snapshot: { vrm: l.vrm, vin: l.vin, bodyType: l.bodyType, damageBoundListingId: editListingId },
          listing: l, report, assertCurrent: assertSellerCurrent });
        applyCanonicalDamage(canonical, editListingId);
        const checkoutDraft = await readEditCheckout(editListingId);
        if (!current()) return;
        if (checkoutDraft) {
          const checkoutDamage = restoreNativeDamageDraft(checkoutDraft);
          validateNativeSellerCanonicalDamage({ listingId: editListingId, snapshot: checkoutDraft,
            listing: l, report, sourceState: checkoutDamage, assertCurrent: assertSellerCurrent });
          const resumeCheckout = await new Promise<boolean>(resolve => Alert.alert('Resume saved edit?',
            'An unfinished history-check checkout kept your vehicle details and condition report. Resume those edits?', [
              { text: 'Use current saved listing', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Resume edit', onPress: () => resolve(true) },
            ], { cancelable: false }));
          if (!current()) return;
          if (resumeCheckout) {
            applySavedSellerForm(checkoutDraft, checkoutDamage, editListingId);
            void getDamageCapabilities().then(value => { if (current()) setDamageCapabilities(value); }).catch(() => {});
            return;
          }
        }

        if (l.vin) setVin(String(l.vin));
        const editVrm = normalizeNativeRegistration(l.vrm);
        lookupRequestRef.current += 1;
        currentVrmRef.current = editVrm;
        setVrm(editVrm);
        const editVehicleType: NativeVehicleType = l.vehicleType || 'CAR';
        vehicleTypeRef.current = editVehicleType;
        setVehicleType(editVehicleType);
        setMake(l.make ?? '');
        setModel(l.model ?? '');
        if (l.year) setYear(String(l.year));
        if (l.motStatus) setMotStatus(String(l.motStatus));
        if (l.motExpiryDate) setMotExpiry(String(l.motExpiryDate));
        if (l.taxStatus) setTaxStatus(String(l.taxStatus));
        if (l.taxDueDate) setTaxDue(String(l.taxDueDate));
        if (l.monthOfFirstRegistration) setFirstRegistered(String(l.monthOfFirstRegistration));
        if (l.firstUsedDate) setFirstUsedDate(String(l.firstUsedDate));
        if (l.dateOfLastV5CIssued) setLastV5C(String(l.dateOfLastV5CIssued));
        if (Array.isArray(l.motHistory)) setMotHistory(l.motHistory);
        if (l.officialVehicleData) setOfficialVehicleData(l.officialVehicleData);
        if (l.wheelplan) setWheelplan(String(l.wheelplan));
        if (l.typeApproval) setTypeApproval(String(l.typeApproval));
        setVariant(l.variant ?? '');
        if (l.driveType) setDriveType(String(l.driveType));
        if (l.serviceHistory) setServiceHistory(String(l.serviceHistory));
        setMechanicalIssues(String(l.mechanicalIssues ?? ''));
        setElectricalIssues(String(l.electricalIssues ?? ''));
        if (l.numberOfKeys != null) setNumberOfKeys(String(l.numberOfKeys));
        if (l.zeroTo60Mph != null) setZeroTo60(String(l.zeroTo60Mph));
        if (l.topSpeedMph != null) setTopSpeed(String(l.topSpeedMph));
        if (l.torqueNm != null) setTorque(String(l.torqueNm));
        if (l.combinedMpg != null) setCombinedMpg(String(l.combinedMpg));
        if (l.extraUrbanMpg != null) setExtraUrbanMpg(String(l.extraUrbanMpg));
        setBodyType(normalizeNativeBodyType(l.bodyType, editVehicleType));
        setLocation(l.location ?? '');
        if (l.mileage != null) setMileage(String(l.mileage));
        if (l.fuelType) setFuelType(l.fuelType);
        setTransmission(normalizeNativeTransmission(l.transmission));
        setColour(l.color ?? '');
        if (l.engineSize != null) setEngineSize(String(l.engineSize));
        if (l.bhp != null) setBhp(String(l.bhp));
        if (l.doors != null) setDoors(String(l.doors));
        if (l.seats != null) setSeats(String(l.seats));
        if (l.ulezCompliant != null) setUlezCompliant(!!l.ulezCompliant);
        if (l.euroStandard) setEuroStandard(String(l.euroStandard));
        if (l.co2Emissions != null) setCo2Emissions(String(l.co2Emissions));
        setFeatures(l.features ?? []);
        setTitle(l.title ?? '');
        setDescription(l.description ?? '');
        if (l.owners != null) setOwners(String(l.owners));
        setIsImported(!!l.isImported);
        setMarkedForExport(l.markedForExport ?? null);
        setIsDepartedSale(!!l.isDepartedSale);
        if (l.departedRelationship) {
          const opt = RELATIONSHIP_OPTIONS.find(o => o === l.departedRelationship);
          if (opt) { setDepartedRelSelect(opt); } else { setDepartedRelSelect('Other'); setDepartedRelOther(String(l.departedRelationship)); }
        }
        setWriteOffCat(l.writeOffCategory ?? '');
        if (l.stolenRecovered != null) setStolenRecovered(!!l.stolenRecovered);
        if (l.hasOutstandingFinance != null) setOutstandingFinance(!!l.hasOutstandingFinance);
        if (l.isLegalRegisteredKeeper != null) setIsLegalKeeper(!!l.isLegalRegisteredKeeper);
        if (l.notOwnerRelationship) {
          const opt = NOT_OWNER_RELATIONSHIP_OPTIONS.find(o => o === l.notOwnerRelationship);
          if (opt) { setNotOwnerRelSelect(opt); } else { setNotOwnerRelSelect('Other'); setNotOwnerRelOther(String(l.notOwnerRelationship)); }
        }
        // Historic listings may pre-date the partner-distribution notice.
        // Never infer a new acknowledgement merely from edit mode: require
        // the seller to affirm the existing combined declaration in this edit
        // session before an update can send partnerDistributionAccepted=true.
        // This is NOT a new/separate marketing-consent checkbox.
        setDeclAcknowledged(false);
        if (l.images?.length) {
          const nextExterior: string[] = [];
          const nextInterior: string[] = [];
          const nextDamage: string[] = [];

          l.images.forEach((imageUrl: string) => {
            const metadata = parseVehicleImageMetadata(imageUrl);
            if (metadata.src) backendReferencedPhotoSourcesRef.current.add(metadata.src);

            if (metadata.category === 'INTERIOR') nextInterior.push(imageUrl);
            else if (metadata.category === 'DAMAGE') nextDamage.push(imageUrl);
            else nextExterior.push(imageUrl); // legacy/UNASSIGNED defaults safely to Exterior
          });

          setPhotoOrder(l.images);
          setExteriorImages(nextExterior);
          setInteriorImages(nextInterior);
          setDamageImages(nextDamage);
        }
        if (l.videoUrls?.length) setVideoUrls(l.videoUrls);
        if (l.priceMin != null) setPriceMin(String(l.priceMin));
        setPriceAsking(l.price != null ? String(l.price) : '');
        setBannerLabel(l.bannerLabel ?? '');
        if (l.deliveryAvailable) {
          setDeliveryAvailable(true);
          if (l.deliveryMaxMiles != null) setDeliveryMaxMiles(String(l.deliveryMaxMiles));
          if (l.deliveryPricePerMile != null) setDeliveryPricePerMile(String(l.deliveryPricePerMile));
        }
        if (l.badgeTier && l.badgeTier !== 'FREE') setBadgeTier(l.badgeTier);
        if (l.linkedListing?.type === 'AUCTION' || (l as any).type === 'AUCTION') setListingType('AUCTION');

        // The whole report was checked before any editable field was exposed.
        void getDamageCapabilities().then(value => { if (current()) setDamageCapabilities(value); }).catch(() => {});

        setStep(1);
      } catch (err) {
        if (current()) {
          setDamageLoadFailed(true);
          setDamageSetupError(err instanceof Error ? err.message : 'This listing could not be loaded safely.');
        }
      } finally {
        if (current()) setEditLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [editMode, editListingId, damageInitAttempt]);

  // Core per-field validation — returns null (valid) or an error string
  // (invalid), regardless of touched state. Split out from fieldError() so
  // touchAndCheck() (below) can check a field's real validity at the moment
  // it force-touches it, instead of going through the touched-gated wrapper
  // and reading the pre-update `touched` state from its own render closure.
  const fieldErrorRaw = (key: string): string | null => {
    if (isCaravan) {
      // Caravan sellers only need a useful advert, a location and their own
      // price. Do not demand DVLA plates, odometer or car-only declarations.
      if ([
        'vrm', 'make', 'model', 'year', 'mileage', 'fuelType', 'transmission',
        'condition', 'serviceHistory', 'mechanicalIssues', 'electricalIssues',
        'numberOfKeys', 'owners', 'description',
      ].includes(key)) return null;
    }
    if ((key === 'doors' || key === 'seats') && !isCaravan && vehicleType !== 'MOTORCYCLE') {
      const value = (key === 'doors' ? doors : seats).trim();
      const min = key === 'doors' ? 2 : 1;
      const max = key === 'doors' ? 8 : 20;
      if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
        return `Enter the number of ${key} as a whole number between ${min} and ${max}`;
      }
    }
    if (key === 'priceAsking') {
      const v = parseFloat(priceAsking.replace(/[^0-9.]/g, ''));
      if (!priceAsking.trim() || isNaN(v) || v <= 0) return 'Enter a valid asking price (e.g. 12500)';
    }
    if (key === 'priceMin') {
      if (!priceMin.trim()) return null; // optional field
      const v = parseFloat(priceMin.replace(/[^0-9.]/g, ''));
      if (isNaN(v) || v < 0) return 'Enter a valid price or leave blank';
    }
    if (key === 'mileage') {
      const v = parseInt(mileage.replace(/[^0-9]/g, ''), 10);
      if (!mileage.trim() || isNaN(v) || v < 0) return 'Enter a non-negative mileage';
    }
    if (key === 'title') {
      if (!title.trim()) return 'Listing title is required';
    }
    if (key === 'make' && !make.trim()) return 'Required';
    if (key === 'model' && !model.trim()) return 'Required';
    if (key === 'year' && !year.trim()) return 'Required';
    // Web now requires + red-highlights Location on submit (ListingWizard.tsx) —
    // mobile previously had no validation on this field at all.
    if (key === 'location' && !location.trim()) return 'Required';
    if (key === 'vrm' && !/^[A-Z0-9]{2,8}$/.test(normalizeNativeRegistration(vrm))) return 'Enter a valid registration';
    if (key === 'fuelType' && !fuelType.trim()) return 'Select a fuel type';
    if (key === 'description' && !description.trim()) return 'Add a vehicle description';
    if (key === 'transmission' && !normalizeNativeTransmission(transmission)) return 'Select transmission to continue';
    if (key === 'bodyType' && vehicleType !== 'MOTORCYCLE'
      && !normalizeNativeBodyType(bodyType, vehicleType)) return 'Select the vehicle body type';
    if (key === 'condition' && !condition) return 'Required';
    if (key === 'serviceHistory' && !serviceHistory.trim()) return 'Select the vehicle’s service history to continue';
    if (key === 'numberOfKeys' && !numberOfKeys.trim()) return 'Select the number of keys to continue';
    if (key === 'mechanicalIssues') return faultDeclarationError(mechanicalIssues, 'mechanical');
    if (key === 'electricalIssues') return faultDeclarationError(electricalIssues, 'electrical');
    if (key === 'owners' && !owners) return 'Required';
    if (key === 'departedRelationship' && isDepartedSale && !departedRelationship.trim()) return 'Required';
    if (key === 'writeOffCat' && !writeOffCat) return 'Required';
    if (key === 'stolenRecovered' && stolenRecovered === null) return 'Required';
    if (key === 'outstandingFinance' && outstandingFinance === null) return 'Required';
    if (key === 'isLegalKeeper' && isLegalKeeper === null) return 'Required';
    if (key === 'notOwnerRelationship' && isLegalKeeper === false && !notOwnerRelationship.trim()) return 'Please select your relationship to the registered keeper.';
    if (key === 'declAcknowledged' && !declAcknowledged) return 'You must acknowledge this declaration to continue';
    if (key === 'auctionStartDate' && auctionStartMode === 'SCHEDULED'
      && !nativeScheduledStartIsValid(auctionStartDate)) return 'Enter a valid future start: YYYY-MM-DD HH:MM';
    if (key === 'reservePrice' && (!reservePrice.trim() || parseFloat(reservePrice) <= 0)) return 'Enter a valid reserve price';
    if (key === 'startingBid' && platformOpeningBid <= 0) {
      return 'Enter a valid Dealer Auction Value first';
    }
    if (key === 'minIncrement' && (!minIncrement.trim() || !Number.isFinite(Number(minIncrement)) || Number(minIncrement) <= 0)) return 'Enter a valid minimum increment';
    if (key === 'buyItNowPrice' && buyItNowPrice.trim()
      && (!Number.isFinite(Number(buyItNowPrice)) || Number(buyItNowPrice) <= 0)) return 'Enter a valid Buy It Now price';
    return null;
  };

  // Touched-gated wrapper — used everywhere the UI should only show an error
  // after the user has actually interacted with that specific field (inline
  // error text, border color). Do NOT use this inside touchAndCheck(); see
  // fieldErrorRaw's comment above.
  const fieldError = (key: string): string | null => {
    if (!touched[key]) return null;
    return fieldErrorRaw(key);
  };

  // All field keys validated per step — used to force every field's error to show
  // (mark touched) when Next is tapped, and to know which keys to check.
  const STEP1_FIELD_KEYS = ['vrm', 'make', 'model', 'year', 'serviceHistory', 'mechanicalIssues', 'electricalIssues', 'numberOfKeys', 'mileage', 'doors', 'seats', 'title', 'location', 'fuelType', 'description', 'transmission', 'bodyType', 'condition', 'owners', 'departedRelationship', 'writeOffCat', 'stolenRecovered', 'outstandingFinance', 'isLegalKeeper', 'notOwnerRelationship', 'declAcknowledged'];
  const STEP3_FIELD_KEYS = ['priceAsking'];
  const STEP4_AUCTION_FIELD_KEYS = ['auctionStartDate', 'reservePrice', 'startingBid', 'minIncrement', 'buyItNowPrice'];

  // Border color helper
  const fieldBorderColor = (key: string): string => {
    if (!touched[key]) return Colors.inputBorder;
    return fieldError(key) ? Colors.error : Colors.success;
  };

  const allImages = orderedVehicleImages([
    ...exteriorImages.map(url => encodeVehicleImageCategory(url, 'EXTERIOR')),
    ...interiorImages.map(url => encodeVehicleImageCategory(url, 'INTERIOR')),
    ...damageImages.map(url => encodeVehicleImageCategory(url, 'DAMAGE')),
  ], photoOrder);

  const sellerAiConsentKey = () => {
    const userId = useAuthStore.getState().user?.id;
    return userId ? `mazium_ai_consent_v2:${userId}` : '';
  };

  const hasSellerAiConsent = async (): Promise<boolean> => {
    const key = sellerAiConsentKey();
    if (!key) return false;
    try {
      return await AsyncStorage.getItem(key) === 'accepted';
    } catch {
      return false;
    }
  };

  const ensureSellerAiConsent = async (): Promise<boolean> => {
    if (await hasSellerAiConsent()) return true;

    return new Promise<boolean>((resolve) => {
      Alert.alert(
        'AI data sharing',
        'MaziuM sends the entered vehicle data, including the registration where available, to OpenAI. For dealer accounts, CarMazium separately adds the saved dealership introduction, general location and offered warranty details when supplied. Direct contact details are excluded. Review the description before publishing. Do you consent to AI processing?',
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          {
            text: 'Privacy',
            onPress: () => {
              try { navigation?.navigate('PrivacyPolicy'); } catch {}
              resolve(false);
            },
          },
          {
            text: 'I consent',
            onPress: () => {
              const key = sellerAiConsentKey();
              if (!key) {
                resolve(false);
                return;
              }
              AsyncStorage.setItem(key, 'accepted')
                .then(() => resolve(true))
                .catch(() => resolve(false));
            },
          },
        ],
        { cancelable: false, onDismiss: () => resolve(false) },
      );
    });
  };

  // ─── DVLA Auto-submit handler ─────────────────────────────────────────────────

  const handlePlateChange = (raw: string) => {
    const cleaned = normalizeNativeRegistration(raw);
    const registrationChanged = cleaned !== currentVrmRef.current;
    if (registrationChanged && (editListingId || hpiDraftListingId || damageBoundListingIdRef.current
      || damageRecords.length || damageEditorPending || uploadingPhoto || !damageReady)) {
      Alert.alert('Keep this vehicle’s condition report', 'Start a fresh listing to enter a different vehicle. The saved report remains attached to this registration.');
      return;
    }
    if (registrationChanged) {
      // Changing a previously complete registration means this is no longer
      // the same vehicle. Keeping its DVLA model/MOT/specification or a prior
      // valuation can result in publishing and pricing the *wrong* car.
      const previousRegistration = currentVrmRef.current;
      const switchingVehicle = previousRegistration.length >= 7;
      lookupRequestRef.current += 1;
      currentVrmRef.current = cleaned;
      if (switchingVehicle) {
        setVin('');
        setMake('');
        setModel('');
        setYear('');
        setVariant('');
        setDriveType('');
        setFuelType('');
        setColour('');
        setEngineSize('');
        setBhp('');
        setDoors('');
        setSeats('');
        setMotStatus('');
        setMotExpiry('');
        setMotHistory([]);
        setOfficialVehicleData(undefined);
        setTaxStatus('');
        setTaxDue('');
        setFirstRegistered('');
        setFirstUsedDate('');
        setLastV5C('');
        setWheelplan('');
        setTypeApproval('');
        setEuroStandard('');
        setCo2Emissions('');
        setUlezCompliant(null);
        setMarkedForExport(null);
        setMileage('');
        // A valuation/asking-price guide from the old registration must
        // never be presented as an offer for the newly entered vehicle.
        valuationRequestId.current += 1;
        valuationBaseKeyRef.current = null;
        valuationJourneyBaseKeyRef.current = null;
        valuationJourneyIdRef.current = null;
        setBaseValuation(null);
        setValuation(null);
        setValuationLoading(false);
        setValuationError(null);
        setPriceAsking('');
        setPriceMin('');
        setReservePrice('');
        setStartingBid('');
      }
      setTransmission('');
      setBodyType(prev => ['CAMPERVAN', 'MOTORHOME'].includes(prev) ? prev : '');
      setDvlaFetched(false);
      // The old in-flight request has been invalidated; do not leave Analyse disabled
      // if its stale finally block correctly refrains from touching a new request.
      setDvlaLoading(false);
    }
    setVrm(cleaned);
    // A full replacement registration must be looked up even if the old
    // render still says the previous lookup is loading or already fetched.
    if (cleaned.length >= 7 && cleaned.length <= 8
      && (registrationChanged || (!dvlaFetched && !dvlaLoading))) {
      void handleDvlaLookup(cleaned);
    }
  };

  // ─── DVLA Lookup ─────────────────────────────────────────────────────────────

  async function handleDvlaLookup(override?: string) {
    const clean = normalizeNativeRegistration(override ?? vrm);
    if (!clean) return Alert.alert('Enter a registration', 'Please enter a UK registration number.');
    const requestId = ++lookupRequestRef.current;
    currentVrmRef.current = clean;
    setDvlaLoading(true);
    try {
      const allowAiEnrichment = await hasSellerAiConsent();
      // Consent can involve a dialog: the seller might change the VRM while it is open.
      if (requestId !== lookupRequestRef.current || clean !== currentVrmRef.current) return;
      const data = await apiClient<DvlaData>('/dvla/lookup', {
        method: 'POST',
        body: JSON.stringify({ vrm: clean, allowAiEnrichment }),
        timeoutMs: 25_000,
      });
      if (requestId !== lookupRequestRef.current || clean !== currentVrmRef.current) return;
      // Use String() on every field — the backend might return nested objects for some fields
      if (data.make) setMake(String(data.make));
      if (data.model) setModel(String(data.model));
      if (data.year) setYear(String(data.year));
      if (data.colour || data.primaryColour) setColour(String(data.colour || data.primaryColour));
      if (data.engineSize) setEngineSize(String(data.engineSize));
      if (data.fuelType) setFuelType(String(data.fuelType));
      if (data.transmission) {
        const incomingTransmission = normalizeNativeTransmission(data.transmission);
        if (incomingTransmission) setTransmission(prev => normalizeNativeTransmission(prev) || incomingTransmission);
      }
      if (data.variant) setVariant(String(data.variant));
      if (data.bodyType) {
        const currentType = vehicleTypeRef.current;
        const incomingBodyType = normalizeNativeBodyType(data.bodyType, currentType);
        if (incomingBodyType && !editListingId && !hpiDraftListingId && !damageRecords.length && !damageEditorPending) setBodyType(prev => normalizeNativeBodyType(prev, currentType) || incomingBodyType);
      }
      if (data.driveType) setDriveType(String(data.driveType));
      if (data.doors != null) setDoors(String(data.doors));
      if (data.seats != null) setSeats(String(data.seats));
      if (data.bhp != null) setBhp(String(data.bhp));
      if (data.euroStandard) setEuroStandard(String(data.euroStandard));
      if (data.co2Emissions != null) setCo2Emissions(String(data.co2Emissions));
      if (data.motStatus) setMotStatus(String(data.motStatus));
      if (data.taxStatus) setTaxStatus(String(data.taxStatus));
      if (data.motExpiryDate) setMotExpiry(String(data.motExpiryDate));
      if (data.taxDueDate) setTaxDue(String(data.taxDueDate));
      if (data.markedForExport !== undefined) setMarkedForExport(data.markedForExport);
      if (data.monthOfFirstRegistration) setFirstRegistered(String(data.monthOfFirstRegistration));
      if (data.wheelplan) setWheelplan(String(data.wheelplan));
      if (data.typeApproval) setTypeApproval(String(data.typeApproval));
      if (data.dateOfLastV5CIssued) setLastV5C(String(data.dateOfLastV5CIssued));
      if (data.firstUsedDate) setFirstUsedDate(String(data.firstUsedDate));
      if (Array.isArray(data.motHistory)) setMotHistory(data.motHistory);
      if (data.officialVehicleData) setOfficialVehicleData(data.officialVehicleData);
      setDvlaFetched(true);
    } catch (err: any) {
      if (requestId === lookupRequestRef.current) {
        Alert.alert('DVLA Lookup Failed', err.message || 'Could not fetch vehicle data. Fill in details manually.');
      }
    } finally {
      if (requestId === lookupRequestRef.current) setDvlaLoading(false);
    }
  }

  // ─── Locate Me (F30) ─────────────────────────────────────────────────────────
  // Mirrors web's ListingWizard.tsx "Use my location" button. Web reverse-
  // geocodes via Nominatim; this reuses postcodes.io instead (already the
  // app's geocoding provider, see LocationContext.tsx's forward-geocode) via
  // its nearest-postcode reverse-lookup endpoint, rather than adding a
  // second external provider for one button.
  async function handleLocateMe() {
    setLocatingMe(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Location permission needed', 'Enable location access to use this, or type your location manually.');
        return;
      }

      // Device-level Location Services being off (separate from app
      // permission) can otherwise hang or reject with no way to tell why —
      // this was previously indistinguishable from a network failure
      // (mobile-production-readiness-plan.md F42). expo-location has no
      // built-in timeout option, so race it against our own.
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        Alert.alert('Location is turned off', 'Turn on Location Services for this device, or type your location manually.');
        return;
      }

      let pos: Awaited<ReturnType<typeof Location.getCurrentPositionAsync>>;
      try {
        pos = await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error('LOCATE_TIMEOUT')), 15000)),
        ]);
      } catch (err: any) {
        console.warn('[handleLocateMe] getCurrentPositionAsync failed:', err);
        if (err?.message === 'LOCATE_TIMEOUT') {
          Alert.alert('Location timed out', 'Could not get a GPS fix in time. Please try again or type your location manually.');
        } else {
          Alert.alert('Location failed', 'Could not read your device location. Please type it in manually.');
        }
        return;
      }

      let res: Response;
      try {
        res = await fetch(
          `https://api.postcodes.io/postcodes?lon=${pos.coords.longitude}&lat=${pos.coords.latitude}`,
        );
      } catch (err) {
        console.warn('[handleLocateMe] postcodes.io fetch failed (network):', err);
        Alert.alert('Location failed', 'No internet connection. Please check your connection and try again.');
        return;
      }
      if (!res.ok) {
        console.warn('[handleLocateMe] postcodes.io returned HTTP', res.status);
        Alert.alert('Location failed', 'The location lookup service is unavailable right now. Please try again shortly.');
        return;
      }

      const body = await res.json();
      const nearest = body?.result?.[0];
      if (!nearest) {
        Alert.alert('Could not determine location', 'No nearby postcode found for your position. Please type your location manually.');
        return;
      }
      const city = nearest.admin_district || nearest.parish || nearest.admin_ward;
      setLocation(city ? `${city}, ${nearest.postcode}` : nearest.postcode);
    } catch (err) {
      console.warn('[handleLocateMe] unexpected error:', err);
      Alert.alert('Location failed', 'Something went wrong. Please try again or type your location manually.');
    } finally {
      setLocatingMe(false);
    }
  }

  // ─── AI Description ───────────────────────────────────────────────────────────

  async function handleGenerateDescription() {
    if (!make || !model) return Alert.alert('Incomplete', 'Enter Make & Model first.');
    if (!(await ensureSellerAiConsent())) return;
    setAiGenerating(true);
    try {
      const res = await apiClient<any>('/ai/generate-description', {
        method: 'POST',
        timeoutMs: 30000,
        body: JSON.stringify({
          make, model, year, mileage, fuelType, transmission, color: colour, features, vrm, motStatus,
          condition, bodyType, serviceHistory, owners, engineSize,
          aiConsentAcknowledged: true,
        }),
      });
      // API may return { data: { text: "..." } } or { text: "..." } directly
      const rawText = res?.data?.text ?? res?.text;
      const text = typeof rawText === 'string' ? rawText.trim() : '';
      const legacyFailure = [
        'Please check the vehicle specification and condition before publishing.',
        'Vehicle details are available in the listing. Please review the specification and contact the seller for any information you need.',
      ].some(message => text === message || text.startsWith(message + '\n') || text.startsWith(message + '\r\n'));
      if (res?.success === false || !text || legacyFailure) {
        throw new Error('MaziuM could not generate a description. Your current text has been kept. Please try again.');
      }
      setDescription(text);
    } catch (error) {
      Alert.alert('Description unavailable', error instanceof Error
        ? error.message
        : 'Could not generate a description. Your current text has been kept. Please try again.');
    } finally {
      setAiGenerating(false);
    }
  }

  // ─── Damage zone hide / photo (from the 3D viewer's action pill) ──────────────
  async function handleDamagePhoto(uri:string):Promise<string>{
    setUploadingPhoto(true);
    try {return parseVehicleImageMetadata(await uploadImage(uri,"damage",damageRecords.length)).src;}
    finally {setUploadingPhoto(false);}
  }

  /**
   * Upload a single image with per-image progress tracking.
   * Shows 0 → 50 (post-compress) → 100 progress on the thumbnail.
   * Returns a Supabase public URL (https://), never a local file:// URI.
   */
  async function uploadImage(localUri: string, category: string, index: number): Promise<string> {
    workspaceScope.assertCurrent();
    const id = `${category}-${index}`;
    setUploadProgress(prev => ({ ...prev, [id]: 0 }));
    const jpegUri = await convertAndCompress(localUri);
    setUploadProgress(prev => ({ ...prev, [id]: 50 }));
    const userId = useAuthStore.getState().user?.id ?? 'anon';
    const filename = `${userId}/${category}/${Date.now()}-${index}.jpg`;
    const url = await uploadToStorage(jpegUri, 'listings', filename, 'image/jpeg');
    setUploadProgress(prev => ({ ...prev, [id]: 100 }));
    const categoryValue = category.toUpperCase() as VehicleImageCategory;
    const encodedUrl = encodeVehicleImageCategory(url, categoryValue);
    const source = parseVehicleImageMetadata(encodedUrl).src;
    if (source) newlyUploadedPhotoSourcesRef.current.add(source);
    return encodedUrl;
  }

  async function handlePickPhoto() {
    if (uploadingPhoto || !workspaceScope.isCurrent()) return;
    const currentCount = exteriorImages.length + interiorImages.length + damageImages.length;
    const remainingSlots = MAX_PHOTOS - currentCount;
    if (remainingSlots <= 0) {
      Alert.alert('Photo limit reached', `A listing can contain up to ${MAX_PHOTOS} photos.`);
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: 'images' as any,
      allowsMultipleSelection: true,
      quality: 1.0, // raw quality — convertAndCompress handles compression
    });
    if (result.canceled || !workspaceScope.isCurrent()) return;

    const selectedAssets = result.assets.slice(0, remainingSlots);
    if (result.assets.length > remainingSlots) {
      Alert.alert(
        'Photo limit',
        `You can add ${remainingSlots} more photo${remainingSlots === 1 ? '' : 's'}. Only the first ${remainingSlots} selected will be uploaded.`,
      );
    }

    setUploadingPhoto(true);
    setCoverSelectionMessage('');
    const uploadTab = photoTab;
    const urls: string[] = [];
    let failedCount = 0;
    try {
      const category = uploadTab.toLowerCase();
      const startIndex = (uploadTab === 'Exterior' ? exteriorImages : uploadTab === 'Interior' ? interiorImages : damageImages).length;
      for (let i = 0; i < selectedAssets.length; i++) {
        try {
          urls.push(await uploadImage(selectedAssets[i].uri, category, startIndex + i));
        } catch { if (!workspaceScope.isCurrent()) return; failedCount++; }
      }
      if (!workspaceScope.isCurrent()) return;
      if (urls.length) {
        let combined = [...allImages, ...urls];
        if (uploadTab === 'Exterior' && combined.length > 1) {
          setCoverSelectionMessage('Checking for the best front photo...');
          const selected = await selectAutomaticVehicleCover(combined);
          combined = selected.images;
          setCoverSelectionMessage(selected.message);
        }
        setPhotoOrder(combined);
        if (uploadTab === 'Exterior') setExteriorImages(p => [...p, ...urls]);
        else if (uploadTab === 'Interior') setInteriorImages(p => [...p, ...urls]);
        else setDamageImages(p => [...p, ...urls]);
      }
      if (failedCount) Alert.alert('Some photos could not upload', urls.length + ' uploaded, ' + failedCount + ' failed. Please try the failed photos again.');
    } finally {
      setUploadingPhoto(false);
    }
  }

  async function removePhoto(tab: string, uri: string) {
    if (uploadingPhoto) return;
    setCoverSelectionMessage('');
    const source = parseVehicleImageMetadata(uri).src;

    // A photo already referenced by an existing/HPI draft listing must not be
    // physically deleted before PATCH succeeds. Removing it from state stages
    // the deletion; the backend cleanup removes it after it becomes unreferenced.
    if (
      source
      && newlyUploadedPhotoSourcesRef.current.has(source)
      && !backendReferencedPhotoSourcesRef.current.has(source)
    ) {
      try {
        await deletePublicStorageObject(source, 'listings');
        newlyUploadedPhotoSourcesRef.current.delete(source);
      } catch (error) {
        // Do not trap the seller in the editor because cleanup can safely retry
        // an unreferenced upload after the 24h grace period.
        console.warn('Could not immediately delete unsaved photo:', error);
      }
    }

    if (tab === 'Exterior') setExteriorImages(p => p.filter(x => parseVehicleImageMetadata(x).src !== source));
    else if (tab === 'Interior') setInteriorImages(p => p.filter(x => parseVehicleImageMetadata(x).src !== source));
    else setDamageImages(p => p.filter(x => parseVehicleImageMetadata(x).src !== source));
  }

  function makeCoverPhoto(uri: string) {
    if (uploadingPhoto) return;
    const next = allImages.filter(url => url !== uri);
    setPhotoOrder([uri, ...next]);
    setCoverSelectionMessage('Cover photo selected.');
  }

  function movePhoto(tab: string, from: number, to: number) {
    if (uploadingPhoto || from === to || from < 0 || to < 0) return;
    const category = tab.toUpperCase();
    const items = allImages.filter(url => parseVehicleImageMetadata(url).category === category);
    if (from >= items.length || to >= items.length) return;
    const next = [...allImages];
    const fromIndex = next.indexOf(items[from]);
    const toIndex = next.indexOf(items[to]);
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    setPhotoOrder(next);
    setCoverSelectionMessage('');
  }

  function handleAddVideoUrl() {
    const url = videoInput.trim();
    if (!url.startsWith('http')) return;
    if (videoUrls.includes(url)) { setVideoInput(''); return; }
    if (videoUrls.length >= 5) return;
    setVideoUrls(p => [...p, url]);
    setVideoInput('');
  }

  // ─── Validation ───────────────────────────────────────────────────────────────

  const isAuction = listingType === 'AUCTION';
  const totalSteps = isAuction ? 5 : 4;

  // Marks every field relevant to a step as touched (forcing fieldError() to
  // evaluate/show for all of them, not just ones the user already blurred),
  // then reports whether any of them actually have an error.
  function touchAndCheck(keys: string[]): boolean {
    setTouched(prev => {
      const next = { ...prev };
      for (const k of keys) next[k] = true;
      return next;
    });
    // fieldErrorRaw, not fieldError — the setTouched above hasn't landed yet
    // in this render, so fieldError's own `touched` guard would still see
    // the pre-update state and silently report "no error" for any field the
    // user hadn't already individually focused+blurred.
    return keys.some(k => fieldErrorRaw(k) != null);
  }

  function validateStep(s: Step): boolean {
    if (s === 1) {
      if (touchAndCheck(STEP1_FIELD_KEYS)) {
        const field = STEP1_FIELD_KEYS.find(k => fieldErrorRaw(k) != null) ?? 'vrm';
        setValidationIssue({ field, message: fieldErrorRaw(field) ?? 'Please complete this field.' });
        scrollToMissingField(field);
        return false;
      }
      // Cross-field business rule (not a per-field "required" validation) —
      // still a genuine blocking condition, kept as an alert per CLAUDE.md's
      // guidance that only inline "required" validation moves to inline errors.
      if ((writeOffCat === 'CAT_A' || writeOffCat === 'CAT_B') && !isAuction) {
        Alert.alert('Auction Only', 'Cat A and Cat B write-off vehicles can only be listed via auction. Choose Auction at the top of Vehicle Details.');
        return false;
      }
    }
    if (s === 2) {
      // Tapping Next explains the minimum instead of silently disabling it;
      // the existing rule is unchanged and is still enforced at publication.
      const minPhotos = isCaravan ? 1 : MIN_PHOTOS;
      if (allImages.length < minPhotos) {
        setValidationIssue({ field: 'photos', message: `Add ${minPhotos - allImages.length} more photo(s) to continue (minimum ${minPhotos}).` });
        scrollToMissingField('photos');
        return false;
      }
    }
    if (s === 3) {
      if (touchAndCheck(STEP3_FIELD_KEYS)) {
        const field = STEP3_FIELD_KEYS.find(k => fieldErrorRaw(k) != null) ?? 'priceAsking';
        setValidationIssue({ field, message: fieldErrorRaw(field) ?? 'Enter a valid vehicle price.' });
        scrollToMissingField(field);
        return false;
      }
    }
    if (s === 4 && isAuction) {
      if (touchAndCheck(STEP4_AUCTION_FIELD_KEYS)) {
        const field = STEP4_AUCTION_FIELD_KEYS.find(k => fieldErrorRaw(k) != null) ?? 'reservePrice';
        setValidationIssue({ field, message: fieldErrorRaw(field) ?? 'Complete the Auction details.' });
        scrollToMissingField(field);
        return false;
      }
    }
    return true;
  }

  // ─── Listing Fee Payment ──────────────────────────────────────────────────────

  async function triggerListingFeePayment(listingId: string, tier: 'BASIC' | 'STANDARD' | 'PREMIUM'): Promise<boolean> {
    const amounts: Record<string, number> = { BASIC: 1, STANDARD: 10, PREMIUM: 25 };
    const amount = amounts[tier];
    const sheet = await createPaymentSheet({ listingId, amount, type: 'LISTING_FEE', currency: 'gbp', badgeTier: tier });
    const { error: initError } = await initPaymentSheet({
      merchantDisplayName: 'Carmazium',
      customerId: sheet.customerId,
      customerEphemeralKeySecret: sheet.ephemeralKey,
      paymentIntentClientSecret: sheet.clientSecret,
      allowsDelayedPaymentMethods: false,
      appearance: {
        colors: {
          primary: Colors.accent,
          background: Colors.bgSecondaryAlt,
          componentBackground: Colors.deepBlue_18181f,
          componentBorder: Colors.whiteAlpha08Hex,
          componentDivider: Colors.whiteAlpha06Hex,
          primaryText: Colors.white,
          secondaryText: Colors.textSecondary,
          componentText: Colors.white,
          placeholderText: Colors.iconMuted,
          icon: Colors.textSecondary,
          error: Colors.accent,
        },
      },
    });
    if (initError) throw new Error(initError.message);

    const { error: presentError } = await presentPaymentSheet();
    if (presentError) {
      if (presentError.code !== 'Canceled') throw new Error(presentError.message);
      return false; // user cancelled
    }
    return true;
  }

  // ─── HPI Report Payment ────────────────────────────────────────────────────────

  async function triggerHpiPayment(listingId: string, reportVrm: string): Promise<boolean> {
    const sheet = await createPaymentSheet({ listingId, amount: 9.99, type: 'HPI_REPORT', currency: 'gbp', vrm: reportVrm });
    const { error: initError } = await initPaymentSheet({
      merchantDisplayName: 'Carmazium',
      customerId: sheet.customerId,
      customerEphemeralKeySecret: sheet.ephemeralKey,
      paymentIntentClientSecret: sheet.clientSecret,
      allowsDelayedPaymentMethods: false,
      appearance: {
        colors: {
          primary: Colors.accent,
          background: Colors.bgSecondaryAlt,
          componentBackground: Colors.deepBlue_18181f,
          componentBorder: Colors.whiteAlpha08Hex,
          componentDivider: Colors.whiteAlpha06Hex,
          primaryText: Colors.white,
          secondaryText: Colors.textSecondary,
          componentText: Colors.white,
          placeholderText: Colors.iconMuted,
          icon: Colors.textSecondary,
          error: Colors.accent,
        },
      },
    });
    if (initError) throw new Error(initError.message);

    const { error: presentError } = await presentPaymentSheet();
    if (presentError) {
      if (presentError.code !== 'Canceled') throw new Error(presentError.message);
      return false; // user cancelled
    }
    return true;
  }

  async function handleUnlockHpi() {
    if (hpiUnlockingRef.current || publishingInFlightRef.current) return;
    try { requireDamageReady(); } catch (error) {
      Alert.alert('Review condition report', error instanceof Error ? error.message : 'The condition report is not ready.');
      return;
    }
    const snapshot = captureSellerDraft();
    let paymentDamageState = currentDamageState;
    if (!vrm.trim()) {
      Alert.alert('Registration required', 'Enter the vehicle\'s registration (VRM) above first.');
      return;
    }
    hpiUnlockingRef.current = true;
    setHpiUnlocking(true);
    try {
      let listingId = editListingId ?? hpiDraftListingId;
      if (!listingId) {
        // Do not let the optional HPI purchase create a duplicate Retail row
        // before the seller has confirmed an auction → Retail channel switch.
        if (listingType === 'CLASSIFIED') {
          const conversion = await getRetailConversionCandidate(vrm);
          if (conversion.candidate) {
            Alert.alert(
              conversion.candidate.canConvert ? 'Switch to Retail first' : 'History check unavailable for this draft',
              conversion.candidate.canConvert
                ? 'This registration already belongs to your auction listing. Publish this Retail form first so CarMazium can safely reuse and switch that listing; then you can add the optional vehicle history check from the Retail draft.'
                : (conversion.candidate.blockedReason || 'This vehicle cannot be changed to a Retail listing at the moment.'),
            );
            return;
          }
        }

        const draft = await apiClient<unknown>('/listings', {
          method: 'POST',
          body: JSON.stringify({
            title: title.trim() || `${make} ${model} ${year}`.trim() || vrm,
            price: parseFloat(priceAsking) || 1,
            mileage: parseInt(mileage) || 0,
            year: parseInt(year) || new Date().getFullYear(),
            vrm,
            images: allImages,
            listingType,
            partnerDistributionAccepted: accountNoticeRoute ? undefined : (declAcknowledged),
            partnerDisclosureVersion: accountNoticeRoute ? undefined : (PARTNER_DISCLOSURE.version),
            partnerDisclosureSha256: accountNoticeRoute ? undefined : (PARTNER_DISCLOSURE_SHA256),
            partnerDisclosureChannel: accountNoticeRoute ? undefined : (Platform.OS === 'ios' ? 'IOS' : 'ANDROID'),
            make: make || undefined,
            model: model || undefined,
            status: 'DRAFT',
            badgeTier,
            ...getNativeDamageCreateFields(currentDamageState, { vehicleType, bodyType }),
            vin: vin.trim() || undefined,
          }),
        });
        const accepted = await acceptCreatedDraft(draft, snapshot, currentDamageState, false);
        if (!accepted) return;
        listingId = accepted.listingId;
        paymentDamageState = accepted.state;
        allImages.forEach(imageUrl => {
          const source = parseVehicleImageMetadata(imageUrl).src;
          if (source) backendReferencedPhotoSourcesRef.current.add(source);
        });
      }

      const paymentSnapshot = buildNativeSellerSavedDraft(snapshot, listingId, paymentDamageState,
        { savedAuctionCreated: savedAuctionCreatedRef.current });
      await saveVerifiedDamage(listingId, paymentDamageState, paymentSnapshot);
      assertSellerCurrent();
      if (!editMode) updateDraft(paymentSnapshot);
      else await preserveEditCheckout(listingId, paymentSnapshot);
      const paid = await triggerHpiPayment(listingId, vrm);
      assertSellerCurrent();
      if (!paid) return; // user cancelled — not an error

      // Report generation happens async off the Stripe webhook — poll briefly
      // for it rather than assuming it's ready the instant the sheet closes.
      // (React state isn't readable synchronously after setHpiUnlocked below,
      // hence the local flag rather than checking hpiUnlocked post-loop.)
      let found = false;
      for (let attempt = 0; attempt < 6; attempt++) {
        await new Promise(r => setTimeout(r, 2000));
        assertSellerCurrent();
        try {
          const res = await apiClient<{ success: boolean; data: { isClear?: boolean } }>(
            `/hpi/listing/${listingId}/summary`,
          );
          if (res?.success && res.data) {
            setHpiSummary(res.data);
            setHpiUnlocked(true);
            found = true;
            break;
          }
        } catch {
          // not ready yet — keep polling
        }
      }
      if (!found) {
        // Payment succeeded even if the report isn't back yet — don't block
        // the seller, just show it as pending rather than failed.
        Alert.alert('Payment received', 'Your vehicle history report has been requested. It will appear when prepared.');
      }
    } catch (err: any) {
      Alert.alert('Vehicle history check failed', err?.message ?? 'Please try again.');
    } finally {
      hpiUnlockingRef.current = false;
      if (sellerIsCurrent()) setHpiUnlocking(false);
    }
  }

  // ─── Safe Auction → Retail choice (iOS and Android) ────────────────────────
  // The user must explicitly choose *keep both* or *replace the auction*.
  // For a running auction the choice appears in a native BottomSheet rather
  // than an Alert which previously emphasised the destructive switch.
  function resolveAuctionRetailChoice(choice: 'KEEP_BOTH' | 'CONVERT' | null) {
    const resolver = retailChoiceResolverRef.current;
    retailChoiceResolverRef.current = null;
    setAuctionRetailChoice(null);
    setAuctionRetailConfirmCancel(false);
    resolver?.(choice);
  }

  function confirmAuctionToRetail(
    candidate: RetailConversionCandidate,
  ): Promise<'KEEP_BOTH' | 'CONVERT' | null> {
    const isRunning = candidate.auctionStatus === 'ACTIVE' || candidate.auctionStatus === 'SCHEDULED';
    if (isRunning) {
      return new Promise(resolve => {
        retailChoiceResolverRef.current = resolve;
        setAuctionRetailConfirmCancel(false);
        setAuctionRetailChoice(candidate);
      });
    }
    return new Promise(resolve => {
      Alert.alert(
        'Switch existing Auction to Retail?',
        'The old Auction is not running. CarMazium will reuse its existing vehicle listing as a Retail draft, then apply the normal listing fee and review. No duplicate upload is needed.',
        [
          { text: 'Not Now', style: 'cancel', onPress: () => resolve(null) },
          { text: 'Switch to Retail', onPress: () => resolve('CONVERT') },
        ],
        { cancelable: true, onDismiss: () => resolve(null) },
      );
    });
  }

  // ─── Publish ─────────────────────────────────────────────────────────────────

  async function handlePublish() {
    if (publishingInFlightRef.current || hpiUnlockingRef.current) return;
    try { requireDamageReady(); } catch (error) {
      Alert.alert('Review condition report', error instanceof Error ? error.message : 'The condition report is not ready.');
      return;
    }
    // A restored review screen may not have passed Step 1 in this session.
    // Validate before any mutation, checkout or fee/grant consumption.
    if (!validateStep(1)) {
      setStep(1);
      Alert.alert('Review vehicle details', 'Please correct the highlighted vehicle details before publishing.');
      return;
    }
    if (!validateStep(3)) {
      setStep(3);
      Alert.alert('Review pricing', 'Please correct the listing price before publishing.');
      return;
    }
    if (isAuction && !validateStep(4)) {
      setStep(4);
      Alert.alert('Review auction settings', 'Please complete the auction settings before publishing.');
      return;
    }
    if (allImages.length < (isCaravan ? 1 : MIN_PHOTOS)) {
      // The backend requires one caravan photo or 10 photos for motor vehicles.
      // Was `=== 0`. The backend's publish guard is 10 and runs before the
      // badge-tier branch, so anything below it used to reach the payment sheet
      // and only fail afterwards (SELL-005).
      Alert.alert(
        'More Photos Needed',
        `Listings need at least ${isCaravan ? 1 : MIN_PHOTOS} photo(s) before they can be published. You have ${allImages.length}. Go back to Media to add photos.`,
      );
      return;
    }
    publishingInFlightRef.current = true;
    setIsPublishing(true);
    try {
      let writeSnapshot = captureSellerDraft();
      let writeState = currentDamageState;
      const vinTrimmed = vin.trim().toUpperCase();
      const isValidVin = /^[A-Z0-9]{17}$/.test(vinTrimmed);

      const payload: Record<string, any> = {
        ...getNativeDamageCreateFields(writeState, { vehicleType, bodyType }),
        vrm: isCaravan ? '' : vrm.replace(/\s/g, '').toUpperCase(),
        vin: isValidVin ? vinTrimmed : undefined, make, model, year: year ? parseInt(year) : undefined,
        bodyType, location,
        mileage: isCaravan ? undefined : (mileage ? parseInt(mileage.replace(/[^0-9]/g, '')) : undefined),
        fuelType: isCaravan ? undefined : fuelType, transmission: isCaravan ? undefined : transmission,
        color: colour, engineSize: isCaravan ? undefined : (engineSize ? parseInt(engineSize) : undefined),
        bhp: isCaravan ? undefined : (bhp ? parseInt(bhp) : undefined),
        doors: doors ? parseInt(doors) : undefined,
        seats: seats ? parseInt(seats) : undefined,
        variant, driveType,
        serviceHistory,
        mechanicalIssues: mechanicalIssues.trim() || undefined,
        electricalIssues: electricalIssues.trim() || undefined,
        numberOfKeys: numberOfKeys ? parseInt(numberOfKeys) : undefined,
        zeroTo60Mph: zeroTo60 ? parseFloat(zeroTo60) : undefined,
        topSpeedMph: topSpeed ? parseInt(topSpeed) : undefined,
        torqueNm: torque ? parseInt(torque) : undefined,
        combinedMpg: combinedMpg ? parseFloat(combinedMpg) : undefined,
        extraUrbanMpg: extraUrbanMpg ? parseFloat(extraUrbanMpg) : undefined,
        ulezCompliant, euroStandard: EURO_STANDARDS.includes(euroStandard) ? euroStandard : undefined, co2Emissions: co2Emissions ? parseInt(co2Emissions) : undefined,
        features, title, description, condition,
        owners: owners || undefined,
        isImported,
        markedForExport: markedForExport ?? undefined,
        isDepartedSale: isDepartedSale || undefined,
        departedRelationship: isDepartedSale ? (departedRelationship || undefined) : undefined,
        writeOffCategory: writeOffCat,
        stolenRecovered, hasOutstandingFinance: outstandingFinance,
        isLegalRegisteredKeeper: isLegalKeeper,
        notOwnerRelationship: isLegalKeeper === false ? (notOwnerRelationship || undefined) : undefined,
        images: allImages,
        videoUrls: videoUrls.length ? videoUrls : undefined,
        priceMin: priceMin ? parseFloat(priceMin.replace(/[^0-9.]/g, '')) : undefined,
        // priceMax mirrors the asking price — web has no separate max-price input either
        price: priceAsking ? parseFloat(priceAsking.replace(/[^0-9.]/g, '')) : 0,
        priceMax: priceAsking ? parseFloat(priceAsking.replace(/[^0-9.]/g, '')) : undefined,
        bannerLabel: bannerLabel || undefined,
        ...(deliveryAvailable && {
          deliveryAvailable: true,
          deliveryMaxMiles: deliveryMaxMiles ? parseFloat(deliveryMaxMiles) : undefined,
          deliveryPricePerMile: deliveryPricePerMile ? parseFloat(deliveryPricePerMile) : undefined,
        }),
        badgeTier,
        listingType,
        // DVLA fields
        motStatus, taxStatus, motExpiryDate: motExpiry, taxDueDate: taxDue,
        monthOfFirstRegistration: firstRegistered, firstUsedDate,
        dateOfLastV5CIssued: lastV5C, wheelplan, typeApproval,
        motHistory: motHistory.length ? motHistory : undefined,
        officialVehicleData,
      };
      // Remove undefined values
      Object.keys(payload).forEach(k => payload[k] === undefined && delete payload[k]);

      const saveDamageRecords = async (listingId: string): Promise<boolean> => {
        try {
          await saveVerifiedDamage(listingId, writeState, writeSnapshot);
          return true;
        } catch (error) {
          Alert.alert('Condition report needs retry', error instanceof Error ? error.message : 'The condition report could not be saved. Your draft is preserved.');
          return false;
        }
      };
      const DAMAGE_SAVE_FAILED_MSG = 'The condition report was not saved. Your draft is preserved; retry before publishing.';
      const { badgeTier: _badgeTier, listingType: _listingType, ...unprotectedPayload } = payload;
      const editablePayload = withoutDamageCreateIntent(unprotectedPayload);

      if (editMode && editListingId) {
        await loadCanonicalDamage(editListingId, writeSnapshot, writeState);
        assertSellerCurrent();
        await apiClient(`/listings/${editListingId}`, { method: 'PATCH', body: JSON.stringify(editablePayload) });
        const damageSaved = await saveDamageRecords(editListingId);
        if (!damageSaved) return;
        assertSellerCurrent();
        await AsyncStorage.removeItem(editCheckoutDraftKey(editListingId));
        assertSellerCurrent();
        haptics.success();
        Alert.alert(
          damageSaved ? 'Updated!' : 'Updated — damage details not saved',
          damageSaved ? 'Your listing has been updated.' : DAMAGE_SAVE_FAILED_MSG,
          // goBack (not navigate('SellerListings')) — the caller may be
          // MyListingDashboard, SellerListings, DealerInventory, or a detail
          // page. Popping this screen off the stack returns the user to
          // whichever it was, unmounts SellCarFlow (so the next edit is a
          // fresh mount with fresh params), and lets the caller's
          // useFocusEffect refetch the updated listing.
          [{ text: 'Done', onPress: () => navigation?.goBack() }],
        );
      } else {
        // If an HPI check already created a draft for this listing, finish
        // that same record (PATCH) instead of POSTing a duplicate — the rest
        // of this branch (auction scheduling / listing-fee payment /
        // publish) is unchanged either way.
        let newListingId: string | null | undefined;
        let initialAuctionCreatedAtomically = savedAuctionCreatedRef.current;
        if (hpiDraftListingId) {
          await loadCanonicalDamage(hpiDraftListingId, writeSnapshot, writeState);
          assertSellerCurrent();
          await apiClient(`/listings/${hpiDraftListingId}`, { method: 'PATCH', body: JSON.stringify(editablePayload) });
          newListingId = hpiDraftListingId;
        } else if (!isAuction) {
          // Match web's ListingWizard: before creating a new Retail row, ask the
          // backend whether this seller already owns the same VRM in an auction.
          // A safe channel switch reuses that row; it must never create a
          // duplicate vehicle just because the seller is using the app.
          const conversion = await getRetailConversionCandidate(
            String(payload.vrm ?? '').replace(/\s/g, '').toUpperCase(),
          );

          if (conversion.candidate) {
            if (!conversion.candidate.canConvert) {
              Alert.alert(
                'Cannot switch to Retail',
                conversion.candidate.blockedReason
                  || (conversion.candidate.existingRetailSlug
                    ? 'This vehicle already has a Retail listing.'
                    : 'This auction cannot be switched to Retail at the moment.'),
              );
              return;
            }

            const choice = await confirmAuctionToRetail(conversion.candidate);
            assertSellerCurrent();
            if (choice === null) return;
            if (choice === 'KEEP_BOTH') {
              // Reuse the existing native Auction → Retail payment flow, opening
              // the chosen car and price instead of asking to upload it again.
              // No mutation, cancellation or payment occurs on this screen.
              navigation?.navigate('SellerAuctions', {
                alsoRetailListingId: conversion.candidate.listingId,
                alsoRetailPrice: priceAsking,
                alsoRetailTier: badgeTier === 'STANDARD' || badgeTier === 'PREMIUM' ? badgeTier : 'BASIC',
              });
              return;
            }

            const source = await loadCanonicalDamage(conversion.candidate.listingId, writeSnapshot);
            if (writeState.records.length) {
              persistSellerDraft();
              Alert.alert('Review the existing auction report', 'Your current draft contains new damage entries. Its local copy is preserved. Open the existing auction to review its saved condition report before switching it to retail.', [
                { text: 'Keep current form', style: 'cancel' },
                { text: 'View Auctions', onPress: () => { if (sellerIsCurrent()) navigation?.navigate('SellerAuctions'); } },
              ]);
              return;
            }
            // Conversion retains the source model and its full condition report.
            const conversionPayload = withoutDamageCreateIntent({ ...payload,
              vehicleType: source.listing.vehicleType ?? 'CAR',
              bodyType: source.listing.bodyType,
              vrm: source.listing.vrm,
              vin: source.listing.vin,
              listingType: 'CLASSIFIED', status: 'DRAFT',
              badgeTier: badgeTier === 'FREE' ? 'BASIC' : badgeTier,
              confirmAuctionCancellation: true as const,
            });
            const converted = await convertAuctionToRetail(conversion.candidate.listingId, conversionPayload);
            assertSellerCurrent();
            const inheritedSnapshot = { ...writeSnapshot,
              vehicleType: source.listing.vehicleType ?? 'CAR',
              bodyType: source.listing.bodyType ?? '', vrm: source.listing.vrm ?? '', vin: source.listing.vin ?? '',
              damageBoundListingId: source.listing.id,
            };
            const inherited = await loadCanonicalDamage(converted.listingId, inheritedSnapshot, source.state);
            applyCanonicalDamage(inherited.state, converted.listingId);
            setVehicleType(source.listing.vehicleType ?? 'CAR');
            vehicleTypeRef.current = source.listing.vehicleType ?? 'CAR';
            setBodyType(normalizeNativeBodyType(source.listing.bodyType, source.listing.vehicleType ?? 'CAR'));
            setVrm(source.listing.vrm ?? '');
            currentVrmRef.current = source.listing.vrm ?? '';
            setVin(source.listing.vin ?? '');
            setHpiDraftListingId(converted.listingId);
            savedAuctionCreatedRef.current = false;
            updateDraft(buildNativeSellerSavedDraft(inheritedSnapshot, converted.listingId, inherited.state, { savedAuctionCreated: false }));
            setStep(2);
            Alert.alert('Retail draft ready for review', 'The auction was switched to retail. Its existing vehicle shape, damage entries and photos have been retained. Review them before submitting the retail listing.');
            return;
          } else {
            const res = await apiClient<unknown>('/listings', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            const accepted = await acceptCreatedDraft(res, writeSnapshot, writeState, false);
            if (!accepted) return;
            newListingId = accepted.listingId;
            writeState = accepted.state;
          }
        } else {
          const auctionStartTime = auctionStartMode === 'NOW'
            ? new Date().toISOString()
            : parseNativeAuctionLocalStart(auctionStartDate)!.toISOString();

          const createPayload: Record<string, any> = {
            ...payload,
            auctionStartTime,
            auctionReservePrice: parseFloat(reservePrice),
            auctionMinIncrement: parseFloat(minIncrement),
            auctionStartingBid: parseFloat(startingBid),
            ...(buyItNowPrice.trim()
              ? { auctionBuyItNowPrice: parseFloat(buyItNowPrice) }
              : {}),
          };
          initialAuctionCreatedAtomically = true;

          const res = await apiClient<unknown>('/listings', {
            method: 'POST',
            body: JSON.stringify(createPayload),
          });
          const accepted = await acceptCreatedDraft(res, writeSnapshot, writeState, true);
          if (!accepted) return;
          newListingId = accepted.listingId;
          writeState = accepted.state;
        }

        if (!newListingId) throw new Error('No saved listing was returned. Publication has not started.');
        setHpiDraftListingId(newListingId);
        savedAuctionCreatedRef.current = initialAuctionCreatedAtomically;
        writeSnapshot = buildNativeSellerSavedDraft(writeSnapshot, newListingId, writeState, { savedAuctionCreated: initialAuctionCreatedAtomically });
        updateDraft(writeSnapshot);
        const damageSaved = await saveDamageRecords(newListingId);
        if (!damageSaved) {
          Alert.alert('Draft saved - damage details need retry', DAMAGE_SAVE_FAILED_MSG);
          return;
        }

        if (isAuction && newListingId) {
          // Brand-new auctions are already paired with their Auction row by the
          // atomic POST /listings nested write. HPI-created drafts pre-exist, so
          // only those still need the scheduling endpoint here.
          if (!initialAuctionCreatedAtomically) {
            const auctionPayload: Record<string, any> = {
              listingId: newListingId,
              reservePrice: parseFloat(reservePrice),
              startingBid: parseFloat(startingBid),
              minIncrement: parseFloat(minIncrement),
              ...(buyItNowPrice.trim() ? { buyItNowPrice: parseFloat(buyItNowPrice) } : {}),
            };
            if (auctionStartMode === 'NOW') {
              auctionPayload.startTime = new Date().toISOString();
            } else {
              // Same UK-local parser used by validation and the atomic
              // creation path; Date(string) could interpret an unzoned date
              // differently on Android versus iOS and schedule the wrong hour.
              const parsedStart = parseNativeAuctionLocalStart(auctionStartDate);
              if (!parsedStart || !nativeScheduledStartIsValid(auctionStartDate)) {
                throw new Error('Choose a valid future auction start time.');
              }
              auctionPayload.startTime = parsedStart.toISOString();
            }
            Object.keys(auctionPayload).forEach(k => auctionPayload[k] === undefined && delete auctionPayload[k]);
            try {
              await apiClient('/auctions', { method: 'POST', body: JSON.stringify(auctionPayload) });
              savedAuctionCreatedRef.current = true;
              updateDraft({ savedAuctionCreated: true });
            } catch (auctionErr: any) {
              Alert.alert(
                'Listing created',
                `Your listing was saved but the auction could not be scheduled: ${auctionErr.message || 'Unknown error'}. You can schedule the auction from your listings.`,
              );
              return;
            }
          }
          // Publish auction listing (no fee — auctions are the FREE tier).
          // This used to swallow the failure entirely and announce "Auction
          // Scheduled!" regardless. The backend's 10-photo guard runs before
          // the FREE-tier branch (`listings.service.ts:940-945`), so a failure
          // here means the auction was never submitted for review — the
          // seller must be told, not congratulated (SELL-006).
          try {
            const response = await apiClient<{ success: boolean; data: PublishResult }>(
              `/listings/${newListingId}/publish`,
              { method: 'POST' },
            );
            if (!response?.success || (!response?.data?.pendingReview && !response?.data?.activated)) {
              // A returned HTTP 200 is not proof of review submission.
              // Keep the draft and show an actionable status instead.
              Alert.alert(
                'Auction saved, not yet submitted',
                'CarMazium could not confirm that this auction entered the review queue. Check My Auctions before trying again.',
                [{ text: 'View Auctions', onPress: () => navigation?.navigate('SellerAuctions') }],
              );
              return;
            }
          } catch (pubErr: any) {
            // The server-side draft remains available. Keep the local draft too
            // until publication is confirmed, including transient network errors.
            Alert.alert(
              'Auction saved, not yet submitted',
              `${pubErr?.message || 'The auction could not be submitted for review.'} Open it from My Auctions to submit it.`,
              [{ text: 'View Auctions', onPress: () => navigation?.navigate('SellerAuctions') }],
            );
            return;
          }
          haptics.success();
          clearCompletedDraft();
          Alert.alert(
            damageSaved ? 'Auction Scheduled!' : 'Auction scheduled — damage details not saved',
            // Auctions require admin review before going live in every case
            // (FEATURE_AUDIT.md section 10) — this used to promise "your auction
            // is now live", which is not what happens.
            damageSaved
              ? 'Your auction goes live once our team has reviewed it. We’ll notify you when it does.'
              : DAMAGE_SAVE_FAILED_MSG,
            // Was 'SellerListings' — an auction the seller just scheduled isn't
            // in the retail listings screen, so this dropped them somewhere
            // their new auction wasn't. Web branches by listing type here
            // (ListingWizard.tsx:871/936); mobile didn't.
            [{ text: 'View Auctions', onPress: () => navigation?.navigate('SellerAuctions') }],
          );
        } else if (newListingId) {
          // Classified listing — publish first, pay only if the server asks for it.
          //
          // This used to run pay-then-publish: the seller was charged, publish
          // then 400'd on the backend's 10-photo guard, and the failure `catch`
          // had no `return` — so execution fell through to clearDraft() and a
          // second alert reading "Published! / Your listing is now live."
          // Charged, misinformed, draft gone (SELL-005 / SELL-006).
          //
          // The ordering below mirrors SellerListingsScreen.tsx's publish action,
          // which already got this right: POST /publish reports back
          // { activated, requiresPayment, pendingReview }, so the fee is only
          // ever taken once the server has confirmed the listing is otherwise
          // publishable.
          const publish = () => apiClient<{ success: boolean; data: PublishResult }>(
            `/listings/${newListingId}/publish`,
            { method: 'POST' },
          );

          let first: { success: boolean; data: PublishResult };
          try {
            first = await publish();
          } catch (pubErr: any) {
            // No charge has happened at this point — say so plainly, and leave
            // the draft alone so the seller can fix and retry.
            Alert.alert(
              'Could not publish',
              `${pubErr?.message || 'The listing could not be submitted for review.'} You have not been charged. Your listing is saved as a draft in My Listings.`,
              [{ text: 'View Listings', onPress: () => navigation?.navigate('SellerListings') }],
            );
            return;
          }

          if (first?.data?.paymentConfirmationPending) {
            Alert.alert(
              'Payment confirmation pending',
              'CarMazium cannot yet verify an earlier listing payment. Your draft is saved. Please do not pay again until it has been checked.',
              [{ text: 'View Listings', onPress: () => navigation?.navigate('SellerListings') }],
            );
            return;
          }

          if (first?.data?.requiresPayment) {
            let paid = false;
            try {
              paid = await triggerListingFeePayment(newListingId, badgeTier as 'BASIC' | 'STANDARD' | 'PREMIUM');
            } catch (payErr: any) {
              Alert.alert('Payment Failed', payErr.message || 'Could not process payment.');
              return;
            }

            if (!paid) {
              // User cancelled — listing exists as a draft, and is publishable
              // as soon as they pay, so point them at where that happens.
              Alert.alert('Payment cancelled', 'Your listing was saved as a draft. Publish it from My Listings to complete payment.');
              return;
            }

            let second: { success: boolean; data: PublishResult };
            try {
              second = await publish();
            } catch (secondErr: any) {
              // Charged but not submitted — this is the one state the seller
              // must never be told is fine.
              Alert.alert(
                'Payment received — listing not submitted',
                `${secondErr?.message || 'The listing could not be submitted for review.'} Your payment went through; publish it again from My Listings and you will not be charged twice.`,
                [{ text: 'View Listings', onPress: () => navigation?.navigate('SellerListings') }],
              );
              return;
            }
            if (!second?.data?.pendingReview && !second?.data?.activated) {
              // Stripe's Payment Sheet returned successfully, but the server has
              // not confirmed that the vehicle entered the review queue.
              // Preserve the saved draft and never suggest paying a second time.
              Alert.alert(
                'Payment confirmation pending',
                'Your payment screen completed, but the listing has not yet been confirmed for review. Open My Listings to check its status. Do not pay again.',
                [{ text: 'View Listings', onPress: () => navigation?.navigate('SellerListings') }],
              );
              return;
            }
          } else if (!first?.data?.pendingReview && !first?.data?.activated) {
            Alert.alert(
              'Listing not submitted',
              'The server could not confirm submission. Your draft is saved; open My Listings to try again.',
              [{ text: 'View Listings', onPress: () => navigation?.navigate('SellerListings') }],
            );
            return;
          }

          // Success. Note publishListing never returns activated:true for a
          // DRAFT — every success path sets PENDING_REVIEW
          // (`listings.service.ts:987-991,1030-1036`). The old copy promised
          // "Your listing is now live", which was false even when nothing
          // failed. The auction branch above was already corrected for exactly
          // this; the classified branch had been left behind.
          haptics.success();
          clearCompletedDraft();
          Alert.alert(
            damageSaved ? 'Submitted for review' : 'Submitted — damage details not saved',
            damageSaved
              ? 'Your listing goes live once our team has reviewed it. We’ll notify you when it does.'
              : DAMAGE_SAVE_FAILED_MSG,
            [{ text: 'View Listings', onPress: () => navigation?.navigate('SellerListings') }],
          );
        }
      }
    } catch (err: any) {
      Alert.alert('Failed', err.message || 'Could not publish listing.');
    } finally {
      publishingInFlightRef.current = false;
      if (sellerIsCurrent()) setIsPublishing(false);
    }
  }

  // ─── Navigation ───────────────────────────────────────────────────────────────

  function handleNext() {
    if (uploadingPhoto) return;
    try { requireDamageReady(); } catch (error) {
      Alert.alert('Review damage information', error instanceof Error ? error.message : 'The condition report is not ready.');
      return;
    }
    // Touch pricing fields on step 3 so errors become visible before validateStep runs
    if (step === 3) {
      setTouched(prev => ({ ...prev, priceAsking: true, priceMin: priceMin.trim() ? true : prev.priceMin }));
    }
    if (!validateStep(step)) return;
    setValidationIssue(null);
    validationSectionYRef.current = {};
    const nextStep = Math.min(step + 1, totalSteps) as Step;
    // Persist the complete, owner-bound snapshot before changing steps.
    persistSellerDraft(nextStep);
    if (step < totalSteps) setStep(nextStep);
  }

  function handleBack() {
    if (uploadingPhoto || hpiUnlockingRef.current || publishingInFlightRef.current) return;
    if(damageEditorPending){Alert.alert("Finish damage report","Save or cancel the current report before leaving.");return;}
    setValidationIssue(null);
    validationSectionYRef.current = {};
    if (step > 1) setStep((step - 1) as Step);
    else navigation?.goBack();
  }

  function handleStartFresh() {
    if (editMode || !workspaceScope.isCurrent() || hpiUnlockingRef.current || publishingInFlightRef.current) return;
    Alert.alert(
      'Start a fresh listing?',
      'This clears the unsaved vehicle details, photos, pricing and auction settings from this form. Existing server-side drafts are not deleted.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Start Fresh',
          style: 'destructive',
          onPress: () => {
            if (!workspaceScope.isCurrent()) return;
            clearDraft();
            haptics.light();
            navigation?.replace('SellCarFlow');
          },
        },
      ],
    );
  }

  // Save-and-exit — useSellWizardStore already persists draft state (see the
  // resume-draft prompt above); this just surfaces an explicit exit point on
  // any step beyond the first instead of only auto-saving on Next (SE8).
  function handleSaveDraftExit() {
    if (uploadingPhoto || !workspaceScope.isCurrent() || hpiUnlockingRef.current || publishingInFlightRef.current) return;
    if(damageEditorPending){Alert.alert("Finish damage report","Save or cancel the current report before leaving.");return;}
    if (editMode) { navigation?.goBack(); return; }
    if (!damageReady) {
      Alert.alert('Draft still loading', damageSetupError || 'Wait for the saved draft before replacing its local copy.');
      return;
    }
    persistSellerDraft();
    haptics.light();
    navigation?.goBack();
  }

  // Android hardware back previously dropped the whole flow instead of stepping
  // back like the header chevron does (mobile-ui-ux-audit.md §C8/SE1).
  useFocusEffect(useCallback(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { handleBack(); return true; });
    return () => sub.remove();
  }, [step, uploadingPhoto, damageEditorPending]));

  // ─── Stepper ─────────────────────────────────────────────────────────────────

  const STEP_LABELS = isAuction
    ? ['DETAILS', 'MEDIA', 'PRICING', 'AUCTION', 'REVIEW']
    : ['DETAILS', 'MEDIA', 'PRICING', 'REVIEW'];

  // The method is chosen at the start of the journey; changing it in Pricing
  // uses the same handler, so listing type and eligible badge tier never drift.
  function chooseListingMethod(method: 'CLASSIFIED' | 'AUCTION') {
    if (listingType === method) return;
    if (editListingId || hpiDraftListingId || damageBoundListingIdRef.current) {
      Alert.alert('This vehicle has a saved draft', 'Use My Cars to change the selling method for this saved vehicle. Its condition report will stay with it.');
      return;
    }
    if (damageEditorPending || uploadingPhoto || publishingInFlightRef.current || hpiUnlockingRef.current) return;
    setListingType(method);
    setBadgeTier(method === 'AUCTION' ? 'FREE' : 'BASIC');
  }

  function renderWizardChrome() {
    return <>
          {renderStepper()}

          {!editMode && (
            <View style={s.freshActionRow}>
              <TouchableOpacity
                onPress={handleStartFresh}
                activeOpacity={0.75}
                style={s.freshActionBtn}
                accessibilityRole="button"
                accessibilityLabel="Start a fresh vehicle listing"
              >
                <Ionicons name="refresh-outline" size={13} color={Colors.accent} />
                <Text style={s.freshActionText}>START FRESH</Text>
              </TouchableOpacity>
            </View>
          )}
    </>;
  }

  function renderStepper() {
    const icons = ['car-outline', 'camera-outline', 'cash-outline', ...(isAuction ? ['hammer-outline'] : []), 'checkmark-circle-outline'];
    return (
      <View style={s.stepperContainer} accessibilityRole="progressbar" accessibilityValue={{ min: 1, max: totalSteps, now: step }}>
        <View style={s.stepperSummary}>
          <Text style={s.stepperCurrent}>Guided listing · Step {step} of {totalSteps} · {STEP_LABELS[step - 1]}</Text>
        </View>
        <View style={s.wizardStepRow}>
          {STEP_LABELS.map((label, index) => {
            const active = index < step;
            return (
              <View key={label} style={s.wizardStep}>
                <View style={[s.wizardStepCircle, active && s.wizardStepCircleActive, Platform.OS === 'ios' && { width: 34, height: 34, borderRadius: 17 }]}>
                  <Ionicons name={icons[index] as any} size={19} color={active ? Colors.onAccent : Colors.textMuted} />
                </View>
                <Text style={[s.wizardStepText, active && s.wizardStepTextActive, Platform.OS === 'ios' && { fontSize: 10, textAlign: 'center' }]} numberOfLines={Platform.OS === 'ios' ? 2 : 1} maxFontSizeMultiplier={Platform.OS === 'ios' ? 1.2 : undefined}>{label}</Text>
              </View>
            );
          })}
        </View>
      </View>
    );
  }

  // Native screens are already full-screen by default. Explain *what* to
  // complete and *why* within the active scroll view, matching the web guide.
  const stepGuidance = step === 1 ? {
    what: 'Enter the registration, check DVLA/MOT data, then complete the condition, ownership and legal declarations.',
    why: 'Accurate details help buyers search and understand the car. Required fields are marked and highlighted if missed.',
  } : step === 2 ? {
    what: `Add at least ${MIN_PHOTOS} clear photos, including exterior, interior and any damage.`,
    why: 'Photos and disclosed faults help buyers judge the car before making offers or bids. a vehicle history check is optional.',
  } : step === 3 ? {
    what: isAuction ? 'Check the Auction valuation and confirm the market value.' : 'Choose the public Retail asking price and optional minimum.',
    why: isAuction
      ? 'This value sets the 70% opening-bid reference; you still control the reserve.'
      : 'Buyers see the asking price, not the optional minimum offer floor.',
  } : step === 4 && isAuction ? {
    what: 'Choose when bidding starts, set a hidden reserve and a minimum bid increment.',
    why: 'The reserve protects your minimum accepted price and the increment controls bidding steps.',
  } : {
    what: 'Review each section and correct any details before publishing.',
    why: 'Accurate information reduces errors before listing review and any required Retail payment.',
  };

  const nativeFieldReasons: Record<string, string> = {
    vrm: 'Registration helps retrieve vehicle information from DVLA/MOT.',
    make: 'Make identifies the vehicle manufacturer.',
    model: 'Model helps buyers search for the right vehicle.',
    year: 'Year tells buyers the age of the vehicle.',
    mileage: 'Mileage affects valuation and buyer confidence.',
    title: 'The title identifies the vehicle in listings.',
    location: 'Location helps buyers plan collection or delivery.',
    fuelType: 'Fuel type is important for searching and comparing vehicles.',
    description: 'Describe the car and relevant faults honestly.',
    transmission: 'Buyers often search specifically for manual or automatic vehicles.',
    bodyType: 'Body type allows buyers to filter by vehicle shape.',
    condition: 'Condition gives buyers realistic expectations.',
    owners: 'Keeper history is useful background for buyers.',
    departedRelationship: 'Estate sales require an explanation of your relationship to the owner.',
    writeOffCat: 'Insurance write-off status should be declared accurately.',
    stolenRecovered: 'History of theft or recovery may affect a buying decision.',
    outstandingFinance: 'Existing finance may affect completion of a sale.',
    isLegalKeeper: 'CarMazium needs to understand your authority to sell.',
    notOwnerRelationship: 'Explain your relationship to the registered keeper.',
    declAcknowledged: 'You must confirm the declarations are accurate.',
    priceAsking: 'This price is used as the Retail asking price or the Auction valuation guide.',
    auctionStartDate: 'A scheduled Auction needs a valid future start date.',
    reservePrice: 'The hidden reserve is your minimum acceptable price.',
    startingBid: 'The starting bid is automatically calculated from the Auction value.',
    minIncrement: 'Each subsequent bid must rise by at least this amount.',
    buyItNowPrice: 'Buy It Now is optional; leave it empty if not wanted.',
    photos: 'Photos allow buyers to assess the condition before bidding or offering.',
  };

  function renderStepGuidance() {
    return (
      <View style={{ padding: 14, borderRadius: 12, backgroundColor: Colors.infoBlueAlpha08, borderWidth: 1, borderColor: Colors.infoBlueAlpha20, marginBottom: 14, gap: 7 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <Ionicons name="information-circle-outline" size={18} color={Colors.infoBlueLight} />
          <Text style={{ color: Colors.white, fontFamily: FontFamily.bold, fontSize: FontSize.sm }}>
            Your guide · {STEP_LABELS[step - 1]}
          </Text>
        </View>
        <Text style={{ color: Colors.white, fontFamily: FontFamily.regular, fontSize: FontSize.xs, lineHeight: 19 }}>
          What to do: {stepGuidance.what}
        </Text>
        <Text style={{ color: Colors.textSecondary, fontFamily: FontFamily.regular, fontSize: FontSize.xs, lineHeight: 19 }}>
          Why we ask: {stepGuidance.why}
        </Text>
      </View>
    );
  }

  // ─── Step 1 — Vehicle Details ─────────────────────────────────────────────────

  function renderStep1() {
    return (
      <ScrollView ref={stepScrollRef} scrollEnabled={!scrollLocked} showsVerticalScrollIndicator={false} contentContainerStyle={[s.scroll, { paddingBottom: 120 }]}>
        {renderWizardChrome()}
        {renderStepGuidance()}

        {!editMode && (
          <SectionBox title="How would you like to sell?" accent={Colors.accent}>
            <Text style={s.fieldHint}>Choose once now. You can change your choice later in Pricing.</Text>
            <View style={s.methodChoices}>
              <TouchableOpacity
                style={[s.methodChoice, listingType === 'AUCTION' && s.methodChoiceSelected]}
                onPress={() => chooseListingMethod('AUCTION')}
                accessibilityRole="radio"
                accessibilityState={{ checked: listingType === 'AUCTION' }}
                activeOpacity={0.8}
              >
                <Ionicons name="hammer-outline" size={23} color={listingType === 'AUCTION' ? Colors.accent : Colors.textSecondary} />
                <View style={{ flex: 1 }}>
                  <Text style={s.methodTitle}>Auction · FREE</Text>
                  <Text style={s.methodDescription}>Verified traders bid. Eligible sellers can receive £100 after a successful sale and approved handover.</Text>
                </View>
                <Ionicons name={listingType === 'AUCTION' ? 'radio-button-on' : 'radio-button-off'} size={23} color={listingType === 'AUCTION' ? Colors.accent : Colors.textSecondary} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.methodChoice, listingType === 'CLASSIFIED' && s.methodChoiceSelected]}
                onPress={() => chooseListingMethod('CLASSIFIED')}
                accessibilityRole="radio"
                accessibilityState={{ checked: listingType === 'CLASSIFIED' }}
                activeOpacity={0.8}
              >
                <Ionicons name="pricetag-outline" size={23} color={listingType === 'CLASSIFIED' ? Colors.accent : Colors.textSecondary} />
                <View style={{ flex: 1 }}>
                  <Text style={s.methodTitle}>Retail · £1</Text>
                  <Text style={s.methodDescription}>Advertise at your asking price with a one-time basic listing fee until sold.</Text>
                </View>
                <Ionicons name={listingType === 'CLASSIFIED' ? 'radio-button-on' : 'radio-button-off'} size={23} color={listingType === 'CLASSIFIED' ? Colors.accent : Colors.textSecondary} />
              </TouchableOpacity>
            </View>
          </SectionBox>
        )}

        {/* Vehicle Type */}
        <SectionBox title="Vehicle Type">
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(['CAR', 'LEISURE', 'HGV', 'MOTORCYCLE'] as const).map(t => (
              <TouchableOpacity
                key={t}
                style={[s.pill, { width: '48%', justifyContent: 'center' }, (t === 'LEISURE' ? isLeisure : vehicleType === t && !isLeisure) && s.pillActive]}
                onPress={() => {
                  if (t === 'LEISURE') { selectCaravanBodyType(); return; }
                  vehicleTypeRef.current = t;
                  if (!chooseVehicleShape(t, isLeisure ? '' : normalizeNativeBodyType(bodyType, t))) return;
                }}
                activeOpacity={0.7}
              >
                <Text style={[s.pillText, (t === 'LEISURE' ? isLeisure : vehicleType === t && !isLeisure) && s.pillTextActive]}>
                  {t === 'HGV' ? 'HGV / Commercial' : t === 'MOTORCYCLE' ? 'Motorcycle' : t === 'LEISURE' ? 'Caravan / Campervan / Motorhome' : 'Car'}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </SectionBox>

        {isLeisure && <SectionBox title="Caravan / Campervan / Motorhome">
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['CARAVAN', 'CAMPERVAN', 'MOTORHOME'] as const).map(body => <TouchableOpacity key={body}
              accessibilityRole="radio" accessibilityState={{ checked: bodyType === body }}
              style={[s.pill, { flex: 1 }, bodyType === body && s.pillActive]}
              onPress={() => body === 'CARAVAN' ? selectCaravanBodyType() : chooseVehicleShape('CAR', body)}>
              <Text style={[s.pillText, bodyType === body && s.pillTextActive]}>{body === 'CARAVAN' ? 'Caravan (towable)' : body === 'MOTORHOME' ? 'Motorhome (motorised)' : 'Campervan (van conversion)'}</Text>
            </TouchableOpacity>)}
          </View>
        </SectionBox>}
        {isCaravan && <SectionBox title="Caravan details (manual entry)">
          <Text style={s.fieldHint}>Enter what you know and set your own price. Add dimensions, berths, equipment and damage in the description and photos. No registration, VIN or mileage is required.</Text>
          <FieldInput label="VIN / CRiS (optional)" value={vin} onChange={handleVinChange} placeholder="17 characters, if known" />
        </SectionBox>}

        {/* Registration */}
        {!isCaravan && <SectionBox title="Registration (VRM) *" accent={Colors.accent} onLayout={rememberValidationSection("registration")}>
          <Text style={s.fieldHint}>Enter the UK registration plate and tap Analyse to auto-fill vehicle details.</Text>
          <View style={s.vrmRow}>
            <TextInput
              style={s.vrmInput}
              value={vrm}
              onChangeText={handlePlateChange}
              placeholder="e.g. AB12 CDE"
              // Was Colors.darkYellow — rgba(245,158,11,0.28), i.e. amber at 28%
              // alpha composited over the plate's own amber background, which
              // made the placeholder all but invisible on device. The typed
              // value is Colors.black, so the placeholder should be a muted
              // version of that, not of the background.
              placeholderTextColor={Colors.blackAlpha45}
              autoCapitalize="characters"
              autoCorrect={false}
            />
            <TouchableOpacity
              style={[s.vrmBtn, dvlaLoading && { opacity: 0.6 }]}
              onPress={() => handleDvlaLookup()}
              disabled={dvlaLoading}
              activeOpacity={0.8}
            >
              {dvlaLoading
                ? <ActivityIndicator size="small" color={Colors.black} />
                : <Text style={s.vrmBtnText}>ANALYSE DATA</Text>
              }
            </TouchableOpacity>
          </View>
          {dvlaFetched && (
            <View style={s.dvlaSuccess}>
              <Ionicons name="checkmark-circle" size={14} color={Colors.accentGreen} />
              <Text style={s.dvlaSuccessText}>DVLA data loaded — these fields are auto-filled but editable.</Text>
            </View>
          )}
        </SectionBox>}

        {!isCaravan && <TouchableOpacity
          style={s.optionalSectionToggle}
          onPress={() => setShowDvlaDetails(v => !v)}
          accessibilityRole="button"
          accessibilityState={{ expanded: showDvlaDetails }}
          activeOpacity={0.8}
        >
          <View style={{ flex: 1 }}>
            <Text style={s.optionalSectionTitle}>MOT, tax and DVLA details</Text>
            <Text style={s.optionalSectionHint}>{motStatus ? `MOT: ${motStatus} · ` : ''}{dvlaFetched ? 'Vehicle data loaded' : 'Review or enter extra registration details'}</Text>
          </View>
          <Ionicons name={showDvlaDetails ? 'chevron-up' : 'chevron-down'} size={21} color={Colors.textSecondary} />
        </TouchableOpacity>}
        {!isCaravan && showDvlaDetails && (
          <>
        {/* Registration & Compliance — DVLA auto-filled but editable, matching
            web (ListingWizard.tsx) — these used to render as read-only text
            even though the banner above claimed they were editable. Last V5C
            Issued and First Registered stay read-only: dateOfLastV5CIssued
            isn't in the backend's CreateListingDto at all (dead on web too),
            and monthOfFirstRegistration has no manual-entry field on web
            either — both are DVLA-lookup-only. */}
        <SectionBox title="Registration & Compliance" accent={Colors.infoBlue}>
          <Text style={s.fieldHint}>These fields are auto-filled from the DVLA and MOT databases, but can be manually adjusted.</Text>
          <View style={s.dvlaGrid}>
            <DVLAField label="LAST V5C ISSUED" value={lastV5C} />
            <DVLAField label="FIRST REGISTERED" value={firstRegistered} />
          </View>
          <FieldInput label="MOT STATUS" value={motStatus} onChange={setMotStatus} placeholder="e.g. Valid" />
          <FieldInput label="MOT EXPIRY DATE" value={motExpiry} onChange={setMotExpiry} placeholder="YYYY-MM-DD" />
          <FieldInput label="TAX STATUS" value={taxStatus} onChange={setTaxStatus} placeholder="e.g. Taxed" />
          <FieldInput label="TAX DUE DATE" value={taxDue} onChange={setTaxDue} placeholder="YYYY-MM-DD" />
          <FieldInput label="TYPE APPROVAL" value={typeApproval} onChange={setTypeApproval} placeholder="e.g. M1" />
          <FieldInput label="WHEELPLAN" value={wheelplan} onChange={setWheelplan} placeholder="e.g. 2 AXLE RIGID BODY" />
          <FieldInput label="VIN" value={vin} onChange={handleVinChange} placeholder="17-character VIN" hint="Optional — from VIN database" />
          {motHistory.length > 0 && (
            <View style={s.motHistoryBox}>
              <Text style={s.motHistoryTitle}>MOT HISTORY</Text>
              {motHistory.slice(0, 5).map((test, i) => (
                <View key={i} style={s.motHistoryRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.motHistoryDate}>
                      {new Date(test.completedDate).toLocaleDateString('en-GB')}
                    </Text>
                    {test.odometerValue ? (
                      <Text style={s.motHistoryMeta}>
                        {Number(test.odometerValue).toLocaleString()} {test.odometerUnit}
                      </Text>
                    ) : null}
                  </View>
                  <View style={[s.motHistoryBadge, test.testResult === 'PASSED' ? s.motHistoryBadgePass : s.motHistoryBadgeFail]}>
                    <Text style={s.motHistoryBadgeText}>{test.testResult}</Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </SectionBox>

          </>
        )}

        {/* Make / Model / Year */}
        <SectionBox title="Make / Model / Year" onLayout={rememberValidationSection("identity")}>
          <View style={{ gap: 12 }}>
            <View>
              {isCaravan ? <FieldInput label="CARAVAN MAKE (OPTIONAL)" value={make} onChange={setMake} placeholder="e.g. Swift, Bailey, Elddis" /> : <PickerField
                label="MAKE *"
                value={make}
                options={CAR_MAKES}
                onChange={v => {
                  setMake(v);
                  if (touched.make) setTouched(prev => ({ ...prev, make: true }));
                  // Model list depends on Make — a model picked under the
                  // previous make may not even exist for the new one.
                  if (model) setModel('');
                }}
                placeholder="e.g. BMW"
                required
                error={fieldError('make') ?? undefined}
              />}
            </View>
            <View>
              {isCaravan ? <FieldInput label="CARAVAN MODEL (OPTIONAL)" value={model} onChange={setModel} placeholder="e.g. Sprite, Pegasus" /> : <PickerField
                label="MODEL *"
                value={model}
                options={getModelsForMake(make)}
                onChange={v => { setModel(v); if (touched.model) setTouched(prev => ({ ...prev, model: true })); }}
                placeholder="e.g. M4"
                required
                hint={!make.trim() ? 'Pick a Make first for a model list' : undefined}
                error={fieldError('model') ?? undefined}
              />}
            </View>
            <View>
              <FieldInput
                label={isCaravan ? 'YEAR (OPTIONAL)' : 'YEAR *'}
                value={year}
                onChange={v => { setYear(v); if (touched.year) setTouched(prev => ({ ...prev, year: true })); }}
                placeholder="2021"
                keyboardType="number-pad"
                required={!isCaravan}
                error={fieldError('year') ?? undefined}
              />
            </View>
          </View>
        </SectionBox>

        {/* Model Details */}
        <SectionBox title="Model Details" onLayout={rememberValidationSection("model-details")}>
          <FieldInput label="VARIANT / TRIM" value={variant} onChange={setVariant} placeholder="e.g. S-Line, M Sport, Ghia" />
          <PillRow label="DRIVE TYPE" options={DRIVE_TYPES} value={driveType as any} onSelect={setDriveType} />
          <View onLayout={rememberNestedField('model-details', 'serviceHistory')}>
            <PillRow label="SERVICE HISTORY" options={SERVICE_HISTORY_OPTS} value={serviceHistory as any} onSelect={setServiceHistory}
              required={!isCaravan} error={fieldError('serviceHistory') ?? undefined} />
          </View>
          <View onLayout={rememberNestedField('model-details', 'mechanicalIssues')}>
            <FaultDeclarationField kind="mechanical" value={mechanicalIssues} onChange={setMechanicalIssues}
              error={fieldError('mechanicalIssues') ?? undefined} />
          </View>
          <View onLayout={rememberNestedField('model-details', 'electricalIssues')}>
            <FaultDeclarationField kind="electrical" value={electricalIssues} onChange={setElectricalIssues}
              error={fieldError('electricalIssues') ?? undefined} />
          </View>
          <View onLayout={rememberNestedField('model-details', 'numberOfKeys')}>
            <SL label={isCaravan ? 'NUMBER OF KEYS (OPTIONAL)' : 'NUMBER OF KEYS'} required={!isCaravan} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {['0', '1', '2', '3'].map(k => (
                <TouchableOpacity
                  key={k}
                  style={[s.pill, (numberOfKeys === k || (k === '3' && numberOfKeys === '3+ Keys')) && s.pillActive]}
                  onPress={() => setNumberOfKeys(k)}
                  activeOpacity={0.7}
                >
                  <Text style={[s.pillText, (numberOfKeys === k || (k === '3' && numberOfKeys === '3+ Keys')) && s.pillTextActive]}>{k === '3' ? '3+' : k}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {fieldError('numberOfKeys') ? <Text style={s.inlineError}>{fieldError('numberOfKeys')}</Text> : null}
          </View>
        </SectionBox>

        {/* Body Type — no hidden mandatory choice for motorcycles. */}
        {vehicleType !== 'MOTORCYCLE' && <SectionBox title="Body Type *" onLayout={rememberValidationSection("body")}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(vehicleType === 'HGV' ? HGV_BODY_TYPES : BODY_TYPES).filter(bt => isLeisure ? ['CARAVAN', 'CAMPERVAN', 'MOTORHOME'].includes(bt.v) : !['CARAVAN', 'CAMPERVAN', 'MOTORHOME'].includes(bt.v)).map(bt => (
              <TouchableOpacity
                key={bt.v}
                style={[s.pill, s.bodyTypePill, bodyType === bt.v && s.pillActive]}
                onPress={() => bt.v === 'CARAVAN' ? selectCaravanBodyType() : chooseVehicleShape(vehicleType, bt.v)}
                activeOpacity={0.7}
              >
                <MaterialCommunityIcons name={bt.icon as any} size={18} color={bodyType === bt.v ? Colors.onAccent : Colors.textSecondary} />
                <Text style={[s.pillText, bodyType === bt.v && s.pillTextActive]}>{bt.l}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {fieldError('bodyType') ? <Text style={s.inlineError}>{fieldError('bodyType')}</Text> : null}
        </SectionBox>}

        {/* Location */}
        <SectionBox title="Location *" onLayout={rememberValidationSection("location")}>
          <FieldInput
            label="LOCATION *"
            value={location}
            onChange={v => { setLocation(v); if (touched.location) setTouched(prev => ({ ...prev, location: true })); }}
            placeholder="e.g. London"
            required
            error={fieldError('location') ?? undefined}
          />
          <TouchableOpacity style={s.locateMeBtn} onPress={handleLocateMe} activeOpacity={0.7} disabled={locatingMe}>
            {locatingMe
              ? <ActivityIndicator size="small" color={Colors.accent} />
              : <Ionicons name="locate" size={15} color={Colors.accent} />
            }
            <Text style={s.locateMeBtnText}>{locatingMe ? 'Locating…' : 'Use my location'}</Text>
          </TouchableOpacity>
        </SectionBox>

        {/* Technical Specs: caravans are unpowered, with no odometer or gearbox. */}
        {isCaravan ? (
        <SectionBox title="Caravan appearance">
          <FieldInput label="COLOUR (OPTIONAL)" value={colour} onChange={setColour} placeholder="e.g. White" />
        </SectionBox>
        ) : <SectionBox title="Technical Specs" onLayout={rememberValidationSection("technical")}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <SL label="MILEAGE" required />
              <TextInput
                style={[s.input, { borderColor: fieldBorderColor('mileage') }]}
                value={mileage}
                onChangeText={v => { setMileage(v); if (touched.mileage) setTouched(prev => ({ ...prev, mileage: true })); }}
                onBlur={fieldTouched('mileage')}
                placeholder="e.g. 45000"
                placeholderTextColor={Colors.inputPlaceholder}
                keyboardType="number-pad"
                autoCorrect={false}
              />
              {fieldError('mileage') ? <Text style={s.inlineError}>{fieldError('mileage')}</Text> : null}
            </View>
            <View style={{ flex: 1 }}>
              <FieldInput label="COLOUR" value={colour} onChange={setColour} placeholder="e.g. Silver" />
            </View>
          </View>
          <PillRow label="FUEL TYPE" options={FUEL_TYPES} value={fuelType as any} onSelect={setFuelType} />
          <PillRow label="TRANSMISSION *" options={TRANSMISSIONS} value={transmission as any} onSelect={setTransmission} />
          {fieldError('transmission') ? <Text style={s.inlineError}>{fieldError('transmission')}</Text> : null}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <FieldInput label="ENGINE SIZE (CC)" value={engineSize} onChange={setEngineSize} placeholder="e.g. 1998" keyboardType="number-pad" />
            </View>
            <View style={{ flex: 1 }}>
              <FieldInput label="BHP" value={bhp} onChange={setBhp} placeholder="e.g. 503" keyboardType="number-pad" />
            </View>
          </View>
          {vehicleType !== 'MOTORCYCLE' && <View style={{ flexDirection: 'row', gap: 10 }} onLayout={event => {
            rememberNestedField('technical', 'doors')(event);
            rememberNestedField('technical', 'seats')(event);
          }}>
            <View style={{ flex: 1 }}>
              <FieldInput label="DOORS" required value={doors} onChange={v => { setDoors(v); fieldTouched('doors')(); }} error={fieldError('doors') ?? undefined} placeholder="e.g. 4" keyboardType="number-pad" />
            </View>
            <View style={{ flex: 1 }}>
              <FieldInput label="SEATS" required value={seats} onChange={v => { setSeats(v); fieldTouched('seats')(); }} error={fieldError('seats') ?? undefined} placeholder="e.g. 5" keyboardType="number-pad" />
            </View>
          </View>}
        </SectionBox>}

        {/* Listing Title & Description */}
        <SectionBox title="Listing Title & Description" onLayout={rememberValidationSection("description")}>
          <View style={{ marginBottom: 16 }}>
            <View style={s.titleLabelRow}>
              <SL label="LISTING TITLE" required />
              <TouchableOpacity
                style={s.autoTitleBtn}
                onPress={() => setTitle([year, make, model, variant].filter(Boolean).join(' ').slice(0, 120))}
                disabled={!make.trim() || !model.trim()}
                accessibilityState={{ disabled: !make.trim() || !model.trim() }}
                accessibilityRole="button"
                accessibilityLabel="Fill listing title from vehicle details"
                activeOpacity={0.8}
              >
                <Ionicons name="sparkles-outline" size={14} color={Colors.accent} />
                <Text style={s.autoTitleText}>Auto-fill title</Text>
              </TouchableOpacity>
            </View>
            <TextInput
              style={[s.input, { borderColor: fieldBorderColor('title') }]}
              value={title}
              onChangeText={v => { setTitle(v); if (touched.title) setTouched(prev => ({ ...prev, title: true })); }}
              onBlur={fieldTouched('title')}
              placeholder="e.g. BMW M4 Competition 2021"
              placeholderTextColor={Colors.inputPlaceholder}
              autoCorrect={false}
            />
            {fieldError('title') ? <Text style={s.inlineError}>{fieldError('title')}</Text> : null}
          </View>
          <View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <SL label="DESCRIPTION" />
              <TouchableOpacity
                style={[s.aiBtn, aiGenerating && { opacity: 0.6 }]}
                onPress={handleGenerateDescription}
                disabled={aiGenerating}
                activeOpacity={0.8}
              >
                {aiGenerating
                  ? <ActivityIndicator size="small" color={Colors.onAccent} />
                  : <>
                      <Ionicons name="sparkles" size={12} color={Colors.onAccent} />
                      <Text style={s.aiBtnText}>AUTO GENERATE WITH AI</Text>
                    </>
                }
              </TouchableOpacity>
            </View>
            <TextInput
              style={[s.input, { height: 120, textAlignVertical: 'top', paddingTop: 12 }]}
              value={description}
              onChangeText={setDescription}
              placeholder="Describe your vehicle for potential buyers..."
              placeholderTextColor={Colors.inputPlaceholder}
              multiline
            />
            <Text style={s.fieldHint}>Dealers: MaziuM also adds your saved business introduction, general location and any warranty terms. To add missing details, open Settings → Business profile. Save your listing draft before leaving this form. Please review all generated descriptions before publishing.</Text>
          </View>
        </SectionBox>

        <TouchableOpacity
          style={s.optionalSectionToggle}
          onPress={() => setShowExtraSpecs(v => !v)}
          accessibilityRole="button"
          accessibilityState={{ expanded: showExtraSpecs }}
          activeOpacity={0.8}
        >
          <View style={{ flex: 1 }}>
            <Text style={s.optionalSectionTitle}>Extra vehicle specifications</Text>
            <Text style={s.optionalSectionHint}>Performance, ULEZ, emissions and optional features</Text>
          </View>
          <Ionicons name={showExtraSpecs ? 'chevron-up' : 'chevron-down'} size={21} color={Colors.textSecondary} />
        </TouchableOpacity>
        {showExtraSpecs && (
          <>
        {/* Performance & Economy */}
        <SectionBox title="Performance & Economy">
          <Text style={s.fieldHint}>Optional — fill in from manufacturer specs.</Text>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <FieldInput label="0-60 MPH (SEC)" value={zeroTo60} onChange={setZeroTo60} placeholder="e.g. 4.5" keyboardType="decimal-pad" />
            </View>
            <View style={{ flex: 1 }}>
              <FieldInput label="TOP SPEED MPH" value={topSpeed} onChange={setTopSpeed} placeholder="e.g. 155" keyboardType="number-pad" />
            </View>
            <View style={{ flex: 1 }}>
              <FieldInput label="TORQUE (NM)" value={torque} onChange={setTorque} placeholder="e.g. 405" keyboardType="number-pad" />
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <FieldInput label="COMBINED MPG" value={combinedMpg} onChange={setCombinedMpg} placeholder="e.g. 34.4" keyboardType="decimal-pad" />
            </View>
            <View style={{ flex: 1 }}>
              <FieldInput label="EXTRA URBAN MPG" value={extraUrbanMpg} onChange={setExtraUrbanMpg} placeholder="e.g. 42.8" keyboardType="decimal-pad" />
            </View>
          </View>
        </SectionBox>

        {/* UK Compliance */}
        <SectionBox title="UK Compliance">
          <YesNoRow label="ULEZ / CAZ COMPLIANT" value={ulezCompliant} onChange={setUlezCompliant} />
          <PillRow
            label="EURO STANDARD"
            options={EURO_STANDARDS.map(e => ({ v: e, l: e.replace('_', ' ') }))}
            value={euroStandard as any}
            onSelect={setEuroStandard}
          />
          <FieldInput label="CO2 EMISSIONS (G/KM)" value={co2Emissions} onChange={setCo2Emissions} placeholder="e.g. 136" keyboardType="number-pad" />
        </SectionBox>

        {/* Features */}
        <SectionBox title="Features">
          <TextInput
            style={[s.input, { marginBottom: 12 }]}
            placeholder="Search vehicle equipment"
            placeholderTextColor={Colors.inputPlaceholder}
            value={featureSearch}
            onChangeText={setFeatureSearch}
            autoCorrect={false}
          />
          {Object.entries(VEHICLE_FEATURE_GROUPS).map(([group, options]) => {
            const visible = options.filter(f => f.toLowerCase().includes(featureSearch.trim().toLowerCase()));
            if (!visible.length) return null;
            return (
              <View key={group} style={{ marginBottom: 16 }}>
                <Text style={[s.pillText, { marginBottom: 8, color: Colors.textSecondary }]}>{group}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {visible.map(f => {
                    const on = features.includes(f);
                    return <TouchableOpacity key={f}
                      style={[s.pill, on && s.pillActive]}
                      onPress={() => setFeatures(p => on ? p.filter(x => x !== f) : [...p, f])}
                      activeOpacity={0.7}>
                      <Text style={[s.pillText, on && s.pillTextActive]}>{f}</Text>
                    </TouchableOpacity>;
                  })}
                </View>
              </View>
            );
          })}
          <TextInput
            style={[s.input, { marginTop: 12 }]}
            placeholder="Additional features (comma separated)"
            placeholderTextColor={Colors.inputPlaceholder}
            onSubmitEditing={e => {
              const extras = e.nativeEvent.text.split(',').map(x => x.trim()).filter(Boolean);
              setFeatures(p => [...new Set([...p, ...extras])]);
            }}
          />
        </SectionBox>

          </>
        )}

        {/* Ownership */}
        <SectionBox title="Ownership" onLayout={rememberValidationSection("ownership")}>
          <PillRow
            label="CONDITION"
            options={CONDITIONS}
            value={condition as any}
            onSelect={v => { setCondition(v); setTouched(prev => ({ ...prev, condition: true })); }}
            required
            error={fieldError('condition') ?? undefined}
          />
          <Text style={s.fieldHint}>General condition is declared by the seller; Exterior Grade 1–5 is calculated separately from the damage map and is searchable.</Text>
          <PillRow
            label="NUMBER OF OWNERS"
            options={OWNERS_OPTIONS}
            value={owners as any}
            onSelect={v => { setOwners(v); setTouched(prev => ({ ...prev, owners: true })); }}
            required
            error={fieldError('owners') ?? undefined}
          />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 }}>
            <Text style={s.sectionLabel}>IMPORTED VEHICLE</Text>
            <Switch
              value={isImported}
              onValueChange={setIsImported}
              trackColor={{ false: Colors.darkBlue_2a2a35, true: Colors.accent }}
              thumbColor={Colors.onAccent}
            />
          </View>

          {/* "Marked for export" question removed from the form — it's real
              DVLA-sourced data (see markedForExport state/autofill/payload
              below, all untouched), not something a seller should be asked
              to declare as an opinion. Still silently populated by DVLA
              autofill and still sent in the submit payload. */}

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 }}>
            <Text style={s.sectionLabel}>DEPARTED / ESTATE SALE</Text>
            <Switch
              value={isDepartedSale}
              onValueChange={v => {
                setIsDepartedSale(v);
                if (!v) { setDepartedRelSelect(''); setDepartedRelOther(''); }
              }}
              trackColor={{ false: Colors.darkBlue_2a2a35, true: Colors.accent }}
              thumbColor={Colors.onAccent}
            />
          </View>
          <Text style={s.fieldHint}>
            Buyers will see a Deceased Estate badge on your listing. You may be asked for probate documentation.
          </Text>
          {isDepartedSale && (
            <View style={{ marginTop: 12 }}>
              <SL label="RELATIONSHIP TO OWNER" required />
              <ScrollView horizontal
        style={Layout.hScroll} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {RELATIONSHIP_OPTIONS.map(opt => (
                  <TouchableOpacity
                    key={opt}
                    style={[s.pill, departedRelSelect === opt && s.pillActive]}
                    onPress={() => {
                      setDepartedRelSelect(opt);
                      if (opt !== 'Other') setDepartedRelOther('');
                      setTouched(prev => ({ ...prev, departedRelationship: true }));
                    }}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.pillText, departedRelSelect === opt && s.pillTextActive]}>{opt}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              {departedRelSelect === 'Other' && (
                <TextInput
                  style={[s.input, { marginTop: 10 }]}
                  value={departedRelOther}
                  onChangeText={v => { setDepartedRelOther(v); setTouched(prev => ({ ...prev, departedRelationship: true })); }}
                  placeholder="Please specify your relationship"
                  placeholderTextColor={Colors.inputPlaceholder}
                />
              )}
              {fieldError('departedRelationship') ? <Text style={s.inlineError}>{fieldError('departedRelationship')}</Text> : null}
            </View>
          )}
        </SectionBox>

        {/* Write-Off & Legal Declaration */}
        <SectionBox title="Write-Off & Legal Declaration" accent={Colors.accent} onLayout={rememberValidationSection("declarations")}>
          <Text style={s.warnText}>
            Required by law. False declarations can constitute fraud and must be reported to relevant authorities.
          </Text>
          <View onLayout={rememberNestedField('declarations', 'writeOffCat')}>
            <SL label="INSURANCE WRITE-OFF STATUS *" required />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {WRITE_OFF_CATS.map(c => (
                <TouchableOpacity
                  key={c.v}
                  style={[s.pill, writeOffCat === c.v && s.pillActive, c.v !== 'NONE' && writeOffCat === c.v && { backgroundColor: Colors.accentAlpha15, borderColor: Colors.accent }]}
                  onPress={() => { setWriteOffCat(c.v); setTouched(prev => ({ ...prev, writeOffCat: true })); }}
                  activeOpacity={0.7}
                >
                  <Text style={[s.pillText, writeOffCat === c.v && s.pillTextActive]}>{c.l}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {fieldError('writeOffCat') ? <Text style={s.inlineError}>{fieldError('writeOffCat')}</Text> : null}
          </View>
          <View onLayout={rememberNestedField('declarations', 'stolenRecovered')} style={{ marginTop: 16 }}>
            <YesNoRow
              label="HAS THIS VEHICLE EVER BEEN REPORTED STOLEN OR RECOVERED? *"
              value={stolenRecovered}
              onChange={v => { setStolenRecovered(v); setTouched(prev => ({ ...prev, stolenRecovered: true })); }}
              required
              error={fieldError('stolenRecovered') ?? undefined}
            />
            <YesNoRow
              label="IS THERE CURRENTLY OUTSTANDING FINANCE ON THE VEHICLE? *"
              value={outstandingFinance}
              onChange={v => { setOutstandingFinance(v); setTouched(prev => ({ ...prev, outstandingFinance: true })); }}
              required
              error={fieldError('outstandingFinance') ?? undefined}
            />
            <YesNoRow
              label="ARE YOU THE LEGAL REGISTERED KEEPER OF THIS VEHICLE? *"
              value={isLegalKeeper}
              onChange={v => {
                setIsLegalKeeper(v);
                setTouched(prev => ({ ...prev, isLegalKeeper: true }));
                if (v) { setNotOwnerRelSelect(''); setNotOwnerRelOther(''); }
              }}
              required
              error={fieldError('isLegalKeeper') ?? undefined}
            />
            {isLegalKeeper === false && (
              <View style={{ marginTop: 12 }}>
                <SL label="RELATIONSHIP TO THE REGISTERED KEEPER" required />
                <ScrollView horizontal
        style={Layout.hScroll} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                  {NOT_OWNER_RELATIONSHIP_OPTIONS.map(opt => (
                    <TouchableOpacity
                      key={opt}
                      style={[s.pill, notOwnerRelSelect === opt && s.pillActive]}
                      onPress={() => {
                        setNotOwnerRelSelect(opt);
                        if (opt !== 'Other') setNotOwnerRelOther('');
                        setTouched(prev => ({ ...prev, notOwnerRelationship: true }));
                      }}
                      activeOpacity={0.7}
                    >
                      <Text style={[s.pillText, notOwnerRelSelect === opt && s.pillTextActive]}>{opt}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
                {notOwnerRelSelect === 'Other' && (
                  <TextInput
                    style={[s.input, { marginTop: 8 }]}
                    value={notOwnerRelOther}
                    onChangeText={v => { setNotOwnerRelOther(v); setTouched(prev => ({ ...prev, notOwnerRelationship: true })); }}
                    placeholder="Describe your relationship"
                    placeholderTextColor={Colors.inputPlaceholder}
                    autoCorrect={false}
                  />
                )}
                {fieldError('notOwnerRelationship') ? <Text style={s.inlineError}>{fieldError('notOwnerRelationship')}</Text> : null}
              </View>
            )}
          </View>
          <TouchableOpacity
            onLayout={rememberNestedField('declarations', 'declAcknowledged')}
            style={[s.declRow, declAcknowledged && s.declRowActive]}
            onPress={() => setDeclAcknowledged(p => { setTouched(prev => ({ ...prev, declAcknowledged: true })); return !p; })}
            activeOpacity={0.8}
          >
            <View style={[s.checkbox, declAcknowledged && s.checkboxActive]}>
              {declAcknowledged && <Ionicons name="checkmark" size={12} color={Colors.white} />}
            </View>
            <Text style={s.declText}>
              {accountNoticeRoute ? 'I confirm that the vehicle-specific declarations above are true and accurate to the best of my knowledge.' : PARTNER_DISCLOSURE.text}
            </Text>
          </TouchableOpacity>
          <Text style={s.declText}>{accountNoticeRoute ? (accountNoticeState?.accepted ? "Your account BuySmart acknowledgement is saved; it is not repeated here." : "Review the BuySmart notice once in Account Terms before partner sharing.") : `Disclosure ${PARTNER_DISCLOSURE.version}.`}</Text>
          <TouchableOpacity accessibilityRole="link" onPress={() => Linking.openURL(PARTNER_DISCLOSURE.partnerPrivacyUrl)}><Text style={s.declText}>Read SimpleDMS BuySmart privacy notice</Text></TouchableOpacity>
          <TouchableOpacity accessibilityRole="link" onPress={() => navigation.navigate('Terms')}><Text style={s.declText}>Read Terms</Text></TouchableOpacity>
          <TouchableOpacity accessibilityRole="link" onPress={() => navigation.navigate('PrivacyPolicy')}><Text style={s.declText}>Read Privacy Policy</Text></TouchableOpacity>
          {fieldError('declAcknowledged') ? <Text style={s.inlineError}>{fieldError('declAcknowledged')}</Text> : null}
        </SectionBox>

      </ScrollView>
    );
  }

  // ─── Step 2 — Media ──────────────────────────────────────────────────────────

  function renderStep2() {
    const tabImages = allImages.filter(url => parseVehicleImageMetadata(url).category === photoTab.toUpperCase());
    const totalCount = allImages.length;
    const minPhotos = isCaravan ? 1 : MIN_PHOTOS;
    const belowMinimum = totalCount < minPhotos;
    const remaining = minPhotos - totalCount;

    return (
      <ScrollView ref={stepScrollRef} scrollEnabled={!scrollLocked} showsVerticalScrollIndicator={false} contentContainerStyle={[s.scroll, { paddingBottom: 120 }]}>
        {renderWizardChrome()}
        {renderStepGuidance()}

        {/* Photo Tracker */}
        <View style={s.photoTracker} onLayout={rememberValidationSection("photos")}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="camera" size={14} color={Colors.accent} />
            <Text style={s.photoTrackerLabel}>Photo Tracker</Text>
          </View>
          {/* Below the minimum the count that matters is the one blocking Next,
              not the tracker's ceiling — showing "3 / 100" while Next is
              disabled tells the seller nothing about why. */}
          <Text style={[s.photoTrackerCount, belowMinimum && s.photoTrackerCountShort]}>
            {belowMinimum ? `${totalCount} / ${minPhotos} MINIMUM` : `${totalCount} / ${MAX_PHOTOS}`}
          </Text>
        </View>
        <View style={s.photoTrackerBar}>
          {/* Progress runs to the same hard MAX_PHOTOS limit enforced by web,
              mobile and the backend. RECOMMENDED_PHOTOS remains coaching only. */}
          <View style={[s.photoTrackerFill, { width: `${Math.min((totalCount / MAX_PHOTOS) * 100, 100)}%` }]} />
        </View>
        <Text style={[s.photoTrackerHint, belowMinimum && s.photoTrackerHintBlocking]}>
          {belowMinimum
            ? `Add ${remaining} more photo${remaining === 1 ? '' : 's'} to continue — listings need ${MIN_PHOTOS} to publish.`
            : `Aim for at least ${RECOMMENDED_PHOTOS} photos. Cars with ${RECOMMENDED_PHOTOS}+ photos sell on average 40% faster.`}
        </Text>

        {/* Photo Category Tabs */}
        <View style={s.photoTabs}>
          {(['Exterior', 'Interior', 'Damage'] as const).map(tab => (
            <TouchableOpacity
              key={tab}
              style={[s.photoTab, photoTab === tab && s.photoTabActive]}
              disabled={uploadingPhoto}
              onPress={() => setPhotoTab(tab)}
              activeOpacity={0.7}
            >
              <Text style={[s.photoTabText, photoTab === tab && s.photoTabTextActive]}>{tab}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {!!coverSelectionMessage && <Text accessibilityLiveRegion="polite" style={[s.fieldHint, { marginVertical: 12 }]}>{coverSelectionMessage}</Text>}

        {/* Pro Tip */}
        {photoTab === 'Exterior' && (
          <View style={s.proTip}>
            <Ionicons name="information-circle-outline" size={14} color={Colors.infoBlue} accessibilityElementsHidden importantForAccessibility="no" />
            <Text style={s.proTipText}>PRO TIP — EXTERIOR: Park in an open, well-lit area. Take photos from all 4 corners, straight on front/back, and close-ups of wheels.</Text>
          </View>
        )}
        {photoTab === 'Interior' && (
          <View style={s.proTip}>
            <Ionicons name="information-circle-outline" size={14} color={Colors.infoBlue} accessibilityElementsHidden importantForAccessibility="no" />
            <Text style={s.proTipText}>PRO TIP — INTERIOR: Photograph dashboard, steering wheel, infotainment, seats, boot, and any wear.</Text>
          </View>
        )}

        {(
          <>
            {/* Upload Zone */}
            <TouchableOpacity
              style={s.uploadZone}
              onPress={handlePickPhoto}
              disabled={uploadingPhoto}
              activeOpacity={0.7}
            >
              {uploadingPhoto
                ? <ActivityIndicator color={Colors.accent} />
                : <>
                    <Ionicons name="camera-outline" size={28} color={Colors.iconMuted} />
                    <Text style={s.uploadZoneTitle}>Add {photoTab} Photos</Text>
                    <Text style={s.uploadZoneHint}>Tap to select from gallery · Max {MAX_PHOTOS} photos</Text>
                    <Text style={s.uploadZoneFormats}>JPEG, PNG, WebP, HEIC · auto-converted to JPEG</Text>
                  </>
              }
            </TouchableOpacity>

            {/* Photo Grid */}
            {tabImages.length > 0 && (
              <View>
                <Text style={[s.sectionLabel, { marginTop: 20 }]}>ALL UPLOADED PHOTOS</Text>
                <View style={s.photoGrid}>
                  {tabImages.map((uri, i) => {
                    const category = photoTab.toLowerCase();
                    const progressKey = `${category}-${i}`;
                    const progress = uploadProgress[progressKey];
                    const isUploading = progress !== undefined && progress < 100;
                    return (
                      <View key={uri} style={s.photoThumb}>
                        <ExpoImage
                          source={{ uri: parseVehicleImageMetadata(uri).src }}
                          style={s.photoThumbImg}
                          contentFit="cover"
                          transition={200}
                          placeholderContentFit="cover"
                        />
                        {/* Per-image upload progress bar */}
                        {isUploading && (
                          <View style={s.photoProgressBar}>
                            <View style={[s.photoProgressFill, { width: `${progress}%` as any }]} />
                          </View>
                        )}
                        {parseVehicleImageMetadata(uri).src === parseVehicleImageMetadata(allImages[0]).src && (
                          <View style={s.coverBadge}><Text style={s.coverBadgeText}>COVER</Text></View>
                        )}
                        <View style={{ position: 'absolute', left: 4, bottom: 4, flexDirection: 'row', gap: 3 }}>
                          <TouchableOpacity
                            disabled={uploadingPhoto || i === 0}
                            onPress={() => movePhoto(photoTab, i, i - 1)}
                            style={{ backgroundColor: 'rgba(0,0,0,0.72)', borderRadius: 6, padding: 4, opacity: i === 0 ? 0.35 : 1 }}
                            accessibilityLabel="Move photo earlier"
                          >
                            <Ionicons name="chevron-back" size={12} color={Colors.onAccent} />
                          </TouchableOpacity>
                          {uri !== allImages[0] && (
                            <TouchableOpacity
                              disabled={uploadingPhoto}
                              onPress={() => makeCoverPhoto(uri)}
                              style={{ backgroundColor: 'rgba(0,0,0,0.72)', borderRadius: 6, padding: 4 }}
                              accessibilityLabel="Make cover photo"
                            >
                              <Ionicons name="star" size={12} color={Colors.onAccent} />
                            </TouchableOpacity>
                          )}
                          <TouchableOpacity
                            disabled={uploadingPhoto || i === tabImages.length - 1}
                            onPress={() => movePhoto(photoTab, i, i + 1)}
                            style={{ backgroundColor: 'rgba(0,0,0,0.72)', borderRadius: 6, padding: 4, opacity: i === tabImages.length - 1 ? 0.35 : 1 }}
                            accessibilityLabel="Move photo later"
                          >
                            <Ionicons name="chevron-forward" size={12} color={Colors.onAccent} />
                          </TouchableOpacity>
                        </View>
                        <IconButton style={s.photoRemoveBtn} icon={<Ionicons name="close" size={10} color={Colors.onAccent} />} onPress={() => void removePhoto(photoTab, uri)} accessibilityLabel="Remove photo" />
                      </View>
                    );
                  })}
                </View>
              </View>
            )}
          </>
        )}

        {/* Separate damage declaration, matching the website Media step. */}
        {(!isLeisure || damageDraft.damageSchemaVersion === 2) ? (
          <View>
            <SectionBox title="Damage Map — Select Damaged Areas" accent={Colors.warning}>
              <Text style={s.fieldHint}>
                Drag to rotate. Touch the exact location to add a description and photo.
              </Text>
              {damageLoadFailed ? <Text style={s.fieldHint}>Existing damage records could not be loaded. Reopen this listing before editing.</Text> : <SellerDamageEditor
                records={damageRecords}
                binding={damageDraft}
                readOnlyReason={damageDraft.readOnlyReason}
                onAdd={entry => setDamageRecords(p => p.some(r=>r.id===entry.id)?p.map(r=>r.id===entry.id?entry:r):[...p,entry])}
                onRemove={id => setDamageRecords(p => p.filter(r => r.id !== id))}
                onPhoto={handleDamagePhoto}
                onPendingChange={setDamageEditorPending}
                bodyTypeLabel={bodyType}
              />}
            </SectionBox>
          </View>
        ) : <Text style={s.fieldHint}>Photograph every damaged area of your caravan, campervan or motorhome and describe any known faults.</Text>}

        {/* Video Links */}
        <SectionBox title="Video Links (optional)">
          <Text style={s.fieldHint}>
            Add YouTube, Instagram, Facebook or X links to show your car in action.
          </Text>

          {/* Input + Add row */}
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <TextInput
              style={[s.input, { flex: 1, marginBottom: 0 }]}
              value={videoInput}
              onChangeText={setVideoInput}
              onSubmitEditing={handleAddVideoUrl}
              placeholder="Paste a YouTube, Instagram or Facebook URL"
              placeholderTextColor={Colors.inputPlaceholder}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="done"
              editable={videoUrls.length < 5}
            />
            <TouchableOpacity
              style={[s.pill, s.pillActive, { paddingHorizontal: 16, alignSelf: 'stretch', justifyContent: 'center' }]}
              onPress={handleAddVideoUrl}
              disabled={videoUrls.length >= 5}
              activeOpacity={0.7}
            >
              <Text style={s.pillTextActive}>Add</Text>
            </TouchableOpacity>
          </View>

          {/* URL chips */}
          {videoUrls.length > 0 && (
            <View style={{ gap: 8, marginTop: 12 }}>
              {videoUrls.map(url => (
                <View
                  key={url}
                  style={[s.pill, s.pillActive, { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 8 }]}
                >
                  <Ionicons name="play-circle-outline" size={14} color={Colors.onAccent} />
                  <Text style={[s.pillTextActive, { flex: 1, fontSize: FontSize.xs }]} numberOfLines={1}>
                    {url.length > 40 ? `${url.slice(0, 40)}…` : url}
                  </Text>
                  <IconButton icon={<Ionicons name="close" size={13} color={Colors.onAccent} />} onPress={() => setVideoUrls(p => p.filter(v => v !== url))} accessibilityLabel="Remove video" />
                </View>
              ))}
            </View>
          )}

          {/* Limit notice */}
          {videoUrls.length >= 5 && (
            <Text style={[s.fieldHint, { color: Colors.warning, marginTop: 6 }]}>
              Max 5 videos
            </Text>
          )}
        </SectionBox>

      </ScrollView>
    );
  }

  // ─── Step 3 — Pricing ────────────────────────────────────────────────────────

  function renderStep3() {
    const minVal = parseFloat(priceMin.replace(/[^0-9.]/g, '')) || 0;
    const askVal = parseFloat(priceAsking.replace(/[^0-9.]/g, '')) || 0;
    const isValidRange = askVal > 0 && (minVal === 0 || minVal < askVal);

    return (
      <ScrollView ref={stepScrollRef} showsVerticalScrollIndicator={false} contentContainerStyle={[s.scroll, { paddingBottom: 120 }]}>
        {renderWizardChrome()}
        {renderStepGuidance()}

        {/* Listing Method — tapping a pricing tier used to silently flip
            listingType as a side effect (setListingType(badge.listingType)
            in the tier card's onPress below), so choosing "Premium" from a
            Retail mindset could silently switch you to a completely
            different flow with no explicit choice ever made. This is now
            the one place listingType changes; tier cards only set badgeTier. */}
        <SectionBox title="Listing Method">
          <Text style={s.fieldHint}>
            Choose how you want to sell — a fixed-price retail listing, or a live auction.
          </Text>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            {([
              { v: 'CLASSIFIED' as const, l: 'Retail Listing' },
              { v: 'AUCTION' as const, l: 'Auction' },
            ]).map(opt => (
              <TouchableOpacity
                key={opt.v}
                style={[s.pill, { flex: 1, justifyContent: 'center' }, listingType === opt.v && s.pillActive]}
                onPress={() => {
                  chooseListingMethod(opt.v);
                }}
                activeOpacity={0.7}
              >
                <Text style={[s.pillText, listingType === opt.v && s.pillTextActive]}>{opt.l}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </SectionBox>

        {!isLeisure && <SectionBox title="Vehicle Valuation" accent={Colors.infoBlue}>
          {valuationLoading ? (
            <View style={s.valuationLoadingRow}>
              <ActivityIndicator size="small" color={Colors.infoBlueLight} />
              <Text style={s.valuationStatusText}>Calculating current market value…</Text>
            </View>
          ) : valuationError ? (
            <View style={s.valuationNotice}>
              <Ionicons name="information-circle-outline" size={16} color={Colors.warning} />
              <Text style={s.valuationNoticeText}>{valuationError}</Text>
            </View>
          ) : valuation ? (
            <>
              <TouchableOpacity
                style={s.valuationCard}
                onPress={applyValuationGuide}
                activeOpacity={0.8}
              >
                <Text style={s.valuationCardLabel}>{listingType === 'AUCTION' ? 'ESTIMATED DEALER AUCTION VALUE' : 'SUGGESTED RETAIL ASKING PRICE'}</Text>
                <Text style={s.valuationAuctionPrice}>£{(listingType === 'AUCTION' ? valuation.auction.marketValue : valuation.retail.suggestedAsking).toLocaleString('en-GB')}</Text>
                <Text style={s.valuationCardHint}>
                  {valuation.confidence === 'LOW'
                    ? 'Limited market evidence. This is a rough guide, not a verified sale price. You can set your own price.'
                    : 'Market guide from available evidence, adjusted by the condition and specification you provide.'}
                </Text>
                <Text style={s.valuationApplyText}>{listingType === 'AUCTION' ? 'Use auction guide' : 'Use retail price'}</Text>
              </TouchableOpacity>
              <Text style={s.valuationEvidenceText}>
                Guide only. Changing condition or specification adjusts this saved base value; it does not start another market search.
              </Text>
            </>
          ) : (
            <Text style={s.fieldHint}>Complete the vehicle make, model, year and mileage to see the current market value.</Text>
          )}
        </SectionBox>}
        {isLeisure && <SectionBox title="Set your own caravan or campervan price">
          <Text style={s.fieldHint}>No automatic caravan or campervan valuation is provided. Enter your own asking price or auction estimate.</Text>
        </SectionBox>}

        <SectionBox title={isAuction ? 'Set Your Auction Value' : 'Set Your Retail Price Range'} accent={Colors.accent} onLayout={rememberValidationSection('pricing')}>
          {isAuction ? (
            <Text style={s.fieldHint}>
              {isCaravan ? 'Enter your own caravan auction estimate. CarMazium calculates the opening bid from your chosen value; no market price is suggested.' : 'Use the current market value as a starting point. CarMazium automatically sets the Opening Bid at 70% of the value you enter, while you remain in control of the reserve.'}
            </Text>
          ) : (
            <Text style={s.fieldHint}>
              The <Text style={{ color: Colors.white, fontFamily: FontFamily.bold }}>Asking Price</Text> is displayed publicly.
              The <Text style={{ color: Colors.white, fontFamily: FontFamily.bold }}>Lower (Min)</Text> defines your acceptable offer floor.
            </Text>
          )}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            {/* Lower (Min) is an offer-negotiation floor — meaningless in
                auction mode (auctions use bidding, not offers), so it's
                hidden entirely rather than shown-and-ignored. */}
            {!isAuction && (
              <View style={{ flex: 1 }}>
                <SL label="LOWER (MIN)" />
                <Text style={s.fieldHint}>Floor price — not visible to buyers</Text>
                <View style={[s.priceInputWrap, touched.priceMin ? { borderColor: fieldBorderColor('priceMin') } : {}]}>
                  <Text style={s.priceCurrency}>£</Text>
                  <TextInput
                    style={s.priceInput}
                    value={priceMin}
                    onChangeText={v => { setPriceMin(v); if (touched.priceMin) setTouched(prev => ({ ...prev, priceMin: true })); }}
                    onBlur={fieldTouched('priceMin')}
                    placeholder="0"
                    placeholderTextColor={Colors.inputPlaceholder}
                    keyboardType="number-pad"
                  />
                </View>
                {fieldError('priceMin') ? <Text style={s.inlineError}>{fieldError('priceMin')}</Text> : null}
              </View>
            )}
            <View style={{ flex: 1 }}>
              <SL label={isAuction ? 'CURRENT MARKET VALUE *' : 'ASKING PRICE *'} required />
              <Text style={s.fieldHintRed}>
                {isAuction ? 'Internal reference · not shown to bidders' : 'Displayed on listing'}
              </Text>
              <View style={[s.priceInputWrap, s.priceInputWrapActive, touched.priceAsking ? { borderColor: fieldBorderColor('priceAsking') } : {}]}>
                <Text style={[s.priceCurrency, { color: Colors.accent }]}>£</Text>
                <TextInput
                  style={s.priceInput}
                  value={priceAsking}
                  onChangeText={v => { setPriceAsking(v); if (touched.priceAsking) setTouched(prev => ({ ...prev, priceAsking: true })); }}
                  onBlur={fieldTouched('priceAsking')}
                  placeholder="0"
                  placeholderTextColor={Colors.inputPlaceholder}
                  keyboardType="number-pad"
                />
              </View>
              {fieldError('priceAsking') ? <Text style={s.inlineError}>{fieldError('priceAsking')}</Text> : null}
            </View>
          </View>

          {/* Price Range Visual — only meaningful when there's a Lower(Min)
              to compare the Asking Price against; auction mode has neither
              concept. */}
          {!isAuction && (minVal > 0 || askVal > 0) && (
            <View style={{ marginTop: 16 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 6 }}>
                <Text style={[s.fieldHint, { color: Colors.warning }]}>YOUR PRICE RANGE</Text>
                <Text style={[s.fieldHint, { color: isValidRange ? Colors.accentGreen : Colors.accent }]}>
                  {isValidRange ? '✓ VALID' : '⚠ CHECK'}
                </Text>
              </View>
              <View style={s.priceRangeBar}>
                <View style={[s.priceRangeFill, !isValidRange && { backgroundColor: Colors.accent }]} />
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
                <Text style={[s.priceRangeLabel, { color: Colors.warning }]}>
                  {minVal > 0 ? `£${minVal.toLocaleString()}` : '£0'}
                </Text>
                <Text style={[s.priceRangeLabel, { color: Colors.white }]}>
                  {askVal > 0 ? `£${askVal.toLocaleString()}` : '—'}
                </Text>
              </View>
            </View>
          )}

          {/* Listing Ribbon Label */}
          <View style={{ marginTop: 20 }}>
            <Text style={s.sectionLabel}>LISTING RIBBON LABEL (optional)</Text>
            <Text style={s.fieldHint}>Appears as a coloured tag on your listing card</Text>
            <ScrollView horizontal
        style={Layout.hScroll} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginTop: 8 }}>
              {BANNER_LABELS.map(label => (
                <TouchableOpacity
                  key={label}
                  style={[s.pill, bannerLabel === label && s.pillActive]}
                  onPress={() => setBannerLabel(p => p === label ? '' : label)}
                  activeOpacity={0.7}
                >
                  <Text style={[s.pillText, bannerLabel === label && s.pillTextActive]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
            {/* Custom text — shares the same bannerLabel field as the presets
                above (mutually exclusive by construction, matching web's
                ListingWizard.tsx): typing here overwrites whatever preset was
                selected, and the input shows blank whenever the current value
                is one of the presets rather than custom text. */}
            <TextInput
              style={[s.input, { marginTop: 10 }]}
              value={BANNER_LABELS.includes(bannerLabel) ? '' : bannerLabel}
              onChangeText={setBannerLabel}
              placeholder="Or type your own label…"
              placeholderTextColor={Colors.inputPlaceholder}
              maxLength={40}
              autoCorrect={false}
            />
          </View>
        </SectionBox>

        {/* Delivery */}
        <SectionBox title="Delivery">
          {/* Toggle row — matches the isImported Switch pattern */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1, marginRight: 12 }}>
              <Text style={s.sectionLabel}>OFFER DELIVERY</Text>
              <Text style={s.fieldHint}>Buyers can request delivery to their address</Text>
            </View>
            <Switch
              value={deliveryAvailable}
              onValueChange={setDeliveryAvailable}
              trackColor={{ false: Colors.darkBlue_2a2a35, true: Colors.accent }}
              thumbColor={Colors.onAccent}
            />
          </View>

          {/* Reveal delivery detail inputs when toggle is ON */}
          {deliveryAvailable && (
            <View style={{ marginTop: 16, gap: 16 }}>
              <View>
                <Text style={s.sectionLabel}>MAX DELIVERY RADIUS (MILES)</Text>
                <TextInput
                  style={s.input}
                  value={deliveryMaxMiles}
                  onChangeText={setDeliveryMaxMiles}
                  placeholder="e.g. 50"
                  placeholderTextColor={Colors.inputPlaceholder}
                  keyboardType="number-pad"
                  autoCorrect={false}
                />
              </View>

              <View>
                <Text style={s.sectionLabel}>YOUR DELIVERY PRICE PER MILE (£)</Text>
                <TextInput
                  style={s.input}
                  value={deliveryPricePerMile}
                  onChangeText={setDeliveryPricePerMile}
                  placeholder="e.g. 2.00"
                  placeholderTextColor={Colors.inputPlaceholder}
                  keyboardType="decimal-pad"
                  autoCorrect={false}
                />
              </View>

              {/* Delivery is agreed directly; no CarMazium base rate exists. */}
              <View style={s.deliveryPreview}>
                <Ionicons name="information-circle-outline" size={13} color={Colors.infoBlueLight} accessibilityElementsHidden importantForAccessibility="no" />
                <Text style={s.deliveryPreviewText}>
                  Set your own delivery price per mile and maximum distance. The buyer and seller agree any delivery cost directly before collection; CarMazium does not set a fixed delivery fee.
                </Text>
              </View>
            </View>
          )}
        </SectionBox>

        {/* Seller Badges — only the tiers relevant to the listing method
            chosen above (Auction's Free tier vs Classified's Basic/Standard/
            Premium tiers were never really alternatives to each other). */}
        <SectionBox title="Seller Badges">
          <Text style={s.fieldHint}>
            Boost buyer confidence with trust badges on your listing. Badges increase buyer engagement and sell rates.
          </Text>
          <View style={{ gap: 10, marginTop: 8 }}>
            {BADGES.filter(badge =>
              (badge.listingType === 'AUCTION') === (listingType === 'AUCTION')
              && (!isCaravan || badge.id === (isAuction ? 'FREE' : 'BASIC'))
            ).map(badge => {
              const active = badgeTier === badge.id;
              return (
                <TouchableOpacity
                  key={badge.id}
                  style={[
                    s.badgeCard,
                    active && { borderColor: badge.accent, backgroundColor: `${badge.accent}14` },
                  ]}
                  onPress={() => setBadgeTier(badge.id)}
                  activeOpacity={0.8}
                >
                  {badge.id === 'STANDARD' && (
                    <View style={[s.badgePopular, { backgroundColor: Colors.infoBlue }]}><Text style={s.badgePopularText}>Standard</Text></View>
                  )}
                  {badge.id === 'PREMIUM' && (
                    <View style={[s.badgePopular, { backgroundColor: Colors.warning }]}>
                      <Text style={[s.badgePopularText, { color: Colors.black }]}>Best Value</Text>
                    </View>
                  )}
                  {active && (
                    <View style={[s.badgeSelected, { backgroundColor: badge.accent }]}>
                      <Text style={[s.badgeSelectedText, badge.id === 'PREMIUM' && { color: Colors.black }]}>Selected</Text>
                    </View>
                  )}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                    <View style={[s.radioCircle, active && { backgroundColor: badge.accent, borderColor: badge.accent }]}>
                      {active && <Ionicons name="checkmark" size={12} color={badge.id === 'PREMIUM' ? Colors.black : Colors.onAccent} />}
                    </View>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        {badge.id === 'FREE' && <Ionicons name="hammer-outline" size={12} color={badge.accent} />}
                        <Text style={[s.badgeLabel, { color: badge.accent }]}>{badge.label}</Text>
                      </View>
                      <Text style={[s.badgePrice, { color: badge.accent }]}>{badge.price}</Text>
                      <Text style={s.badgeSub}>{badge.sub}</Text>
                    </View>
                  </View>
                  <View style={{ marginTop: 10, marginLeft: 36, gap: 4 }}>
                    {badge.features.map(f => (
                      <View key={f} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Ionicons name="checkmark-circle" size={12} color={Colors.accentGreen} />
                        <Text style={s.badgeFeatureText}>{f}</Text>
                      </View>
                    ))}
                    {badge.negative.map(f => (
                      <View key={f} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Ionicons name="close" size={12} color={Colors.textMuted} />
                        <Text style={[s.badgeFeatureText, { color: Colors.textMuted }]}>{f}</Text>
                      </View>
                    ))}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </SectionBox>

      </ScrollView>
    );
  }

  // ─── Step 4 — Auction Schedule (auction only) ────────────────────────────────

  function renderAuctionSchedule() {
    const askNum = auctionMarketValue;
    return (
      <ScrollView ref={stepScrollRef} showsVerticalScrollIndicator={false} contentContainerStyle={[s.scroll, { paddingBottom: 120 }]}>
        {renderWizardChrome()}
        {renderStepGuidance()}

        <SectionBox title="Live Auction — 24-Hour Fixed Duration" accent={Colors.lightOrange_f97316}>
          <Text style={[s.fieldHint, { color: Colors.lightOrange_fb923c }]}>
            Your auction will run for exactly 24 hours. Anti-snipe protection automatically extends bidding by 3 minutes if a bid arrives in the final 3 minutes.
          </Text>
        </SectionBox>

        {/* When to start */}
        <SectionBox title="When to Start *" accent={Colors.lightOrange_f97316} onLayout={rememberValidationSection("start")}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity
              style={[s.auctionModeBtn, auctionStartMode === 'NOW' && s.auctionModeBtnActive]}
              onPress={() => setAuctionStartMode('NOW')}
              activeOpacity={0.7}
            >
              <Text style={s.auctionModeBtnIcon}>⚡</Text>
              <Text style={[s.auctionModeBtnTitle, auctionStartMode === 'NOW' && { color: Colors.lightOrange_fb923c }]}>Start Immediately</Text>
              <Text style={s.auctionModeBtnHint}>Auction goes live right now</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.auctionModeBtn, auctionStartMode === 'SCHEDULED' && s.auctionModeBtnActive]}
              onPress={() => setAuctionStartMode('SCHEDULED')}
              activeOpacity={0.7}
            >
              <Text style={s.auctionModeBtnIcon}>🗓️</Text>
              <Text style={[s.auctionModeBtnTitle, auctionStartMode === 'SCHEDULED' && { color: Colors.lightOrange_fb923c }]}>Schedule</Text>
              <Text style={s.auctionModeBtnHint}>Choose a start date & time</Text>
            </TouchableOpacity>
          </View>
          {auctionStartMode === 'SCHEDULED' && (
            <View style={{ marginTop: 12 }}>
              <FieldInput
                label="START DATE & TIME"
                value={auctionStartDate}
                onChange={v => { setAuctionStartDate(v); if (touched.auctionStartDate) setTouched(prev => ({ ...prev, auctionStartDate: true })); }}
                placeholder="YYYY-MM-DD HH:MM"
                required
                error={fieldError('auctionStartDate') ?? undefined}
              />
              <Text style={s.fieldHint}>Format: YYYY-MM-DD HH:MM (24-hour)</Text>
            </View>
          )}
        </SectionBox>

        {/* Pricing */}
        <SectionBox title="Auction Pricing" accent={Colors.lightOrange_f97316} onLayout={rememberValidationSection("auction-pricing")}>
          <FieldInput
            label="RESERVE PRICE (£) *"
            value={reservePrice}
            onChange={v => { setReservePrice(v); if (touched.reservePrice) setTouched(prev => ({ ...prev, reservePrice: true })); }}
            placeholder="Minimum you'll accept"
            keyboardType="number-pad"
            required
            hint={
              askNum > 0
                ? `The auction normally completes at reserve. Suggested range: £${reserveGuide.low.toLocaleString('en-GB')}–£${reserveGuide.high.toLocaleString('en-GB')}.`
                : 'The auction must reach this price for the sale to complete.'
            }
            error={fieldError('reservePrice') ?? undefined}
          />
          {askNum > 0 && reservePrice && Number(reservePrice) > reserveGuide.high ? (
            <View style={{
              flexDirection: 'row',
              alignItems: 'flex-start',
              gap: 7,
              marginTop: -8,
              marginBottom: 12,
              padding: 10,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: Number(reservePrice) >= askNum ? Colors.errorAlpha30 : Colors.warningAlpha30,
              backgroundColor: Number(reservePrice) >= askNum ? Colors.errorAlpha08 : Colors.warningAlpha08,
            }}>
              <Ionicons name="warning-outline" size={12} color={Number(reservePrice) >= askNum ? Colors.accent : Colors.warning} />
              <Text style={{
                flex: 1,
                fontFamily: FontFamily.regular,
                fontSize: FontSize.size10,
                color: Number(reservePrice) >= askNum ? Colors.paleRed_fca5a5 : Colors.lightYellow,
                lineHeight: 15,
              }}>
                {Number(reservePrice) >= askNum
                  ? 'Your reserve is at or above the Dealer Auction Value. Dealer bidding may be very limited.'
                  : 'Your reserve is above CarMazium’s suggested range and may reduce bidding.'}
              </Text>
            </View>
          ) : null}
          <View style={{ marginBottom: 16 }}>
            <SL label="OPENING BID (£)" />
            <Text style={s.fieldHint}>
              CarMazium sets this automatically at 70% of your Dealer Auction Value, giving verified traders room to enter the bidding competitively.
            </Text>
            <View style={[s.input, { opacity: 0.85, justifyContent: 'center' }]}>
              <Text style={{ fontFamily: FontFamily.mono, fontSize: FontSize.md, color: Colors.white }}>
                {platformOpeningBid > 0 ? `£${platformOpeningBid.toLocaleString('en-GB')}` : 'Set market value first'}
              </Text>
            </View>
            {fieldError('startingBid') ? <Text style={s.inlineError}>{fieldError('startingBid')}</Text> : null}
          </View>
          <FieldInput
            label="MINIMUM BID INCREMENT (£) *"
            value={minIncrement}
            onChange={v => { setMinIncrement(v); if (touched.minIncrement) setTouched(prev => ({ ...prev, minIncrement: true })); }}
            placeholder="e.g. 100"
            keyboardType="number-pad"
            required
            hint="Each subsequent bid must raise the price by at least this amount."
            error={fieldError('minIncrement') ?? undefined}
          />
          <FieldInput
            label="BUY IT NOW PRICE (£)"
            value={buyItNowPrice}
            onChange={v => setBuyItNowPrice(v)}
            placeholder="Leave blank to disable"
            keyboardType="number-pad"
            hint="Optional — lets a buyer request an immediate purchase at this price. The seller must confirm before the auction ends."
          />
        </SectionBox>

        {/* Summary */}
        <SectionBox title="Auction Summary">
          <View style={s.reviewGrid}>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>DURATION</Text><Text style={s.reviewCellValue}>24 Hours</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>ANTI-SNIPE</Text><Text style={s.reviewCellValue}>3 Minutes</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>START</Text><Text style={s.reviewCellValue}>{auctionStartMode === 'NOW' ? 'Immediately' : auctionStartDate || '—'}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>OPENING BID</Text><Text style={s.reviewCellValue}>{platformOpeningBid > 0 ? `£${platformOpeningBid.toLocaleString('en-GB')}` : '—'}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>LISTING FEE</Text><Text style={[s.reviewCellValue, { color: Colors.accentGreen }]}>Free</Text></View>
          </View>
        </SectionBox>

      </ScrollView>
    );
  }

  // ─── Step 4/5 — Review ───────────────────────────────────────────────────────

  function renderStep4() {
    const badge = BADGES.find(b => b.id === badgeTier);
    const askNum = parseFloat(priceAsking.replace(/[^0-9.]/g, '')) || 0;
    const minNum = parseFloat(priceMin.replace(/[^0-9.]/g, '')) || 0;

    return (
      <ScrollView style={{ flex: 1, backgroundColor: Colors.bgPrimary }} showsVerticalScrollIndicator={false} contentContainerStyle={[s.scroll, { paddingBottom: 140 }]}>
        {renderWizardChrome()}
        {renderStepGuidance()}
        <Text style={s.reviewHeading}>Review Your Listing</Text>

        {/* Vehicle Identity */}
        <SectionBox title="Vehicle Identity" action={
          <TouchableOpacity style={s.reviewEditBtn} onPress={() => setStep(1)} activeOpacity={0.7}>
            <Ionicons name="create-outline" size={12} color={Colors.accent} />
            <Text style={s.reviewEditText}>Edit</Text>
          </TouchableOpacity>
        }>
          <View style={s.reviewGrid}>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>VRM</Text><Text style={s.reviewCellValue}>{String(vrm) || '—'}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>MAKE</Text><Text style={s.reviewCellValue}>{String(make) || '—'}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>MODEL</Text><Text style={s.reviewCellValue}>{String(model) || '—'}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>YEAR</Text><Text style={s.reviewCellValue}>{String(year) || '—'}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>BODY</Text><Text style={s.reviewCellValue}>{String(bodyType) || '—'}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>LOCATION</Text><Text style={s.reviewCellValue}>{String(location) || '—'}</Text></View>
          </View>
        </SectionBox>

        {/* Photos */}
        <SectionBox title={`Photos (${allImages.length})`} action={
          <TouchableOpacity style={s.reviewEditBtn} onPress={() => setStep(2)} activeOpacity={0.7}>
            <Ionicons name="create-outline" size={12} color={Colors.accent} />
            <Text style={s.reviewEditText}>Edit</Text>
          </TouchableOpacity>
        }>
          {allImages.length > 0 ? (
            <ScrollView horizontal
        style={Layout.hScroll} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {allImages.map((uri, i) => (
                <ExpoImage
                  key={i}
                  source={{ uri }}
                  style={{ width: 80, height: 60, borderRadius: 8, backgroundColor: Colors.bgTertiary }}
                  contentFit="cover"
                  transition={200}
                />
              ))}
            </ScrollView>
          ) : (
            <Text style={s.fieldHint}>No photos added yet.</Text>
          )}
        </SectionBox>

        {/* Technical Specs */}
        <SectionBox title="Technical Specs" action={
          <TouchableOpacity style={s.reviewEditBtn} onPress={() => setStep(1)} activeOpacity={0.7}>
            <Ionicons name="create-outline" size={12} color={Colors.accent} />
            <Text style={s.reviewEditText}>Edit</Text>
          </TouchableOpacity>
        }>
          <View style={s.reviewGrid}>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>MILEAGE</Text><Text style={s.reviewCellValue}>{mileage ? `${parseInt(String(mileage).replace(/\D/g, '') || '0', 10).toLocaleString()} mi` : '—'}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>FUEL</Text><Text style={s.reviewCellValue}>{String(fuelType || '—')}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>TRANSMISSION</Text><Text style={s.reviewCellValue}>{String(transmission || '—')}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>BHP</Text><Text style={s.reviewCellValue}>{String(bhp || '—')}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>ENGINE</Text><Text style={s.reviewCellValue}>{engineSize ? `${String(engineSize)}cc` : '—'}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>COLOUR</Text><Text style={s.reviewCellValue}>{String(colour || '—')}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>DOORS</Text><Text style={s.reviewCellValue}>{String(doors || '—')}</Text></View>
            <View style={s.reviewCell}><Text style={s.reviewCellLabel}>SEATS</Text><Text style={s.reviewCellValue}>{String(seats || '—')}</Text></View>
          </View>
          {(String(motStatus) || String(taxStatus)) ? (
            <>
              <View style={s.dvlaGrid}>
                {motStatus ? <DVLAField label="MOT STATUS" value={String(motStatus)} /> : null}
                {motExpiry ? <DVLAField label="MOT EXPIRY" value={String(motExpiry)} /> : null}
                {taxStatus ? <DVLAField label="TAX STATUS" value={String(taxStatus)} /> : null}
                {taxDue ? <DVLAField label="TAX DUE" value={String(taxDue)} /> : null}
                {firstRegistered ? <DVLAField label="FIRST REGISTERED" value={String(firstRegistered)} /> : null}
                {lastV5C ? <DVLAField label="LAST V5C" value={String(lastV5C)} /> : null}
              </View>
            </>
          ) : null}
          {features.length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
              {features.map((f, fi) => (
                <View key={fi} style={s.reviewFeatureChip}>
                  <Text style={s.reviewFeatureChipText}>{String(f)}</Text>
                </View>
              ))}
            </View>
          )}
          {title ? <View style={{ marginTop: 12 }}>
            <Text style={s.reviewCellLabel}>TITLE</Text>
            <Text style={[s.reviewCellValue, { fontFamily: FontFamily.bold, fontSize: FontSize.size14, marginTop: 4 }]}>{String(title)}</Text>
          </View> : null}
        </SectionBox>

        {/* Pricing */}
        <SectionBox title="Pricing" action={
          <TouchableOpacity style={s.reviewEditBtn} onPress={() => setStep(3)} activeOpacity={0.7}>
            <Ionicons name="create-outline" size={12} color={Colors.accent} />
            <Text style={s.reviewEditText}>Edit</Text>
          </TouchableOpacity>
        }>
          <View style={s.reviewGrid}>
            {!isAuction && (
              <View style={s.reviewCell}>
                <Text style={s.reviewCellLabel}>LOWER (MIN)</Text>
                <Text style={s.reviewCellValue}>{minNum > 0 ? `£${minNum.toLocaleString()}` : '—'}</Text>
              </View>
            )}
            <View style={s.reviewCell}>
              <Text style={s.reviewCellLabel}>{isAuction ? 'ESTIMATED MARKET VALUE' : 'ASKING PRICE'}</Text>
              <Text style={[s.reviewCellValue, { color: Colors.white, fontFamily: FontFamily.extraBold, fontSize: FontSize.lg }]}>
                {askNum > 0 ? `£${askNum.toLocaleString()}` : '—'}
              </Text>
            </View>
          </View>
          {badge && (
            <View style={{ marginTop: 8 }}>
              <Text style={s.reviewCellLabel}>BADGE</Text>
              <Text style={[s.reviewCellValue, { color: badge.accent }]}>{badge.label} — {badge.price}</Text>
            </View>
          )}
        </SectionBox>

        {/* HPI is optional. Standard/Premium already include it in the
            listing package, so never offer those sellers a second £9.99 charge. */}
        {!isCaravan && (hpiUnlocked ? (
          <View style={s.hpiCallout}>
            <View style={s.hpiCalloutIcon}>
              <Ionicons name="shield-checkmark" size={22} color={Colors.accentGreen} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.hpiCalloutTitle}>Vehicle History Check Verified</Text>
              <Text style={s.hpiCalloutSub}>
                {hpiSummary?.isClear === false
                  ? 'This vehicle has records on file — full report available to buyers.'
                  : 'No adverse history found — a Verified badge will show on your listing.'}
              </Text>
            </View>
          </View>
        ) : !isAuction && (badgeTier === 'STANDARD' || badgeTier === 'PREMIUM') ? (
          <View style={s.hpiCallout}>
            <View style={s.hpiCalloutIcon}>
              <Ionicons name="shield-checkmark-outline" size={22} color={Colors.infoBlue} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.hpiCalloutTitle}>Vehicle History Report Included</Text>
              <Text style={s.hpiCalloutSub}>
                Your {badgeTier === 'PREMIUM' ? 'Premium' : 'Standard'} package includes a vehicle history report. It is requested automatically after the listing fee is paid.
              </Text>
            </View>
            <View style={s.hpiCalloutBadge}>
              <Text style={s.hpiCalloutPrice}>INCLUDED</Text>
            </View>
          </View>
        ) : (
          <TouchableOpacity
            style={s.hpiCallout}
            activeOpacity={0.8}
            onPress={handleUnlockHpi}
            disabled={hpiUnlocking}
          >
            <View style={s.hpiCalloutIcon}>
              {hpiUnlocking
                ? <ActivityIndicator size="small" color={Colors.infoBlue} />
                : <Ionicons name="shield-checkmark-outline" size={22} color={Colors.infoBlue} />}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.hpiCalloutTitle}>Add Optional Vehicle History Check</Text>
              <Text style={s.hpiCalloutSub}>Add a vehicle-history report if you want one; it is not required to publish.</Text>
            </View>
            <View style={s.hpiCalloutBadge}>
              <Text style={s.hpiCalloutPrice}>{hpiUnlocking ? '...' : '£9.99'}</Text>
            </View>
          </TouchableOpacity>
        ))}

      </ScrollView>
    );
  }

  // ─── Render ───────────────────────────────────────────────────────────────────

  return (
    <View style={s.container}>
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />
      <LinearGradient
        colors={[Colors.accentAlpha03, Colors.groundClear, Colors.bgPrimary]}
        style={StyleSheet.absoluteFillObject}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 0.3 }}
      />

      {/* Header */}
      <View style={[s.header, { paddingTop: insets.top + 14 }]}>
        <IconButton style={s.backBtn} icon={<Ionicons name="chevron-back" size={20} color={Colors.white} />} onPress={handleBack} accessibilityLabel="Go back" />
        <View style={s.headerCenter}>
          <Text style={s.headerSub}>SELL MY CAR</Text>
          <Text style={s.headerTitle}>
            {step === 1 ? 'Vehicle Details' : step === 2 ? 'Media & Damage' : step === 3 ? 'Pricing' : (step === 4 && isAuction) ? 'Auction Schedule' : 'Review & Publish'}
          </Text>
        </View>
        {step >= 2 && !editMode ? (
          <TouchableOpacity onPress={handleSaveDraftExit} activeOpacity={0.7} style={{ width: 38, alignItems: 'flex-end' }}>
            <Text style={{ fontFamily: FontFamily.medium, fontSize: FontSize.size9, color: Colors.textSecondary }}>SAVE{'\n'}& EXIT</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 38 }} />
        )}
      </View>

      {(editLoading || !damageReady) ? (
        <View style={s.editLoadingWrap}>
          {damageSetupError ? <>
            <Text style={s.editLoadingText}>{damageSetupError}</Text>
            <TouchableOpacity style={[s.pill, { minHeight: 44 }]} onPress={() => setDamageInitAttempt(value => value + 1)}>
              <Text style={s.pillText}>Retry loading this draft</Text>
            </TouchableOpacity>
            {!editMode && <TouchableOpacity style={[s.pill, { minHeight: 44 }]} onPress={handleStartFresh}>
              <Text style={s.pillText}>Start a fresh listing</Text>
            </TouchableOpacity>}
          </> : <>
            <ActivityIndicator size="large" color={Colors.accent} />
            <Text style={s.editLoadingText}>Loading your vehicle and condition report…</Text>
          </>}
        </View>
      ) : (
        <>
          {/* Step 3 (Pricing)'s Delivery section has TextInputs low enough on
              the page that, with no keyboard handling, the keyboard covers
              them with no resize on iOS — reads as the page "closing" behind
              the keyboard. Same pattern already proven on BuyerOffersScreen's
              inline delivery-address inputs. Wrapping only this flex:1
              content area (not the header/bottomBar siblings) keeps the
              compact header pinned and Next/Back buttons in place, preserving
              behavior for every other step. */}
          <KeyboardStickyView
            style={{ flex: 1 }}
            behavior="padding"
            keyboardVerticalOffset={insets.top + 14}
          >
            <View style={{ flex: 1 }} pointerEvents={isPublishing || hpiUnlocking ? 'none' : 'auto'}>
            {step === 1 && renderStep1()}
            {step === 2 && renderStep2()}
            {step === 3 && renderStep3()}
            {step === 4 && isAuction && renderAuctionSchedule()}
            {((step === 4 && !isAuction) || step === 5) && renderStep4()}
            </View>
          </KeyboardStickyView>

          {/* Validation stays visible by the Next button while the page moves
              to the actual missing field. Tapping it replays the jump. */}
          {validationIssue && (
            (validationIssue.field === 'photos' ? allImages.length < MIN_PHOTOS : !!fieldErrorRaw(validationIssue.field))
          ) && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={"Go to missing field: " + validationIssue.field}
              onPress={() => scrollToMissingField(validationIssue.field)}
              style={{ marginHorizontal: 16, marginBottom: 4, padding: 12, borderRadius: 10, backgroundColor: Colors.error + '20', borderWidth: 1, borderColor: Colors.error }}
            >
              <Text style={{ color: Colors.white, fontFamily: FontFamily.bold, fontSize: FontSize.sm - 1 }}>
                {validationIssue.message} · Tap to go to this field
              </Text>
              <Text style={{ color: Colors.textSecondary, fontSize: FontSize.xs, marginTop: 4 }}>
                {nativeFieldReasons[validationIssue.field] ?? 'Complete this information to continue.'}
              </Text>
            </TouchableOpacity>
          )}
          {/* Bottom Actions */}
          <View style={[s.bottomBar, { paddingBottom: insets.bottom || 20 }]}>
            {step > 1 && (
              <TouchableOpacity style={s.backBtnSm} onPress={handleBack} activeOpacity={0.8}>
                <Ionicons name="arrow-back" size={16} color={Colors.white} />
                <Text style={s.backBtnSmText}>BACK</Text>
              </TouchableOpacity>
            )}
            {step < totalSteps ? (
              <TouchableOpacity
                style={[s.nextBtn, uploadingPhoto && { opacity: 0.5 }]}
                disabled={uploadingPhoto}
                onPress={handleNext}
                activeOpacity={0.8}
              >
                <Text style={s.nextBtnText}>
                  {step === 1 ? 'NEXT · MEDIA'
                    : step === 2 ? 'NEXT · PRICING'
                    : step === 3 && isAuction ? 'NEXT · AUCTION'
                    : step === 3 ? 'REVIEW LISTING'
                    : 'REVIEW LISTING'}
                </Text>
                <Ionicons name="arrow-forward" size={16} color={Colors.onAccent} style={{ marginLeft: 8 }} />
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[s.nextBtn, s.publishBtn, isPublishing && { opacity: 0.7 }]}
                onPress={handlePublish}
                activeOpacity={0.8}
                disabled={isPublishing}
              >
                {isPublishing
                  ? <ActivityIndicator color={Colors.onAccent} size="small" />
                  : <>
                      <Text style={s.nextBtnText}>{editMode ? 'SAVE CHANGES' : 'PUBLISH LISTING'}</Text>
                      <Ionicons name="checkmark" size={16} color={Colors.onAccent} style={{ marginLeft: 8 }} />
                    </>
                }
              </TouchableOpacity>
            )}
          </View>
        </>
      )}

      {/* Safe dual-channel listing choices. The destructive path requires a
          separate confirmation and cannot be triggered by the primary button. */}
      <BottomSheet
        visible={auctionRetailChoice !== null}
        onClose={() => resolveAuctionRetailChoice(null)}
        title="List in Retail without losing your Auction"
        maxHeightPercent={92}
      >
        <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 24, gap: 14 }}>
          <Text style={{ color: Colors.textSecondary, fontSize: FontSize.sm }}>
            {auctionRetailChoice?.title || [year, make, model].filter(Boolean).join(' ')}
          </Text>
          <View style={{ padding: 14, borderRadius: 12, backgroundColor: Colors.whiteAlpha05, gap: 5 }}>
            <Text style={{ color: Colors.white, fontFamily: FontFamily.bold }}>
              Retail asking price: £{(Number(priceAsking) || 0).toLocaleString('en-GB')}
            </Text>
            <Text style={{ color: Colors.textSecondary, fontFamily: FontFamily.medium }}>
              Retail package: {badgeTier === 'PREMIUM' ? 'Premium £25' : badgeTier === 'STANDARD' ? 'Standard £10' : 'Basic £1'}
            </Text>
            <Text style={{ color: Colors.textSecondary, fontSize: FontSize.xs }}>
              The Retail listing will require its normal payment and admin review.
            </Text>
          </View>
          <View style={{ padding: 14, borderRadius: 12, backgroundColor: Colors.accentGreen + '12', borderWidth: 1, borderColor: Colors.accentGreen, gap: 9 }}>
            <Text style={{ color: Colors.accentGreen, fontFamily: FontFamily.bold }}>OPTION 1 · KEEP BOTH LISTINGS</Text>
            <Text style={{ color: Colors.white, fontFamily: FontFamily.bold }}>Keep Auction running and also list in Retail</Text>
            <Text style={{ color: Colors.textSecondary, fontSize: FontSize.sm, lineHeight: 20 }}>
              Your existing Auction and its bids stay unchanged. We will open the same vehicle, price and Retail package so you can complete payment without uploading again.
            </Text>
            <TouchableOpacity onPress={() => resolveAuctionRetailChoice('KEEP_BOTH')} accessibilityRole="button"
              style={{ backgroundColor: Colors.accentGreen, padding: 15, borderRadius: 10, alignItems: 'center', minHeight: 48 }}>
              <Text style={{ color: Colors.onAccent, fontFamily: FontFamily.bold }}>KEEP AUCTION & ALSO LIST RETAIL</Text>
            </TouchableOpacity>
          </View>
          <View style={{ padding: 14, borderRadius: 12, backgroundColor: Colors.warningAlpha08, borderWidth: 1, borderColor: Colors.warningAlpha15, gap: 10 }}>
            <Text style={{ color: Colors.warning, fontFamily: FontFamily.bold }}>OPTION 2 · REPLACE THE AUCTION</Text>
            <Text style={{ color: Colors.white, fontFamily: FontFamily.bold }}>Switch to Retail only</Text>
            <Text style={{ color: Colors.textSecondary, fontSize: FontSize.sm, lineHeight: 20 }}>
              This will cancel the Auction and stop bidding. Select this only if you no longer want the vehicle in Auction. Existing winners or met reserves may block cancellation.
            </Text>
            {!auctionRetailConfirmCancel ? (
              <TouchableOpacity onPress={() => setAuctionRetailConfirmCancel(true)} accessibilityRole="button"
                style={{ borderWidth: 1, borderColor: Colors.warning, borderRadius: 10, padding: 13, alignItems: 'center', minHeight: 46 }}>
                <Text style={{ color: Colors.warning, fontFamily: FontFamily.bold }}>Switch to Retail Only (Cancel Auction)</Text>
              </TouchableOpacity>
            ) : (
              <View style={{ gap: 9, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: Colors.error }}>
                <Text style={{ color: Colors.error, fontFamily: FontFamily.bold }}>Confirm: cancel this Auction?</Text>
                <Text style={{ color: Colors.textSecondary, fontSize: FontSize.xs }}>
                  Once cancelled, the active bids will not continue.
                </Text>
                <TouchableOpacity onPress={() => setAuctionRetailConfirmCancel(false)} style={{ padding: 12, alignItems: 'center' }}>
                  <Text style={{ color: Colors.white }}>Go Back</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => resolveAuctionRetailChoice('CONVERT')} accessibilityRole="button"
                  style={{ padding: 14, borderRadius: 9, backgroundColor: Colors.error, alignItems: 'center' }}>
                  <Text style={{ color: Colors.onAccent, fontFamily: FontFamily.bold }}>CONFIRM: CANCEL AUCTION & SWITCH</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
          <TouchableOpacity onPress={() => resolveAuctionRetailChoice(null)} style={{ padding: 14, alignItems: 'center' }}>
            <Text style={{ color: Colors.textSecondary }}>Not Now — Keep Existing Auction</Text>
          </TouchableOpacity>
        </ScrollView>
      </BottomSheet>
    </View>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bgPrimary },
  editLoadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  editLoadingText: { fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.textSecondary },
  scroll: { paddingHorizontal: 16, paddingTop: 12 },

  // Header
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, marginBottom: 12 },
  backBtn: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.bgCard, borderColor: Colors.border, borderBottomWidth: 2, ...Elevation.card },
  headerCenter: { alignItems: 'center' },
  headerSub: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.accent, letterSpacing: 1.5, marginBottom: 3 },
  headerTitle: { fontFamily: FontFamily.extraBold, fontSize: FontSize.md, color: Colors.white },

  // Stepper and easy-to-scan selling method
  titleLabelRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 },
  autoTitleBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 7, borderRadius: 8, backgroundColor: Colors.accentAlpha06 },
  autoTitleText: { fontFamily: FontFamily.semiBold, fontSize: FontSize.xs, color: Colors.accent },
  methodChoices: { gap: 10 },
  methodChoice: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, backgroundColor: Colors.bgPrimary, borderWidth: 1, borderColor: Colors.borderHi, borderRadius: 12, minHeight: 94 },
  methodChoiceSelected: { borderColor: Colors.accent, backgroundColor: Colors.accentAlpha06 },
  methodTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.md, color: Colors.white, marginBottom: 5 },
  methodDescription: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary, lineHeight: 18 },
  optionalSectionToggle: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 66, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: Colors.borderHi, marginBottom: 12, backgroundColor: Colors.bgCard, borderBottomWidth: 3, ...Elevation.card },
  optionalSectionTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.white, marginBottom: 4 },
  optionalSectionHint: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary, lineHeight: 17 },
  stepperSummary: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  stepperCount: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.accent, letterSpacing: 0.8 },
  stepperCurrent: { fontFamily: FontFamily.semiBold, fontSize: FontSize.xs, color: Colors.textSecondary },
  stepperTrack: { flexDirection: 'row', gap: 5, height: 5 },
  stepperSegment: { flex: 1, backgroundColor: Colors.whiteAlpha12, borderRadius: 4 },
  stepperSegmentComplete: { backgroundColor: Colors.accent },
  freshActionRow: { alignItems: 'flex-end', paddingHorizontal: 16, marginTop: -6, marginBottom: 10 },
  freshActionBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 7, borderRadius: Radius.inline, backgroundColor: Colors.bgCard, borderWidth: 1.5, borderBottomWidth: 3, borderColor: Colors.accent, minHeight: 34 },
  freshActionText: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.accent, letterSpacing: 0.8 },
  stepperContainer: { paddingHorizontal: 15, paddingVertical: 15, marginHorizontal: 16, marginBottom: 16, backgroundColor: Colors.bgCard, borderRadius: 18, borderWidth: 1, borderColor: Colors.border },
  wizardStepRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 5, marginTop: 12 },
  wizardStep: { flex: 1, alignItems: 'center', gap: 8 },
  wizardStepCircle: { width: 43, height: 43, borderRadius: 22, borderWidth: 1, borderColor: Colors.border, backgroundColor: Colors.inputBg, justifyContent: 'center', alignItems: 'center' },
  wizardStepCircleActive: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  wizardStepText: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.textMuted },
  wizardStepTextActive: { color: Colors.accent },
  stepItem: { alignItems: 'center', width: 56 },
  stepCircle: { width: 26, height: 26, borderRadius: 13, backgroundColor: Colors.whiteAlpha05, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  stepCircleActive: { backgroundColor: Colors.accent },
  stepNum: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.iconMuted },
  stepNumActive: { color: Colors.white },
  stepLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size8, color: Colors.iconMuted, letterSpacing: 0.8 },
  stepLabelActive: { color: Colors.white },
  stepLine: { flex: 1, height: 2, backgroundColor: Colors.whiteAlpha08, marginTop: 12, marginHorizontal: -8 },
  stepLineActive: { backgroundColor: Colors.accent },

  // Section Box
  sectionBox: { borderWidth: 1, marginBottom: 12, backgroundColor: Colors.bgCard, borderRadius: Radius.card, borderColor: Colors.border, ...Elevation.card },
  sectionBoxHeader: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderLeftWidth: 3, borderLeftColor: Colors.accent, borderBottomColor: Colors.border, borderTopLeftRadius: Radius.card - 1, borderTopRightRadius: Radius.card - 1 },
  sectionBoxTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.white, letterSpacing: 1, flex: 1 },
  sectionBoxBody: { padding: 14 },

  // Labels
  sectionLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size10, color: Colors.white, letterSpacing: 1.2, marginBottom: 8 },
  fieldHint: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.iconMuted, marginBottom: 8, lineHeight: 16 },
  deliveryPreview: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, backgroundColor: Colors.infoBlueAlpha08, borderWidth: 1, borderColor: Colors.infoBlueAlpha20, borderRadius: 8, padding: 10 },
  deliveryPreviewText: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.paleBlue_93c5fd, flex: 1, lineHeight: 17 },
  fieldHintRed: { fontFamily: FontFamily.regular, fontSize: FontSize.size10, color: Colors.accent, marginBottom: 8 },

  // Input
  input: { backgroundColor: Colors.deepBlue_1a1a22, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha08, paddingHorizontal: 14, paddingVertical: 12, fontFamily: FontFamily.medium, fontSize: FontSize.size14, color: Colors.white, marginBottom: 0 },
  inlineError: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.error, marginTop: 4 },

  // PickerField (Make/Model search-or-type sheet — F26)
  pickerFieldInput: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pickerFieldValue: { fontFamily: FontFamily.medium, fontSize: FontSize.size14, color: Colors.white, flex: 1 },
  pickerFieldPlaceholder: { fontFamily: FontFamily.medium, fontSize: FontSize.size14, color: Colors.textMuted, flex: 1 },
  pickerSearchInput: { backgroundColor: Colors.deepBlue_1a1a22, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha08, paddingHorizontal: 14, paddingVertical: 12, fontFamily: FontFamily.medium, fontSize: FontSize.size14, color: Colors.white, marginBottom: 10 },
  pickerOptionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: Colors.whiteAlpha06 },
  pickerOptionText: { fontFamily: FontFamily.medium, fontSize: FontSize.size14, color: Colors.white, flex: 1 },
  pickerEmptyText: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, color: Colors.textSecondary, textAlign: 'center', paddingVertical: 20 },

  // Locate Me button (F30)
  locateMeBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: Colors.accentSubtle, backgroundColor: Colors.accentAlpha10 },
  locateMeBtnText: { fontFamily: FontFamily.semiBold, fontSize: FontSize.xs, color: Colors.accent },

  // DVLA
  vrmRow: { flexDirection: 'row', gap: 8, alignItems: 'stretch' },
  vrmInput: { flex: 1, backgroundColor: Colors.lightYellow, borderRadius: Radius.inline, paddingHorizontal: 16, fontFamily: FontFamily.black, fontSize: FontSize.size22, color: Colors.black, letterSpacing: 2 } as any,
  vrmBtn: { backgroundColor: Colors.accent, borderRadius: Radius.inline, paddingHorizontal: 14, justifyContent: 'center', alignItems: 'center', minWidth: 120 },
  vrmBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.onAccent, letterSpacing: 0.8 },
  dvlaSuccess: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, padding: 10, backgroundColor: Colors.accentGreenAlpha08, borderRadius: 8, borderWidth: 1, borderColor: Colors.accentGreenAlpha20 },
  dvlaSuccessText: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.accentGreen, flex: 1 },
  dvlaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 0, marginBottom: 12 },
  dvlaField: { width: '50%', paddingVertical: 8, paddingRight: 8 },
  dvlaFieldLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.iconMuted, letterSpacing: 1, marginBottom: 3 },
  dvlaFieldValue: { fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.white },
  motHistoryBox: { marginTop: 12, padding: 12, borderRadius: Radius.inline, backgroundColor: Colors.infoBlueAlpha08, borderWidth: 1, borderColor: Colors.infoBlueAlpha20 },
  motHistoryTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.infoBlue, letterSpacing: 1, marginBottom: 8 },
  motHistoryRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6 },
  motHistoryDate: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.white },
  motHistoryMeta: { fontFamily: FontFamily.regular, fontSize: FontSize.size9, color: Colors.iconMuted, marginTop: 2 },
  motHistoryBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  motHistoryBadgePass: { backgroundColor: Colors.accentGreenAlpha20 },
  motHistoryBadgeFail: { backgroundColor: Colors.errorAlpha20 },
  motHistoryBadgeText: { fontFamily: FontFamily.bold, fontSize: FontSize.size8, color: Colors.white, letterSpacing: 0.5 },

  // Pills
  pill: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, backgroundColor: Colors.whiteAlpha04, borderWidth: 1, borderColor: Colors.whiteAlpha08 },
  pillActive: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  pillText: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.textSecondary },
  pillTextActive: { color: Colors.onAccent },
  zoneChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  zoneHint: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.iconMuted, marginTop: 6, lineHeight: 16 },

  // Yes/No
  yesno: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 8, backgroundColor: Colors.whiteAlpha04, borderWidth: 1, borderColor: Colors.whiteAlpha08 },
  yesnoActive: { backgroundColor: Colors.accentAlpha15, borderColor: Colors.accent },
  yesnoText: { fontFamily: FontFamily.bold, fontSize: FontSize.size12, color: Colors.textSecondary },
  yesnoTextActive: { color: Colors.white },

  // AI
  aiBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: Colors.accent, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, marginBottom: 8 },
  aiBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.onAccent, letterSpacing: 0.8 },

  // Legal
  warnText: { fontFamily: FontFamily.regular, fontSize: FontSize.size12, color: Colors.warning, lineHeight: 18, marginBottom: 14, padding: 10, backgroundColor: Colors.warningAlpha08, borderRadius: 8 },
  declRow: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', padding: 12, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha08, backgroundColor: Colors.whiteAlpha02, marginTop: 8 },
  declRowActive: { borderColor: Colors.accentAlpha40, backgroundColor: Colors.accentAlpha05 },
  checkbox: { width: 20, height: 20, borderRadius: 4, borderWidth: 2, borderColor: Colors.iconMuted, alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginTop: 2 },
  checkboxActive: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  declText: { fontFamily: FontFamily.regular, fontSize: FontSize.size12, color: Colors.textSecondary, lineHeight: 18, flex: 1 },

  // Photo
  photoTracker: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  photoTrackerLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size12, color: Colors.white },
  photoTrackerCount: { fontFamily: FontFamily.bold, fontSize: FontSize.size12, color: Colors.accent },
  photoTrackerBar: { height: 4, backgroundColor: Colors.whiteAlpha10, borderRadius: 2, marginBottom: 8 },
  photoTrackerFill: { height: 4, backgroundColor: Colors.accent, borderRadius: 2 },
  photoTrackerHint: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.iconMuted, marginBottom: 16 },
  // Below the photo minimum the hint stops being coaching and becomes the
  // reason Next is disabled, so it carries the warning colour instead of muted.
  photoTrackerHintBlocking: { color: Colors.warning },
  photoTrackerCountShort: { color: Colors.warning },
  photoTabs: { flexDirection: 'row', gap: 0, marginBottom: 14, backgroundColor: Colors.bgSecondaryAlt, borderRadius: Radius.inline, padding: 3 },
  photoTab: { flex: 1, paddingVertical: 8, alignItems: 'center', borderRadius: 8 },
  photoTabActive: { backgroundColor: Colors.accent },
  photoTabText: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.iconMuted },
  photoTabTextActive: { color: Colors.onAccent },
  proTip: { flexDirection: 'row', gap: 8, backgroundColor: Colors.infoBlueAlpha08, borderWidth: 1, borderColor: Colors.infoBlueAlpha20, borderRadius: Radius.inline, padding: 10, marginBottom: 14 },
  proTipText: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.paleBlue_93c5fd, lineHeight: 16, flex: 1 },
  uploadZone: { borderWidth: 1, borderColor: Colors.whiteAlpha10, borderStyle: 'dashed', borderRadius: Radius.inline, alignItems: 'center', justifyContent: 'center', paddingVertical: 36, gap: 8 },
  uploadZoneTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.base, color: Colors.white },
  uploadZoneHint: { fontFamily: FontFamily.regular, fontSize: FontSize.size12, color: Colors.iconMuted },
  uploadZoneFormats: { fontFamily: FontFamily.regular, fontSize: FontSize.size10, color: Colors.textMuted },
  photoGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photoThumb: { width: (SW - 32 - 24) / 4, aspectRatio: 1, borderRadius: 8, overflow: 'hidden', backgroundColor: Colors.deepBlue_1a1a22 },
  photoThumbImg: { width: '100%', height: '100%' },
  coverBadge: { position: 'absolute', bottom: 4, left: 4, backgroundColor: Colors.accent, paddingHorizontal: 4, paddingVertical: 2, borderRadius: 3 },
  coverBadgeText: { fontFamily: FontFamily.bold, fontSize: FontSize.size7, color: Colors.onAccent },
  photoRemoveBtn: { position: 'absolute', top: 3, right: 3, width: 16, height: 16, borderRadius: 8, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center' },
  photoProgressBar: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 4, backgroundColor: 'rgba(0,0,0,0.4)' },
  photoProgressFill: { height: 4, backgroundColor: Colors.accent ?? Colors.accent, borderRadius: 0 },

  // Damage Map
  dmgForm: { backgroundColor: Colors.bgSecondaryAlt, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.accentAlpha20, padding: 14, marginBottom: 12 },
  dmgFormTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.textSecondary, marginBottom: 12 },
  dmgRecord: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: Colors.whiteAlpha03, borderRadius: 8, padding: 10, marginBottom: 6 },
  dmgRecordZone: { fontFamily: FontFamily.bold, fontSize: FontSize.size12, color: Colors.white, marginBottom: 2 },
  dmgRecordMeta: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.iconMuted },

  // Pricing
  valuationLoadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  valuationStatusText: { fontFamily: FontFamily.medium, fontSize: FontSize.xs, color: Colors.textSecondary, flex: 1 },
  valuationNotice: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, padding: 10, borderRadius: 8, backgroundColor: Colors.warningAlpha08, borderWidth: 1, borderColor: Colors.warningAlpha15 },
  valuationNoticeText: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary, lineHeight: 17, flex: 1 },
  valuationGrid: { flexDirection: 'row', gap: 10, marginTop: 6 },
  valuationCard: { flex: 1, minHeight: 142, padding: 12, borderRadius: 12, backgroundColor: Colors.whiteAlpha03, borderWidth: 1, borderColor: Colors.whiteAlpha08 },
  valuationCardSelected: { borderColor: Colors.infoBlue, backgroundColor: Colors.infoBlueAlpha08 },
  valuationCardSelectedAuction: { borderColor: Colors.lightOrange_f97316, backgroundColor: 'rgba(249,115,22,0.08)' },
  valuationCardLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size8, color: Colors.iconMuted, letterSpacing: 0.8, lineHeight: 13 },
  valuationRetailPrice: { fontFamily: FontFamily.extraBold, fontSize: FontSize.size22, color: Colors.infoBlueLight, marginTop: 6 },
  valuationAuctionPrice: { fontFamily: FontFamily.extraBold, fontSize: FontSize.size22, color: Colors.lightOrange_fb923c, marginTop: 6 },
  valuationCardHint: { fontFamily: FontFamily.regular, fontSize: FontSize.size9, color: Colors.textSecondary, lineHeight: 14, marginTop: 4, flex: 1 },
  valuationApplyText: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.infoBlueLight, marginTop: 8 },
  valuationEvidenceText: { fontFamily: FontFamily.regular, fontSize: FontSize.size9, color: Colors.iconMuted, lineHeight: 15, marginTop: 10 },
  priceInputWrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.deepBlue_1a1a22, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha08, paddingHorizontal: 14, height: 52, marginBottom: 0 },
  priceInputWrapActive: { borderColor: Colors.accentAlpha40, backgroundColor: Colors.accentAlpha04 },
  priceCurrency: { fontFamily: FontFamily.bold, fontSize: FontSize.md, color: Colors.textSecondary, marginRight: 6 },
  priceInput: { flex: 1, fontFamily: FontFamily.bold, fontSize: FontSize.xl, color: Colors.white },
  priceRangeBar: { height: 6, backgroundColor: Colors.warningAlpha15, borderRadius: 3, marginBottom: 0 },
  priceRangeFill: { height: 6, width: '100%', backgroundColor: Colors.warning, borderRadius: 3 },
  priceRangeLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.xs },

  // Badge Cards
  badgeCard: { backgroundColor: Colors.bgSecondaryAlt, borderRadius: 14, borderWidth: 1, borderColor: Colors.whiteAlpha06, padding: 14, position: 'relative', overflow: 'hidden' },
  badgeSelected: { position: 'absolute', top: 8, right: 8, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  badgeSelectedText: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.onAccent, letterSpacing: 0.8 },
  badgePopular: { position: 'absolute', top: 0, right: 0, backgroundColor: Colors.infoBlue, paddingHorizontal: 8, paddingVertical: 4, borderBottomLeftRadius: 8 },
  badgePopularText: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.onAccent },
  radioCircle: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: Colors.iconMuted, alignItems: 'center', justifyContent: 'center' },
  badgeLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size14, marginBottom: 2 },
  badgePrice: { fontFamily: FontFamily.extraBold, fontSize: FontSize.size22, marginBottom: 2 },
  badgeSub: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.iconMuted },
  badgeFeatureText: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary },

  // Review
  reviewHeading: { fontFamily: FontFamily.extraBold, fontSize: FontSize.size22, color: Colors.white, marginBottom: 16 },
  reviewEditBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: 10, borderRadius: Radius.chip, borderWidth: 1.5, borderBottomWidth: 3, borderColor: Colors.accent, backgroundColor: Colors.bgCard },
  reviewEditText: { fontFamily: FontFamily.bold, fontSize: FontSize.size10, color: Colors.accent },
  reviewGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 0 },
  reviewCell: { width: '50%', paddingVertical: 8, paddingRight: 8 },
  reviewCellLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.iconMuted, letterSpacing: 1, marginBottom: 3 },
  reviewCellValue: { fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.paleBlue_c0c0cb },
  reviewFeatureChip: { paddingHorizontal: 10, paddingVertical: 4, backgroundColor: Colors.whiteAlpha06, borderRadius: Radius.inline },
  reviewFeatureChipText: { fontFamily: FontFamily.medium, fontSize: FontSize.size10, color: Colors.textSecondary },

  // Auction Schedule
  auctionModeBtn: { flex: 1, backgroundColor: Colors.whiteAlpha03, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha08, padding: 14, alignItems: 'flex-start', gap: 4 },
  auctionModeBtnActive: { borderColor: Colors.lightOrange_f97316, backgroundColor: 'rgba(249,115,22,0.08)' },
  auctionModeBtnIcon: { fontSize: FontSize.xl, marginBottom: 4 },
  auctionModeBtnTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.white, marginBottom: 2 },
  auctionModeBtnHint: { fontFamily: FontFamily.regular, fontSize: FontSize.size10, color: Colors.iconMuted },

  // Body type pill with icon stacked
  bodyTypePill: { alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, gap: 4 },

  // HPI callout in review
  hpiCallout: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(59,130,246,0.07)', borderWidth: 1, borderColor: Colors.infoBlueAlpha20, borderRadius: Radius.inline, padding: 14, marginBottom: 12, gap: 12 },
  hpiCalloutIcon: { width: 44, height: 44, borderRadius: Radius.inline, backgroundColor: Colors.infoBlueAlpha12, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  hpiCalloutTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.size14, color: Colors.white, marginBottom: 3 },
  hpiCalloutSub: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary, lineHeight: 16 },
  hpiCalloutBadge: { backgroundColor: Colors.infoBlueAlpha15, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4, flexShrink: 0 },
  hpiCalloutPrice: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.infoBlueLight },

  // Bottom Bar
  bottomBar: { position: 'absolute', bottom: 0, left: 0, right: 0, paddingHorizontal: 16, paddingTop: 12, backgroundColor: Colors.bgPrimary, borderTopWidth: 1, borderTopColor: Colors.whiteAlpha05, flexDirection: 'row', gap: 10 },
  backBtnSm: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, borderRadius: Radius.inline, borderWidth: 1, minHeight: 52, backgroundColor: Colors.bgCard, borderColor: Colors.borderHi, borderBottomWidth: 3, ...Elevation.card },
  backBtnSmText: { fontFamily: FontFamily.bold, fontSize: FontSize.size12, color: Colors.white },
  nextBtn: { flex: 1, backgroundColor: Colors.accent, borderRadius: Radius.inline, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', borderBottomWidth: 3, borderBottomColor: Colors.accentDark, ...Elevation.neon, minHeight: 52 },
  nextBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.onAccent, letterSpacing: 0.8 },
  publishBtn: { backgroundColor: Colors.accentGreen, borderBottomColor: Colors.blackAlpha45 },
});
