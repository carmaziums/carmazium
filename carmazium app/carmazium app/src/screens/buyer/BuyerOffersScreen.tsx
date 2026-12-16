import { AcceptedOfferTransport } from '../../components/marketplace/AcceptedOfferTransport';
import React, { useCallback, useRef, useState } from 'react';
import {
  ActivityIndicator,
  useWindowDimensions,
  Alert,
  Dimensions,
  FlatList,
  Platform,
  RefreshControl,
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
import { useFocusEffect } from '@react-navigation/native';
import { getListingById } from '../../lib/listingsApi';
import { apiClient } from '../../lib/apiClient';
import { Colors, themeStatusBarStyle } from '../../constants/colors';
import { FontFamily, FontSize } from '../../constants/typography';
import { Elevation, Radius } from '../../constants/spacing';
import { ErrorBanner } from '../../components/ui/ErrorBanner';
import { Skeleton } from '../../components/ui/Skeleton';
import { KeyboardStickyView } from '../../components/KeyboardStickyView';
import { CounterLedger } from '../../components/offers/CounterLedger';
import { SaleCancellationSheet } from '../../components/SaleCancellationSheet';
import { CompletePurchaseButton } from '../../components/purchases/CompletePurchaseButton';
import { haptics } from '../../lib/haptics';
import {
  getMyDeliveryRequests,
  createDeliveryRequest,
  cancelDeliveryRequest,
  completeDeliveryRequest,
  type DeliveryRequest,
} from '../../lib/deliveryApi';

import { WebsiteTopBar } from '../../components/WebsiteTopBar';
import { Image } from 'expo-image';
import { Button } from '../../components/Button';
import { BottomSheet } from '../../components/BottomSheet';
import { OUTGOING_OFFER_VIEWS, filterOutgoingOffers, outgoingOfferEmptyMessage, type OutgoingOfferView } from '../../lib/outgoingOfferFilters';
import { IconButton } from '../../components/IconButton';

const { width: SCREEN_WIDTH } = Dimensions.get('window');
// ─────────────────────────── interfaces ───────────────────────────

type OfferStatus = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'COUNTERED' | 'WITHDRAWN' | 'CANCELLED';

interface Offer {
  id: string;
  amount: number;
  message?: string;
  status: OfferStatus;
  // Canonical counter fields — prefer these; fall back to counterAmount for old records
  sellerCounterAmount?: number | null;
  buyerCounterAmount?: number | null;
  lastCounteredBy?: 'BUYER' | 'SELLER' | null;
  counterAmount?: number | null; // legacy — kept for backwards compat
  counterAttemptsBuyer?: number | null;
  counterAttemptsSeller?: number | null;
  counterExpiresAt?: string | null;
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
    deliveryAvailable?: boolean;
    deliveryMaxMiles?: number | null;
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
  new Intl.NumberFormat('en-GB', {style:'currency',currency:'GBP'}).format(Number(amount));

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

// Returns display text + colour for a counter-offer expiry timestamp.
// Returns null when counterExpiresAt is absent (field not sent by older backend versions).
function formatCounterExpiry(
  iso: string | null | undefined,
): { text: string; color: string } | null {
  if (!iso) return null;
  const msLeft = new Date(iso).getTime() - Date.now();
  if (msLeft <= 0) {
    return { text: 'Counter has expired', color: Colors.textMuted };
  }
  const totalMins = Math.floor(msLeft / 60_000);
  if (totalMins < 60) {
    return { text: `Counter expires in ${totalMins}m`, color: Colors.warning };
  }
  const totalHours = Math.floor(totalMins / 60);
  if (totalHours < 24) {
    return { text: `Counter expires in ${totalHours}h`, color: Colors.warning };
  }
  const days = Math.floor(totalHours / 24);
  return {
    text: `Counter expires in ${days} day${days !== 1 ? 's' : ''}`,
    color: Colors.textMuted,
  };
}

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
    // textMuted (not textDisabled) — this is a readable status label, not a
    // disabled control, and textDisabled's contrast is intentionally too low
    // for real text (mobile-ui-ux-audit.md contrast finding).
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

export const BuyerOffersScreen: React.FC<{ navigation?: any }> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const {width,fontScale}=useWindowDimensions();
  const [viewMode,setViewMode]=useState<OutgoingOfferView>('current');
  const [amending,setAmending]=useState<Offer|null>(null);
  const [amendAmount,setAmendAmount]=useState('');
  const [amendMessage,setAmendMessage]=useState('');
  const [amendError,setAmendError]=useState<string|null>(null);
  const [amendBusy,setAmendBusy]=useState(false);
  const amendLock=useRef(false), generation=useRef(0);


  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [counterBackOfferId, setCounterBackOfferId] = useState<string | null>(null);
  const [counterBackAmount, setCounterBackAmount] = useState('');
  const [counterBackLoading, setCounterBackLoading] = useState(false);
  const [counterBackError, setCounterBackError] = useState<string | null>(null);
  const [cancelOffer, setCancelOffer] = useState<Offer | null>(null);

  // Delivery request — inline on the offer instead of requiring a detour
  // through the listing detail screen (mobile-web parity audit, 2026-07-12:
  // web's offers page embeds this per-row; mobile previously had no
  // delivery UI on this screen at all). Only one form open at a time, same
  // pattern as the counter-back fields above.
  const [deliveryRequests, setDeliveryRequests] = useState<DeliveryRequest[]>([]);
  const [deliveryFormOfferId, setDeliveryFormOfferId] = useState<string | null>(null);
  const [deliveryStreet, setDeliveryStreet] = useState('');
  const [deliveryCity, setDeliveryCity] = useState('');
  const [deliveryPostcode, setDeliveryPostcode] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliverySubmitting, setDeliverySubmitting] = useState(false);
  const [deliveryError, setDeliveryError] = useState<string | null>(null);
  const [deliveryActionId, setDeliveryActionId] = useState<string | null>(null);

  const fetchData = useCallback(async (isRefresh = false) => {
    const request=++generation.current;
    if (isRefresh) setRefreshing(true);
    setError(null);
    try {
      const [res, deliveryRes] = await Promise.allSettled([
        apiClient<MyOffersResponse>('/offers/my'),
        getMyDeliveryRequests(),
      ]);
      if(request!==generation.current)return;
      if (res.status === 'fulfilled' && res.value?.success && Array.isArray(res.value.data)) {
        const raw = res.value.data;
        setOffers(Array.isArray(raw) ? raw : []);
      } else {
        setError('Could not load offers. Please try again.');
      }
      if (deliveryRes.status === 'fulfilled') {
        setDeliveryRequests(deliveryRes.value);
      }
    } catch {
      setError('Could not load offers. Please try again.');
    } finally {
      if(request===generation.current){setLoading(false); setRefreshing(false);}
    }
  }, []);

  // Refetch on every focus (not just mount) — a notification tap that lands
  // on an already-mounted screen instance was showing stale/empty data
  // because this only ever ran once on the initial mount.
  const isFirstOffersFocus = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (isFirstOffersFocus.current) {
        fetchData();
        isFirstOffersFocus.current = false;
      } else {
        fetchData(true);
      }
      return ()=>{generation.current++;};
    }, [fetchData]),
  );

  // ─────────────── actions ────────────────

  const handleWithdraw = (offer: Offer) => {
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
              haptics.medium();
              await fetchData();
            } catch (err: any) {
              Alert.alert('Action Failed', err?.message ?? 'Something went wrong.');
            } finally {
              setActionLoading(null);
            }
          },
        },
      ],
    );
  };

  const handleCounterRespond = async (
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
              if (status === 'ACCEPTED') {
                haptics.success();
              } else {
                haptics.medium();
              }
              await fetchData();
            } catch (err: any) {
              Alert.alert('Action Failed', err?.message ?? 'Something went wrong.');
            } finally {
              setActionLoading(null);
            }
          },
        },
      ],
    );
  };

  const handleCounterBack = async (offer: Offer) => {
    const parsed = parseFloat(counterBackAmount.replace(/[^0-9.]/g, ''));
    const ceiling = (offer.sellerCounterAmount ?? offer.counterAmount) ?? Infinity;

    if (!counterBackAmount.trim() || isNaN(parsed) || parsed <= 0) {
      setCounterBackError('Enter a valid amount.');
      return;
    }
    if (parsed >= ceiling) {
      setCounterBackError(
        `Must be less than the seller's counter of ${formatPrice(ceiling as number)}.`,
      );
      return;
    }

    setCounterBackLoading(true);
    setCounterBackError(null);
    try {
      await apiClient(`/offers/${offer.id}/respond-counter`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'COUNTERED', counterAmount: parsed }),
      });
      haptics.medium();
      // Optimistically flip to PENDING — ball is now in the seller's court
      setOffers(prev =>
        prev.map(o =>
          o.id === offer.id
            ? { ...o, status: 'PENDING' as const, buyerCounterAmount: parsed }
            : o,
        ),
      );
      setCounterBackOfferId(null);
      setCounterBackAmount('');
    } catch (err: any) {
      setCounterBackError(err?.message ?? 'Something went wrong. Please try again.');
    } finally {
      setCounterBackLoading(false);
    }
  };

  const openDeliveryForm = (offer: Offer) => {
    setDeliveryFormOfferId(offer.id);
    setDeliveryStreet('');
    setDeliveryCity('');
    setDeliveryPostcode('');
    setDeliveryNotes('');
    setDeliveryError(null);
  };

  const handleSubmitDeliveryRequest = async (offer: Offer) => {
    const listingId = offer.listing?.id ?? offer.listingId;
    if (!listingId) return;
    if (!deliveryStreet.trim() || !deliveryCity.trim() || !deliveryPostcode.trim()) {
      setDeliveryError('Street, city and postcode are required.');
      return;
    }
    setDeliverySubmitting(true);
    setDeliveryError(null);
    try {
      const created = await createDeliveryRequest({
        listingId,
        deliveryAddress: {
          street: deliveryStreet.trim(),
          city: deliveryCity.trim(),
          postcode: deliveryPostcode.trim().toUpperCase(),
        },
        deliveryNotes: deliveryNotes.trim() || undefined,
      });
      haptics.success();
      setDeliveryRequests(prev => [...prev, created]);
      setDeliveryFormOfferId(null);
    } catch (err: any) {
      setDeliveryError(err?.message ?? 'Could not request delivery. Please try again.');
    } finally {
      setDeliverySubmitting(false);
    }
  };

  const handleCancelDelivery = async (deliveryId: string) => {
    setDeliveryActionId(deliveryId);
    try {
      const updated = await cancelDeliveryRequest(deliveryId);
      haptics.medium();
      setDeliveryRequests(prev => prev.map(r => (r.id === deliveryId ? updated : r)));
    } catch (err: any) {
      Alert.alert('Action Failed', err?.message ?? 'Could not cancel delivery request.');
    } finally {
      setDeliveryActionId(null);
    }
  };

  const handleCompleteDelivery = async (deliveryId: string) => {
    setDeliveryActionId(deliveryId);
    try {
      const updated = await completeDeliveryRequest(deliveryId);
      haptics.success();
      setDeliveryRequests(prev => prev.map(r => (r.id === deliveryId ? updated : r)));
    } catch (err: any) {
      Alert.alert('Action Failed', err?.message ?? 'Could not mark delivery as received.');
    } finally {
      setDeliveryActionId(null);
    }
  };

  const handleMessageSeller = async (offer: Offer) => {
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
        }
      );
      if (res?.success && res.data?.id) {
        haptics.success();
        navigation?.navigate('ChatScreen', { threadId: res.data.id });
      }
    } catch (err: any) {
      Alert.alert('Could not open chat', err?.message ?? 'Please try again.');
    } finally {
      setActionLoading(null);
    }
  };

  // ─────────────── computed ───────────────

  const currentOffers=filterOutgoingOffers(offers,'current');
  const displayedOffers=filterOutgoingOffers(offers,viewMode);
  const counteredPending=currentOffers.filter(o=>o.status==='COUNTERED'&&o.lastCounteredBy==='SELLER').length;
  const saveAmendment=async()=>{
    if(!amending||amendLock.current)return;
    const amount=Number(amendAmount),minimum=Math.floor(Number(amending.listing?.price||0)*0.7);
    if(!amendAmount.trim()||!Number.isFinite(amount)||amount<=0||amount<minimum){setAmendError(`Enter a valid amount${minimum>0?` of at least ${formatPrice(minimum)}`:''}.`);return;}
    amendLock.current=true;setAmendBusy(true);setAmendError(null);
    try{await apiClient(`/offers/${encodeURIComponent(amending.id)}/amend`,{method:'PATCH',body:JSON.stringify({amount,amountMin:amount,amountMax:amount,message:amendMessage})});setAmending(null);await fetchData(true);}
    catch(err){setAmendError(err instanceof Error?err.message:'Could not amend this offer.');}
    finally{amendLock.current=false;setAmendBusy(false);}
  };
  const listHeader=<View style={{gap:16,marginBottom:20}}>
    <Text style={{fontFamily:FontFamily.bold,fontSize:24,color:Colors.textPrimary}}>MY OFFERS</Text>
    <Text style={{color:Colors.textMuted,lineHeight:22}}>Offers you have made on other people's cars. Current offers are shown separately from your history.</Text>
    <Button label="Ask a seller to arrange delivery" variant="outline" onPress={()=>navigation?.navigate('BuyerDeliveryRequests')}/>
    <Button label="View auction bids and cancellation options" variant="outline" onPress={()=>navigation?.navigate('BuyerBids')}/>
    <View style={{flexDirection:width>=640&&fontScale<1.3?'row':'column',gap:16}}>{[
      ['ACTIVE',currentOffers.length,'CURRENT OFFERS'],['COUNTER',counteredPending,'ACTION REQUIRED'],['CLOSED',filterOutgoingOffers(offers,'accepted').length,'ACCEPTED OFFERS']
    ].map(([status,value,label])=><View key={label} style={{flex:1,padding:20,borderRadius:16,borderWidth:1,borderColor:Colors.border,backgroundColor:Colors.bgCard,gap:10}}><Text style={{color:Colors.textMuted,fontSize:12}}>{status}</Text><Text style={{color:Colors.textPrimary,fontSize:30,fontFamily:FontFamily.bold}}>{loading?'—':error?'Unavailable':value}</Text><Text style={{color:Colors.textMuted,fontSize:12}}>{label}</Text></View>)}</View>
    <Text style={{color:Colors.textMuted,fontFamily:FontFamily.bold}}>{OUTGOING_OFFER_VIEWS.find(v=>v.value===viewMode)?.heading.toUpperCase()}</Text>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>{OUTGOING_OFFER_VIEWS.map(v=><Button key={v.value} label={`${v.label} ${filterOutgoingOffers(offers,v.value).length}`} size="sm" variant={viewMode===v.value?'primary':'outline'} onPress={()=>setViewMode(v.value)}/>)}</View>
    {error&&<ErrorBanner message={error} onRetry={()=>void fetchData()}/>}
  </View>;


  // ─────────────── render helpers ─────────────────────

  const renderSkeleton = () =>
    Array.from({ length: 3 }).map((_, i) => (
      <Skeleton key={`sk-${i}`} w={SCREEN_WIDTH - 48} h={140} r={16} />
    ));

  const renderEmptyState = () => (
    <View style={styles.emptyState}>
      <Ionicons name="document-text-outline" size={40} color={Colors.textMuted} />
      <Text style={styles.emptyTitle}>{outgoingOfferEmptyMessage(viewMode)}</Text>
      <Text style={styles.emptySub}>
        Make offers on listings to see them here
      </Text>
      <TouchableOpacity
        style={styles.emptyCtaBtn}
        activeOpacity={0.85}
        onPress={() => navigation?.navigate('Tabs', { screen: 'Search' })}
      >
        <Text style={styles.emptyCtaBtnText}>Browse cars</Text>
      </TouchableOpacity>
    </View>
  );

  // Wrapped in useCallback (though this row still closes over a lot of local
  // counter-back state, so its identity churns whenever that state changes —
  // this is the "at minimum stable when unrelated state is untouched" case,
  // mobile-audit.md P3/P4).
  const renderOfferCard = useCallback(({ item: offer }: { item: Offer }) => {
    const cfg = STATUS_CONFIG[offer.status] ?? STATUS_CONFIG.PENDING;
    const isActioning = actionLoading === offer.id;
    const listingTitle = offer.listing?.title ?? 'Vehicle listing';
    const isCountered = offer.status === 'COUNTERED';
    // Matches web's isBuyerTurn (dashboard/user/page.tsx) — a COUNTERED offer
    // only needs the buyer's response when the SELLER made the last counter.
    // Previously this screen showed live Decline/Accept/Counter Back buttons
    // for every COUNTERED offer regardless of whose turn it was — right
    // after the buyer counters back, the offer is still COUNTERED, so the
    // buyer could tap Accept/Decline/Counter-Back again and hit the
    // backend's "Awaiting the seller's response to your previous counter."
    // 400 instead of the buttons being hidden proactively.
    const isBuyerTurn = isCountered && offer.lastCounteredBy === 'SELLER';
    // Backend rejects a 6th buyer counter (offers.service.ts respondToCounterOffer).
    const buyerCounterLocked = (offer.counterAttemptsBuyer ?? 0) >= 5;
    // Canonical counter amount from the seller (fall back to legacy field for old records)
    const displayedCounter = offer.sellerCounterAmount ?? offer.counterAmount ?? null;
    const counterDiff =
      isCountered && displayedCounter != null
        ? displayedCounter - offer.amount
        : null;
    const counterExpiry = isCountered
      ? formatCounterExpiry(offer.counterExpiresAt)
      : null;
    // Delivery is a listing-level feature, available regardless of offer
    // status (matches web's offers/page.tsx, which shows this row for any
    // offer whose listing has deliveryAvailable set).
    const listingId = offer.listing?.id ?? offer.listingId;
    const deliveryReq = deliveryRequests.find(r => r.listingId === listingId);
    const deliveryLive = !!deliveryReq && deliveryReq.status !== 'DECLINED' && deliveryReq.status !== 'CANCELLED';
    const showDeliveryCTA = offer.listing?.deliveryAvailable && !deliveryLive;

    return (
      <View
        key={offer.id}
        style={[
          styles.offerCard,
          { borderLeftColor: cfg.leftBorder },
          isActioning && { opacity: 0.5 },
        ]}
      >
        {/* Status chip */}
        <View style={styles.cardTopRow}>
          {!!offer.listing?.images?.[0]&&<Image source={{uri:offer.listing.images[0]}} style={{width:80,height:64,borderRadius:12}} contentFit="cover"/>}
          <TouchableOpacity style={{flex:1}} accessibilityLabel={`View ${listingTitle}`} disabled={!listingId} onPress={async()=>{try{const listing=await getListingById(listingId!);if(listing)navigation?.navigate('VehicleDetail',{listing});else Alert.alert('Not available','This listing is no longer available.');}catch{Alert.alert('Could not load vehicle','Please try again.');}}}><Text style={styles.listingTitle} numberOfLines={2}>{listingTitle}</Text></TouchableOpacity>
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
        {isCountered && displayedCounter != null && (
          <View style={styles.counterSection}>
            <View style={styles.counterHeader}>
              <Ionicons name="pricetag-outline" size={13} color={Colors.warning} />
              <Text style={styles.counterLabel}>SELLER'S COUNTER</Text>
            </View>
            <View style={styles.counterAmountRow}>
              <Text style={styles.counterAmount}>{formatPrice(displayedCounter)}</Text>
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
            {counterExpiry && (
              <Text style={[styles.counterExpiryText, { color: counterExpiry.color }]}>
                {counterExpiry.text}
              </Text>
            )}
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
            <Button label="Amend" variant="outline" onPress={()=>{setAmending(offer);setAmendAmount(String(Number(offer.amount)));setAmendMessage(offer.message||'');setAmendError(null);}}/>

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

        {/* Actions: ACCEPTED — CarMazium doesn't collect payment for classified-listing
            sales; buyer and seller agree price/delivery directly between themselves
            (confirmed against the web dashboard's identical accepted-offer copy at
            src/app/dashboard/buyer/offers/page.tsx:46-49 — no payment step there
            either, just "Contact the seller to complete the purchase"). There is no
            "Pay Now" step here — only Message Seller. */}
        {offer.status === 'ACCEPTED' && (
          <>
            <Text style={styles.acceptedStatusText}>
              {/* Was always offer.amount (the original ask) — when a seller's
                  counter was what actually got accepted, this showed the wrong
                  price. displayedCounter already resolves the canonical
                  accepted counter amount, falling back to the original offer
                  when there was no counter. */}
              {offer.listing?.status==='SOLD' ? 'Purchase completed.' : displayedCounter != null
                ? `Your negotiated price of ${formatPrice(displayedCounter)} was accepted! Arrange payment and collection with the seller; once paid, either of you can complete the sale.`
                : `Your offer of ${formatPrice(offer.amount)} was accepted! Arrange payment and collection with the seller; once paid, either of you can complete the sale.`}
            </Text>
            {offer.listing?.status === 'OFFER_ACCEPTED' && !!(offer.listing?.id || offer.listingId) && (
              <CompletePurchaseButton listingId={(offer.listing?.id || offer.listingId)!} onCompleted={() => void fetchData(true)} />
            )}
            <AcceptedOfferTransport offerId={offer.id} listingId={listingId} status={offer.status} listingStatus={offer.listing?.status} navigation={navigation} />
            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={[styles.actionBtn, styles.actionBtnMessage]}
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
                style={[styles.actionBtn, { borderColor: Colors.accent, backgroundColor: Colors.accentAlpha08 }]}
                activeOpacity={0.75}
                onPress={() => setCancelOffer(offer)}
                disabled={isActioning}
              >
                <Ionicons name="close-circle-outline" size={14} color={Colors.accent} style={{ marginRight: 6 }} />
                <Text style={[styles.actionBtnText, { color: Colors.accent }]}>
                  Cancel Sale
                </Text>
              </TouchableOpacity>
            </View>
          </>
        )}

        {/* REJECTED / WITHDRAWN — a terminal state with no further action,
            so nothing below the negotiation history/timestamp used to render
            at all. Every other status ends the card on something with real
            visual weight (a button row, the accepted-offer banner); leaving
            these on bare "23h ago" text made the card look cut off/unfinished
            (flagged in QA). A short closing line gives it the same kind of
            terminus the other statuses already have. */}
        {(offer.status === 'REJECTED' || offer.status === 'WITHDRAWN' || offer.status === 'CANCELLED') && (
          <Text style={styles.closedStatusText}>
            {offer.status === 'REJECTED'
              ? 'This offer was declined by the seller.'
              : offer.status==='CANCELLED' ? 'This offer was cancelled.' : 'You withdrew this offer.'}
          </Text>
        )}

        {/* Info-only state: buyer already countered, awaiting the seller —
            mirrors SellerOffersScreen.tsx's "Counter sent" chip. */}
        {isCountered && !isBuyerTurn && (
          <View style={styles.counterSentChip}>
            <Ionicons name="time-outline" size={12} color={Colors.infoBlue} />
            <Text style={styles.counterSentText}>Counter sent — awaiting seller response</Text>
          </View>
        )}

        {/* Actions: COUNTERED + seller's turn ended (isBuyerTurn) — decline / accept / counter back */}
        {isBuyerTurn && (
          <>
            {buyerCounterLocked && (
              <View style={styles.counterLockedBanner}>
                <Ionicons name="lock-closed-outline" size={12} color={Colors.warning} />
                <Text style={styles.counterLockedText}>Counter limit reached — Accept or Decline.</Text>
              </View>
            )}
            {/* Primary row: Decline + Accept */}
            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={[styles.actionBtn, styles.actionBtnDeclineCounter]}
                activeOpacity={0.75}
                onPress={() => handleCounterRespond(offer, 'REJECTED')}
                disabled={isActioning || counterBackLoading}
              >
                <Text style={[styles.actionBtnText, { color: Colors.accent }]}>
                  Decline
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.actionBtn, styles.actionBtnAcceptCounter]}
                activeOpacity={0.75}
                onPress={() => handleCounterRespond(offer, 'ACCEPTED')}
                disabled={isActioning || counterBackLoading}
              >
                <Text style={[styles.actionBtnText, { color: Colors.onAccent }]}>
                  Accept
                </Text>
              </TouchableOpacity>
            </View>

            {/* Counter-back button — visible when expand is closed and buyer hasn't hit the limit */}
            {counterBackOfferId !== offer.id && !buyerCounterLocked && (
              <TouchableOpacity
                style={[styles.actionBtn, styles.actionBtnCounterBack]}
                activeOpacity={0.75}
                onPress={() => {
                  setCounterBackOfferId(offer.id);
                  setCounterBackAmount(String(offer.amount));
                  setCounterBackError(null);
                }}
                disabled={isActioning}
              >
                <Ionicons name="return-down-back-outline" size={13} color={Colors.textSecondary} />
                <Text style={styles.actionBtnCounterBackText}>Counter Back</Text>
              </TouchableOpacity>
            )}

            {/* Inline counter-back input — expands inside the card */}
            {counterBackOfferId === offer.id && (
              <View style={styles.counterBackExpand}>
                <Text style={styles.counterBackExpandLabel}>YOUR COUNTER AMOUNT</Text>
                <View style={styles.counterBackRow}>
                  <View style={styles.counterBackInputWrap}>
                    <Text style={styles.counterBackCurrency}>£</Text>
                    <TextInput
                      style={styles.counterBackInput}
                      value={counterBackAmount}
                      onChangeText={v => {
                        setCounterBackAmount(v);
                        setCounterBackError(null);
                      }}
                      keyboardType="number-pad"
                      placeholder="0"
                      placeholderTextColor={Colors.textMuted}
                      returnKeyType="done"
                      onSubmitEditing={() => handleCounterBack(offer)}
                      autoFocus
                    />
                  </View>
                  <TouchableOpacity
                    style={[styles.actionBtn, styles.actionBtnAcceptCounter, { paddingHorizontal: 18 }]}
                    onPress={() => handleCounterBack(offer)}
                    disabled={counterBackLoading || isActioning}
                    activeOpacity={0.8}
                  >
                    {counterBackLoading ? (
                      <ActivityIndicator size="small" color={Colors.onAccent} />
                    ) : (
                      <Text style={[styles.actionBtnText, { color: Colors.onAccent }]}>Submit</Text>
                    )}
                  </TouchableOpacity>
                </View>
                {counterBackError && (
                  <Text style={styles.counterBackError}>{counterBackError}</Text>
                )}
                <TouchableOpacity
                  onPress={() => {
                    setCounterBackOfferId(null);
                    setCounterBackAmount('');
                    setCounterBackError(null);
                  }}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={styles.counterBackCancel}>Cancel</Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}

        {/* Delivery — inline request/track/cancel, no detour to the listing page */}
        {(deliveryLive || showDeliveryCTA) && (
          <View style={styles.deliverySection}>
            {deliveryLive && deliveryReq ? (
              <View style={styles.deliveryStatusRow}>
                <View style={styles.deliveryStatusLeft}>
                  <Ionicons name="car-outline" size={13} color={Colors.accentGreen} />
                  <Text style={styles.deliveryStatusText}>
                    {deliveryReq.status === 'PENDING' && 'Delivery requested · awaiting seller'}
                    {deliveryReq.status === 'ACCEPTED' && 'Delivery confirmed by seller'}
                    {deliveryReq.status === 'COMPLETED' && 'Delivery received'}
                  </Text>
                </View>
                {deliveryReq.status === 'PENDING' && (
                  <TouchableOpacity
                    style={styles.deliveryChipBtn}
                    onPress={() => handleCancelDelivery(deliveryReq.id)}
                    disabled={deliveryActionId === deliveryReq.id}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.deliveryLinkMuted}>Cancel request</Text>
                  </TouchableOpacity>
                )}
                {deliveryReq.status === 'ACCEPTED' && (
                  <TouchableOpacity
                    style={[styles.deliveryChipBtn, styles.deliveryChipBtnSuccess]}
                    onPress={() => handleCompleteDelivery(deliveryReq.id)}
                    disabled={deliveryActionId === deliveryReq.id}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.deliveryLinkSuccess}>Mark as received</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : deliveryFormOfferId !== offer.id ? (
              <TouchableOpacity
                style={styles.deliveryCtaBtn}
                activeOpacity={0.75}
                onPress={() => openDeliveryForm(offer)}
              >
                <Ionicons name="car-outline" size={13} color={Colors.accentGreen} />
                <Text style={styles.deliveryCtaText}>Add delivery request</Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.deliveryFormExpand}>
                <Text style={styles.deliveryFormLabel}>DELIVERY ADDRESS</Text>
                <TextInput
                  style={styles.deliveryFormInput}
                  value={deliveryStreet}
                  onChangeText={setDeliveryStreet}
                  placeholder="Street address"
                  placeholderTextColor={Colors.textMuted}
                />
                <View style={styles.deliveryFormRow}>
                  <TextInput
                    style={[styles.deliveryFormInput, styles.deliveryFormInputHalf]}
                    value={deliveryCity}
                    onChangeText={setDeliveryCity}
                    placeholder="City"
                    placeholderTextColor={Colors.textMuted}
                  />
                  <TextInput
                    style={[styles.deliveryFormInput, styles.deliveryFormInputHalf]}
                    value={deliveryPostcode}
                    onChangeText={v => setDeliveryPostcode(v.toUpperCase())}
                    placeholder="Postcode"
                    placeholderTextColor={Colors.textMuted}
                    autoCapitalize="characters"
                  />
                </View>
                <TextInput
                  style={[styles.deliveryFormInput, styles.deliveryFormNotes]}
                  value={deliveryNotes}
                  onChangeText={setDeliveryNotes}
                  placeholder="Delivery notes (optional)"
                  placeholderTextColor={Colors.textMuted}
                  multiline
                />
                {offer.listing?.deliveryMaxMiles != null && (
                  <Text style={styles.deliveryFormHint}>
                    Seller delivers up to {offer.listing.deliveryMaxMiles} miles — exact cost is confirmed once requested.
                  </Text>
                )}
                {deliveryError && <Text style={styles.counterBackError}>{deliveryError}</Text>}
                <View style={styles.counterBackRow}>
                  <TouchableOpacity
                    style={[styles.actionBtn, styles.actionBtnAcceptCounter, { flex: 1 }]}
                    onPress={() => handleSubmitDeliveryRequest(offer)}
                    disabled={deliverySubmitting}
                    activeOpacity={0.8}
                  >
                    {deliverySubmitting ? (
                      <ActivityIndicator size="small" color={Colors.onAccent} />
                    ) : (
                      <Text style={[styles.actionBtnText, { color: Colors.onAccent }]}>Request Delivery</Text>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setDeliveryFormOfferId(null)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={styles.counterBackCancel}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        )}
      </View>
    );
  }, [
    fetchData,
    actionLoading,
    counterBackLoading,
    counterBackOfferId,
    counterBackAmount,
    counterBackError,
    handleWithdraw,
    handleMessageSeller,
    handleCounterRespond,
    handleCounterBack,
    deliveryRequests,
    deliveryFormOfferId,
    deliveryStreet,
    deliveryCity,
    deliveryPostcode,
    deliveryNotes,
    deliverySubmitting,
    deliveryError,
    deliveryActionId,
    navigation,
  ]);

  // ─────────────── main render ───────────────────────

  return (
    <View style={styles.container}>
      {cancelOffer && (
        <SaleCancellationSheet
          visible={cancelOffer != null}
          listingId={cancelOffer.listing?.id ?? cancelOffer.listingId ?? ''}
          vehicleTitle={cancelOffer.listing?.title ?? 'Vehicle'}
          onClose={() => setCancelOffer(null)}
          onCreated={() => void fetchData(true)}
        />
      )}
      <WebsiteTopBar/>
      <BottomSheet visible={!!amending} onClose={()=>{if(!amendBusy)setAmending(null);}} title="Amend offer" avoidKeyboard>
        <View style={{gap:14,paddingBottom:20}}><Text style={{color:Colors.textPrimary}}>Your offer (£)</Text><TextInput accessibilityLabel="Amended offer amount" style={styles.counterBackInput} value={amendAmount} onChangeText={setAmendAmount} keyboardType="decimal-pad"/>
        <Text style={{color:Colors.textPrimary}}>Message (optional)</Text><TextInput accessibilityLabel="Amended offer message" style={styles.counterBackInput} value={amendMessage} onChangeText={setAmendMessage} multiline maxLength={2000}/>
        {!!amendError&&<Text accessibilityRole="alert" style={{color:Colors.error}}>{amendError}</Text>}
        <Button label="Save amended offer" loading={amendBusy} onPress={()=>void saveAmendment()}/><Text style={{color:Colors.textMuted}}>You can amend an offer only while it is awaiting the seller. Once negotiation starts, use the counter-offer controls.</Text></View>
      </BottomSheet>
      {/* ── Content ── */}
      {/* Cards below have inline (non-modal) counter-back and delivery-address
          TextInputs — wrapping the list keeps whichever card is expanded from
          being covered by the keyboard, matching the avoidKeyboard behavior
          BottomSheet gives every modal-based input. */}
      <KeyboardStickyView
        style={{ flex: 1 }}
        behavior="padding"
        keyboardVerticalOffset={insets.top}
      >
        <FlatList style={styles.scroll} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={()=>void fetchData(true)} tintColor={Colors.accent}/>}
          data={loading?[]:displayedOffers} keyExtractor={item=>item.id} renderItem={renderOfferCard}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={loading?<View>{renderSkeleton()}</View>:error?null:renderEmptyState()}
          ListFooterComponent={<View style={{height:40}}/>}/>
      </KeyboardStickyView>
    </View>
  );
};

// ═══════════════════════════ STYLES ════════════════════════════════

const styles = StyleSheet.create({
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
    paddingTop: 32,
    gap: 16,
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
  counterExpiryText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    // colour applied inline from formatCounterExpiry()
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
  counterSentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: Colors.infoBlueAlpha10,
    borderWidth: 1,
    borderColor: Colors.infoBlueAlpha25,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  counterSentText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.infoBlue,
  },
  counterLockedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: Colors.warningAlpha10,
    borderWidth: 1,
    borderColor: Colors.warningAlpha30,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    marginBottom: 8,
  },
  counterLockedText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.warning,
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
  actionBtnMessage: {
    flex: 1,
    backgroundColor: Colors.infoBlue,
    borderColor: Colors.infoBlue,
    flexDirection: 'row',
    borderBottomColor: Colors.blackAlpha45,
  },
  actionBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    letterSpacing: 0.3,
  },

  // ── Counter-back ghost button ──
  actionBtnCounterBack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderColor: Colors.whiteAlpha12,
    alignSelf: 'flex-start',
    backgroundColor: Colors.bgCard,
  },
  actionBtnCounterBackText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.textSecondary,
    letterSpacing: 0.3,
  },

  // ── Inline counter-back expand ──
  counterBackExpand: {
    backgroundColor: Colors.whiteAlpha03,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    borderRadius: Radius.inline,
    padding: 12,
    gap: 8,
    marginTop: 2,
  },
  counterBackExpandLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.textMuted,
    letterSpacing: 1,
  },
  counterBackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  counterBackInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.inputBg,
    borderWidth: 1,
    borderColor: Colors.inputBorder,
    borderRadius: Radius.inline,
    paddingHorizontal: 12,
  },
  counterBackCurrency: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.textMuted,
    marginRight: 4,
  },
  counterBackInput: {
    flex: 1,
    fontFamily: FontFamily.mono,
    fontSize: FontSize.md,
    color: Colors.textPrimary,
    paddingVertical: 10,
  },
  counterBackError: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.error,
  },
  counterBackCancel: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.textMuted,
    alignSelf: 'flex-start',
  },

  // ── Delivery ──
  deliverySection: {
    marginTop: 2,
  },
  deliveryStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Colors.accentGreenAlpha06,
    borderWidth: 1,
    borderColor: Colors.accentGreenAlpha20,
    borderRadius: Radius.inline,
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 8,
  },
  deliveryStatusLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  deliveryStatusText: {
    fontFamily: FontFamily.semiBold,
    fontSize: FontSize.size12,
    color: Colors.accentGreen,
    flexShrink: 1,
  },
  // Raised chip buttons for the delivery-request actions (were underlined links).
  deliveryChipBtn: {
    minHeight: 32,
    paddingHorizontal: 10,
    justifyContent: 'center',
    borderRadius: Radius.chip,
    borderWidth: 1,
    borderBottomWidth: 3,
    borderColor: Colors.borderHi,
    backgroundColor: Colors.bgCard,
  },
  deliveryChipBtnSuccess: {
    borderColor: Colors.accentGreen,
  },
  deliveryLinkMuted: {
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    fontFamily: FontFamily.bold,
  },
  deliveryLinkSuccess: {
    fontSize: FontSize.xs,
    color: Colors.accentGreen,
    fontFamily: FontFamily.bold,
  },
  deliveryCtaBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: Radius.inline,
    borderWidth: 1.5,
    borderBottomWidth: 3,
    borderColor: Colors.accentGreen,
    backgroundColor: Colors.bgCard,
    ...Elevation.card,
  },
  deliveryCtaText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.accentGreen,
  },
  deliveryFormExpand: {
    backgroundColor: Colors.whiteAlpha03,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    borderRadius: Radius.inline,
    padding: 12,
    gap: 8,
  },
  deliveryFormLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.textMuted,
    letterSpacing: 0.6,
  },
  deliveryFormInput: {
    height: 40,
    borderRadius: 8,
    backgroundColor: Colors.inputBg,
    borderWidth: 1,
    borderColor: Colors.inputBorder,
    color: Colors.textPrimary,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    paddingHorizontal: 12,
  },
  deliveryFormRow: {
    flexDirection: 'row',
    gap: 8,
  },
  deliveryFormInputHalf: {
    flex: 1,
  },
  deliveryFormNotes: {
    height: 56,
    paddingTop: 10,
    textAlignVertical: 'top',
  },
  deliveryFormHint: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
    lineHeight: 14,
  },
});
