import React, { useCallback, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@/components/BrandIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { apiClient } from '../../lib/apiClient';
import { Colors, themeStatusBarStyle } from '../../constants/colors';
import { FontFamily, FontSize } from '../../constants/typography';
import { Elevation, Radius } from '../../constants/spacing';
import { MainStackParamList } from '../../navigation/MainStackNavigator';
import { CounterLedger } from '../../components/offers/CounterLedger';
import { SaleCancellationSheet } from '../../components/SaleCancellationSheet';
import { CompletePurchaseButton } from '../../components/purchases/CompletePurchaseButton';

import { IconButton } from '../../components/IconButton';
import { BottomSheet } from '../../components/BottomSheet';
import { ErrorBanner } from '../../components/ui/ErrorBanner';
import { dealerCounterState, validateDealerCounter } from '../../lib/dealerCounterResponse';
import { HamburgerButton } from '../../components/HamburgerButton';
type NavProp = NativeStackNavigationProp<MainStackParamList>;

// ─────────────────────────── interfaces ───────────────────────────

type OfferStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'COUNTERED' | 'WITHDRAWN' | 'CANCELLED';

interface Offer {
  id: string;
  amount: number;
  status: OfferStatus;
  counterAmount?: number | null;
  sellerCounterAmount?: number | null;
  buyerCounterAmount?: number | null;
  counterAttemptsBuyer?: number | null;
  counterAttemptsSeller?: number | null;
  counterExpiresAt?: string | null;
  lastCounteredBy?: 'BUYER' | 'SELLER' | null;
  listingId?: string;
  sellerId?: string;
  createdAt?: string;
  updatedAt?: string;
  listing?: {
    id?: string;
    title?: string;
    price?: number;
    images?: string[];
    status?: string;
  };
  seller?: {
    id?: string;
    firstName?: string;
    lastName?: string;
    dealerProfile?: { companyName?: string } | null;
  };
}

interface MyOffersResponse {
  success: boolean;
  data: Offer[];
}

// ─────────────────────────── helpers ──────────────────────────────

const formatPrice = (amount: number): string =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(Number(amount));

const timeAgo = (iso?: string): string => {
  if (!iso) return '';
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  return `${diffDays}d ago`;
};

// ─────────────────────── status config ────────────────────────────

const STATUS_CONFIG: Record<
  OfferStatus,
  {
    leftBorder: string;
    chipBg: string;
    chipText: string;
    chipLabel: string;
  }
> = {
  PENDING: {
    leftBorder: Colors.warning,
    chipBg: Colors.warningAlpha15,
    chipText: Colors.warning,
    chipLabel: 'PENDING',
  },
  COUNTERED: {
    leftBorder: Colors.accent,
    chipBg: Colors.accentAlpha12,
    chipText: Colors.accent,
    chipLabel: 'COUNTER-OFFER',
  },
  ACCEPTED: {
    leftBorder: Colors.success,
    chipBg: Colors.successAlpha15,
    chipText: Colors.success,
    chipLabel: 'ACCEPTED',
  },
  REJECTED: {
    leftBorder: Colors.textMuted,
    chipBg: Colors.whiteAlpha06,
    chipText: Colors.textMuted,
    chipLabel: 'REJECTED',
  },
  WITHDRAWN: {
    // textMuted (not textDisabled) — readable status label, not a disabled
    // control (mobile-ui-ux-audit.md contrast finding).
    leftBorder: Colors.textMuted,
    chipBg: Colors.whiteAlpha04,
    chipText: Colors.textMuted,
    chipLabel: 'WITHDRAWN',
  },
  CANCELLED: {
    leftBorder: Colors.textMuted,
    chipBg: Colors.whiteAlpha04,
    chipText: Colors.textMuted,
    chipLabel: 'CANCELLED',
  },
};

// ═══════════════════════════ COMPONENT ════════════════════════════

export const DealerMyOffersScreen: React.FC = () => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NavProp>();
  const route = useRoute<RouteProp<MainStackParamList, 'DealerMyOffers'>>();
  // Opened from the hub's Bids & offers switch: show the same switch here so
  // the dealer can return to Auction bids, matching the website.
  const fromBidsOffers = route.params?.fromBidsOffers === true;

  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [counterOffer, setCounterOffer] = useState<Offer | null>(null);
  const [counterAmount, setCounterAmount] = useState('');
  const [counterError, setCounterError] = useState<string | null>(null);
  const [counterBusy, setCounterBusy] = useState(false);
  const counterLock = useRef(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const requestGeneration = useRef(0);
  const [cancelOffer, setCancelOffer] = useState<Offer | null>(null);

  const fetchData = useCallback(async () => {
    const generation = ++requestGeneration.current;
    setRefreshing(true);
    try {
      const res = await apiClient<MyOffersResponse>('/offers/my');
      if (!res?.success || !Array.isArray(res.data)) throw new Error('Could not load offers.');
      if (generation !== requestGeneration.current) return;
      setOffers(res.data);
      setFetchError(null);
    } catch {
      if (generation === requestGeneration.current) setFetchError('Could not refresh offers. Please try again.');
    } finally {
      if (generation === requestGeneration.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useFocusEffect(useCallback(() => {
    void fetchData();
    return () => { requestGeneration.current++; };
  }, [fetchData]));

  const openCounter = useCallback((offer: Offer) => {
    setCounterOffer(offer);
    setCounterAmount('');
    setCounterError(null);
  }, []);

  const submitCounter = async () => {
    if (!counterOffer || counterLock.current) return;
    try {
      validateDealerCounter(counterOffer, counterAmount);
    } catch (err) {
      setCounterError(err instanceof Error ? err.message : 'Enter a valid amount.');
      return;
    }
    counterLock.current = true;
    setCounterBusy(true);
    setActionLoading(counterOffer.id);
    setCounterError(null);
    try {
      // Recheck after the form was opened: the seller may have changed/closed it.
      requestGeneration.current++;
      const latest = await apiClient<MyOffersResponse>('/offers/my');
      if (!latest?.success || !Array.isArray(latest.data)) throw new Error('Could not verify this offer. Please try again.');
      setOffers(latest.data);
      const current = latest.data.find(offer => offer.id === counterOffer.id);
      if (!current) throw new Error('This offer is no longer available.');
      if (Number(current.sellerCounterAmount ?? current.counterAmount) !== Number(counterOffer.sellerCounterAmount ?? counterOffer.counterAmount)) {
        throw new Error('The seller’s counter changed. Close this form and review the latest amount.');
      }
      const amount = validateDealerCounter(current, counterAmount);
      const response = await apiClient<{ success: boolean; data: Offer }>(
        `/offers/${encodeURIComponent(current.id)}/respond-counter`,
        { method: 'PATCH', body: JSON.stringify({ status: 'COUNTERED', counterAmount: amount }) },
      );
      if (!response?.success || !response.data?.id) throw new Error('Could not confirm the counter was sent. Refresh your offers before trying again.');
      // Keep the authoritative COUNTERED/BUYER state; do not change it to PENDING.
      setOffers(previous => previous.map(offer => offer.id === current.id ? { ...offer, ...response.data } : offer));
      setCounterOffer(null);
      setCounterAmount('');
      await fetchData();
    } catch (err) {
      setCounterError(err instanceof Error ? err.message : 'Could not send your counter. Please try again.');
    } finally {
      counterLock.current = false;
      setCounterBusy(false);
      setRefreshing(false);
      setActionLoading(null);
    }
  };

  // ─────────────── actions ────────────────
  // Wrapped in useCallback (stable deps: fetchData/navigation only) so the
  // hoisted renderOfferCard renderItem below can carry a stable identity
  // instead of recreating on every render (mobile-audit.md P3/P4 pattern).

  // CarMazium doesn't collect payment for classified-listing sales — buyer and
  // seller agree price/delivery directly between themselves (confirmed against
  // the web dashboard's identical accepted-offer copy, which has no payment step
  // either, just "Contact the seller to complete the purchase"). Once an offer
  // is ACCEPTED, the only action here is opening a chat with the seller.
  const handleMessageSeller = useCallback(async (offer: Offer) => {
    const participantId = offer.sellerId ?? offer.seller?.id;
    if (!participantId) {
      Alert.alert('Unable to open chat', 'Seller information is not available.');
      return;
    }
    setActionLoading(offer.id);
    try {
      const res = await apiClient<{ success: boolean; data: { id: string } }>(
        '/chat/rooms',
        {
          method: 'POST',
          body: JSON.stringify({
            participantId,
            listingId: offer.listing?.id ?? offer.listingId,
          }),
        },
      );
      if (res?.success && res.data?.id) {
        navigation.navigate('ChatScreen', { threadId: res.data.id });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Please try again.';
      Alert.alert('Could not open chat', message);
    } finally {
      setActionLoading(null);
    }
  }, [navigation]);

  const handleWithdraw = useCallback((offer: Offer) => {
    Alert.alert(
      'Withdraw Offer',
      `Withdraw your offer of ${formatPrice(offer.amount)}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Withdraw',
          style: 'destructive',
          onPress: async () => {
            setActionLoading(offer.id);
            try {
              await apiClient(`/offers/${offer.id}/withdraw`, { method: 'PATCH' });
              await fetchData();
            } catch (err) {
              const message = err instanceof Error ? err.message : 'Something went wrong.';
              Alert.alert('Action Failed', message);
            } finally {
              setActionLoading(null);
            }
          },
        },
      ],
    );
  }, [fetchData]);

  const handleCounterRespond = useCallback(async (
    offer: Offer,
    status: 'ACCEPTED' | 'REJECTED',
  ) => {
    const label = status === 'ACCEPTED' ? 'accept' : 'decline';
    Alert.alert(
      status === 'ACCEPTED' ? 'Accept Counter-Offer' : 'Decline Counter-Offer',
      `Are you sure you want to ${label} the seller's counter of ${formatPrice((offer.sellerCounterAmount ?? offer.counterAmount) ?? 0)}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: status === 'ACCEPTED' ? 'Accept' : 'Decline',
          style: status === 'ACCEPTED' ? 'default' : 'destructive',
          onPress: async () => {
            setActionLoading(offer.id);
            try {
              await apiClient(`/offers/${offer.id}/respond-counter`, {
                method: 'PATCH',
                body: JSON.stringify({ status }),
              });
              await fetchData();
            } catch (err) {
              const message = err instanceof Error ? err.message : 'Something went wrong.';
              Alert.alert('Action Failed', message);
            } finally {
              setActionLoading(null);
            }
          },
        },
      ],
    );
  }, [fetchData]);

  // ─────────────── computed ───────────────

  const counteredPending = offers.filter((o) => dealerCounterState(o).canRespond).length;

  // ─────────────── render helpers ─────────────────────

  const renderSkeleton = () =>
    Array.from({ length: 3 }).map((_, i) => (
      <View key={`sk-${i}`} style={styles.skeletonCard} />
    ));

  const renderEmptyState = () => (
    <View style={styles.emptyState}>
      <Ionicons name="document-text-outline" size={40} color={Colors.textMuted} />
      <Text style={styles.emptyTitle}>No offers sent yet</Text>
      <Text style={styles.emptySub}>
        Offers your dealership makes on listings will appear here
      </Text>
      <TouchableOpacity
        style={styles.emptyCtaBtn}
        activeOpacity={0.85}
        onPress={() => navigation.navigate('Search')}
      >
        <Text style={styles.emptyCtaBtnText}>Browse cars</Text>
      </TouchableOpacity>
    </View>
  );

  const renderOfferCard = useCallback(({ item: offer }: { item: Offer }) => {
    const cfg = STATUS_CONFIG[offer.status] ?? STATUS_CONFIG.PENDING;
    const isActioning = actionLoading === offer.id;
    const listingTitle = offer.listing?.title ?? 'Vehicle listing';
    const isCountered = offer.status === 'COUNTERED';
    const counterState = dealerCounterState(offer);
    const displayCounterAmount = offer.sellerCounterAmount ?? offer.counterAmount;
    const counterDiff =
      isCountered && displayCounterAmount != null
        ? displayCounterAmount - offer.amount
        : null;

    return (
      <View
        style={[
          styles.offerCard,
          { borderLeftColor: cfg.leftBorder },
          isActioning && { opacity: 0.5 },
        ]}
      >
        {/* Status chip */}
        <View style={styles.cardTopRow}>
          <Text style={styles.listingTitle} numberOfLines={1}>{listingTitle}</Text>
          <View style={[styles.statusChip, { backgroundColor: cfg.chipBg }]}>
            <Text style={[styles.statusChipText, { color: cfg.chipText }]}>
              {cfg.chipLabel}
            </Text>
          </View>
        </View>

        {/* Your offer */}
        <View style={styles.offerAmountSection}>
          <Text style={styles.offerLabel}>YOUR OFFER</Text>
          <Text style={styles.offerAmount}>{formatPrice(offer.amount)}</Text>
        </View>

        {/* Counter-offer section */}
        {isCountered && displayCounterAmount != null && (
          <View style={styles.counterSection}>
            <View style={styles.counterHeader}>
              <Ionicons name="pricetag-outline" size={13} color={Colors.warning} />
              <Text style={styles.counterLabel}>SELLER’S COUNTER</Text>
            </View>
            <View style={styles.counterAmountRow}>
              <Text style={styles.counterAmount}>{formatPrice(displayCounterAmount)}</Text>
              {counterDiff != null && (
                <Text
                  style={[
                    styles.counterDiff,
                    { color: counterDiff > 0 ? Colors.accent : Colors.success },
                  ]}
                >
                  {counterDiff > 0 ? `+${formatPrice(counterDiff)}` : formatPrice(counterDiff)}{' '}
                  vs your offer
                </Text>
              )}
            </View>
          </View>
        )}

        {/* Negotiation history — visible whenever any counter has occurred */}
        {(offer.sellerCounterAmount != null ||
          offer.buyerCounterAmount != null ||
          offer.counterAmount != null) && (
          <CounterLedger
            offer={{
              amount: offer.amount,
              createdAt: offer.createdAt,
              updatedAt: offer.updatedAt,
              status: offer.status,
              sellerCounterAmount: offer.sellerCounterAmount,
              buyerCounterAmount: offer.buyerCounterAmount,
              counterAmount: offer.counterAmount,
              counterAttemptsBuyer: offer.counterAttemptsBuyer,
              counterAttemptsSeller: offer.counterAttemptsSeller,
              lastCounteredBy: offer.lastCounteredBy,
              counterExpiresAt: offer.counterExpiresAt,
            }}
            viewerRole="BUYER"
          />
        )}

        {/* Time */}
        <Text style={styles.timeText}>{timeAgo(offer.createdAt)}</Text>

        {/* Actions: PENDING — withdraw */}
        {offer.status === 'PENDING' && (
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionBtnWithdraw]}
              activeOpacity={0.75}
              onPress={() => handleWithdraw(offer)}
              disabled={isActioning}
            >
              <Text style={styles.actionBtnWithdrawText}>Withdraw</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Actions: ACCEPTED — no in-app payment; contact the seller directly */}
        {offer.status === 'ACCEPTED' && (
          <>
            <Text style={styles.acceptedStatusText}>
              Your offer of {formatPrice(offer.amount)} was accepted! Arrange payment and collection
              with the seller; once paid, either of you can complete the sale.
            </Text>
            {offer.listing?.status === 'OFFER_ACCEPTED' && !!(offer.listing?.id || offer.listingId) && (
              <CompletePurchaseButton listingId={(offer.listing?.id || offer.listingId)!} onCompleted={() => void fetchData()} />
            )}
            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={[styles.actionBtn, styles.actionBtnAcceptCounter, { flex: 1 }]}
                activeOpacity={0.75}
                onPress={() => handleMessageSeller(offer)}
                disabled={isActioning}
              >
                <Ionicons name="chatbubble-ellipses-outline" size={14} color={Colors.onAccent} style={{ marginRight: 6 }} />
                <Text style={[styles.actionBtnText, { color: Colors.onAccent }]}>
                  Message Seller
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn, styles.actionBtnDeclineCounter, { flex: 1 }]}
                activeOpacity={0.75}
                onPress={() => setCancelOffer(offer)}
                disabled={isActioning}
              >
                <Text style={[styles.actionBtnText, { color: Colors.accent }]}>Cancel Sale</Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* Actions: COUNTERED — decline / accept counter */}
        {counterState.canRespond && (
          <View style={styles.actionsRow}>
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionBtnDeclineCounter]}
              activeOpacity={0.75}
              onPress={() => handleCounterRespond(offer, 'REJECTED')}
              disabled={isActioning}
            >
              <Text style={[styles.actionBtnText, { color: Colors.accent }]}>
                Decline Counter
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionBtn, styles.actionBtnAcceptCounter]}
              activeOpacity={0.75}
              onPress={() => handleCounterRespond(offer, 'ACCEPTED')}
              disabled={isActioning}
            >
              <Text style={[styles.actionBtnText, { color: Colors.onAccent }]}>
                Accept Counter
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {counterState.canCounter && (
          <TouchableOpacity
            style={[styles.actionBtn, styles.counterBackButton]}
            accessibilityRole="button"
            onPress={() => openCounter(offer)}
            disabled={isActioning}
          >
            <Text style={[styles.actionBtnText, { color: Colors.textPrimary }]}>Counter Back</Text>
          </TouchableOpacity>
        )}
        {counterState.canRespond && counterState.limitReached && (
          <Text style={styles.timeText}>Counter limit reached — Accept or Decline.</Text>
        )}
        {isCountered && offer.lastCounteredBy === 'BUYER' && !counterState.expired && (
          <Text style={styles.timeText}>Awaiting seller’s response to your counter.</Text>
        )}
        {isCountered && counterState.expired && (
          <Text style={styles.timeText}>Counter has expired. Refresh your offers.</Text>
        )}

        {/* REJECTED / WITHDRAWN — terminal state, nothing above renders for
            it, which left the card ending on bare "Xh ago" text with no
            visual weight (matches the same gap fixed on BuyerOffersScreen). */}
        {(offer.status === 'REJECTED' || offer.status === 'WITHDRAWN' || offer.status === 'CANCELLED') && (
          <Text style={styles.closedStatusText}>
            {offer.status === 'REJECTED'
              ? 'This offer was declined by the seller.'
              : 'You withdrew this offer.'}
          </Text>
        )}
      </View>
    );
  }, [actionLoading, handleWithdraw, handleCounterRespond, handleMessageSeller, fetchData, openCounter]);

  // ─────────────── main render ───────────────────────

  return (
    <View style={styles.container}>
      {cancelOffer && (
        <SaleCancellationSheet
          visible={cancelOffer != null}
          listingId={cancelOffer.listing?.id ?? cancelOffer.listingId ?? ''}
          vehicleTitle={cancelOffer.listing?.title ?? 'Vehicle'}
          onClose={() => setCancelOffer(null)}
          onCreated={() => void fetchData()}
        />
      )}
      <BottomSheet
        visible={counterOffer != null}
        onClose={() => { if (!counterLock.current) setCounterOffer(null); }}
        title="Counter Back"
        avoidKeyboard
      >
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 14 }}>
          <Text style={styles.counterFormText}>
            {counterOffer?.listing?.title ?? 'Vehicle'} — seller’s counter {formatPrice(Number(counterOffer?.sellerCounterAmount ?? counterOffer?.counterAmount ?? 0))}
          </Text>
          <Text style={styles.counterFormText}>Your counter amount (£)</Text>
          <TextInput
            accessibilityLabel="Your counter amount in pounds"
            style={styles.counterInput}
            value={counterAmount}
            onChangeText={setCounterAmount}
            keyboardType="decimal-pad"
            placeholder="Enter amount"
            placeholderTextColor={Colors.textMuted}
            editable={!counterBusy}
          />
          {counterError && <Text accessibilityRole="alert" style={{ color: Colors.error }}>{counterError}</Text>}
          <TouchableOpacity
            accessibilityRole="button"
            style={[styles.actionBtn, styles.actionBtnAcceptCounter, { flex: 0, minHeight: 48 }]}
            onPress={submitCounter}
            disabled={counterBusy}
          >
            <Text style={[styles.actionBtnText, { color: Colors.onAccent }]}>{counterBusy ? 'Sending…' : 'Send Counter'}</Text>
          </TouchableOpacity>
        </ScrollView>
      </BottomSheet>
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />
      <LinearGradient
        colors={[Colors.accentAlpha06, Colors.groundClear, Colors.bgPrimary]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0, y: 0.5 }}
        style={StyleSheet.absoluteFillObject}
      />

      {/* Safe-area top spacer */}
      <View style={{ height: insets.top }} />

      {/* ── Header ── */}
      <View style={styles.header}>
        <IconButton style={styles.backBtn} icon={<Ionicons name="chevron-back" size={18} color={Colors.white} />} onPress={() => navigation.goBack()} accessibilityLabel="Go back" />

        <Text style={styles.headerTitle}>{fromBidsOffers ? 'Bids & offers' : 'My Offers'}</Text>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {counteredPending > 0 && (
            <View style={styles.counterBadge}>
              <Text style={styles.counterBadgeText}>
                {counteredPending > 99 ? '99+' : counteredPending}
              </Text>
            </View>
          )}
          <HamburgerButton />
        </View>
      </View>

      {fromBidsOffers && (
        <View style={styles.bidsSwitch} accessibilityRole="tablist">
          <TouchableOpacity
            style={styles.bidsSwitchItem}
            accessibilityRole="tab"
            accessibilityState={{ selected: false }}
            onPress={() => navigation.goBack()}
          >
            <Text style={styles.bidsSwitchText}>Auction bids</Text>
          </TouchableOpacity>
          <View style={[styles.bidsSwitchItem, styles.bidsSwitchItemActive]} accessibilityRole="tab" accessibilityState={{ selected: true }}>
            <Text style={[styles.bidsSwitchText, styles.bidsSwitchTextActive]}>Retail offers</Text>
          </View>
        </View>
      )}

      {fetchError && <ErrorBanner message={fetchError} onRetry={() => void fetchData()} />}
      {/* ── Content ── */}
      {loading ? (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          {renderSkeleton()}
          <View style={{ height: 40 }} />
        </ScrollView>
      ) : (
        // Virtualized — a dealership's sent-offer history can grow large over
        // time, so we only mount rows near the viewport.
        <FlatList
          style={styles.scroll}
          data={offers}
          refreshing={refreshing}
          onRefresh={() => void fetchData()}
          keyExtractor={(o) => o.id}
          renderItem={renderOfferCard}
          ListEmptyComponent={renderEmptyState}
          ListFooterComponent={<View style={{ height: 40 }} />}
          contentContainerStyle={[styles.scrollContent, offers.length === 0 && { flexGrow: 1 }]}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
};

// ═══════════════════════════ STYLES ════════════════════════════════

const styles = StyleSheet.create({
  counterBackButton: { minHeight: 44, marginTop: 10, borderWidth: 1, borderColor: Colors.border },
  counterFormText: { color: Colors.textPrimary, fontSize: FontSize.base, lineHeight: 22 },
  counterInput: { color: Colors.textPrimary, backgroundColor: Colors.inputBg, borderWidth: 1, borderColor: Colors.inputBorder, borderRadius: 12, padding: 14, fontSize: FontSize.base },

  bidsSwitch: { flexDirection: 'row', alignSelf: 'flex-start', marginHorizontal: 20, marginBottom: 10,
    padding: 4, borderRadius: 12, borderWidth: 1, borderColor: Colors.borderSubtle, backgroundColor: Colors.bgCard },
  bidsSwitchItem: { minHeight: 44, paddingHorizontal: 14, borderRadius: 9, justifyContent: 'center' },
  bidsSwitchItemActive: { backgroundColor: Colors.accent },
  bidsSwitchText: { fontFamily: FontFamily.bold, fontSize: 14, color: Colors.textMuted },
  bidsSwitchTextActive: { color: Colors.onAccent },
  container: {
    flex: 1,
    backgroundColor: Colors.bgPrimary,
  },

  // ── Header ──
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 16,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    borderBottomWidth: 2,
    ...Elevation.card,
  },
  headerTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.lg,
    color: Colors.textPrimary,
  },
  headerRight: {
    width: 38,
  },
  counterBadge: {
    minWidth: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  counterBadgeText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.onAccent,
  },

  // ── Scroll ──
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 24,
    paddingTop: 8,
    gap: 16,
  },

  // ── Skeleton ──
  skeletonCard: {
    height: 140,
    borderRadius: Radius.card,
    backgroundColor: Colors.whiteAlpha04,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha04,
  },

  // ── Empty state ──
  emptyState: {
    alignItems: 'center',
    paddingVertical: 72,
    gap: 10,
  },
  emptyTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
    color: Colors.textPrimary,
    marginTop: 4,
  },
  emptySub: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: 32,
  },
  emptyCtaBtn: {
    marginTop: 8,
    paddingHorizontal: 28,
    borderRadius: Radius.inline,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    borderBottomWidth: 3,
    borderBottomColor: Colors.accentDark,
    ...Elevation.neon,
  },
  emptyCtaBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
    color: Colors.onAccent,
  },

  // ── Offer card ──
  offerCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    borderLeftWidth: 3,
    padding: 16,
    gap: 10,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.border,
    ...Elevation.card,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  listingTitle: {
    flex: 1,
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
    color: Colors.textPrimary,
  },
  statusChip: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 20,
    flexShrink: 0,
  },
  statusChipText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    letterSpacing: 0.4,
  },

  // ── Offer amount ──
  offerAmountSection: {
    gap: 2,
  },
  offerLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.textMuted,
    letterSpacing: 1,
  },
  offerAmount: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.xl,
    color: Colors.textPrimary,
  },

  // ── Counter section ──
  counterSection: {
    backgroundColor: Colors.warningAlpha06,
    borderWidth: 1,
    borderColor: Colors.warningAlpha20,
    borderRadius: Radius.inline,
    padding: 12,
    gap: 6,
  },
  counterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  counterLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.warning,
    letterSpacing: 1,
  },
  counterAmountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    flexWrap: 'wrap',
  },
  counterAmount: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.md,
    color: Colors.warning,
  },
  counterDiff: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.xs,
  },

  // ── Time ──
  timeText: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
    alignSelf: 'flex-end',
  },

  // ── Actions ──
  acceptedStatusText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.success,
    lineHeight: 18,
  },
  closedStatusText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
    lineHeight: 18,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  actionBtn: {
    borderRadius: Radius.inline,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    paddingHorizontal: 14,
    minHeight: 36,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.borderHi,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  actionBtnWithdraw: {
    borderColor: Colors.whiteAlpha15,
    backgroundColor: Colors.bgCard,
  },
  actionBtnWithdrawText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.textSecondary,
  },
  actionBtnDeclineCounter: {
    flex: 1,
    borderColor: Colors.accent,
    backgroundColor: Colors.bgCard,
  },
  actionBtnAcceptCounter: {
    flex: 1,
    backgroundColor: Colors.success,
    borderColor: Colors.success,
    borderBottomColor: Colors.blackAlpha45,
  },
  actionBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    letterSpacing: 0.3,
  },
});
