import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useRoute } from '@react-navigation/native';
import { Ionicons, MaterialCommunityIcons } from '@/components/BrandIcon';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { apiClient } from '../../lib/apiClient';
import { getListingById } from '../../lib/listingsApi';
import { convertAndCompress } from '../../lib/storageHelper';
import { haptics } from '../../lib/haptics';
import { BottomSheet } from '../../components/BottomSheet';
import { SaleCancellationSheet } from '../../components/SaleCancellationSheet';
import { Colors, themeMode, themeStatusBarStyle } from '../../constants/colors';
import {FontFamily, FontSize } from '../../constants/typography';
import { Elevation, Radius } from '../../constants/spacing';
import { Skeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorBanner } from '../../components/ui/ErrorBanner';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { alsoListRetail } from '../../lib/listingsApi';
import { createPaymentSheet } from '../../lib/paymentsApi';
import { submitHandoverProof, declineProvisionalOffer } from '../../lib/auctionApi';
import { fetchAllMyAuctions } from '../../lib/myAuctionsApi';
import { getSellerAuctionStage, getSellerStageLabel, getSellerStageHint } from '../../lib/auctionSellerStage';
import { formatBuyerFeeRemaining } from '../../lib/auctionFeeDeadline';
import { getAuctionOpeningBid, getAuctionReserveGuide } from '../../lib/auctionPricing';
import { useStripe } from '@stripe/stripe-react-native';
import { useDealerAccess } from '../../hooks/useDealerAccess';
import { captureWorkspace, useWorkspaceStore, workspaceIsCurrent } from '../../store/workspaceStore';
import { fetchAllMyListings } from '../../lib/myListingsApi';
import { auctionHistoryRows, eligibleAuctionListings, SellerAuctionManagement, updateScheduledAuction } from '../../lib/auctionManagement';
import { AuctionManagementActions } from '../../components/AuctionManagementActions';

import { IconButton } from '../../components/IconButton';
import { HamburgerButton } from '../../components/HamburgerButton';
import { Layout } from '../../constants/layout';
// ─────────────────────────── Types ───────────────────────────

type AuctionStatus = 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'CANCELLED';
// WON is a distinct data source (GET /auctions/my/won — auctions won AS A
// BIDDER) from the other three, which all filter the seller-scoped
// GET /auctions/my/list client-side. Added for mobile-production-readiness-
// plan.md F43 — previously won-auction purchases were only visible via the
// separate, generic Purchases screen with no auction-specific context.
type TabFilter = 'ALL' | 'LIVE' | 'SCHEDULED' | 'ENDED' | 'ARCHIVED' | 'WON';

interface WonAuctionItem {
  id: string;
  status: AuctionStatus;
  endTime: string;
  winningBidAmount?: number | null;
  buyerFeePaid?: boolean;
  buyerFeeDeadlineAt?: string | null;
  listing: {
    id: string;
    title?: string | null;
    make?: string | null;
    model?: string | null;
    year?: number | null;
    price?: number | null;
    images?: string[];
    seller?: {
      id: string;
      firstName?: string | null;
      lastName?: string | null;
      dealerProfile?: { companyName?: string | null } | null;
    } | null;
  };
}

interface AuctionItem {
  sellerManagement?: SellerAuctionManagement;
  id: string;           // auction id
  listingId: string;
  status: AuctionStatus;
  startTime: string;
  endTime: string;
  reservePrice: number;
  startingBid: number;
  minIncrement: number;
  buyItNowPrice?: number | null;
  winnerId?: string | null;
  winningBidAmount?: number | null;
  provisionalOfferBidId?: string | null;
  provisionalOfferedAt?: string | null;
  provisionalExpiredAt?: string | null;
  buyerFeePaid?: boolean;
  sellerFundsConfirmedAt?: string | null;
  buyerRefusedAt?: string | null;
  stripePayoutTransferId?: string | null;
  manualPayoutConfirmedAt?: string | null;
  handoverProofUrl?: string | null;
  handoverSubmittedAt?: string | null;
  handoverRejectedAt?: string | null;
  handoverRejectionReason?: string | null;
  sellerBonusReleased?: boolean;
  stripePayoutError?: string | null;
  // Already returned by GET /auctions/my/list (confirmed in auctions.service.ts's
  // findMyAuctions) — just not read by this screen before.
  winner?: { id: string; firstName?: string | null; lastName?: string | null } | null;
  customTags?: string[] | null;
  sellerSelfRating?: number | null;
  listing: {
    id: string;
    title?: string | null;
    make?: string | null;
    model?: string | null;
    year?: number | null;
    price?: number | null;
    images?: string[];
    viewCount?: number;
    sellerId?: string | null;
    type?: string;
    status?: string;
    linkedListingId?: string | null;
    _count?: { bids?: number };
    bids?: { amount: number }[];
  };
}

interface EligibleListing {
  id: string;
  title?: string | null;
  make?: string | null;
  model?: string | null;
  year?: number | null;
  price?: number | null;
  images?: string[];
  type?: string;
  status?: string;
  /** Set when this listing is the retail half of an also-list-retail pair — such
   *  a listing must not be offered for a new auction (AUC-030). */
  linkedListingId?: string | null;
}

function provisionalPending(item: AuctionItem): boolean {
  const amount = Number(item.listing.bids?.[0]?.amount ?? 0);
  return item.status === 'ENDED' && !item.winnerId && !!item.provisionalOfferBidId
    && !!item.provisionalOfferedAt
    && Date.now() < new Date(item.provisionalOfferedAt).getTime() + 72 * 60 * 60 * 1000
    && (item.listing.status === 'DRAFT' || (item.listing.status === 'ACTIVE' && item.listing.type === 'CLASSIFIED')) && amount > 0 && amount < Number(item.reservePrice);
}

// ─────────────────────────── Status Config ───────────────────────────

const STATUS_CFG: Record<AuctionStatus, { borderColor: string; chipBg: string; chipText: string; label: string }> = {
  SCHEDULED: { borderColor: Colors.infoBlue, chipBg: Colors.infoBlueAlpha15,  chipText: Colors.infoBlueLight, label: 'SCHEDULED' },
  ACTIVE:    { borderColor: Colors.success, chipBg: Colors.successAlpha15,   chipText: Colors.success, label: 'LIVE' },
  ENDED:     { borderColor: Colors.whiteAlpha15, chipBg: Colors.whiteAlpha06, chipText: Colors.textSecondary, label: 'ENDED' },
  CANCELLED: { borderColor: Colors.whiteAlpha08, chipBg: Colors.whiteAlpha04, chipText: Colors.textMuted, label: 'CANCELLED' },
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

// ═══════════════════════════ COMPONENT ════════════════════════════

export const SellerAuctionsScreen: React.FC<{ navigation?: any }> = ({ navigation }) => {
  // Native confirmations/pickers can finish after a workspace switch, before
  // React commits the replacement screen. Their resource IDs belong here.
  const [workspace] = useState(captureWorkspace);
  const dealerWorkspace = useWorkspaceStore((s) => s.selected?.kind === 'dealer');
  const {
    hasPermission: hasDealerPermission,
    loading: dealerAccessLoading,
  } = useDealerAccess(dealerWorkspace);
  const canManageAuctions = !dealerWorkspace
    || (!dealerAccessLoading && hasDealerPermission('MANAGE_INVENTORY'));
  const canManageHandover = canManageAuctions;
  const canViewPurchases = dealerWorkspace && !dealerAccessLoading && hasDealerPermission('VIEW_PURCHASES');
  const insets = useSafeAreaInsets();
  const route = useRoute<any>();
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  // Dealers reach this screen from a specific listing's "Put on Auction"
  // action (DealerInventoryScreen) rather than the "CREATE AUCTION" button
  // below — when a listing id is passed in, jump straight to step 2 once
  // it's confirmed still eligible, instead of making them re-pick it.
  const preselectListingId: string | undefined = route.params?.preselectListingId;
  const alsoRetailListingId: string | undefined = route.params?.alsoRetailListingId;
  const alsoRetailPrefillPrice: string | undefined = route.params?.alsoRetailPrice;
  const alsoRetailPrefillTier: 'BASIC' | 'STANDARD' | 'PREMIUM' = route.params?.alsoRetailTier ?? 'BASIC';
  const alsoRetailHandoffHandledRef = useRef<string | null>(null);
  const [preselectHandled, setPreselectHandled] = useState(false);

  const [auctions, setAuctions] = useState<AuctionItem[]>([]);
  const [wonAuctions, setWonAuctions] = useState<WonAuctionItem[]>([]);
  const [purchaseByListing, setPurchaseByListing] = useState<Record<string, string>>({});
  const [wonNowMs, setWonNowMs] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setWonNowMs(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);
  const [wonLoading, setWonLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [auctionsFetchError, setAuctionsFetchError] = useState<string | null>(null);
  const [wonFetchError, setWonFetchError] = useState<string | null>(null);
  // Website Buy & Bid > Purchases opens won auctions rather than retail purchases.
  const [activeTab, setActiveTab] = useState<TabFilter>(route.params?.initialTab === 'WON' ? 'WON' : 'ALL');
  // Returning here from All Purchases / Purchase History ("Auction Wins")
  // reuses this screen instance, so honour a fresh initialTab as well.
  const requestedTab = route.params?.initialTab;
  useEffect(() => {
    if (requestedTab === 'WON') setActiveTab('WON');
  }, [requestedTab]);
  const [navigating, setNavigating] = useState<string | null>(null);

  // Stripe Connect payout readiness. A seller can otherwise complete a handover,
  // get approved, and only then discover there is nowhere for the £100 bonus to
  // go — web warns before the work, mobile did not (AUC-025). `null` means "not
  // known yet" and shows nothing: a failed status call must not accuse a seller
  // of missing setup they may well have.
  const [payoutOnboarded, setPayoutOnboarded] = useState<boolean | null>(null);

  // Handover proof upload state — keyed by auctionId
  const [handoverUploading, setHandoverUploading] = useState<Record<string, boolean>>({});
  const [handoverUploaded, setHandoverUploaded] = useState<Record<string, boolean>>({});
  const [fundsConfirming, setFundsConfirming] = useState<Record<string, boolean>>({});
  const [fundsConfirmError, setFundsConfirmError] = useState<Record<string, string | null>>({});
  const [handoverError, setHandoverError] = useState<Record<string, string | null>>({});

  // Inline edit form state for SCHEDULED auctions
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editReserve, setEditReserve] = useState('');
  const [editStart, setEditStart] = useState(new Date());
  const [editBuyItNow, setEditBuyItNow] = useState('');
  const [showEditDatePicker, setShowEditDatePicker] = useState(false);
  const [editPickerMode, setEditPickerMode] = useState<'date' | 'time'>('date');
  const editLocked = useRef(false);
  const [editMinIncrement, setEditMinIncrement] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Also List for Sale modal
  const [alsoRetailAuction, setAlsoRetailAuction] = useState<AuctionItem | null>(null);
  const [retailPrice, setRetailPrice] = useState('');
  const [retailTier, setRetailTier] = useState<'BASIC' | 'STANDARD' | 'PREMIUM'>('BASIC');
  const [retailSubmitting, setRetailSubmitting] = useState(false);
  const [retailError, setRetailError] = useState<string | null>(null);

  // Close Bids (early-close an ACTIVE auction)
  const [closingId, setClosingId] = useState<string | null>(null);

  // Digest modal — seller-authored custom tags + self-rating on their own
  // auction (PATCH /auctions/:id/digest, live on the backend). Editable any
  // time before the auction ends, so reachable from both the ACTIVE and
  // SCHEDULED "Manage Auction" action sheets.
  const [digestAuction, setDigestAuction] = useState<AuctionItem | null>(null);
  const [digestTags, setDigestTags] = useState<string[]>([]);
  const [digestTagInput, setDigestTagInput] = useState('');
  const [digestRating, setDigestRating] = useState<number | null>(null);
  const [digestSaving, setDigestSaving] = useState(false);
  const [digestError, setDigestError] = useState<string | null>(null);

  // Auction Results modal (ENDED auctions)
  const [resultsAuction, setResultsAuction] = useState<AuctionItem | null>(null);
  const [connectingChat, setConnectingChat] = useState(false);
  const [cancelSaleAuction, setCancelSaleAuction] = useState<AuctionItem | null>(null);

  // Create auction modal
  const [createModalVisible, setCreateModalVisible] = useState(false);
  const [createStep, setCreateStep] = useState<1 | 2>(1);
  const [eligibleListings, setEligibleListings] = useState<EligibleListing[]>([]);
  const [listingsLoading, setListingsLoading] = useState(false);
  const [selectedListing, setSelectedListing] = useState<EligibleListing | null>(null);
  const [startDate, setStartDate] = useState<Date>(new Date(Date.now() + 5 * 60 * 1000));
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [pickerMode, setPickerMode] = useState<'date' | 'time'>('date');
  const [newReservePrice, setNewReservePrice] = useState('');
  const [newStartingBid, setNewStartingBid] = useState('');
  const [newMinIncrement, setNewMinIncrement] = useState('100');
  const [newBuyItNowPrice, setNewBuyItNowPrice] = useState('');
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const selectedMarketValue = Number(selectedListing?.price ?? 0);
  const platformOpeningBid = getAuctionOpeningBid(selectedMarketValue);
  const reserveGuide = getAuctionReserveGuide(selectedMarketValue);

  useEffect(() => {
    if (platformOpeningBid <= 0) return;
    setNewStartingBid(String(platformOpeningBid));
  }, [platformOpeningBid]);

  // ── Fetch auctions from the auction endpoint (gives us auction-level statuses) ──
  const fetchAuctions = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true); else setLoading(true);
    setAuctionsFetchError(null);
    try {
      const items = await fetchAllMyAuctions<AuctionItem>('list');
      setAuctions(items);
      // An earlier handover upload is not proof of an accepted handover.
      setHandoverUploaded(Object.fromEntries(items
        .filter(item => Boolean(item.handoverSubmittedAt || item.handoverProofUrl))
        .map(item => [item.id, true])));
    } catch (error: any) {
      setAuctionsFetchError(error?.message || 'Could not load auctions. Please retry.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const fetchWonAuctions = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true); else setWonLoading(true);
    setWonFetchError(null);
    try {
      setWonAuctions(await fetchAllMyAuctions<WonAuctionItem>('won'));
    } catch (error: any) {
      setWonFetchError(error?.message || 'Could not load won auctions. Please retry.');
    } finally {
      setWonLoading(false);
      setRefreshing(false);
    }
  }, []);

  // Refresh both selling and winning status after inspection, seller-funds
  // confirmation, handover review or the buyer's fee payment. On mount alone
  // the page showed stale "awaiting fee" / "awaiting approval" stages.
  useFocusEffect(useCallback(() => {
    void fetchAuctions();
    void fetchWonAuctions();
  }, [fetchAuctions, fetchWonAuctions]));

  // Auction wins are not always Sales. Only a VIEW_PURCHASES dealer can
  // resolve recorded Sale IDs; other wins retain the existing auction view.
  useEffect(() => {
    if (!canViewPurchases || wonAuctions.length === 0) {
      setPurchaseByListing({});
      return;
    }
    let active = true;
    const ids = [...new Set(wonAuctions.map(a => a.listing.id))];
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += 50) batches.push(ids.slice(i, i + 50));
    Promise.all(batches.map(batch =>
      apiClient<{ data: { id: string; listingId: string }[] }>(
        `/dealers/purchases/listing-lookup?listingIds=${encodeURIComponent(batch.join(','))}`,
      ),
    )).then(responses => {
      if (active) setPurchaseByListing(Object.fromEntries(
        responses.flatMap(response => response.data).map(sale => [sale.listingId, sale.id]),
      ));
    }).catch(() => { if (active) setPurchaseByListing({}); });
    return () => { active = false; };
  }, [canViewPurchases, wonAuctions]);

  // SellCarFlow's Keep Auction + Also Retail action should reopen the same
  // Auction and seller-chosen price/plan, not make them search or upload again.
  // Consume the route params once so returning from Stripe cannot reopen the
  // payment sheet automatically or start duplicate checkout attempts.
  useEffect(() => {
    if (!alsoRetailListingId || loading || alsoRetailHandoffHandledRef.current === alsoRetailListingId) return;
    alsoRetailHandoffHandledRef.current = alsoRetailListingId;
    navigation?.setParams?.({
      alsoRetailListingId: undefined,
      alsoRetailPrice: undefined,
      alsoRetailTier: undefined,
    });
    const source = auctions.find(a =>
      a.listingId === alsoRetailListingId
      && (a.status === 'ACTIVE' || a.status === 'SCHEDULED'),
    );
    if (!source) {
      Alert.alert('Auction unavailable', 'This vehicle is no longer a running or scheduled Auction. Open My Auctions to check its status before adding Retail.');
      return;
    }
    setActiveTab('ALL');
    setRetailPrice(alsoRetailPrefillPrice ?? '');
    setRetailTier(alsoRetailPrefillTier);
    setRetailError(null);
    setAlsoRetailAuction(source);
  }, [alsoRetailListingId, alsoRetailPrefillPrice, alsoRetailPrefillTier, loading, auctions, navigation]);

  // Archiving only changes the seller's working list; wins keep their own source.
  const workingAuctions = auctionHistoryRows(auctions, false);
  const archivedAuctions = auctionHistoryRows(auctions, true);
  // ── Tab counts ──
  const counts: Record<TabFilter, number> = {
    ALL:       workingAuctions.length,
    LIVE:      workingAuctions.filter(a => a.status === 'ACTIVE').length,
    SCHEDULED: workingAuctions.filter(a => a.status === 'SCHEDULED').length,
    ENDED:     workingAuctions.filter(a => a.status === 'ENDED' || a.status === 'CANCELLED').length,
    ARCHIVED:  archivedAuctions.length,
    WON:       wonAuctions.length,
  };

  const displayed = (() => {
    switch (activeTab) {
      case 'LIVE':      return workingAuctions.filter(a => a.status === 'ACTIVE');
      case 'SCHEDULED': return workingAuctions.filter(a => a.status === 'SCHEDULED');
      case 'ENDED':     return workingAuctions.filter(a => a.status === 'ENDED' || a.status === 'CANCELLED');
      case 'ARCHIVED':  return archivedAuctions;
      case 'WON':       return wonAuctions;
      default:          return workingAuctions;
    }
  })();

  // ── Open auction context (even after it ends), not retail detail ──
  const handleTap = async (item: AuctionItem) => {
    if (editingId === item.id) return; // ignore tap when edit form is open
    setNavigating(item.id);
    try {
      const listing = await getListingById(item.listing.id);
      if (!listing) { Alert.alert('Not available', 'Could not load listing.'); return; }
      // Ended and provisional auction records retain results, buyer fee and
      // handover context. Sending them to retail VehicleDetail hides those.
      navigation?.navigate('LiveAuctionDetailed', { listing: { ...listing, auctionId: item.id } });
    } catch {
      Alert.alert('Error', 'Could not load listing details.');
    } finally {
      setNavigating(null);
    }
  };

  // Same endpoint SettingsScreen reads (`SettingsScreen.tsx:266-274`).
  useEffect(() => {
    (async () => {
      try {
        const res = await apiClient<{ success: boolean; data: { onboardingComplete?: boolean } }>(
          '/users/stripe-connect/status',
        );
        if (res?.success) setPayoutOnboarded(!!res.data?.onboardingComplete);
      } catch { /* leave null — unknown, so say nothing */ }
    })();
  }, []);

  // Seller attestation only: the vehicle price goes directly to the seller,
  // never through CarMazium. An explicit confirmation unlocks NEW proof upload.
  const handleFundsConfirmation = useCallback((item: AuctionItem) => {
    if (!workspaceIsCurrent(workspace) || !canManageHandover) return;
    const amount = Number(item.winningBidAmount ?? 0).toLocaleString('en-GB');
    Alert.alert(
      'Confirm vehicle payment received',
      `Confirm only when the full £${amount} has cleared in your account. CarMazium does not collect or verify this payment.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Funds received',
          onPress: () => {
            if (!workspaceIsCurrent(workspace)) return;
            void (async () => {
              setFundsConfirming(prev => ({ ...prev, [item.id]: true }));
              setFundsConfirmError(prev => ({ ...prev, [item.id]: null }));
              try {
                await apiClient(`/auctions/${item.id}/seller-funds-confirmation`, {
                  method: 'POST',
                  body: JSON.stringify({ confirmed: true }),
                });
                haptics.success();
                await fetchAuctions(true);
              } catch (err: any) {
                setFundsConfirmError(prev => ({ ...prev, [item.id]: err?.message || 'Confirmation failed. Please try again.' }));
              } finally {
                setFundsConfirming(prev => ({ ...prev, [item.id]: false }));
              }
            })();
          },
        },
      ],
    );
  }, [workspace, canManageHandover, fetchAuctions]);

  // ── Handover proof upload ──
  async function handleHandoverUpload(auctionId: string) {
    if (!workspaceIsCurrent(workspace)) return;
    if (!canManageHandover) {
      setHandoverError(prev => ({
        ...prev,
        [auctionId]: 'Your dealership role can view this auction but does not allow handover submission.',
      }));
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: 'images' as any,
      allowsEditing: false,
      quality: 1.0,
    });
    if (result.canceled || !workspaceIsCurrent(workspace)) return;
    setHandoverUploading(prev => ({ ...prev, [auctionId]: true }));
    setHandoverError(prev => ({ ...prev, [auctionId]: null }));
    try {
      const jpegUri = await convertAndCompress(result.assets[0].uri);
      if (!workspaceIsCurrent(workspace)) return;
      // Uploaded through the backend into a private bucket — not into the
      // public `listings` bucket. The object key is generated server-side.
      await submitHandoverProof(auctionId, {
        uri: jpegUri,
        name: `${auctionId}-${Date.now()}.jpg`,
        type: 'image/jpeg',
      });
      haptics.success();
      setHandoverUploaded(prev => ({ ...prev, [auctionId]: true }));
      Alert.alert(
        'Handover proof uploaded',
        'Your proof is now awaiting admin approval — the £100 seller bonus will be released once verified.',
      );
    } catch (err: any) {
      setHandoverError(prev => ({ ...prev, [auctionId]: err.message ?? 'Upload failed' }));
    } finally {
      setHandoverUploading(prev => ({ ...prev, [auctionId]: false }));
    }
  }

  // ── Close Bids — ends an ACTIVE auction immediately, matching web's
  // handleClose (POST /auctions/:id/close). A winner is still determined if
  // the reserve was met by the time of closing. ──
  async function handleCloseBids(item: AuctionItem) {
    if (!workspaceIsCurrent(workspace) || !canManageAuctions) return;
    setClosingId(item.id);
    try {
      await apiClient(`/auctions/${item.id}/close`, { method: 'POST' });
      haptics.success();
      await fetchAuctions(true);
      Alert.alert('Auction Closed', 'Bidding has ended — a winner was determined if the reserve was met.');
    } catch (err: any) {
      Alert.alert('Error', err?.message ?? 'Failed to close auction.');
    } finally {
      setClosingId(null);
    }
  }

  async function handleConnectWithWinner(item: AuctionItem) {
    if (!workspaceIsCurrent(workspace)) return;
    const winnerId = item.winnerId ?? item.winner?.id;
    if (!winnerId || !item.buyerFeePaid || item.buyerRefusedAt) return;
    setConnectingChat(true);
    try {
      const res = await apiClient<{ success: boolean; data: { id: string } }>(
        '/chat/rooms',
        { method: 'POST', body: JSON.stringify({ participantId: winnerId, listingId: item.listing.id }) },
      );
      if (res?.success && res.data?.id) {
        setResultsAuction(null);
        navigation?.navigate('ChatScreen', { threadId: res.data.id });
      }
    } catch (err: any) {
      Alert.alert('Could not open chat', err?.message ?? 'Please try again.');
    } finally {
      setConnectingChat(false);
    }
  }

  // ── Auction overflow menu (SCHEDULED + ACTIVE) ──
  function openDigestModal(item: AuctionItem) {
    setDigestTags(item.customTags ?? []);
    setDigestTagInput('');
    setDigestRating(item.sellerSelfRating ?? null);
    setDigestError(null);
    setDigestAuction(item);
  }

  function handleAuctionMenu(item: AuctionItem) {
    if (!workspaceIsCurrent(workspace) || !canManageAuctions) return;
    if (item.status === 'ACTIVE') {
      Alert.alert(
        'Auction Options',
        item.listing.title ?? 'Live Auction',
        [
          {
            text: 'Also List for Sale',
            onPress: () => {
              setRetailPrice('');
              setRetailTier('BASIC');
              setRetailError(null);
              setAlsoRetailAuction(item);
            },
          },
          {
            text: 'Set Digest',
            onPress: () => openDigestModal(item),
          },
          {
            text: 'Close Bids',
            style: 'destructive',
            onPress: () => Alert.alert(
              'Close Bids',
              'Close this auction now? Bidding will end immediately and a winner will be determined if the reserve has been met. This cannot be undone.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Close Bids', style: 'destructive', onPress: () => handleCloseBids(item) },
              ],
            ),
          },
          { text: 'Dismiss', style: 'cancel' },
        ],
      );
      return;
    }
    if (!item.sellerManagement?.canEditAuction) return;
    // SCHEDULED
    Alert.alert(
      'Manage Auction',
      item.listing.title ?? 'Scheduled Auction',
      [
        {
          text: 'Edit Auction',
          onPress: () => openEditForm(item),
        },
        {
          text: 'Set Digest',
          onPress: () => openDigestModal(item),
        },
        {
          text: 'Cancel Auction',
          style: 'destructive',
          onPress: () => confirmCancelAuction(item),
        },
        { text: 'Dismiss', style: 'cancel' },
      ],
    );
  }

  // ── Digest handler ──
  async function handleDigestSubmit() {
    if (!workspaceIsCurrent(workspace) || !canManageAuctions || !digestAuction) return;
    setDigestSaving(true);
    setDigestError(null);
    try {
      const res = await apiClient<{ success: boolean; data: { customTags: string[]; sellerSelfRating: number | null } }>(
        `/auctions/${digestAuction.id}/digest`,
        { method: 'PATCH', body: JSON.stringify({ customTags: digestTags, sellerSelfRating: digestRating }) },
      );
      haptics.success();
      setAuctions(prev =>
        prev.map(a =>
          a.id === digestAuction.id
            ? { ...a, customTags: res?.data?.customTags ?? digestTags, sellerSelfRating: res?.data?.sellerSelfRating ?? digestRating }
            : a,
        ),
      );
      setDigestAuction(null);
    } catch (err: any) {
      setDigestError(err?.message ?? 'Could not save digest. Please try again.');
    } finally {
      setDigestSaving(false);
    }
  }

  function addDigestTag() {
    const tag = digestTagInput.trim();
    if (!tag || digestTags.length >= 10 || digestTags.includes(tag)) { setDigestTagInput(''); return; }
    setDigestTags(prev => [...prev, tag]);
    setDigestTagInput('');
  }

  // ── Also List for Sale handler ──
  async function handleAlsoRetailSubmit() {
    if (!workspaceIsCurrent(workspace) || !canManageAuctions || !alsoRetailAuction) return;
    const price = parseFloat(retailPrice.replace(/[^0-9.]/g, ''));
    if (isNaN(price) || price <= 0) { setRetailError('Enter a valid asking price.'); return; }

    setRetailSubmitting(true);
    setRetailError(null);
    let linkedListingId: string | null = null;
    try {
      const res = await alsoListRetail(alsoRetailAuction.listingId, price, retailTier);
      if (!workspaceIsCurrent(workspace)) return;
      linkedListingId = res.linkedListingId;

      // The linked Retail row is created as a draft. It is not public until its
      // listing fee is paid and the normal admin-review gate has completed.
      const sheet = await createPaymentSheet({
        listingId: res.linkedListingId,
        amount: retailTier === 'BASIC' ? 1 : retailTier === 'STANDARD' ? 10 : 25,
        type: 'LISTING_FEE',
        currency: 'gbp',
        badgeTier: retailTier,
      });
      if (!workspaceIsCurrent(workspace)) return;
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
      if (!workspaceIsCurrent(workspace)) return;

      const { error: presentError } = await presentPaymentSheet();
      if (!workspaceIsCurrent(workspace)) return;
      if (presentError) {
        if (presentError.code === 'Canceled') {
          setAlsoRetailAuction(null);
          Alert.alert(
            'Payment cancelled',
            'The Retail listing was saved as a draft. Your auction is unchanged. You can publish the Retail listing later from My Listings.',
            [{ text: 'OK' }],
          );
          return;
        }
        throw new Error(presentError.message);
      }

      // Reconcile immediately instead of waiting for the webhook/UI refresh.
      // /publish understands both Checkout Sessions and native PaymentIntents.
      const publish = await apiClient<{
        success: boolean;
        data: { activated: boolean; pendingReview?: boolean; requiresPayment?: boolean };
      }>(`/listings/${res.linkedListingId}/publish`, { method: 'POST' });

      haptics.success();
      setAlsoRetailAuction(null);

      if (publish?.data?.activated) {
        Alert.alert(
          'Retail listing published',
          'The Retail listing is live and your auction remains available under its existing rules.',
        );
      } else if (publish?.data?.pendingReview) {
        Alert.alert(
          'Retail listing submitted for review',
          'Payment was successful. The Retail listing will go live after admin review; your auction continues separately.',
        );
      } else {
        Alert.alert(
          'Payment received',
          'Your Retail listing was created and the payment was received. CarMazium is confirming the review submission; check My Listings shortly.',
        );
      }
    } catch (err: any) {
      // alsoListRetail creates the linked row before payment. Never imply that
      // a payment error made the vehicle public; the seller can safely resume
      // from My Listings without creating another vehicle.
      setAlsoRetailAuction(null);
      if (linkedListingId) {
        Alert.alert(
          'Retail listing saved as draft',
          `${err?.message ?? 'Payment could not be completed.'} Your auction is unchanged. Publish the Retail draft from My Listings when ready.`,
        );
      } else {
        Alert.alert(
          'Could not create Retail listing',
          err?.message ?? 'The Retail listing could not be created. Your auction is unchanged.',
        );
      }
    } finally {
      setRetailSubmitting(false);
    }
  }

  function openEditForm(item: AuctionItem) {
    if (!workspaceIsCurrent(workspace) || !canManageAuctions || !item.sellerManagement?.canEditAuction || editLocked.current) return;
    setEditingId(item.id);
    setEditReserve(String(item.reservePrice));
    setEditStart(new Date(item.startTime));
    setEditBuyItNow(item.buyItNowPrice == null ? '' : String(item.buyItNowPrice));
    setShowEditDatePicker(false);
    setEditPickerMode('date');
    setEditMinIncrement(String(item.minIncrement));
    setEditError(null);
  }

  function closeEditForm() {
    setEditingId(null);
    setEditReserve('');
    setEditBuyItNow('');
    setShowEditDatePicker(false);
    setEditMinIncrement('');
    setEditError(null);
  }

  function confirmCancelAuction(item: AuctionItem) {
    if (!workspaceIsCurrent(workspace) || !canManageAuctions || !item.sellerManagement?.canEditAuction) return;
    Alert.alert(
      'Cancel Auction',
      'Cancel this auction? Bidders will be notified.',
      [
        { text: 'Keep Auction', style: 'cancel' },
        {
          text: 'Cancel Auction',
          style: 'destructive',
          onPress: () => cancelAuction(item),
        },
      ],
    );
  }

  async function cancelAuction(item: AuctionItem) {
    if (!workspaceIsCurrent(workspace) || !canManageAuctions || !item.sellerManagement?.canEditAuction) return;
    try {
      await apiClient(`/auctions/${item.id}/cancel`, { method: 'PATCH' });
      haptics.medium();
      // Keep the cancelled record available in completed auction history.
      await fetchAuctions(true);
    } catch (err: any) {
      Alert.alert('Failed', err?.message ?? 'Could not cancel auction. Please try again.');
    }
  }

  async function saveAuctionEdit(item: AuctionItem) {
    if (!workspaceIsCurrent(workspace) || editLocked.current || !canManageAuctions || !item.sellerManagement?.canEditAuction) return;
    if (getAuctionOpeningBid(Number(item.listing.price ?? 0)) <= 0) {
      setEditError('This vehicle needs a valid Estimated Market Value before it can be auctioned.');
      return;
    }
    editLocked.current = true;
    setEditSaving(true);
    setEditError(null);
    try {
      await updateScheduledAuction(item.id, {
        reserve: editReserve, increment: editMinIncrement, buyItNow: editBuyItNow, start: editStart,
      });
      haptics.success();
      closeEditForm();
      // The server owns the closing time and opening bid, so use its new record.
      await fetchAuctions(true);
    } catch (err: any) {
      setEditError(err?.message ?? 'Could not save changes. Please try again.');
    } finally {
      editLocked.current = false;
      setEditSaving(false);
    }
  }

  function onEditDateChange(event: DateTimePickerEvent, selected?: Date) {
    if (event.type === 'dismissed') { setShowEditDatePicker(false); return; }
    if (editSaving) return;
    if (selected) { setEditStart(selected); setEditError(null); }
    if (Platform.OS === 'android') {
      if (editPickerMode === 'date') setEditPickerMode('time');
      else setShowEditDatePicker(false);
    }
  }

  // ── Create auction modal ──

  function resetCreateModal() {
    setCreateStep(1);
    setSelectedListing(null);
    setEligibleListings([]);
    setStartDate(new Date(Date.now() + 5 * 60 * 1000));
    setShowDatePicker(false);
    setPickerMode('date');
    setNewReservePrice('');
    setNewStartingBid('');
    setNewMinIncrement('100');
    setNewBuyItNowPrice('');
    setCreateError(null);
  }

  async function openCreateModal(presetListingId?: string) {
    if (!workspaceIsCurrent(workspace) || !canManageAuctions) return;
    resetCreateModal();
    setCreateModalVisible(true);
    setListingsLoading(true);
    try {
      // Both reads must be complete and current before offering stock. A failed
      // auction read must never masquerade as an empty history.
      const [listings, knownAuctions] = await Promise.all([
        fetchAllMyListings<EligibleListing>(),
        fetchAllMyAuctions<AuctionItem>('list'),
      ]);
      const eligible = eligibleAuctionListings(listings, knownAuctions);
      setEligibleListings(eligible);
      if (presetListingId) {
        const match = eligible.find(listing => listing.id === presetListingId);
        if (match) selectListing(match);
      }
    } catch (error: any) {
      setCreateError(error?.message || 'Could not load available vehicles. Please retry.');
    } finally { setListingsLoading(false); }
  }

  // Canonical website Create Auction button goes straight to the existing,
  // authorized native listing-picker flow. Never auto-open it for staff who
  // lack MANAGE_INVENTORY (or while dealer permissions are loading).
  const [createRouteHandled, setCreateRouteHandled] = useState(false);
  useEffect(() => {
    if (!route.params?.openCreate || createRouteHandled || (dealerWorkspace && dealerAccessLoading)) return;
    setCreateRouteHandled(true);
    if (canManageAuctions) {
      void openCreateModal();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.openCreate, createRouteHandled, dealerAccessLoading, dealerWorkspace, canManageAuctions]);

  // Opened from My cars with a specific car: show its results (ended) or its
  // auction menu once loaded. Distinct from preselectListingId, which starts
  // a new auction for a listing.
  const focusListingId: string | undefined = route.params?.focusListingId;
  const focusHandled = useRef<string | null>(null);
  useEffect(() => {
    if (!focusListingId || focusHandled.current === focusListingId || (dealerWorkspace && dealerAccessLoading)) return;
    const match = auctions.find(a => a.listingId === focusListingId);
    if (!match) return;
    focusHandled.current = focusListingId;
    setActiveTab(match.sellerManagement?.archived ? 'ARCHIVED' : 'ALL');
    if (match.status === 'ENDED' || match.status === 'CANCELLED') setResultsAuction(match);
    else if (match.sellerManagement?.canEditAuction) openEditForm(match);
    else handleAuctionMenu(match);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusListingId, auctions, dealerWorkspace, dealerAccessLoading, canManageAuctions]);

  // Auto-open the create flow once when arriving with a preselected listing.
  useEffect(() => {
    if (preselectListingId && !preselectHandled && canManageAuctions) {
      setPreselectHandled(true);
      openCreateModal(preselectListingId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preselectListingId, preselectHandled, canManageAuctions]);

  function selectListing(listing: EligibleListing) {
    setSelectedListing(listing);
    setStartDate(new Date(Date.now() + 5 * 60 * 1000));
    setShowDatePicker(false);
    setPickerMode('date');
    setCreateError(null);
    setCreateStep(2);
  }

  const renderListingPickCard = useCallback(({ item }: { item: EligibleListing }) => {
    const thumb = item.images?.[0];
    const title = item.title || [item.year, item.make, item.model].filter(Boolean).join(' ') || 'Untitled';
    const price = item.price ? `£${Number(item.price).toLocaleString('en-GB')}` : '–';
    return (
      <TouchableOpacity
        style={styles.listingPickCard}
        onPress={() => selectListing(item)}
        activeOpacity={0.8}
      >
        {thumb ? (
          <Image source={{ uri: thumb }} style={styles.listingPickThumb} contentFit="cover" transition={200} />
        ) : (
          <View style={[styles.listingPickThumb, styles.listingPickThumbPlaceholder]}>
            <MaterialCommunityIcons name="car-outline" size={20} color={Colors.textMuted} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text style={styles.listingPickTitle} numberOfLines={1}>{title}</Text>
          <Text style={styles.listingPickPrice}>{price}</Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
      </TouchableOpacity>
    );
  }, []);

  function onDateChange(event: DateTimePickerEvent, selected?: Date) {
    if (event.type === 'dismissed') {
      setShowDatePicker(false);
      return;
    }
    if (selected) {
      setStartDate(selected);
    }
    if (Platform.OS === 'android') {
      if (pickerMode === 'date') {
        // Android: after date selected, immediately show time picker
        setPickerMode('time');
        setShowDatePicker(true);
      } else {
        setShowDatePicker(false);
      }
    }
  }

  async function handleCreateSubmit() {
    if (!workspaceIsCurrent(workspace) || !selectedListing || !canManageAuctions) return;

    // Validate start time
    if (startDate.getTime() < Date.now() + 60_000) {
      setCreateError('Start time must be at least 1 minute in the future.');
      return;
    }

    const reserve = parseFloat(newReservePrice.replace(/[^0-9.]/g, ''));
    const starting = platformOpeningBid;
    const increment = parseFloat(newMinIncrement.replace(/[^0-9.]/g, '')) || 100;
    const bin = newBuyItNowPrice.trim() ? parseFloat(newBuyItNowPrice.replace(/[^0-9.]/g, '')) : undefined;

    if (isNaN(reserve) || reserve <= 0) { setCreateError('Enter a valid reserve price.'); return; }
    if (starting <= 0) { setCreateError('This vehicle needs a valid Estimated Market Value before it can be auctioned.'); return; }
    if (bin != null && (isNaN(bin) || bin <= 0)) {
      setCreateError('Enter a valid Buy It Now price above £0, or leave it blank.');
      return;
    }
    if (bin != null && bin < reserve) {
      setCreateError('Buy It Now price must be equal to or higher than the reserve price.');
      return;
    }

    setCreateSubmitting(true);
    setCreateError(null);
    try {
      const auctionPayload = {
        startTime: startDate.toISOString(),
        reservePrice: reserve,
        startingBid: starting,
        minIncrement: increment,
        ...(bin != null && !isNaN(bin) && bin > 0 && { buyItNowPrice: bin }),
      };

      if (selectedListing.status === 'ACTIVE' && selectedListing.type === 'CLASSIFIED') {
        // Preserve the live retail listing and create the auction as its linked
        // review-gated counterpart.
        await apiClient(`/listings/${selectedListing.id}/also-auction`, {
          method: 'POST',
          body: JSON.stringify(auctionPayload),
        });
      } else {
        // Reserve-not-met auctions return to DRAFT/CLASSIFIED and are rescheduled
        // on their existing Listing/Auction pair by POST /auctions.
        await apiClient('/auctions', {
          method: 'POST',
          body: JSON.stringify({
            listingId: selectedListing.id,
            ...auctionPayload,
          }),
        });
      }
      haptics.success();
      setCreateModalVisible(false);
      resetCreateModal();
      await fetchAuctions(true);
      Alert.alert(
        'Auction Submitted for Review',
        'Your auction has been scheduled and sent for review. Once approved, it will run for a full 24 hours.',
      );
    } catch (err: any) {
      setCreateError(err?.message ?? 'Could not create auction. Please try again.');
    } finally {
      setCreateSubmitting(false);
    }
  }

  // ── Render card ──
  // Wrapped in useCallback (though this row still closes over a lot of local
  // edit/upload state, so its identity churns whenever that state changes —
  // this is the "at minimum stable when unrelated state is untouched" case,
  // mobile-audit.md P3/P4).
  const renderCard = useCallback(({ item }: { item: AuctionItem }) => {
    const cfg = STATUS_CFG[item.status] ?? STATUS_CFG.CANCELLED;
    const thumb = item.listing.images?.[0];
    const listingTitle = item.listing.title
      || [item.listing.year, item.listing.make, item.listing.model].filter(Boolean).join(' ')
      || 'Untitled';
    const topValidBid = item.listing.bids?.[0]?.amount;
    const hasBids = (item.listing._count?.bids ?? 0) > 0 && topValidBid != null;
    const bidPrice = hasBids ? Number(topValidBid) : Number(item.startingBid);
    const price = Number.isFinite(bidPrice) && bidPrice > 0 ? `£${bidPrice.toLocaleString('en-GB')}` : '–';
    const isLoadingNav = navigating === item.id;
    const isEditOpen = editingId === item.id;
    const isScheduled = item.status === 'SCHEDULED';
    const stage = getSellerAuctionStage(item);
    const isEnded = item.status === 'ENDED' && !!item.winnerId && !item.buyerRefusedAt;

    return (
      <View style={[styles.card, { borderLeftColor: cfg.borderColor }]}>
        {/* Main row — tappable to navigate */}
        <TouchableOpacity
          style={styles.cardRow}
          onPress={() => handleTap(item)}
          activeOpacity={0.8}
          disabled={!!navigating || isEditOpen}
        >
          <View style={styles.thumb}>
            {thumb ? (
              <Image source={{ uri: thumb }} style={styles.thumbImg} contentFit="cover" transition={200} cachePolicy="memory-disk" />
            ) : (
              <View style={styles.thumbPlaceholder}>
                <MaterialCommunityIcons name="gavel" size={22} color={Colors.textMuted} />
              </View>
            )}
          </View>

          <View style={styles.cardInfo}>
            <Text style={styles.cardTitle} numberOfLines={1}>{listingTitle}</Text>
            <Text style={styles.cardPrice}>{price}</Text>
            <Text style={{ color: Colors.textMuted, fontSize: 11 }}>{hasBids ? 'Current bid' : 'Starting bid'}</Text>
            <Text style={styles.cardMeta}>
              {isScheduled ? `Starts ${fmtDate(item.startTime)}` : `Ends ${fmtDate(item.endTime)}`}
            </Text>
          </View>

          <View style={styles.cardRight}>
            <View style={[styles.statusChip, { backgroundColor: cfg.chipBg }]}>
              <Text style={[styles.statusChipText, { color: provisionalPending(item) ? Colors.warning : cfg.chipText }]}>{provisionalPending(item) ? 'PROVISIONALLY SOLD' : cfg.label}</Text>
            </View>
            {isLoadingNav ? (
              <ActivityIndicator size="small" color={Colors.textMuted} style={{ width: 28, height: 28 }} />
            ) : canManageAuctions && (isScheduled || item.status === 'ACTIVE') ? (
              // Three-dots menu for SCHEDULED (edit/cancel) and ACTIVE (also-list-retail/close-bids)
              <TouchableOpacity
                style={styles.menuBtn}
                onPress={() => handleAuctionMenu(item)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                activeOpacity={0.7}
              >
                <Ionicons name="ellipsis-vertical" size={18} color={Colors.textMuted} />
              </TouchableOpacity>
            ) : item.status === 'ENDED' ? (
              // Results — winner/no-winner summary, matches web's Results button
              <TouchableOpacity
                style={styles.resultsBtn}
                onPress={() => setResultsAuction(item)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                activeOpacity={0.8}
              >
                <Ionicons name="bar-chart-outline" size={13} color={Colors.accent} style={{ marginRight: 4 }} />
                <Text style={styles.resultsBtnText}>Results</Text>
              </TouchableOpacity>
            ) : (
              <Ionicons name="chevron-forward" size={18} color={Colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
            )}
          </View>
        </TouchableOpacity>

        {stage !== 'NOT_APPLICABLE' ? (
          <View style={{ paddingHorizontal: 14, paddingBottom: 10 }}>
            <Text style={{ fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.textPrimary }}>
              {getSellerStageLabel(stage)}
            </Text>
            <Text style={{ fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 4 }}>
              {getSellerStageHint(stage)}
            </Text>
          </View>
        ) : null}

        <View style={styles.managementActions}>
          <AuctionManagementActions auction={item} canManage={canManageAuctions}
            onEditVehicle={() => navigation?.navigate('SellCarFlow', { listingId: item.listingId })}
            onEditAuction={() => openEditForm(item)}
            onRelist={() => void openCreateModal(item.listingId)}
            onChanged={() => fetchAuctions(true)} />
        </View>

        {/* Reserve / bid info row for SCHEDULED */}
        {isScheduled && (
          <View style={styles.auctionInfoRow}>
            <View style={styles.auctionInfoCell}>
              <Text style={styles.auctionInfoLabel}>RESERVE</Text>
              <Text style={styles.auctionInfoValue}>£{Number(item.reservePrice).toLocaleString('en-GB')}</Text>
            </View>
            <View style={styles.auctionInfoCell}>
              <Text style={styles.auctionInfoLabel}>STARTING BID</Text>
              <Text style={styles.auctionInfoValue}>£{Number(item.startingBid).toLocaleString('en-GB')}</Text>
            </View>
            <View style={styles.auctionInfoCell}>
              <Text style={styles.auctionInfoLabel}>INCREMENT</Text>
              <Text style={styles.auctionInfoValue}>£{Number(item.minIncrement).toLocaleString('en-GB')}</Text>
            </View>
          </View>
        )}

        {/* Inline edit form — expands when editingId matches */}
        {isEditOpen && canManageAuctions && item.sellerManagement?.canEditAuction && (
          <View style={styles.editExpand}>
            <Text style={styles.editExpandTitle}>Edit Scheduled Auction</Text>
            <Text style={styles.editLabel}>START DATE AND TIME</Text>
            <TouchableOpacity style={styles.datePickerBtn} accessibilityRole="button"
              accessibilityLabel="Change auction start date and time" disabled={editSaving}
              onPress={() => { setEditPickerMode('date'); setShowEditDatePicker(true); }}>
              <Text style={styles.datePickerBtnText}>{fmtDate(editStart.toISOString())}</Text>
            </TouchableOpacity>
            {(Platform.OS === 'ios' || showEditDatePicker) && <DateTimePicker
              value={editStart} mode={Platform.OS === 'ios' ? 'datetime' : editPickerMode}
              display={Platform.OS === 'ios' ? 'spinner' : 'default'}
              onChange={onEditDateChange} minimumDate={new Date()} disabled={editSaving}
              themeVariant={themeMode} style={Platform.OS === 'ios' ? styles.iosDatePicker : undefined} />}
            <Text style={styles.formHint}>The auction runs for 24 hours from its start time.</Text>

            {/* Reserve price */}
            <Text style={styles.editLabel}>RESERVE PRICE</Text>
            <View style={styles.editInputRow}>
              <Text style={styles.editCurrency}>£</Text>
              <TextInput
                style={styles.editInput}
                accessibilityLabel="Reserve price"
                editable={!editSaving}
                value={editReserve}
                onChangeText={v => { setEditReserve(v); setEditError(null); }}
                keyboardType="decimal-pad"
                placeholder="0"
                placeholderTextColor={Colors.textMuted}
              />
            </View>

            {/* Platform opening bid */}
            <Text style={styles.editLabel}>OPENING BID — 70% OF MARKET VALUE</Text>
            <View style={[styles.editInputRow, { opacity: 0.85 }]}>
              <Text style={styles.editCurrency}>£</Text>
              <TextInput
                style={styles.editInput}
                value={String(getAuctionOpeningBid(Number(item.listing.price ?? 0)) || item.startingBid)}
                editable={false}
                selectTextOnFocus={false}
                placeholder="0"
                placeholderTextColor={Colors.textMuted}
              />
            </View>

            {/* Minimum increment */}
            <Text style={styles.editLabel}>MIN. INCREMENT</Text>
            <View style={styles.editInputRow}>
              <Text style={styles.editCurrency}>£</Text>
              <TextInput
                style={styles.editInput}
                accessibilityLabel="Bid increment"
                editable={!editSaving}
                value={editMinIncrement}
                onChangeText={v => { setEditMinIncrement(v); setEditError(null); }}
                keyboardType="decimal-pad"
                placeholder="100"
                placeholderTextColor={Colors.textMuted}
              />
            </View>

            <Text style={styles.editLabel}>BUY IT NOW (OPTIONAL)</Text>
            <View style={styles.editInputRow}>
              <Text style={styles.editCurrency}>£</Text>
              <TextInput style={styles.editInput} accessibilityLabel="Buy It Now price"
                value={editBuyItNow} editable={!editSaving}
                onChangeText={value => { setEditBuyItNow(value); setEditError(null); }}
                keyboardType="decimal-pad" placeholder="Leave blank to disable" placeholderTextColor={Colors.textMuted} />
            </View>

            {editError && <Text accessibilityRole="alert" style={styles.editError}>{editError}</Text>}

            <View style={styles.editActions}>
              <TouchableOpacity
                style={[styles.editSaveBtn, editSaving && { opacity: 0.6 }]}
                onPress={() => saveAuctionEdit(item)}
                disabled={editSaving}
                activeOpacity={0.8}
              >
                {editSaving ? (
                  <ActivityIndicator size="small" color={Colors.onAccent} />
                ) : (
                  <Text style={styles.editSaveBtnText}>Save Changes</Text>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                onPress={closeEditForm}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                disabled={editSaving}
                activeOpacity={0.7}
              >
                <Text style={styles.editDiscard}>Discard</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Handover proof upload for ENDED auctions with a winner */}
        {isEnded ? (
          <View style={styles.handoverSection}>
            {/* Seller-only payout summary. Do not show a fixed buyer/platform
                fee breakdown here: an admin Free Purchase Grant can legitimately
                cover the £125 buyer fee at £0 while the seller's £100 bonus
                remains eligible after approved handover. This mirrors web. */}
            {!item.sellerBonusReleased && (
              <View style={styles.handoverFeeRow}>
                <View style={styles.handoverFeeCell}>
                  <Text style={styles.handoverFeeLabel}>YOUR BONUS</Text>
                  <Text style={[styles.handoverFeeValue, { color: Colors.lightGreen_4ade80 }]}>£100</Text>
                  <Text style={styles.handoverFeeLabel}>AFTER HANDOVER VERIFIED</Text>
                </View>
              </View>
            )}
            {/* Payout destination warning — before the handover work, not after
                (AUC-025). Suppressed once the bonus has been released, since by
                then it has demonstrably gone somewhere. */}
            {payoutOnboarded === false && !item.sellerBonusReleased && (
              <TouchableOpacity
                style={styles.payoutSetupPill}
                activeOpacity={0.8}
                onPress={() => navigation?.navigate('Settings')}
              >
                <Ionicons name="alert-circle-outline" size={13} color={Colors.warning} />
                <Text style={styles.payoutSetupText}>
                  Payout method not set up — connect a bank account in Settings to receive your £100 after approval.
                </Text>
              </TouchableOpacity>
            )}
            {item.handoverRejectedAt && !item.handoverSubmittedAt && !item.sellerBonusReleased ? (
              <View style={styles.payoutFailPill}>
                <Ionicons name="information-circle-outline" size={13} color={Colors.warning} />
                <Text style={styles.payoutFailText}>
                  Proof needs correction: {item.handoverRejectionReason || 'Please upload corrected handover evidence.'} Your sale and buyer fee are unchanged.
                </Text>
              </View>
            ) : null}
            {item.stripePayoutError ? (
              <View style={styles.payoutFailPill}>
                <Ionicons name="alert-circle-outline" size={13} color={Colors.paleRed_fca5a5} />
                <Text style={styles.payoutFailText}>
                  Payout failed — {item.stripePayoutError}
                </Text>
              </View>
            ) : item.sellerBonusReleased ? (
              <View style={styles.payoutOkPill}>
                <Ionicons name="checkmark-circle" size={13} color={Colors.lightGreen_4ade80} />
                <Text style={styles.handoverDone}>{stage === 'BONUS_PAID' ? '£100 bonus paid' : 'Handover approved — £100 bonus processing'}</Text>
              </View>
            ) : handoverUploaded[item.id] || item.handoverSubmittedAt || item.handoverProofUrl ? (
              <View style={styles.payoutOkPill}>
                <Ionicons name="hourglass-outline" size={13} color={Colors.lightGreen_4ade80} />
                <Text style={styles.handoverDone}>Awaiting admin approval</Text>
              </View>
            ) : dealerWorkspace && dealerAccessLoading ? (
              <View style={styles.payoutOkPill}>
                <ActivityIndicator size="small" color={Colors.lightGreen_4ade80} />
                <Text style={styles.handoverDone}>Checking dealership permissions</Text>
              </View>
            ) : !canManageHandover ? (
              <View style={styles.payoutFailPill}>
                <Ionicons name="lock-closed-outline" size={13} color={Colors.paleRed_fca5a5} />
                <Text style={styles.payoutFailText}>
                  Your dealership role can view this auction but cannot submit handover proof.
                </Text>
              </View>
            ) : !item.buyerFeePaid ? (
              <View style={styles.payoutFailPill}>
                <Ionicons name="time-outline" size={13} color={Colors.warning} />
                <Text style={styles.payoutFailText}>Waiting for the winning buyer’s £125 platform fee. No handover upload is needed yet.</Text>
              </View>
            ) : !item.sellerFundsConfirmedAt ? (
              <View style={{ gap: 10, marginTop: 12 }}>
                <Text style={styles.handoverDone}>Arrange inspection first. Confirm funds only once the buyer’s full vehicle payment has cleared directly in your account.</Text>
                {fundsConfirmError[item.id] ? (
                  <Text style={styles.payoutFailText}>{fundsConfirmError[item.id]}</Text>
                ) : null}
                <TouchableOpacity
                  style={styles.handoverButton}
                  onPress={() => handleFundsConfirmation(item)}
                  disabled={!!fundsConfirming[item.id]}
                  activeOpacity={0.8}
                >
                  {fundsConfirming[item.id]
                    ? <ActivityIndicator color={Colors.onAccent} />
                    : <Text style={styles.handoverButtonText}>Confirm Vehicle Funds Received</Text>}
                </TouchableOpacity>
              </View>
            ) : handoverError[item.id] ? (
              <ErrorBanner
                message={handoverError[item.id]!}
                onRetry={() => handleHandoverUpload(item.id)}
              />
            ) : (
              <TouchableOpacity
                style={styles.handoverButton}
                onPress={() => handleHandoverUpload(item.id)}
                disabled={handoverUploading[item.id]}
                activeOpacity={0.8}
              >
                {handoverUploading[item.id] ? (
                  <ActivityIndicator color={Colors.onAccent} />
                ) : (
                  <Text style={styles.handoverButtonText}>{stage === 'CORRECT_PROOF' ? 'Upload Corrected Handover Proof' : 'Upload Handover Proof'}</Text>
                )}
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={{
                minHeight: 42,
                borderRadius: Radius.inline,
                borderWidth: 1,
                borderColor: Colors.accentAlpha30,
                backgroundColor: Colors.accentAlpha08,
                alignItems: 'center',
                justifyContent: 'center',
                marginTop: 10,
              }}
              activeOpacity={0.8}
              onPress={() => setCancelSaleAuction(item)}
            >
              <Text style={{ fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.accent }}>
                Request Sale Cancellation
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
    );
  }, [
    navigating,
    editingId,
    handleTap,
    handleAuctionMenu,
    editReserve,
    editStart,
    editBuyItNow,
    showEditDatePicker,
    editPickerMode,
    onEditDateChange,
    canManageAuctions,
    dealerWorkspace,
    dealerAccessLoading,
    editMinIncrement,
    editError,
    editSaving,
    saveAuctionEdit,
    closeEditForm,
    handoverUploaded,
    handoverError,
    handoverUploading,
    handleHandoverUpload,
    handleFundsConfirmation,
    fundsConfirming,
    fundsConfirmError,
    setCancelSaleAuction,
  ]);

  // Won auctions are a read-only, buyer-perspective list — none of the
  // seller actions above (edit, close bids, handover upload, results modal)
  // apply since the current user isn't the seller on these. Tapping reuses
  // handleTap's existing ENDED-status branch (navigates to VehicleDetail,
  // which already surfaces seller contact/chat).
  const renderWonCard = useCallback(({ item }: { item: WonAuctionItem }) => {
    const thumb = item.listing.images?.[0];
    const listingTitle = item.listing.title
      || [item.listing.year, item.listing.make, item.listing.model].filter(Boolean).join(' ')
      || 'Untitled';
    const wonFor = item.winningBidAmount != null
      ? `£${Number(item.winningBidAmount).toLocaleString('en-GB')}`
      : 'Winning bid unavailable';
    const sellerName = item.listing.seller?.dealerProfile?.companyName
      || [item.listing.seller?.firstName, item.listing.seller?.lastName].filter(Boolean).join(' ')
      || 'Private seller';
    const isLoadingNav = navigating === item.id;

    const purchaseId = purchaseByListing[item.listing.id];
    return (
      <View style={[styles.card, { borderLeftColor: Colors.success }]}>
        <TouchableOpacity
          style={styles.cardRow}
          // With a recorded purchase, the card opens that vehicle's purchase
          // record (photos, advert, damage, fee, delivery). Otherwise it keeps
          // opening the advert as before.
          onPress={() => purchaseId
            ? navigation?.navigate('DealerPurchaseDetail', { saleId: purchaseId })
            : handleTap(item as any)}
          activeOpacity={0.8}
          disabled={!!navigating}
          accessibilityRole="button"
          accessibilityLabel={purchaseId ? `Open purchase record for ${listingTitle}` : listingTitle}
        >
          <View style={styles.thumb}>
            {thumb ? (
              <Image source={{ uri: thumb }} style={styles.thumbImg} contentFit="cover" transition={200} cachePolicy="memory-disk" />
            ) : (
              <View style={styles.thumbPlaceholder}>
                <MaterialCommunityIcons name="trophy" size={22} color={Colors.textMuted} />
              </View>
            )}
          </View>
          <View style={styles.cardInfo}>
            <Text style={styles.cardTitle} numberOfLines={1}>{listingTitle}</Text>
            <Text style={styles.cardPrice}>Won for {wonFor}</Text>
            {!item.buyerFeePaid ? (
              <Text style={styles.cardMeta}>
                Buyer fee: {formatBuyerFeeRemaining(item.buyerFeeDeadlineAt, wonNowMs)
                  || 'due within 72h of recorded win — open for exact time'}
              </Text>
            ) : null}
            <Text style={styles.cardMeta} numberOfLines={1}>{sellerName} · Ended {fmtDate(item.endTime)}</Text>
          </View>
          <View style={styles.cardRight}>
            <View style={[styles.statusChip, { backgroundColor: Colors.successAlpha15 }]}>
              <Text style={[styles.statusChipText, { color: Colors.success }]}>WON</Text>
            </View>
            {isLoadingNav ? (
              <ActivityIndicator size="small" color={Colors.textMuted} style={{ width: 28, height: 28 }} />
            ) : (
              <Ionicons name="chevron-forward" size={18} color={Colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
            )}
          </View>
        </TouchableOpacity>
        {purchaseId && (
          <View style={styles.wonActions}>
            <TouchableOpacity accessibilityRole="button"
              onPress={() => navigation?.navigate('DealerPurchaseDetail', { saleId: purchaseId })}
              style={styles.wonAction}>
              <Text style={styles.wonActionText}>Purchase details</Text>
            </TouchableOpacity>
            {/* The advert link the card used to open stays one tap away. */}
            <TouchableOpacity accessibilityRole="button"
              onPress={() => handleTap(item as any)}
              disabled={!!navigating}
              style={styles.wonAction}>
              <Text style={styles.wonActionTextMuted}>View advert</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  }, [navigating, handleTap, wonNowMs, purchaseByListing, navigation]);

  return (
    <View style={styles.container}>
      {cancelSaleAuction && (
        <SaleCancellationSheet
          visible={cancelSaleAuction != null}
          listingId={cancelSaleAuction.listingId || cancelSaleAuction.listing.id}
          vehicleTitle={cancelSaleAuction.listing.title || 'Vehicle'}
          onClose={() => setCancelSaleAuction(null)}
          onCreated={() => void fetchAuctions(true)}
        />
      )}
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />
      <LinearGradient
        colors={[Colors.accentAlpha04, Colors.infoBlueAlpha03, Colors.bgPrimary]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 0.7 }}
        style={StyleSheet.absoluteFillObject}
      />
      <View style={{ height: insets.top }} />

      {/* Header */}
      <View style={styles.header}>
        <IconButton style={styles.backBtn} icon={<Ionicons name="chevron-back" size={20} color={Colors.white} />} onPress={() => navigation?.goBack()} accessibilityLabel="Go back" />
        <Text style={styles.headerTitle}>My Auctions</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <IconButton style={styles.backBtn} icon={<Ionicons name="add" size={22} color={Colors.white} />} onPress={() => navigation?.navigate('SellCarFlow')} accessibilityLabel="Add listing" />
          <HamburgerButton />
        </View>
      </View>

      {/* Status tabs */}
      <ScrollView
        horizontal
        style={Layout.hScroll}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.tabsContent}
      >
        {(['ALL', 'LIVE', 'SCHEDULED', 'ENDED', 'ARCHIVED', 'WON'] as TabFilter[]).map(tab => (
          <TouchableOpacity
            key={tab}
            style={[styles.tab, activeTab === tab && styles.tabActive]}
            accessibilityRole="button" accessibilityLabel={tab === 'ALL' ? 'Working list' : tab}
            accessibilityState={{ selected: activeTab === tab }}
            onPress={() => setActiveTab(tab)}
            activeOpacity={0.75}
          >
            <Text style={[styles.tabText, activeTab === tab && styles.tabTextActive]}>
              {tab}{counts[tab] > 0 ? ` (${counts[tab]})` : ''}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      {activeTab === 'ARCHIVED' && <Text style={styles.archiveHint}>Archived auctions keep their results and sale records.</Text>}

      {/* Seller auction management remains here; purchase tabs belong to the buyer's Purchases screen. */}
      {activeTab === 'WON' && canViewPurchases && (
        <TouchableOpacity accessibilityRole="button" style={styles.tab}
          onPress={() => navigation?.navigate('DealerPurchases', { stage: 'progress', channel: 'auction' })}>
          <Text style={styles.tabText}>My purchases</Text>
        </TouchableOpacity>
      )}

      {(activeTab === 'WON' ? wonFetchError : auctionsFetchError) && (
        <View style={{ paddingHorizontal: 20, marginBottom: 10 }}>
          <ErrorBanner
            message={(activeTab === 'WON' ? wonFetchError : auctionsFetchError)!}
            onRetry={() => activeTab === 'WON' ? void fetchWonAuctions(true) : void fetchAuctions(true)}
          />
        </View>
      )}

      {/* Content */}
      {(activeTab === 'WON' ? wonLoading : loading) ? (
        <View style={styles.skeletonList}>
          {Array.from({ length: 5 }).map((_, i) => (
            <View key={`sk-${i}`} style={styles.skeletonRow}>
              <Skeleton w={64} h={56} r={10} />
              <View style={styles.skeletonInfo}>
                <Skeleton w={140} h={14} r={6} />
                <Skeleton w={80} h={16} r={6} />
                <Skeleton w={60} h={12} r={5} />
              </View>
              <View style={styles.skeletonRight}>
                <Skeleton w={72} h={20} r={10} />
                <Skeleton w={22} h={22} r={6} />
              </View>
            </View>
          ))}
        </View>
      ) : displayed.length === 0 && !(activeTab === 'WON' ? wonFetchError : auctionsFetchError) ? (
        <EmptyState
          icon={activeTab === 'WON' ? 'trophy-outline' : 'hammer-outline'}
          title={activeTab === 'WON' ? 'No auctions won yet' : activeTab === 'ARCHIVED' ? 'No archived auctions' : 'No auctions yet'}
          subtitle={activeTab === 'WON' ? 'Auctions you win as a bidder will appear here.' : activeTab === 'ARCHIVED' ? 'Auctions you archive from your working list will appear here.' : 'Your live and scheduled auctions will appear here.'}
          ctaLabel={canManageAuctions && activeTab !== 'WON' && activeTab !== 'ARCHIVED' ? 'Create auction' : undefined}
          onCtaPress={() => void openCreateModal()}
        />
      ) : activeTab === 'WON' ? (
        <FlatList
          data={wonAuctions}
          keyExtractor={item => item.id}
          renderItem={renderWonCard}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchWonAuctions(true)}
              tintColor={Colors.accent}
            />
          }
          ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
          ListFooterComponent={<View style={{ height: 40 }} />}
        />
      ) : (
        <FlatList
          data={displayed as AuctionItem[]}
          keyExtractor={item => item.id}
          renderItem={renderCard}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchAuctions(true)}
              tintColor={Colors.accent}
            />
          }
          ItemSeparatorComponent={() => <View style={{ height: 10 }} />}
          ListFooterComponent={
            <View>
              {canManageAuctions && <TouchableOpacity
                style={styles.createAuctionBtn}
                onPress={() => openCreateModal()}
                activeOpacity={0.85}
              >
                <MaterialCommunityIcons name="gavel" size={18} color={Colors.onAccent} />
                <Text style={styles.createAuctionText}>CREATE AUCTION</Text>
              </TouchableOpacity>}
              <View style={{ height: 110 }} />
            </View>
          }
        />
      )}
      {/* ── Also List for Sale Modal ── */}
      <BottomSheet
        visible={alsoRetailAuction !== null}
        onClose={() => setAlsoRetailAuction(null)}
        title="Also List for Sale"
        avoidKeyboard
      >
        {alsoRetailAuction && (
          <Text style={styles.retailModalSub} numberOfLines={1}>
            {alsoRetailAuction.listing.title || [alsoRetailAuction.listing.year, alsoRetailAuction.listing.make, alsoRetailAuction.listing.model].filter(Boolean).join(' ')} · auction continues simultaneously
          </Text>
        )}

        <Text style={{ color: Colors.accentGreen, fontSize: 12, marginTop: 10, lineHeight: 18 }}>
          Keep your existing Auction and bids running. This will create a linked Retail draft, then request the selected listing fee. Your Retail listing will require normal admin review.
        </Text>

        {/* Price */}
        <Text style={[styles.retailFieldLabel, { marginTop: 18 }]}>ASKING PRICE (£) *</Text>
        <View style={styles.retailPriceRow}>
          <Text style={styles.retailCurrency}>£</Text>
          <TextInput
            style={styles.retailInput}
            value={retailPrice}
            onChangeText={v => { setRetailPrice(v); setRetailError(null); }}
            keyboardType="number-pad"
            placeholder="0"
            placeholderTextColor={Colors.textMuted}
            autoFocus
          />
        </View>

        {/* Plan selection */}
        <Text style={[styles.retailFieldLabel, { marginTop: 18 }]}>LISTING PLAN</Text>
        <View style={{ gap: 8, marginTop: 4 }}>
          {([
            { tier: 'BASIC' as const, label: 'Basic', price: 1, accent: Colors.white },
            { tier: 'STANDARD' as const, label: 'Standard', price: 10, accent: Colors.infoBlue },
            { tier: 'PREMIUM' as const, label: 'Premium', price: 25, accent: Colors.warning },
          ]).map(plan => (
            <TouchableOpacity
              key={plan.tier}
              style={[styles.retailPlanCard, retailTier === plan.tier && { borderColor: plan.accent, backgroundColor: `${plan.accent}10` }]}
              onPress={() => setRetailTier(plan.tier)}
              activeOpacity={0.8}
            >
              <View style={[styles.retailPlanRadio, retailTier === plan.tier && { backgroundColor: plan.accent, borderColor: plan.accent }]}>
                {retailTier === plan.tier && <Ionicons name="checkmark" size={11} color={Colors.white} />}
              </View>
              <Text style={[styles.retailPlanLabel, { color: plan.accent }]}>{plan.label}</Text>
              <Text style={[styles.retailPlanPrice, { color: plan.accent }]}>£{plan.price}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {retailError && (
          <View style={styles.retailErrorBox}>
            <Ionicons name="alert-circle-outline" size={12} color={Colors.error} />
            <Text style={styles.retailErrorText}>{retailError}</Text>
          </View>
        )}

        <TouchableOpacity
          style={[styles.retailSubmitBtn, retailSubmitting && { opacity: 0.6 }]}
          onPress={handleAlsoRetailSubmit}
          disabled={retailSubmitting}
          activeOpacity={0.85}
        >
          {retailSubmitting ? <ActivityIndicator color={Colors.onAccent} size="small" /> : (
            <Text style={styles.retailSubmitText}>Create & Pay</Text>
          )}
        </TouchableOpacity>
      </BottomSheet>

      {/* ── Digest Modal — custom tags + self-rating on your own auction
          listing, shown to buyers on the live auction screen (PATCH
          /auctions/:id/digest). ── */}
      <BottomSheet
        visible={digestAuction !== null}
        onClose={() => setDigestAuction(null)}
        title="Auction Digest"
        avoidKeyboard
      >
        {digestAuction && (
          <Text style={styles.retailModalSub} numberOfLines={1}>
            {digestAuction.listing.title || [digestAuction.listing.year, digestAuction.listing.make, digestAuction.listing.model].filter(Boolean).join(' ')}
          </Text>
        )}

        <Text style={[styles.retailFieldLabel, { marginTop: 18 }]}>CUSTOM TAGS ({digestTags.length}/10)</Text>
        <Text style={styles.fieldHintSmall}>Batch labels buyers see on your listing, e.g. "Track Day Ready", "One Owner".</Text>
        <View style={styles.digestTagRow}>
          <TextInput
            style={[styles.retailInput, { flex: 1 }]}
            value={digestTagInput}
            onChangeText={setDigestTagInput}
            onSubmitEditing={addDigestTag}
            placeholder="Add a tag..."
            placeholderTextColor={Colors.textMuted}
            maxLength={30}
            editable={digestTags.length < 10}
            returnKeyType="done"
          />
          <TouchableOpacity
            style={[styles.digestAddTagBtn, digestTags.length >= 10 && { opacity: 0.4 }]}
            onPress={addDigestTag}
            disabled={digestTags.length >= 10}
            activeOpacity={0.8}
          >
            <Ionicons name="add" size={18} color={Colors.onAccent} />
          </TouchableOpacity>
        </View>
        {digestTags.length > 0 && (
          <View style={styles.digestTagChipRow}>
            {digestTags.map(tag => (
              <View key={tag} style={styles.digestTagChip}>
                <Text style={styles.digestTagChipText} numberOfLines={1}>{tag}</Text>
                <TouchableOpacity onPress={() => setDigestTags(prev => prev.filter(t => t !== tag))} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} activeOpacity={0.7}>
                  <Ionicons name="close" size={12} color={Colors.textMuted} />
                </TouchableOpacity>
              </View>
            ))}
          </View>
        )}

        <Text style={[styles.retailFieldLabel, { marginTop: 18 }]}>SELF RATING</Text>
        <View style={styles.digestStarRow}>
          {[1, 2, 3, 4, 5].map(n => (
            <TouchableOpacity key={n} onPress={() => setDigestRating(prev => prev === n ? null : n)} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} activeOpacity={0.7}>
              <Ionicons
                name={digestRating != null && n <= digestRating ? 'star' : 'star-outline'}
                size={28}
                color={digestRating != null && n <= digestRating ? Colors.warning : Colors.textMuted}
                style={{ marginRight: 6 }}
              />
            </TouchableOpacity>
          ))}
        </View>

        {digestError && (
          <View style={styles.retailErrorBox}>
            <Ionicons name="alert-circle-outline" size={12} color={Colors.error} />
            <Text style={styles.retailErrorText}>{digestError}</Text>
          </View>
        )}

        <TouchableOpacity
          style={[styles.retailSubmitBtn, { marginTop: 18 }, digestSaving && { opacity: 0.6 }]}
          onPress={handleDigestSubmit}
          disabled={digestSaving}
          activeOpacity={0.85}
        >
          {digestSaving ? <ActivityIndicator color={Colors.onAccent} size="small" /> : (
            <Text style={styles.retailSubmitText}>Save Digest</Text>
          )}
        </TouchableOpacity>
      </BottomSheet>

      {/* ── Auction Results Modal — matches web's Results modal (winner banner,
          winning-bid/total-bids/reserve stats, timeline, and either "Connect
          with Winner" or "Re-auction" depending on outcome). ── */}
      <BottomSheet
        visible={resultsAuction != null}
        onClose={() => setResultsAuction(null)}
        title="Auction Results"
        maxHeightPercent={70}
      >
        {resultsAuction && (
          <View style={{ gap: 16 }}>
            <Text style={styles.resultsListingTitle} numberOfLines={1}>
              {resultsAuction.listing.title ?? 'Vehicle'}
            </Text>

            {/* Status banner */}
            {resultsAuction.winnerId ? (
              <View style={styles.resultsBanner}>
                <Ionicons name="trophy" size={20} color={Colors.warning} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.resultsBannerTitle}>{resultsAuction.buyerRefusedAt ? 'Buyer declined after inspection' : 'Winner determined'}</Text>
                  <Text style={styles.resultsBannerSub}>
                    Winner: {[resultsAuction.winner?.firstName, resultsAuction.winner?.lastName].filter(Boolean).join(' ') || 'Anonymous Bidder'}
                  </Text>
                </View>
              </View>
            ) : (
              <View style={[styles.resultsBanner, { backgroundColor: Colors.whiteAlpha04, borderColor: Colors.whiteAlpha10 }]}>
                <Ionicons name="close-circle-outline" size={20} color={Colors.textMuted} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.resultsBannerTitle, { color: provisionalPending(resultsAuction) ? Colors.warning : Colors.textSecondary }]}>{provisionalPending(resultsAuction)
                      ? 'Provisionally Sold — Your Decision'
                      : (resultsAuction.provisionalExpiredAt || (resultsAuction.provisionalOfferedAt
                          && Date.now() >= new Date(resultsAuction.provisionalOfferedAt).getTime() + 72 * 60 * 60 * 1000))
                          ? 'Provisional Offer Expired'
                          : 'No Winner'}</Text>
                  <Text style={styles.resultsBannerSub}>{provisionalPending(resultsAuction)
                    ? `Highest offer £${Number(resultsAuction.listing.bids?.[0]?.amount).toLocaleString('en-GB')}. Accept, re-list in auction or list on Retail.`
                    : (resultsAuction.provisionalExpiredAt || (resultsAuction.provisionalOfferedAt
                        && Date.now() >= new Date(resultsAuction.provisionalOfferedAt).getTime() + 72 * 60 * 60 * 1000))
                      ? 'The 72-hour decision window ended without a sale.'
                      : 'Reserve price not met or no bids placed'}</Text>
                </View>
              </View>
            )}

            {(!!resultsAuction.provisionalExpiredAt || (!!resultsAuction.provisionalOfferedAt
              && Date.now() >= new Date(resultsAuction.provisionalOfferedAt).getTime() + 72 * 60 * 60 * 1000)) && (
                <Text style={[styles.resultsBannerSub, { color: Colors.warning }]}>
                  This provisional offer expired after 72 hours and can no longer be accepted. No auction sale occurred.
                </Text>
              )}

            {/* Stats grid */}
            <View style={styles.resultsStatsGrid}>
              <View style={styles.resultsStatCell}>
                <Text style={styles.resultsStatLabel}>WINNING BID</Text>
                <Text style={styles.resultsStatValue}>
                  {resultsAuction.winningBidAmount ? `£${Number(resultsAuction.winningBidAmount).toLocaleString('en-GB')}` : '—'}
                </Text>
              </View>
              <View style={styles.resultsStatCell}>
                <Text style={styles.resultsStatLabel}>TOTAL BIDS</Text>
                <Text style={styles.resultsStatValue}>
                  {resultsAuction.listing._count?.bids ?? resultsAuction.listing.bids?.length ?? 0}
                </Text>
              </View>
              <View style={styles.resultsStatCell}>
                <Text style={styles.resultsStatLabel}>RESERVE</Text>
                <Text style={styles.resultsStatValue}>
                  £{Number(resultsAuction.reservePrice).toLocaleString('en-GB')}
                </Text>
              </View>
            </View>

            {/* Timeline */}
            <View style={styles.resultsTimeline}>
              <View style={styles.resultsTimelineRow}>
                <Text style={styles.resultsTimelineLabel}>Started</Text>
                <Text style={styles.resultsTimelineValue}>{fmtDate(resultsAuction.startTime)}</Text>
              </View>
              <View style={styles.resultsTimelineRow}>
                <Text style={styles.resultsTimelineLabel}>Ended</Text>
                <Text style={styles.resultsTimelineValue}>{fmtDate(resultsAuction.endTime)}</Text>
              </View>
              <View style={styles.resultsTimelineRow}>
                <Text style={styles.resultsTimelineLabel}>Starting Bid</Text>
                <Text style={styles.resultsTimelineValue}>£{Number(resultsAuction.startingBid).toLocaleString('en-GB')}</Text>
              </View>
            </View>

            {resultsAuction.winnerId ? (
              <Text style={styles.resultsBannerSub}>
                {getSellerStageLabel(getSellerAuctionStage(resultsAuction))}: {getSellerStageHint(getSellerAuctionStage(resultsAuction))}
              </Text>
            ) : null}

            {resultsAuction.sellerManagement && !resultsAuction.sellerManagement.canRelist && !resultsAuction.winnerId
              && resultsAuction.sellerManagement.relistReason && <Text style={styles.formHint}>
                {resultsAuction.sellerManagement.relistReason}
              </Text>}

            {/* Actions */}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                style={styles.resultsViewBtn}
                activeOpacity={0.8}
                onPress={() => { setResultsAuction(null); handleTap(resultsAuction); }}
              >
                <Ionicons name="eye-outline" size={14} color={Colors.textSecondary} style={{ marginRight: 6 }} />
                <Text style={styles.resultsViewBtnText}>View Auction</Text>
              </TouchableOpacity>
              {resultsAuction.winnerId && resultsAuction.buyerFeePaid && !resultsAuction.buyerRefusedAt ? (
                <TouchableOpacity
                  style={[styles.resultsPrimaryBtn, connectingChat && { opacity: 0.6 }]}
                  activeOpacity={0.8}
                  onPress={() => handleConnectWithWinner(resultsAuction)}
                  disabled={connectingChat}
                >
                  {connectingChat ? <ActivityIndicator size="small" color={Colors.onAccent} /> : (
                    <>
                      <Ionicons name="chatbubble-ellipses-outline" size={14} color={Colors.onAccent} style={{ marginRight: 6 }} />
                      <Text style={styles.resultsPrimaryBtnText}>Connect with Winner</Text>
                    </>
                  )}
                </TouchableOpacity>
              ) : resultsAuction.winnerId ? (
                <View style={[styles.resultsPrimaryBtn, { opacity: 0.55 }]}>
                  <Text style={styles.resultsPrimaryBtnText}>
                    {resultsAuction.buyerRefusedAt ? 'Inspection refused' : 'Awaiting buyer fee'}
                  </Text>
                </View>
              ) : canManageAuctions && provisionalPending(resultsAuction) ? (
                <View style={{ flex: 1, gap: 8 }}>
                  <TouchableOpacity style={styles.resultsPrimaryBtn} onPress={() => Alert.alert(
                    'Decline provisional offer?',
                    'The bidder will be notified and no sale will be created.',
                    [{ text: 'Cancel', style: 'cancel' }, { text: 'Decline', style: 'destructive', onPress: async () => {
                      if (!workspaceIsCurrent(workspace)) return;
                      try {
                        await declineProvisionalOffer(resultsAuction.id);
                        setResultsAuction(null);
                        await fetchAuctions(true);
                      } catch (error: any) { Alert.alert('Could not decline', error?.message || 'Please try again.'); }
                    } }],
                  )}>
                    <Text style={styles.resultsPrimaryBtnText}>Decline provisional offer</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.resultsPrimaryBtn}
                    onPress={() => { const chosen = resultsAuction; setResultsAuction(null); handleTap(chosen); }}>
                    <Text style={styles.resultsPrimaryBtnText}>Review & Accept Offer</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.resultsPrimaryBtn}
                    onPress={() => { const id = resultsAuction.listing.id; const alreadyLive = !!resultsAuction.listing.linkedListingId || (resultsAuction.listing.type === 'CLASSIFIED' && resultsAuction.listing.status === 'ACTIVE');
                      setResultsAuction(null); alreadyLive
                        ? navigation?.navigate('SellerListings')
                        : navigation?.navigate('SellCarFlow', { listingId: id }); }}>
                    <Text style={styles.resultsPrimaryBtnText}>{resultsAuction.listing.linkedListingId || (resultsAuction.listing.type === 'CLASSIFIED' && resultsAuction.listing.status === 'ACTIVE') ? 'Manage Existing Retail' : 'List on Retail (£1)'}</Text>
                  </TouchableOpacity>
                </View>
              ) : canManageAuctions && resultsAuction.sellerManagement?.canRelist ? (
                <TouchableOpacity
                  style={styles.resultsPrimaryBtn}
                  activeOpacity={0.8}
                  onPress={() => {
                    const relistId = resultsAuction.listing.id;
                    setResultsAuction(null);
                    openCreateModal(relistId);
                  }}
                >
                  <MaterialCommunityIcons name="gavel" size={14} color={Colors.onAccent} style={{ marginRight: 6 }} />
                  <Text style={styles.resultsPrimaryBtnText}>Re-auction</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        )}
      </BottomSheet>

      {/* ── Create Auction Modal (BottomSheet — shell provided by shared component,
          no `title` prop since this modal needs its own two-icon header with a
          conditional back-chevron + step indicator, not the sheet's simple
          single-row title) ── */}
      <BottomSheet
        visible={createModalVisible}
        onClose={() => { setCreateModalVisible(false); resetCreateModal(); }}
        avoidKeyboard
        maxHeightPercent={95}
        fillHeight
      >
        <View style={styles.modalContainer}>
          {/* Modal header */}
          <View style={styles.modalHeader}>
            {createStep === 2 ? (
              <IconButton style={styles.modalBackBtn} icon={<Ionicons name="chevron-back" size={18} color={Colors.white} />} onPress={() => { setCreateStep(1); setCreateError(null); }} accessibilityLabel="Go back" />
            ) : (
              <View style={styles.modalBackBtn} />
            )}
            <Text style={styles.modalTitle}>
              {createStep === 1 ? 'Select a Listing' : 'Auction Settings'}
            </Text>
            <IconButton style={styles.modalCloseBtn} icon={<Ionicons name="close" size={20} color={Colors.white} />} onPress={() => { setCreateModalVisible(false); resetCreateModal(); }} accessibilityLabel="Close" />
          </View>

          {/* Step indicator */}
          <View style={styles.stepIndicator}>
            <View style={[styles.stepDot, createStep >= 1 && styles.stepDotActive]} />
            <View style={styles.stepLine} />
            <View style={[styles.stepDot, createStep >= 2 && styles.stepDotActive]} />
          </View>

          {/* ── Step 1: Pick a listing ── */}
          {createStep === 1 && (
            <View style={{ flex: 1 }}>
              <Text style={styles.modalSubheading}>
                Choose an active classified listing to put up for auction.
              </Text>
              {createError && (
                <ErrorBanner message={createError} onRetry={() => void openCreateModal(preselectListingId)} />
              )}
              {listingsLoading ? (
                <View style={styles.modalCenter}>
                  <ActivityIndicator size="large" color={Colors.accent} />
                </View>
              ) : createError ? null : eligibleListings.length === 0 ? (
                <View style={styles.modalCenter}>
                  <Ionicons name="car-outline" size={40} color={Colors.textMuted} />
                  <Text style={styles.modalEmptyTitle}>No eligible listings</Text>
                  <Text style={styles.modalEmptyText}>
                    Only active classified listings can be converted to auctions.
                    Publish a listing first, then return here to schedule an auction.
                  </Text>
                </View>
              ) : (
                <FlatList
                  style={{ flex: 1 }}
                  data={eligibleListings}
                  keyExtractor={l => l.id}
                  contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40, gap: 10 }}
                  showsVerticalScrollIndicator={false}
                  renderItem={renderListingPickCard}
                />
              )}
            </View>
          )}

          {/* ── Step 2: Auction settings ── */}
          {createStep === 2 && selectedListing && (
            <ScrollView
              style={{ flex: 1 }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 40, gap: 16 }}
            >
              {/* Selected listing summary */}
              <View style={styles.selectedListingChip}>
                <Ionicons name="checkmark-circle" size={14} color={Colors.success} />
                <Text style={styles.selectedListingText} numberOfLines={1}>
                  {selectedListing.title || [selectedListing.year, selectedListing.make, selectedListing.model].filter(Boolean).join(' ')}
                </Text>
              </View>

              {/* START TIME */}
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>START TIME</Text>
                <Text style={styles.formHint}>Minimum: 5 minutes from now · Auction runs for exactly 24 hours</Text>

                {/* Tappable date/time display — opens picker on Android; iOS shows inline */}
                <TouchableOpacity
                  style={styles.datePickerBtn}
                  onPress={() => { setPickerMode('date'); setShowDatePicker(true); }}
                  activeOpacity={0.8}
                >
                  <Ionicons name="calendar-outline" size={16} color={Colors.infoBlueLight} />
                  <Text style={styles.datePickerBtnText}>
                    {startDate.toLocaleString('en-GB', {
                      day: '2-digit', month: 'short', year: 'numeric',
                      hour: '2-digit', minute: '2-digit',
                    })}
                  </Text>
                  <Ionicons name="chevron-down" size={14} color={Colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
                </TouchableOpacity>

                {/* iOS: always show picker inline; Android: show as dialog when showDatePicker */}
                {(Platform.OS === 'ios' || showDatePicker) && (
                  <DateTimePicker
                    value={startDate}
                    mode={Platform.OS === 'ios' ? 'datetime' : pickerMode}
                    display={Platform.OS === 'ios' ? 'spinner' : 'default'}
                    onChange={onDateChange}
                    minimumDate={new Date(Date.now() + 60_000)}
                    themeVariant={themeMode}
                    style={Platform.OS === 'ios' ? styles.iosDatePicker : undefined}
                  />
                )}
              </View>

              {/* RESERVE PRICE */}
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>RESERVE PRICE (£) *</Text>
                <Text style={styles.formHint}>Minimum amount required for the sale to complete</Text>
                <View style={styles.formInputRow}>
                  <Text style={styles.formCurrency}>£</Text>
                  <TextInput
                    style={styles.formInput}
                    value={newReservePrice}
                    onChangeText={v => { setNewReservePrice(v); setCreateError(null); }}
                    keyboardType="number-pad"
                    placeholder="0"
                    placeholderTextColor={Colors.textMuted}
                  />
                </View>
                {selectedMarketValue > 0 ? (
                  <>
                    <Text style={[styles.formHint, { color: Colors.success, marginTop: 4 }]}>
                      Suggested reserve: £{reserveGuide.low.toLocaleString('en-GB')}–£{reserveGuide.high.toLocaleString('en-GB')}
                    </Text>
                    {newReservePrice && Number(newReservePrice) > reserveGuide.high ? (
                      <Text style={[styles.formHint, { color: Number(newReservePrice) >= selectedMarketValue ? Colors.error : Colors.warning, marginTop: 2 }]}>
                        {Number(newReservePrice) >= selectedMarketValue
                          ? 'Reserve is at or above market value. Dealer bidding may be very limited.'
                          : 'Reserve is above the suggested range and may reduce bidding.'}
                      </Text>
                    ) : null}
                  </>
                ) : null}
              </View>

              {/* PLATFORM OPENING BID */}
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>OPENING BID (£)</Text>
                <Text style={styles.formHint}>
                  CarMazium sets this automatically at 70% of the Estimated Market Value so verified dealers can enter up to 30% below market value.
                </Text>
                <View style={[styles.formInputRow, { opacity: 0.85 }]}>
                  <Text style={styles.formCurrency}>£</Text>
                  <TextInput
                    style={styles.formInput}
                    value={platformOpeningBid > 0 ? String(platformOpeningBid) : ''}
                    editable={false}
                    selectTextOnFocus={false}
                    placeholder="Set market value first"
                    placeholderTextColor={Colors.textMuted}
                  />
                </View>
              </View>

              {/* MIN INCREMENT */}
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>MIN BID INCREMENT (£)</Text>
                <Text style={styles.formHint}>Each subsequent bid must raise the price by at least this</Text>
                <View style={styles.formInputRow}>
                  <Text style={styles.formCurrency}>£</Text>
                  <TextInput
                    style={styles.formInput}
                    value={newMinIncrement}
                    onChangeText={v => { setNewMinIncrement(v); setCreateError(null); }}
                    keyboardType="number-pad"
                    placeholder="100"
                    placeholderTextColor={Colors.textMuted}
                  />
                </View>
              </View>

              {/* BUY IT NOW (optional) */}
              <View style={styles.formGroup}>
                <Text style={styles.formLabel}>BUY IT NOW PRICE (£)</Text>
                <Text style={styles.formHint}>
                  Buyers can purchase immediately at this price before the reserve is met. Leave blank to disable. If set, it must be equal to or higher than the reserve price.
                </Text>
                <View style={styles.formInputRow}>
                  <Text style={styles.formCurrency}>£</Text>
                  <TextInput
                    style={styles.formInput}
                    value={newBuyItNowPrice}
                    onChangeText={v => { setNewBuyItNowPrice(v); setCreateError(null); }}
                    keyboardType="number-pad"
                    placeholder="Optional"
                    placeholderTextColor={Colors.textMuted}
                  />
                </View>
              </View>

              {/* Duration note */}
              <View style={styles.durationNote}>
                <Ionicons name="time-outline" size={13} color={Colors.infoBlueLight} />
                <Text style={styles.durationNoteText}>
                  Auctions always run for exactly 24 hours. Anti-snipe: any bid in the final 3 minutes extends the auction by 3 minutes.
                </Text>
              </View>

              {/* Error */}
              {createError && (
                <View style={styles.createErrorBox}>
                  <Ionicons name="alert-circle-outline" size={13} color={Colors.error} />
                  <Text style={styles.createErrorText}>{createError}</Text>
                </View>
              )}

              {/* Submit */}
              <TouchableOpacity
                style={[styles.createSubmitBtn, createSubmitting && { opacity: 0.6 }]}
                onPress={handleCreateSubmit}
                disabled={createSubmitting}
                activeOpacity={0.85}
              >
                {createSubmitting ? (
                  <ActivityIndicator color={Colors.onAccent} size="small" />
                ) : (
                  <>
                    <MaterialCommunityIcons name="gavel" size={16} color={Colors.onAccent} />
                    <Text style={styles.createSubmitBtnText}>Schedule Auction</Text>
                  </>
                )}
              </TouchableOpacity>
            </ScrollView>
          )}
        </View>
      </BottomSheet>
    </View>
  );
};

// ═══════════════════════════ STYLES ════════════════════════════════

const styles = StyleSheet.create({
  managementActions: { paddingHorizontal: 14, paddingBottom: 12 },
  archiveHint: { paddingHorizontal: 20, paddingBottom: 10, color: Colors.textMuted, fontFamily: FontFamily.regular, fontSize: FontSize.sm },
  wonActions: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: Colors.borderSubtle,
    gap: 8,
    padding: 10,
  },
  wonAction: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10, borderRadius: Radius.inline, borderWidth: 1.5, borderBottomWidth: 3, borderColor: Colors.borderHi, backgroundColor: Colors.bgCard, ...Elevation.card },
  wonActionText: { color: Colors.accent, fontFamily: FontFamily.bold, fontSize: FontSize.sm },
  wonActionTextMuted: { color: Colors.textMuted, fontFamily: FontFamily.semiBold, fontSize: FontSize.sm },
  container: {
    flex: 1,
    backgroundColor: Colors.bgPrimary,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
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
    color: Colors.white,
  },
  tabsContent: {
    paddingHorizontal: 20,
    gap: 8,
    paddingBottom: 16,
  },
  tab: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: Radius.card,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    borderBottomWidth: 2,
  },
  tabActive: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
    borderBottomColor: Colors.accentDark,
    ...Elevation.neon,
  },
  tabText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.textMuted,
  },
  tabTextActive: {
    color: Colors.onAccent,
  },
  list: {
    paddingHorizontal: 20,
  },
  skeletonList: {
    paddingHorizontal: 20,
    gap: 10,
  },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.bgSecondary,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderLeftWidth: 3,
    borderColor: Colors.whiteAlpha06,
    borderLeftColor: Colors.whiteAlpha10,
    padding: 12,
    gap: 12,
  },
  skeletonInfo: {
    flex: 1,
    gap: 6,
  },
  skeletonRight: {
    alignItems: 'flex-end',
    gap: 6,
  },

  // ── Card ──
  card: {
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderLeftWidth: 3,
    padding: 12,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.border,
    ...Elevation.card,
  },
  cardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  thumb: {
    width: 64,
    height: 56,
    borderRadius: 10,
    overflow: 'hidden',
    flexShrink: 0,
  },
  thumbImg: {
    width: '100%',
    height: '100%',
  },
  thumbPlaceholder: {
    width: '100%',
    height: '100%',
    backgroundColor: Colors.whiteAlpha04,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardInfo: {
    flex: 1,
  },
  cardTitle: {
    fontFamily: FontFamily.semiBold,
    fontSize: FontSize.size14,
    color: Colors.white,
  },
  cardPrice: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.md,
    color: Colors.white,
    marginTop: 3,
  },
  cardMeta: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    marginTop: 3,
  },
  cardRight: {
    alignItems: 'flex-end',
    gap: 6,
  },
  statusChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 20,
  },
  statusChipText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    letterSpacing: 0.5,
  },
  menuBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: Radius.card,
    borderWidth: 1,
    borderColor: Colors.borderHi,
    backgroundColor: Colors.bgCard,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  resultsBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.accent,
    letterSpacing: 0.3,
  },

  // ── Auction info row (SCHEDULED) ──
  auctionInfoRow: {
    flexDirection: 'row',
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.whiteAlpha06,
    gap: 0,
  },
  auctionInfoCell: {
    flex: 1,
    alignItems: 'center',
  },
  auctionInfoLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size8,
    color: Colors.textMuted,
    letterSpacing: 0.8,
    marginBottom: 3,
  },
  auctionInfoValue: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.sm,
    color: Colors.infoBlueLight,
  },

  // ── Inline edit form (SCHEDULED) ──
  editExpand: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.whiteAlpha08,
    gap: 6,
  },
  editExpandTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.white,
    marginBottom: 4,
  },
  editLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.textMuted,
    letterSpacing: 0.8,
    marginTop: 6,
  },
  editInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.inputBg,
    borderWidth: 1,
    borderColor: Colors.inputBorder,
    borderRadius: Radius.inline,
    paddingHorizontal: 12,
    marginTop: 4,
  },
  editCurrency: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.textMuted,
    marginRight: 4,
  },
  editInput: {
    flex: 1,
    fontFamily: FontFamily.mono,
    fontSize: FontSize.base,
    color: Colors.textPrimary,
    paddingVertical: 10,
  },
  editError: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.error,
    marginTop: 4,
  },
  editActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
    marginTop: 12,
  },
  editSaveBtn: {
    height: 38,
    paddingHorizontal: 20,
    borderRadius: Radius.inline,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editSaveBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.onAccent,
  },
  editDiscard: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
  },

  // ── Auction Results Modal ──
  resultsListingTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.lg,
    color: Colors.white,
  },
  resultsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: Radius.inline,
    backgroundColor: Colors.whiteAlpha06,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
  },
  resultsBannerTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.white,
  },
  resultsBannerSub: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    marginTop: 2,
  },
  resultsStatsGrid: {
    flexDirection: 'row',
    backgroundColor: Colors.bgSecondary,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha06,
    paddingVertical: 12,
  },
  resultsStatCell: {
    flex: 1,
    alignItems: 'center',
  },
  resultsStatLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size8,
    color: Colors.textMuted,
    letterSpacing: 0.8,
    marginBottom: 3,
  },
  resultsStatValue: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.sm,
    color: Colors.white,
  },
  resultsTimeline: {
    backgroundColor: Colors.bgSecondary,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha06,
    padding: 12,
    gap: 8,
  },
  resultsTimelineRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  resultsTimelineLabel: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
  },
  resultsTimelineValue: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
  },
  resultsViewBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.borderHi,
    minHeight: 42,
    backgroundColor: Colors.bgCard,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  resultsViewBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.textSecondary,
  },
  resultsPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 42,
    borderRadius: Radius.inline,
    backgroundColor: Colors.accent,
  },
  resultsPrimaryBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.onAccent,
  },

  // ── Handover section ──
  handoverSection: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.whiteAlpha06,
  },
  handoverFeeRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  handoverFeeCell: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: Colors.whiteAlpha04,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    borderRadius: Radius.inline,
    paddingVertical: 8,
  },
  handoverFeeLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.textFaint,
    letterSpacing: 0.4,
    marginBottom: 3,
  },
  handoverFeeValue: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.white,
  },
  handoverButton: {
    backgroundColor: Colors.accent,
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  handoverButtonText: {
    color: Colors.onAccent,
    fontFamily: FontFamily.semiBold,
    fontSize: FontSize.size14,
  },
  handoverDone: {
    color: Colors.lightGreen_4ade80,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
  },
  payoutOkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(74,222,128,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(74,222,128,0.24)',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  payoutFailPill: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: Colors.errorAlpha10,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.32)',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  payoutFailText: {
    color: Colors.paleRed_fca5a5,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    flex: 1,
    lineHeight: 17,
  },
  // Warning, not error — nothing has failed yet; the seller is being told
  // before they do the work. Mirrors the payoutFailPill shape in amber.
  payoutSetupPill: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: Colors.warningAlpha10,
    borderWidth: 1,
    borderColor: Colors.warningAlpha30,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  payoutSetupText: {
    color: Colors.warning,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    flex: 1,
    lineHeight: 17,
  },

  // ── Create auction button ──
  createAuctionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 50,
    borderRadius: Radius.inline,
    backgroundColor: Colors.accent,
    marginTop: 20,
  },
  createAuctionText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.onAccent,
    letterSpacing: 0.5,
  },

  // ── Also List for Sale modal ──
  retailModalSub: { fontFamily: FontFamily.regular, fontSize: FontSize.size12, color: Colors.textMuted, marginTop: 2 },
  retailFieldLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.textMuted, letterSpacing: 0.8, marginBottom: 6 },
  retailPriceRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.inputBg, borderWidth: 1, borderColor: Colors.inputBorder, borderRadius: Radius.inline, paddingHorizontal: 12 },
  retailCurrency: { fontFamily: FontFamily.bold, fontSize: FontSize.md, color: Colors.textMuted, marginRight: 4 },
  retailInput: { flex: 1, fontFamily: FontFamily.mono, fontSize: FontSize.md, color: Colors.textPrimary, paddingVertical: 12 },
  retailPlanCard: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: Radius.inline, padding: 12, backgroundColor: Colors.bgCard, borderColor: Colors.border, ...Elevation.card },
  retailPlanRadio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: Colors.whiteAlpha20, alignItems: 'center', justifyContent: 'center' },
  retailPlanLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size14, flex: 1 },
  retailPlanPrice: { fontFamily: FontFamily.mono, fontSize: FontSize.base, flexShrink: 0 },
  retailErrorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 7, backgroundColor: Colors.errorAlpha08, borderWidth: 1, borderColor: Colors.errorAlpha20, borderRadius: Radius.inline, padding: 10, marginTop: 12 },
  retailErrorText: { fontFamily: FontFamily.medium, fontSize: FontSize.size12, color: Colors.error, flex: 1, lineHeight: 17 },
  retailSubmitBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 50, borderRadius: Radius.inline, backgroundColor: Colors.infoBlue, marginTop: 16, marginBottom: 4 },
  retailSubmitText: { fontFamily: FontFamily.bold, fontSize: FontSize.base, color: Colors.onAccent, letterSpacing: 0.3 },

  // ── Digest modal ──
  fieldHintSmall: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textMuted, marginBottom: 8, lineHeight: 15 },
  digestTagRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  digestAddTagBtn: { width: 46, height: 46, borderRadius: Radius.inline, backgroundColor: Colors.infoBlue, alignItems: 'center', justifyContent: 'center' },
  digestTagChipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  digestTagChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: Colors.whiteAlpha06, borderWidth: 1, borderColor: Colors.whiteAlpha10, borderRadius: Radius.card, paddingHorizontal: 10, paddingVertical: 6, maxWidth: 180 },
  digestTagChipText: { fontFamily: FontFamily.medium, fontSize: FontSize.size12, color: Colors.textPrimary },
  digestStarRow: { flexDirection: 'row', alignItems: 'center' },

  // ── Create Auction Modal (shell now provided by shared <BottomSheet>) ──
  modalContainer: {
    flex: 1,
    // No backgroundColor here — BottomSheet's own sheet background
    // (Colors.bgSecondary) already shows through.
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: Colors.whiteAlpha06,
  },
  modalTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size17,
    color: Colors.white,
    flex: 1,
    textAlign: 'center',
  },
  modalBackBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    borderBottomWidth: 2,
    ...Elevation.card,
  },
  modalCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    borderBottomWidth: 2,
    ...Elevation.card,
  },
  stepIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 60,
    paddingVertical: 12,
  },
  stepDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: Colors.whiteAlpha15,
  },
  stepDotActive: {
    backgroundColor: Colors.accent,
  },
  stepLine: {
    flex: 1,
    height: 2,
    backgroundColor: Colors.whiteAlpha08,
    marginHorizontal: 8,
  },
  modalSubheading: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
    paddingHorizontal: 20,
    paddingBottom: 8,
    lineHeight: 19,
  },
  modalCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 40,
    gap: 12,
  },
  modalEmptyTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
    color: Colors.textPrimary,
    marginTop: 4,
  },
  modalEmptyText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
  },

  // Listing pick cards (step 1)
  listingPickCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: Radius.inline,
    borderWidth: 1,
    padding: 12,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.border,
    ...Elevation.card,
  },
  listingPickThumb: {
    width: 60,
    height: 48,
    borderRadius: 8,
    flexShrink: 0,
  },
  listingPickThumbPlaceholder: {
    backgroundColor: Colors.whiteAlpha04,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listingPickTitle: {
    fontFamily: FontFamily.semiBold,
    fontSize: FontSize.sm,
    color: Colors.white,
  },
  listingPickPrice: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.size14,
    color: Colors.white,
    marginTop: 3,
  },

  // Selected listing chip (step 2 header)
  selectedListingChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.successAlpha08,
    borderWidth: 1,
    borderColor: Colors.successAlpha20,
    borderRadius: Radius.inline,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  selectedListingText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.success,
    flex: 1,
  },

  // Form fields (step 2)
  formGroup: {
    gap: 4,
  },
  formLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
    letterSpacing: 0.8,
  },
  formHint: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    lineHeight: 15,
    marginBottom: 2,
  },
  formInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.inputBg,
    borderWidth: 1,
    borderColor: Colors.inputBorder,
    borderRadius: Radius.inline,
    paddingHorizontal: 12,
  },
  formCurrency: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.textMuted,
    marginRight: 4,
  },
  formInput: {
    flex: 1,
    fontFamily: FontFamily.mono,
    fontSize: FontSize.base,
    color: Colors.textPrimary,
    paddingVertical: 11,
  },
  datePickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.inputBg,
    borderWidth: 1,
    borderColor: Colors.infoBlueAlpha30,
    borderRadius: Radius.inline,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  datePickerBtnText: {
    flex: 1,
    fontFamily: FontFamily.mono,
    fontSize: FontSize.size14,
    color: Colors.infoBlueLight,
  },
  iosDatePicker: {
    marginTop: 4,
    backgroundColor: 'transparent',
  },
  durationNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    backgroundColor: Colors.infoBlueAlpha06,
    borderWidth: 1,
    borderColor: 'rgba(59,130,246,0.18)',
    borderRadius: Radius.inline,
    padding: 10,
  },
  durationNoteText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.paleBlue_93c5fd,
    flex: 1,
    lineHeight: 17,
  },
  createErrorBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
    backgroundColor: Colors.errorAlpha08,
    borderWidth: 1,
    borderColor: Colors.errorAlpha20,
    borderRadius: Radius.inline,
    padding: 10,
  },
  createErrorText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.error,
    flex: 1,
    lineHeight: 17,
  },
  createSubmitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 50,
    borderRadius: Radius.inline,
    backgroundColor: Colors.accent,
    marginTop: 4,
  },
  createSubmitBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
    color: Colors.onAccent,
    letterSpacing: 0.3,
  },
});
