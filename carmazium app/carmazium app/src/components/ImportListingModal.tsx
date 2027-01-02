import React, { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@/components/BrandIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useStripe } from '@stripe/stripe-react-native';
import { Colors, themeStatusBarStyle } from '../constants/colors';
import { FontFamily, FontSize } from '../constants/typography';
import { haptics } from '../lib/haptics';
import { previewImport, importFromUrl, type ScrapedListingPreview } from '../lib/listingsApi';
import { KeyboardStickyView } from './KeyboardStickyView';
import { createPaymentSheet } from '../lib/paymentsApi';
import { formatEngineDisplacement } from '../lib/engineDisplacement';
import { createNativeWorkspaceScope, bindNativeWorkspaceOperations } from '../lib/nativeWorkspaceScope';
import { getDamageCapabilities } from '../lib/damageApi';
import type { DamageCapabilities } from '../lib/damageModelContract';
import { retainImportDamageOrigin, importDamageCreateFields, importBodyOptions, importBodyLabel, normalizeImportBodySuggestion, CARAVAN_IMPORT_GUIDANCE } from '../lib/importDamageDraft';
import { useAuthStore } from '../store/authStore';
import { useWorkspaceStore } from '../store/workspaceStore';
import { ListPickerSheet } from './filters/ListPickerSheet';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { MainStackParamList } from '../navigation/MainStackNavigator';

import { IconButton } from './IconButton';
import { Layout } from '../constants/layout';
// ─── Types ────────────────────────────────────────────────────────────────────

type Step = 1 | 2 | 3;
type BadgeTier = 'BASIC' | 'STANDARD' | 'PREMIUM';

interface Props {
  onClose: () => void;
  onImported?: (listingId: string) => void;
}

// ─── Plan config (matches SellCarFlowScreen) ─────────────────────────────────

const PLANS: Array<{
  tier: BadgeTier;
  label: string;
  price: number;
  sub: string;
  accent: string;
  features: string[];
}> = [
  {
    tier: 'BASIC',
    label: 'Basic',
    price: 1,
    sub: 'Standard listing',
    accent: Colors.white,
    features: ['Standard visibility', 'Offer range system'],
  },
  {
    tier: 'STANDARD',
    label: 'Standard',
    price: 10,
    sub: 'Most popular',
    accent: Colors.infoBlue,
    features: ['Vehicle history report included', 'Standard package badge'],
  },
  {
    tier: 'PREMIUM',
    label: 'Premium',
    price: 25,
    sub: 'Best value',
    accent: Colors.warning,
    features: ['Everything in Standard, including a vehicle history report', 'Premium listing badge and presentation', 'Featured Boost included for 28 days'],
  },
];

const PLATFORM_STYLES: Record<string, { bg: string; text: string; label: string }> = {
  AUTOTRADER: { bg: 'rgba(249,115,22,0.12)', text: Colors.lightOrange_fb923c, label: 'AutoTrader' },
  CARGURUS:   { bg: Colors.infoBlueAlpha12,  text: Colors.infoBlueLight, label: 'CarGurus' },
  CARWOW:     { bg: Colors.successAlpha12,   text: Colors.lightGreen_4ade80, label: 'CarWow' },
};

// ─── Component ────────────────────────────────────────────────────────────────

export const ImportListingModal: React.FC<Props> = props => {
  const owner = useAuthStore(state => state.isAuthenticated ? state.user?.id ?? null : null);
  const loading = useAuthStore(state => state.isLoading);
  const generation = useWorkspaceStore(state => state.generation);
  if (loading || !owner) return null;
  return <ImportListingModalContent key={JSON.stringify([owner, generation])} {...props} />;
};

const ImportListingModalContent: React.FC<Props> = ({ onClose, onImported }) => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const [workspaceScope] = useState(createNativeWorkspaceScope);
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const isCurrent = useCallback(() => {
    const auth = useAuthStore.getState();
    return mounted.current && workspaceScope.isCurrent() && !auth.isLoading && auth.isAuthenticated
      && auth.user?.id === workspaceScope.snapshot.userId;
  }, [workspaceScope]);
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  const operations = useMemo(() => bindNativeWorkspaceOperations(workspaceScope, {
    previewImport, importFromUrl, createPaymentSheet, initPaymentSheet, presentPaymentSheet, getDamageCapabilities,
  }), [workspaceScope, initPaymentSheet, presentPaymentSheet]);
  const [damageOrigin, setDamageOrigin] = useState<DamageCapabilities | null>(null);
  const [capabilityError, setCapabilityError] = useState<string | null>(null);
  const [capabilityRetry, setCapabilityRetry] = useState(0);
  useEffect(() => {
    if (damageOrigin || !isCurrent()) return;
    let active = true;
    setCapabilityError(null);
    void operations.getDamageCapabilities().then(value => {
      const accepted = retainImportDamageOrigin(null, value);
      if (active && isCurrent()) setDamageOrigin(previous => previous ?? accepted);
    }).catch(() => {
      if (active && isCurrent()) setCapabilityError('Vehicle shapes could not be checked. Retry before importing.');
    });
    return () => { active = false; };
  }, [damageOrigin, capabilityRetry, operations, isCurrent]);

  const [step, setStep] = useState<Step>(1);

  // Step 1
  const [url, setUrl] = useState('');
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Step 2
  const [preview, setPreview] = useState<ScrapedListingPreview | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editVrm, setEditVrm] = useState('');
  const [vehicleType, setVehicleType] = useState('');
  const [bodyType, setBodyType] = useState('');
  const [shapePickerOpen, setShapePickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Step 3
  const [importedId, setImportedId] = useState<string | null>(null);
  const [selectedTier, setSelectedTier] = useState<BadgeTier>('BASIC');
  const [activating, setActivating] = useState(false);
  const [reusedDraft, setReusedDraft] = useState(false);

  // ── Step 1 handler ──

  const handleFetch = async () => {
    if (!isCurrent()) return;
    const trimmed = url.trim();
    if (!trimmed) { setFetchError('Paste a listing URL to continue.'); return; }
    if (!trimmed.startsWith('http')) { setFetchError('Enter a valid URL starting with http.'); return; }
    setFetching(true);
    setFetchError(null);
    try {
      const data = await operations.previewImport(trimmed);
      if (!isCurrent()) return;
      setPreview(data);
      setEditTitle(data.title ?? '');
      setEditPrice(data.price ? String(Math.round(data.price)) : '');
      setEditVrm((data.vrm ?? '').toUpperCase());
      setVehicleType(''); setBodyType(normalizeImportBodySuggestion(data.bodyType));
      setStep(2);
    } catch (err: any) {
      if (!isCurrent()) return;
      setFetchError(err?.message ?? 'Could not fetch listing details. Check the URL and try again.');
    } finally {
      if (isCurrent()) setFetching(false);
    }
  };

  // ── Step 2 handler ──

  const handleSave = async () => {
    if (!isCurrent()) return;
    if (!workspaceScope.isCurrent() || !preview) return;
    const price = parseFloat(editPrice.replace(/[^0-9.]/g, ''));
    if (!editPrice.trim() || isNaN(price) || price <= 0) {
      setSaveError('Enter a valid asking price.');
      return;
    }
    if (!editVrm.trim()) {
      setSaveError('Vehicle registration (VRM) is required.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const classification = importDamageCreateFields(damageOrigin, vehicleType, bodyType);
      const res = await operations.importFromUrl({
        url: preview.originalUrl,
        price,
        vrm: editVrm.trim().toUpperCase(),
        title: editTitle.trim() || undefined,
        ...classification,
      });
      if (!isCurrent()) return;
      haptics.success();
      setImportedId(res.id);
      setReusedDraft(res.reusedExistingDraft === true);
      onImported?.(res.id);
      setStep(3);
    } catch (err: any) {
      if (!isCurrent()) return;
      setSaveError(err?.message ?? 'Could not save listing. Please try again.');
    } finally {
      if (isCurrent()) setSaving(false);
    }
  };

  // ── Step 3 handler — activate via Stripe Payment Sheet ──

  const handleActivate = async () => {
    if (!isCurrent() || !importedId) return;
    const plan = PLANS.find(p => p.tier === selectedTier)!;
    setActivating(true);
    try {
      const sheet = await operations.createPaymentSheet({
        listingId: importedId,
        amount: plan.price,
        type: 'LISTING_FEE',
        currency: 'gbp',
        badgeTier: plan.tier,
      });
      if (!isCurrent()) return;
      const { error: initError } = await operations.initPaymentSheet({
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
            primaryText: Colors.white,
            secondaryText: Colors.textSecondary,
            componentText: Colors.white,
            placeholderText: Colors.iconMuted,
            icon: Colors.textSecondary,
            error: Colors.accent,
          },
        },
      });
      if (!isCurrent()) return;
      if (initError) throw new Error(initError.message);
      const { error: presentError } = await operations.presentPaymentSheet();
      if (!isCurrent()) return;
      if (presentError) {
        if (presentError.code !== 'Canceled') throw new Error(presentError.message);
        return; // user cancelled — stay on step 3
      }
      haptics.success();
      Alert.alert('Listing Published!', 'Your imported listing is now live.', [
        { text: 'Done', onPress: () => { if (isCurrent()) onClose(); } },
      ]);
    } catch (err: any) {
      if (!isCurrent()) return;
      Alert.alert('Payment failed', err?.message ?? 'Could not process payment.');
    } finally {
      if (isCurrent()) setActivating(false);
    }
  };

  // ── Helpers ──

  const fmtSpec = (label: string, value?: string | number | null) =>
    value ? { label, value: String(value) } : null;

  const specChips = preview ? [
    fmtSpec('Make', preview.make),
    fmtSpec('Model', preview.model),
    fmtSpec('Year', preview.year),
    fmtSpec('Miles', preview.mileage ? `${preview.mileage.toLocaleString('en-GB')} mi` : null),
    fmtSpec('Fuel', preview.fuelType),
    fmtSpec('Gearbox', preview.transmission),
    fmtSpec('Colour', preview.color),
    fmtSpec('Engine', formatEngineDisplacement(preview.engineSize)),
    fmtSpec('BHP', preview.bhp),
  ].filter(Boolean) as { label: string; value: string }[] : [];

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />
      <View style={st.container}>
        <LinearGradient
          colors={[Colors.infoBlueAlpha06, Colors.groundClear, Colors.bgPrimary]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0, y: 0.5 }}
          style={StyleSheet.absoluteFillObject}
        />
        <View style={{ height: insets.top }} />

        {/* Header */}
        <View style={st.header}>
          <IconButton style={st.closeBtn} icon={<Ionicons name="close" size={18} color={Colors.white} />} onPress={onClose} accessibilityLabel="Close" />
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={st.headerTitle}>Import a Listing</Text>
            <Text style={st.headerSub}>
              {step === 1 ? 'Paste a link from AutoTrader, CarGurus or CarWow'
                : step === 2 ? 'Review and confirm listing details'
                : 'Choose your listing plan'}
            </Text>
          </View>
          <View style={{ width: 38 }} />
        </View>

        {/* Step dots */}
        <View style={st.stepRow}>
          {([1, 2, 3] as Step[]).map(n => (
            <React.Fragment key={n}>
              <View style={[st.stepDot, step >= n && st.stepDotActive]}>
                {step > n
                  ? <Ionicons name="checkmark" size={10} color={Colors.white} />
                  : <Text style={[st.stepDotText, step === n && { color: Colors.onAccent }]}>{n}</Text>
                }
              </View>
              {n < 3 && <View style={[st.stepLine, step > n && st.stepLineActive]} />}
            </React.Fragment>
          ))}
        </View>

        <KeyboardStickyView style={{ flex: 1 }} behavior="padding">
          {/* ── STEP 1 — URL Input ── */}
          {step === 1 && (
            <ScrollView
              contentContainerStyle={[st.body, { paddingBottom: insets.bottom + 32 }]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {/* Platform badges */}
              <View style={st.platformRow}>
                {Object.entries(PLATFORM_STYLES).map(([key, ps]) => (
                  <View key={key} style={[st.platformChip, { backgroundColor: ps.bg }]}>
                    <Text style={[st.platformChipText, { color: ps.text }]}>{ps.label}</Text>
                  </View>
                ))}
              </View>

              {/* URL input */}
              <View style={st.urlInputRow}>
                <Ionicons name="link-outline" size={16} color={Colors.iconMuted} style={{ marginRight: 8 }} />
                <TextInput
                  style={st.urlInput}
                  value={url}
                  onChangeText={v => { setUrl(v); setFetchError(null); }}
                  placeholder="https://www.autotrader.co.uk/car-details/..."
                  placeholderTextColor={Colors.inputPlaceholder}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  returnKeyType="go"
                  onSubmitEditing={handleFetch}
                />
                {url.length > 0 && (
                  <IconButton icon={<Ionicons name="close-circle" size={16} color={Colors.textMuted} />} onPress={() => setUrl('')} accessibilityLabel="Clear" />
                )}
              </View>

              {fetchError && (
                <View style={st.errorBox}>
                  <Ionicons name="alert-circle-outline" size={13} color={Colors.error} />
                  <Text style={st.errorText}>{fetchError}</Text>
                </View>
              )}

              <TouchableOpacity
                style={[st.primaryBtn, (fetching || !url.trim()) && { opacity: 0.5 }]}
                onPress={handleFetch}
                disabled={fetching || !url.trim()}
                activeOpacity={0.85}
              >
                {fetching ? (
                  <ActivityIndicator color={Colors.onAccent} size="small" />
                ) : (
                  <>
                    <Ionicons name="search-outline" size={16} color={Colors.onAccent} />
                    <Text style={st.primaryBtnText}>Fetch Details</Text>
                  </>
                )}
              </TouchableOpacity>
            </ScrollView>
          )}

          {/* ── STEP 2 — Preview & Edit ── */}
          {step === 2 && preview && (
            <ScrollView
              contentContainerStyle={[st.body, { paddingBottom: insets.bottom + 32 }]}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
            >
              {/* Platform badge */}
              {preview.platform && PLATFORM_STYLES[preview.platform] && (
                <View style={[st.platformChip, { backgroundColor: PLATFORM_STYLES[preview.platform].bg, alignSelf: 'flex-start', marginBottom: 12 }]}>
                  <Text style={[st.platformChipText, { color: PLATFORM_STYLES[preview.platform].text }]}>
                    Imported from {PLATFORM_STYLES[preview.platform].label}
                  </Text>
                </View>
              )}

              {/* Image strip */}
              {preview.images.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={[{ marginBottom: 16 }, Layout.hScroll]} contentContainerStyle={{ gap: 8 }}>
                  {preview.images.slice(0, 5).map((img, i) => (
                    <Image
                      key={`img-${i}`}
                      source={{ uri: img }}
                      style={st.previewThumb}
                      contentFit="cover"
                      transition={200}
                      cachePolicy="memory-disk"
                    />
                  ))}
                </ScrollView>
              )}

              {/* Read-only spec chips */}
              {specChips.length > 0 && (
                <View style={{ marginBottom: 20 }}>
                  <Text style={st.sectionLabel}>SCRAPED SPECS</Text>
                  <View style={st.specChipGrid}>
                    {specChips.map(({ label, value }) => (
                      <View key={label} style={st.specChip}>
                        <Text style={st.specChipLabel}>{label}</Text>
                        <Text style={st.specChipValue}>{value}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {/* Editable fields */}
              <Text style={st.sectionLabel}>CONFIRM DETAILS</Text>
              {!damageOrigin && <View style={st.errorBox}>
                <Text style={st.errorText}>{capabilityError ?? 'Checking available vehicle shapes…'}</Text>
                {capabilityError && <TouchableOpacity accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }} onPress={() => setCapabilityRetry(value => value + 1)}><Text style={st.errorText}>Retry shape check</Text></TouchableOpacity>}
              </View>}
              <Text style={st.fieldLabel}>VEHICLE TYPE</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
                {(['CAR', 'MOTORCYCLE', 'HGV'] as const).map(type => <TouchableOpacity key={type} accessibilityRole="button" accessibilityState={{ selected: vehicleType === type }} disabled={saving} onPress={() => {
                  setVehicleType(type);
                  if (type === 'MOTORCYCLE' || !importBodyOptions(damageOrigin, type).includes(bodyType)) setBodyType('');
                }} style={[st.specChip, { minHeight: 44, justifyContent: 'center', borderWidth: vehicleType === type ? 2 : 0, borderColor: Colors.accent }]}>
                  <Text style={st.specChipValue}>{type === 'CAR' ? 'Car / light commercial' : type === 'MOTORCYCLE' ? 'Motorcycle' : 'HGV'}</Text>
                </TouchableOpacity>)}
              </View>
              {vehicleType !== 'MOTORCYCLE' && <>
                <Text style={st.fieldLabel}>BODY SHAPE</Text>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Choose body shape" disabled={!vehicleType || !damageOrigin || saving} style={[st.fieldInput, { minHeight: 44, justifyContent: 'center' }]} onPress={() => setShapePickerOpen(true)}>
                  <Text style={st.specChipValue}>{bodyType && importBodyOptions(damageOrigin, vehicleType).includes(bodyType) ? importBodyLabel(bodyType) : 'Choose body shape'}</Text>
                </TouchableOpacity>
                <ListPickerSheet visible={shapePickerOpen} title="Body shape" options={importBodyOptions(damageOrigin, vehicleType).map(importBodyLabel)} selected={bodyType ? [importBodyLabel(bodyType)] : []} allLabel="Choose body shape" onClose={() => setShapePickerOpen(false)} onChange={values => {
                  setBodyType(importBodyOptions(damageOrigin, vehicleType).find(value => importBodyLabel(value) === values[0]) ?? '');
                }} />
              </>}
              <Text style={st.specChipLabel}>Check the shape yourself; the source advert is only a suggestion.</Text>
              {bodyType === 'CARAVAN' && <View style={{ marginVertical: 12 }}>
                <Text style={st.errorText}>{CARAVAN_IMPORT_GUIDANCE}</Text>
                <TouchableOpacity accessibilityRole="button" style={[st.backLink, { minHeight: 44 }]} onPress={() => {
                  if (!isCurrent()) return;
                  onClose(); navigation.navigate('SellCarFlow', { listingType: 'CLASSIFIED', prefill: { bodyType: 'CARAVAN' } });
                }}><Text style={st.backLinkText}>Open single vehicle listing form</Text></TouchableOpacity>
              </View>}

              <Text style={st.fieldLabel}>TITLE</Text>
              <TextInput
                style={st.fieldInput}
                value={editTitle}
                onChangeText={v => { setEditTitle(v); setSaveError(null); }}
                placeholder="e.g. BMW M4 Competition 2021"
                placeholderTextColor={Colors.inputPlaceholder}
                autoCorrect={false}
              />

              <Text style={st.fieldLabel}>ASKING PRICE (£) *</Text>
              <View style={st.priceRow}>
                <Text style={st.priceCurrency}>£</Text>
                <TextInput
                  style={[st.fieldInput, { flex: 1, marginBottom: 0 }]}
                  value={editPrice}
                  onChangeText={v => { setEditPrice(v); setSaveError(null); }}
                  placeholder="0"
                  placeholderTextColor={Colors.inputPlaceholder}
                  keyboardType="number-pad"
                />
              </View>

              <Text style={[st.fieldLabel, { marginTop: 14 }]}>REGISTRATION (VRM) *</Text>
              <TextInput
                style={st.fieldInput}
                value={editVrm}
                onChangeText={v => { setEditVrm(v.toUpperCase()); setSaveError(null); }}
                placeholder="e.g. AB12 CDE"
                placeholderTextColor={Colors.inputPlaceholder}
                autoCapitalize="characters"
                autoCorrect={false}
              />

              {saveError && (
                <View style={st.errorBox}>
                  <Ionicons name="alert-circle-outline" size={13} color={Colors.error} />
                  <Text style={st.errorText}>{saveError}</Text>
                </View>
              )}

              <TouchableOpacity
                style={[st.primaryBtn, saving && { opacity: 0.6 }]}
                onPress={handleSave}
                disabled={saving || !damageOrigin || bodyType === 'CARAVAN'}
                activeOpacity={0.85}
              >
                {saving ? (
                  <ActivityIndicator color={Colors.onAccent} size="small" />
                ) : (
                  <>
                    <Text style={st.primaryBtnText}>Save as Draft</Text>
                    <Ionicons name="arrow-forward" size={15} color={Colors.onAccent} />
                  </>
                )}
              </TouchableOpacity>

              <TouchableOpacity disabled={saving} onPress={() => setStep(1)} style={st.backLink}>
                <Text style={st.backLinkText}>← Change URL</Text>
              </TouchableOpacity>
            </ScrollView>
          )}

          {/* ── STEP 3 — Plan selection ── */}
          {step === 3 && (
            <ScrollView
              contentContainerStyle={[st.body, { paddingBottom: insets.bottom + 32 }]}
              showsVerticalScrollIndicator={false}
            >
              {/* Success header */}
              <View style={st.successHeader}>
                <View style={st.successIcon}>
                  <Ionicons name="checkmark-circle" size={32} color={Colors.accentGreen} />
                </View>
                <Text style={st.successTitle}>{reusedDraft ? 'Existing draft resumed' : 'Listing saved as draft'}</Text>
                {reusedDraft && <Text style={st.successSub}>Its saved vehicle shape and condition report are unchanged. Review the draft before submitting it.</Text>}
                <Text style={st.successSub}>Choose a plan to make it live, or do it later from My Listings.</Text>
              </View>

              {/* Plan cards */}
              {PLANS.map(plan => {
                const selected = selectedTier === plan.tier;
                return (
                  <TouchableOpacity
                    key={plan.tier}
                    style={[st.planCard, selected && { borderColor: plan.accent, backgroundColor: `${plan.accent}10` }]}
                    onPress={() => setSelectedTier(plan.tier)}
                    activeOpacity={0.8}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                      <View style={[st.planRadio, selected && { backgroundColor: plan.accent, borderColor: plan.accent }]}>
                        {selected && <Ionicons name="checkmark" size={11} color={Colors.white} />}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[st.planLabel, { color: plan.accent }]}>{plan.label}</Text>
                        <Text style={st.planSub}>{plan.sub}</Text>
                      </View>
                      <Text style={[st.planPrice, { color: plan.accent }]}>£{plan.price}</Text>
                    </View>
                    {selected && (
                      <View style={{ marginTop: 10, marginLeft: 40, gap: 3 }}>
                        {plan.features.map(f => (
                          <View key={f} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Ionicons name="checkmark-circle" size={11} color={Colors.accentGreen} />
                            <Text style={st.planFeatureText}>{f}</Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </TouchableOpacity>
                );
              })}

              {/* Activate */}
              <TouchableOpacity
                style={[st.primaryBtn, activating && { opacity: 0.6 }]}
                onPress={handleActivate}
                disabled={activating}
                activeOpacity={0.85}
              >
                {activating ? (
                  <ActivityIndicator color={Colors.onAccent} size="small" />
                ) : (
                  <Text style={st.primaryBtnText}>
                    Activate for £{PLANS.find(p => p.tier === selectedTier)?.price}
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity onPress={onClose} style={st.backLink}>
                <Text style={st.backLinkText}>Do it later — listing saved in My Listings</Text>
              </TouchableOpacity>
            </ScrollView>
          )}
        </KeyboardStickyView>
      </View>
    </Modal>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const st = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bgPrimary },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: 20,
    paddingVertical: 14,
    gap: 8,
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: Colors.whiteAlpha06,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.md,
    color: Colors.white,
    textAlign: 'center',
  },
  headerSub: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    textAlign: 'center',
    marginTop: 2,
    lineHeight: 15,
  },

  // Step indicator
  stepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 48,
    paddingVertical: 10,
  },
  stepDot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.whiteAlpha06,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepDotActive: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  stepDotText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
  },
  stepLine: {
    flex: 1,
    height: 2,
    backgroundColor: Colors.whiteAlpha06,
    marginHorizontal: 6,
  },
  stepLineActive: {
    backgroundColor: Colors.accent,
  },

  // Body
  body: {
    paddingHorizontal: 24,
    paddingTop: 8,
    gap: 0,
  },

  // Platform chips (Step 1)
  platformRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 20,
  },
  platformChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  platformChipText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
  },

  // URL input
  urlInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.inputBg,
    borderWidth: 1,
    borderColor: Colors.inputBorder,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 14,
  },
  urlInput: {
    flex: 1,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size14,
    color: Colors.textPrimary,
  },

  // Step 2 — Preview
  previewThumb: {
    width: 120,
    height: 86,
    borderRadius: 10,
    backgroundColor: Colors.bgTertiary,
  },
  specChipGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  specChip: {
    backgroundColor: Colors.bgTertiary,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha08,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  specChipLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size8,
    color: Colors.textMuted,
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  specChipValue: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.textPrimary,
  },

  // Editable fields
  sectionLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.textMuted,
    letterSpacing: 1,
    marginBottom: 12,
  },
  fieldLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.textMuted,
    letterSpacing: 0.8,
    marginBottom: 6,
    marginTop: 14,
  },
  fieldInput: {
    backgroundColor: Colors.inputBg,
    borderWidth: 1,
    borderColor: Colors.inputBorder,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.base,
    color: Colors.textPrimary,
    marginBottom: 0,
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.inputBg,
    borderWidth: 1,
    borderColor: Colors.inputBorder,
    borderRadius: 10,
    paddingHorizontal: 14,
  },
  priceCurrency: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.md,
    color: Colors.textMuted,
    marginRight: 6,
  },

  // Step 3 — Plan selection
  successHeader: {
    alignItems: 'center',
    paddingVertical: 24,
    gap: 8,
  },
  successIcon: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: Colors.accentGreenAlpha12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  successTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.lg,
    color: Colors.textPrimary,
  },
  successSub: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
    textAlign: 'center',
    lineHeight: 19,
    paddingHorizontal: 16,
  },
  planCard: {
    backgroundColor: Colors.bgSecondary,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha08,
    borderRadius: 14,
    padding: 14,
    marginBottom: 10,
  },
  planRadio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: Colors.whiteAlpha20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
  },
  planSub: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    marginTop: 1,
  },
  planPrice: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.lg,
    flexShrink: 0,
  },
  planFeatureText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
  },

  // Shared
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 50,
    borderRadius: 12,
    backgroundColor: Colors.accent,
    marginTop: 20,
  },
  primaryBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
    color: Colors.onAccent,
    letterSpacing: 0.3,
  },
  backLink: {
    alignItems: 'center',
    paddingVertical: 16,
  },
  backLinkText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    backgroundColor: Colors.errorAlpha08,
    borderWidth: 1,
    borderColor: Colors.errorAlpha20,
    borderRadius: 10,
    padding: 10,
    marginTop: 10,
  },
  errorText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.error,
    flex: 1,
    lineHeight: 17,
  },
});
