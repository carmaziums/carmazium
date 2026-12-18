import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  ActivityIndicator,
  Dimensions,
  FlatList,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Linking,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, MaterialCommunityIcons } from '@/components/BrandIcon';
import { apiClient } from '../../lib/apiClient';
import { getListingById } from '../../lib/listingsApi';
import { getAuction } from '../../lib/auctionApi';
import { useAuthStore } from '../../store/authStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { workspaceAuctionAccess } from '../../lib/workspaceAuctionAccess';
import { Colors, themeStatusBarStyle } from '../../constants/colors';
import { FontFamily, FontSize } from '../../constants/typography';
import { Elevation, Radius } from '../../constants/spacing';
import { ErrorBanner } from '../../components/ui/ErrorBanner';
import { Skeleton } from '../../components/ui/Skeleton';
import { haptics } from '../../lib/haptics';
import { DealerAccess, getDealerAccess } from '../../lib/dealerAccessApi';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

import { WebsiteTopBar } from '../../components/WebsiteTopBar';
import { Image } from 'expo-image';
import { IconButton } from '../../components/IconButton';
// ─────────────────────────── types ───────────────────────────────

type AuctionStatus = 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'CANCELLED';

// Raw shape from GET /bids/my — matches web's identical Bid type (listingApi.ts).
// Richer per-bid derived fields (isWinner, paymentDeadline, ...) that
// /dashboard/buyer used to compute server-side are now derived client-side
// below, since this dedicated, paginated endpoint carries the same
// auction sub-object those were always computed from.
interface RawBid {
  id: string;
  listingId: string;
  amount: number | string;
  isWinning: boolean;
  isArchived?: boolean;
  archivedAt?: string | null;
  createdAt: string;
  listing: {
    id: string;
    title: string;
    images?: string[];
    sellerId?: string | null;
    auction?: {
      id: string;
      status: AuctionStatus;
      endTime: string;
      winnerId: string | null;
      provisionalOfferBidId?: string | null;
      provisionalOfferedAt?: string | null;
      provisionalExpiredBidId?: string | null;
      provisionalExpiredAt?: string | null;
      winningBidAmount: number | string | null;
      wonAt?: string | null;
      buyerFeeDeadlineAt?: string | null;
      buyerFeePaid?: boolean;
    } | null;
  };
}

interface Bid {
  id: string;
  amount: number;
  auctionStatus: AuctionStatus;
  auctionId?: string | null;
  isWinning?: boolean;
  isArchived?: boolean;
  isWinner?: boolean;
  isProvisional?: boolean;
  isProvisionalExpired?: boolean;
  buyerFeePaid?: boolean;
  winningBidAmount?: number | null;
  paymentDeadline?: string | null;
  bidCount?: number | null;
  listing: { id?: string; title: string; images?: string[]; sellerId?: string | null };
  listingId: string;
  createdAt: string;
}

interface BidsResponse {
  success: boolean;
  data: RawBid[];
  pagination?: { total: number; page: number; limit: number; totalPages: number };
}

const PAGE_SIZE = 10;
const BID_CANCEL_WINDOW_MS = 24 * 60 * 60 * 1000;

// Web's /dashboard/buyer/bids page never had a cancel action at all — the
// backend's PATCH /bids/:id/cancel (24h window, no "must be highest
// bidder" restriction) was reachable only from the live auction screen.
const isCancelable = (bid: Bid) =>
  !bid.isArchived &&
  bid.auctionStatus === 'ACTIVE' &&
  (Date.now() - new Date(bid.createdAt).getTime()) < BID_CANCEL_WINDOW_MS;

function formatCancelWindowRemaining(ms: number): string {
  if (ms <= 0) return '0m';
  const totalMinutes = Math.ceil(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes}m`;
}

// Same transform dashboard.service.ts used to apply server-side — kept
// client-side now that mobile reads the dedicated, paginated /bids/my
// endpoint directly instead of the dashboard's non-paginated bids slice.
const mapRawBid = (b: RawBid, currentUserId?: string): Bid => {
  const auction = b.listing.auction;
  return {
    id: b.id,
    amount: Number(b.amount),
    auctionStatus: auction?.status ?? 'ENDED',
    auctionId: auction?.id ?? null,
    isWinning: b.isWinning,
    isArchived: Boolean(b.isArchived),
    isWinner: !b.isArchived && !!auction?.winnerId && auction.winnerId === currentUserId,
    isProvisional: !b.isArchived && auction?.status === 'ENDED' && !auction?.winnerId
      && auction?.provisionalOfferBidId === b.id
      && !!auction.provisionalOfferedAt
      && Date.now() < new Date(auction.provisionalOfferedAt).getTime() + 72 * 60 * 60 * 1000,
    isProvisionalExpired: !b.isArchived && auction?.status === 'ENDED' && !auction?.winnerId
      && (auction?.provisionalExpiredBidId === b.id
        || (auction?.provisionalOfferBidId === b.id && !!auction?.provisionalOfferedAt
          && Date.now() >= new Date(auction.provisionalOfferedAt).getTime() + 72 * 60 * 60 * 1000)),
    buyerFeePaid: Boolean(auction?.buyerFeePaid),
    winningBidAmount: auction?.winningBidAmount != null ? Number(auction.winningBidAmount) : null,
    // Use the backend's authoritative win timestamp so the 72-hour payment
    // deadline matches web and the expiry cron exactly.
    paymentDeadline: auction?.buyerFeeDeadlineAt ?? null,
    bidCount: null,
    listing: {
      id: b.listing.id,
      title: b.listing.title,
      images: b.listing.images,
      sellerId: b.listing.sellerId,
    },
    listingId: b.listingId,
    createdAt: b.createdAt,
  };
};

// ─────────────────────────── helpers ──────────────────────────────

const timeAgo = (iso: string): string => {
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  const diffMonths = Math.floor(diffDays / 30);
  return `${diffMonths}mo ago`;
};

// ─────────────────── status config ────────────────────────────────

interface StatusCfg {
  borderLeft: string;
  chipBg: string;
  chipBorder: string | undefined;
  chipText: string;
  chipLabel: string;
}

const STATUS_CFG: Record<AuctionStatus, StatusCfg> = {
  ACTIVE: {
    borderLeft: Colors.accent,
    chipBg: Colors.accentAlpha15,
    chipBorder: Colors.accentAlpha30,
    chipText: Colors.accent,
    chipLabel: '● LIVE',
  },
  SCHEDULED: {
    borderLeft: Colors.warning,
    chipBg: Colors.warningAlpha15,
    chipBorder: undefined,
    chipText: Colors.warning,
    chipLabel: 'SCHEDULED',
  },
  ENDED: {
    borderLeft: Colors.whiteAlpha15,
    chipBg: Colors.whiteAlpha06,
    chipBorder: undefined,
    chipText: Colors.textMuted,
    chipLabel: 'ENDED',
  },
  CANCELLED: {
    borderLeft: Colors.whiteAlpha08,
    chipBg: Colors.whiteAlpha04,
    chipBorder: undefined,
    chipText: Colors.textMuted,
    chipLabel: 'CANCELLED',
  },
};

// ═══════════════════════════ COMPONENT ════════════════════════════

export const BuyerBidsScreen: React.FC<{ navigation?: any }> = ({ navigation }) => {
  const insets = useSafeAreaInsets();
  const currentUserId = useAuthStore((s) => s.user?.id);
  const workspace = useWorkspaceStore(s => s.selected);
  const dealerWorkspace = workspace?.kind === 'dealer';
  const generation=useRef(0), cancelLock=useRef(false);
  const [dealerAccess, setDealerAccess] = useState<DealerAccess | null>(null);
  const [dealerAccessLoading, setDealerAccessLoading] = useState(false);

  useEffect(() => {
    if (!dealerWorkspace || !currentUserId) {
      setDealerAccess(null);
      setDealerAccessLoading(false);
      return;
    }

    let mounted = true;
    setDealerAccessLoading(true);
    getDealerAccess()
      .then((access) => { if (mounted) setDealerAccess(access); })
      .catch(() => { if (mounted) setDealerAccess(null); })
      .finally(() => { if (mounted) setDealerAccessLoading(false); });

    return () => { mounted = false; };
  }, [dealerWorkspace, workspace?.id, currentUserId]);

  const { businessUserId, canPlaceBid, canPayAuctionFee } = workspaceAuctionAccess(workspace, dealerAccess, currentUserId);

  const [bids, setBids] = useState<Bid[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tappingId, setTappingId] = useState<string | null>(null);
  const [connectingChatId, setConnectingChatId] = useState<string | null>(null);
  const [callingBidId, setCallingBidId] = useState<string | null>(null);
  const [cancelingId, setCancelingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  // ── fetch ──────────────────────────────────────────────────────
  // Dedicated, paginated /bids/my (same endpoint web uses) instead of the
  // non-paginated bids slice off /dashboard/buyer.
  const fetchData = useCallback(async (isRefresh = false) => {
    const request=++generation.current;
    if (isRefresh) setRefreshing(true); else setLoading(true);
    setError(null);
    try {
      const res = await apiClient<BidsResponse>(`/bids/my?page=${page}&limit=${PAGE_SIZE}`);
      if(request!==generation.current)return;
      if (res.success && Array.isArray(res.data)) {
        setBids((res.data || []).map((b) => mapRawBid(b, businessUserId)));
        setTotalPages(res.pagination?.totalPages ?? 1);
        setTotalCount(res.pagination?.total ?? (res.data || []).length);
      } else throw new Error("Invalid bid history");
    } catch {
      if(request===generation.current)setError('Could not load bids. Please try again.');
    } finally {
      if(request===generation.current){setLoading(false);setRefreshing(false);}
    }
  }, [page, businessUserId]);

  // Re-read authoritative winner/payment state whenever the buyer returns
  // from AuctionComplete/Stripe. A plain mount-only effect left a stale
  // "PAY BUYER FEE" button visible after a successful payment.
  useFocusEffect(
    useCallback(() => {
      fetchData();
      return ()=>{generation.current++;};
    }, [fetchData]),
  );

  // ── navigate to auction ──────────────────────────────────────
  const handleViewAuction = async (bid: Bid) => {
    setTappingId(bid.id);
    try {
      const listing = await getListingById(bid.listingId);
      if (listing) {
        // Bid history must open the original auction, not a retail-style
        // listing with no auction id (which cannot load bids/results).
        navigation?.navigate('LiveAuctionDetailed', {
          listing: { ...listing, auctionId: bid.auctionId ?? undefined },
        });
      } else {
        Alert.alert('Not available', 'This auction is no longer accessible.');
      }
    } catch {
      Alert.alert('Error', 'Could not load auction details.');
    } finally {
      setTappingId(null);
    }
  };

  // ── chat with seller (won auctions) ──────────────────────────
  /**
   * Call the seller — web parity (05cfe7e4 added this to the won-auction list).
   *
   * The phone number is fetched on tap rather than with the list. It isn't in
   * the /bids/my payload at all — RawBid.listing carries only `sellerId` — and
   * the only endpoint that returns it,
   * GET /auctions/:id, gates it server-side on having won and paid. Prefetching
   * per row would mean one auction request per won bid on every render of this
   * screen to populate a button most users won't press.
   *
   * A null phone here is the backend saying "not yet" rather than an error, so
   * that case explains the gate instead of reporting a failure.
   */
  const handleCallSeller = async (bid: Bid) => {
    if (!bid.auctionId) return;
    setCallingBidId(bid.id);
    try {
      const auction = await getAuction(bid.auctionId);
      const seller = (auction as any)?.listing?.seller;
      const phone: string | null =
        seller?.dealerProfile?.phone ?? seller?.phone ?? null;

      if (phone) {
        Linking.openURL(`tel:${phone}`);
        return;
      }

      const everHadOne =
        !!seller?.dealerProfile?.phoneAvailable || !!seller?.phoneAvailable;
      Alert.alert(
        everHadOne ? 'Contact locked' : 'No phone number',
        everHadOne
          ? 'The seller’s phone number unlocks once your £125 buyer fee is paid.'
          : 'This seller has not added a phone number. Try messaging them instead.',
      );
    } catch {
      Alert.alert('Unable to get contact', 'Please try again in a moment.');
    } finally {
      setCallingBidId(null);
    }
  };

  const handleChatWithSeller = async (bid: Bid) => {
    const sellerId = bid.listing?.sellerId;
    if (!sellerId) {
      Alert.alert('Unable to open chat', 'Seller information is not available.');
      return;
    }
    setConnectingChatId(bid.id);
    try {
      const res = await apiClient<{ success: boolean; data: { id: string } }>(
        '/chat/rooms',
        {
          method: 'POST',
          body: JSON.stringify({ participantId: sellerId, listingId: bid.listing?.id ?? bid.listingId }),
        },
      );
      if (res?.success && res.data?.id) {
        navigation?.navigate('ChatScreen', { threadId: res.data.id });
      }
    } catch (err: any) {
      Alert.alert('Could not open chat', err?.message ?? 'Please try again.');
    } finally {
      setConnectingChatId(null);
    }
  };

  // ── cancel bid ────────────────────────────────────────────────
  const handleCancelBid = (bid: Bid) => {
    if(!canPlaceBid||!isCancelable(bid)||cancelLock.current)return;
    Alert.alert(
      'Cancel your bid?',
      'Your bid will be removed. The auction continues with the previous highest bid.',
      [
        { text: 'Keep Bid', style: 'cancel' },
        {
          text: 'Cancel Bid',
          style: 'destructive',
          onPress: async () => {
            if(cancelLock.current)return;cancelLock.current=true;
            setCancelingId(bid.id);
            try {
              await apiClient(`/bids/${bid.id}/cancel`, { method: 'PATCH' });
              haptics.light();
              setBids((prev) => prev.filter((b) => b.id !== bid.id));
              setTotalCount((prev) => Math.max(0, prev - 1));
            } catch (err: any) {
              Alert.alert('Failed', err?.message ?? 'Could not cancel bid. Please try again.');
            } finally {
              cancelLock.current=false;setCancelingId(null);
            }
          },
        },
      ],
    );
  };

  // ── render helpers ─────────────────────────────────────────────

  const renderSkeletons = () =>
    Array.from({ length: 3 }).map((_, i) => (
      <Skeleton key={`sk-${i}`} w={SCREEN_WIDTH - 48} h={76} r={14} />
    ));

  const renderEmptyState = () => (
    <View style={styles.emptyState}>
      <MaterialCommunityIcons name="gavel" size={40} color={Colors.textMuted} />
      <Text style={styles.emptyTitle}>No auction bids yet</Text>
      <Text style={styles.emptySub}>Browse live auctions to start bidding</Text>
      <TouchableOpacity
        style={styles.emptyCtaBtn}
        activeOpacity={0.85}
        onPress={() => navigation?.navigate('Tabs', { screen: 'Live' })}
      >
        <Text style={styles.emptyCtaBtnText}>VIEW LIVE AUCTIONS</Text>
      </TouchableOpacity>
    </View>
  );

  const renderBidCard = useCallback(({ item: bid }: { item: Bid }) => {
    const cfg = STATUS_CFG[bid.auctionStatus] ?? STATUS_CFG.ENDED;
    const isNavigable = !bid.isArchived && Boolean(bid.auctionId);
    const isNavigating = tappingId === bid.id;
    const isWon = !bid.isArchived && bid.auctionStatus === 'ENDED' && bid.isWinner;

    const handlePayFee = () => {
      haptics.success();
      navigation?.navigate('AuctionComplete', {
        listingId: bid.listing?.id ?? bid.listingId,
        auctionId: bid.auctionId ?? '',
        hammerPrice: bid.winningBidAmount ?? bid.amount,
        buyerFee: 125,
        bidCount: bid.bidCount ?? undefined,
        listingTitle: bid.listing?.title ?? 'Vehicle',
        listingImage: bid.listing?.images?.[0],
        paymentDeadline: bid.paymentDeadline ?? undefined,
      });
    };

    return (
      <TouchableOpacity
        activeOpacity={isNavigable ? 0.75 : 1}
        onPress={isNavigable ? () => handleViewAuction(bid) : undefined}
        disabled={(!isNavigable && !isWon) || isNavigating}
      >
        <View
          style={[
            styles.bidCard,
            { borderLeftColor: isWon ? Colors.accentGreen : cfg.borderLeft },
            isNavigating && { opacity: 0.6 },
          ]}
        >
          {!!bid.listing.images?.[0]&&<Image source={{uri:bid.listing.images[0]}} style={{width:72,height:64,borderRadius:10,marginRight:12}} contentFit="cover"/>}
          {/* Left section */}
          <View style={styles.bidLeft}>
            <Text style={styles.bidTitle} numberOfLines={1}>
              {bid.listing?.title ?? 'Vehicle'}
            </Text>
            <Text style={styles.bidAmount}>
              {new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(bid.amount)}
            </Text>
            <Text style={styles.bidTime}>{new Date(bid.createdAt).toLocaleDateString('en-GB')}</Text>
          </View>

          {/* Right section */}
          <View style={styles.bidRight}>
            {/* Status chip — or WON chip */}
            {bid.isArchived ? (
              <View style={[styles.statusChip, { backgroundColor: Colors.whiteAlpha06, borderWidth: 1, borderColor: Colors.whiteAlpha10 }]}>
                <Text style={[styles.statusChipText, { color: Colors.textMuted }]}>PREVIOUS</Text>
              </View>
            ) : isWon ? (
              <View style={[styles.statusChip, { backgroundColor: Colors.accentGreenAlpha15, borderWidth: 1, borderColor: 'rgba(16,185,129,0.4)' }]}>
                <Text style={[styles.statusChipText, { color: Colors.accentGreen }]}>WON</Text>
              </View>
            ) : bid.isProvisionalExpired ? (
              <View style={[styles.statusChip, { backgroundColor: Colors.whiteAlpha06, borderWidth: 1, borderColor: Colors.whiteAlpha10 }]}>
                <Text style={[styles.statusChipText, { color: Colors.textMuted }]}>OFFER EXPIRED</Text>
              </View>
            ) : bid.isProvisional ? (
              <View style={[styles.statusChip, { backgroundColor: Colors.warningAlpha15, borderWidth: 1, borderColor: Colors.warningAlpha25 }]}>
                <Text style={[styles.statusChipText, { color: Colors.warning }]}>SELLER DECISION PENDING</Text>
              </View>
            ) : bid.auctionStatus === 'ACTIVE' ? (
              // Web's dashboard/buyer/bids/page.tsx distinguishes Winning vs
              // Outbid on every active bid — mobile fetched bid.isWinning from
              // /bids/my but never rendered it, showing a generic "LIVE" chip
              // that couldn't tell a buyer whether they'd just been outbid.
              <View style={[styles.statusChip, bid.isWinning
                ? { backgroundColor: Colors.accentGreenAlpha15, borderWidth: 1, borderColor: 'rgba(16,185,129,0.4)' }
                : { backgroundColor: Colors.warningAlpha15, borderWidth: 1, borderColor: Colors.warningAlpha25 }]}
              >
                <Text style={[styles.statusChipText, { color: bid.isWinning ? Colors.accentGreen : Colors.warning }]}>
                  {bid.isWinning ? '● WINNING' : 'OUTBID'}
                </Text>
              </View>
            ) : (
              <View
                style={[
                  styles.statusChip,
                  {
                    backgroundColor: cfg.chipBg,
                    borderWidth: cfg.chipBorder ? 1 : 0,
                    borderColor: cfg.chipBorder ?? 'transparent',
                  },
                ]}
              >
                <Text style={[styles.statusChipText, { color: cfg.chipText }]}>
                  {cfg.chipLabel}
                </Text>
              </View>
            )}

            {/* View button or loading */}
            {isNavigable && (
              isNavigating ? (
                <ActivityIndicator size="small" color={Colors.accent} />
              ) : (
                <Text style={styles.viewText}>{isWon ? 'View result' : bid.auctionStatus === 'ENDED' ? 'View ended auction' : 'View auction'}</Text>
              )
            )}
          </View>
        </View>

        {/* Winner actions mirror web: before the £125 fee only payment +
            the server-gated phone action are shown. Chat unlocks after the
            authoritative auction buyerFeePaid flag is true. */}
        {isWon && (
          <View style={styles.wonCtaRow}>
            {!bid.buyerFeePaid ? (
              dealerAccessLoading ? (
                <View style={[styles.wonCtaBtn, { flex: 1, justifyContent: 'center' }]}>
                  <ActivityIndicator size="small" color={Colors.onAccent} />
                </View>
              ) : canPayAuctionFee ? (
                <TouchableOpacity
                  style={[styles.wonCtaBtn, { flex: 1 }]}
                  activeOpacity={0.85}
                  onPress={handlePayFee}
                >
                  <Ionicons name="lock-closed-outline" size={14} color={Colors.onAccent} style={{ marginRight: 6 }} />
                  <Text style={styles.wonCtaBtnText}>PAY BUYER FEE · £125</Text>
                </TouchableOpacity>
              ) : (
                <View style={[styles.wonCtaBtn, { flex: 1, opacity: 0.65 }]}>
                  <Ionicons name="lock-closed-outline" size={14} color={Colors.onAccent} style={{ marginRight: 6 }} />
                  <Text style={styles.wonCtaBtnText}>OWNER / ADMIN / FINANCE TO PAY</Text>
                </View>
              )
            ) : (
              <TouchableOpacity
                style={[styles.wonChatBtn, { flex: 1 }]}
                activeOpacity={0.85}
                onPress={() => handleChatWithSeller(bid)}
                disabled={connectingChatId === bid.id}
              >
                {connectingChatId === bid.id ? (
                  <ActivityIndicator size="small" color={Colors.accentGreen} />
                ) : (
                  <>
                    <Ionicons name="chatbubble-ellipses-outline" size={16} color={Colors.accentGreen} />
                    <Text style={styles.wonChatBtnText}>CHAT WITH SELLER</Text>
                  </>
                )}
              </TouchableOpacity>
            )}
            {/* Always show the call action. Before payment the backend deliberately
                withholds the number and this button explains that it is locked. */}
            <TouchableOpacity
              style={styles.wonCallBtn}
              activeOpacity={0.85}
              onPress={() => handleCallSeller(bid)}
              disabled={callingBidId === bid.id}
              accessibilityRole="button"
              accessibilityLabel="Call seller"
            >
              {callingBidId === bid.id ? (
                <ActivityIndicator size="small" color={Colors.accentGreen} />
              ) : (
                <Ionicons name="call-outline" size={16} color={Colors.accentGreen} />
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* Cancel bid — 24h window, any own bid on a still-ACTIVE auction
            regardless of current ranking (matches the live auction screen). */}
        {canPlaceBid && isCancelable(bid) && (
          <View style={styles.cancelRow}>
            <Text style={styles.cancelRowHint}>
              {formatCancelWindowRemaining(BID_CANCEL_WINDOW_MS - (Date.now() - new Date(bid.createdAt).getTime()))} left to cancel
            </Text>
            <TouchableOpacity
              style={styles.cancelBtn}
              activeOpacity={0.85}
              onPress={() => handleCancelBid(bid)}
              disabled={cancelingId === bid.id}
            >
              {cancelingId === bid.id ? (
                <ActivityIndicator size="small" color={Colors.accent} />
              ) : (
                <Text style={styles.cancelBtnText}>CANCEL BID</Text>
              )}
            </TouchableOpacity>
          </View>
        )}
      </TouchableOpacity>
    );
  }, [tappingId, handleViewAuction, connectingChatId, handleChatWithSeller, cancelingId, dealerAccessLoading, canPayAuctionFee, canPlaceBid]);

  // ── main render ────────────────────────────────────────────────
  return (
    <View style={styles.container}>
      <WebsiteTopBar/>
      <View style={{padding:24,gap:8}}><Text style={{fontSize:24,fontFamily:FontFamily.bold,color:Colors.textPrimary}}>My Bids &amp; Offers</Text><Text style={{color:Colors.textMuted}}>Track your auction bids and listing offers</Text><Text style={{color:Colors.textMuted}}>{totalCount} bids</Text></View>
      {/* ── Content ── */}
      {loading || (bids.length === 0 && !error) ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchData(true)}
              tintColor={Colors.accent}
              colors={[Colors.accent]}
            />
          }
        >
          {error && !loading && (
            <ErrorBanner message={error} onRetry={() => fetchData()} />
          )}
          {loading ? renderSkeletons() : renderEmptyState()}
        </ScrollView>
      ) : (
        // FlatList so a long bid history virtualizes instead of mounting every
        // card at once (mobile-audit.md P3).
        <FlatList
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => fetchData(true)}
              tintColor={Colors.accent}
              colors={[Colors.accent]}
            />
          }
          data={bids}
          keyExtractor={(item) => item.id}
          renderItem={renderBidCard}
          ListHeaderComponent={error ? <ErrorBanner message={error} onRetry={() => fetchData()} /> : null}
          ListFooterComponent={
            <>
              {totalPages > 1 && (
                <View style={styles.paginationRow}>
                  <TouchableOpacity
                    style={[styles.pageBtn, page === 1 && styles.pageBtnDisabled]}
                    onPress={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page === 1}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.pageBtnText}>Previous</Text>
                  </TouchableOpacity>
                  <Text style={styles.pageIndicator}>Page {page} of {totalPages}</Text>
                  <TouchableOpacity
                    style={[styles.pageBtn, page === totalPages && styles.pageBtnDisabled]}
                    onPress={() => setPage((p) => Math.min(totalPages, p + 1))}
                    disabled={page === totalPages}
                    activeOpacity={0.75}
                  >
                    <Text style={styles.pageBtnText}>Next</Text>
                  </TouchableOpacity>
                </View>
              )}
              <View style={{ height: 110 }} />
            </>
          }
        />
      )}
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
    color: Colors.white,
  },
  headerPlaceholder: {
    width: 38,
  },
  countBadge: {
    minWidth: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  countBadgeText: {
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
    gap: 14,
  },

  // ── Empty state ──
  emptyState: {
    alignItems: 'center',
    paddingVertical: 64,
    gap: 0,
  },
  emptyTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size17,
    color: Colors.white,
    marginTop: 12,
  },
  emptySub: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
    textAlign: 'center',
    marginTop: 6,
    paddingHorizontal: 32,
    lineHeight: 20,
  },
  emptyCtaBtn: {
    marginTop: 16,
    paddingHorizontal: 20,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 40,
    backgroundColor: Colors.bgCard,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  emptyCtaBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.accent,
    letterSpacing: 0.6,
  },

  // ── Bid card ──
  bidCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    borderLeftWidth: 3,
    padding: 18,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.bgCard,
    borderColor: Colors.border,
    ...Elevation.card,
  },

  // Left
  bidLeft: {
    flex: 1,
  },
  bidTitle: {
    fontFamily: FontFamily.semiBold,
    fontSize: FontSize.size14,
    color: Colors.white,
  },
  bidAmount: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.lg,
    color: Colors.white,
    marginTop: 3,
  },
  bidTime: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    marginTop: 4,
  },

  // Right
  bidRight: {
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
  viewText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.accent,
  },
  wonCtaRow: {
    flexDirection: 'row',
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 16,
    marginTop: -4,
  },
  wonCtaBtn: {
    backgroundColor: Colors.accentGreen,
    borderRadius: 8,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 3,
    borderBottomColor: Colors.blackAlpha45,
    ...Elevation.card,
  },
  wonCtaBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.onAccent,
    letterSpacing: 0.8,
  },
  wonChatBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.accentGreen,
    marginLeft: 6,
  },
  wonCallBtn: {
    width: 44,
    borderRadius: Radius.chip,
    borderWidth: 1,
    borderColor: Colors.accentGreenAlpha30,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.bgCard,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  wonChatBtn: {
    width: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.bgCard,
    borderBottomWidth: 3,
    ...Elevation.card,
  },

  // ── Cancel bid ──
  cancelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginBottom: 16,
    marginTop: -4,
  },
  cancelRowHint: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
  },
  cancelBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.accent,
    backgroundColor: Colors.bgCard,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  cancelBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.accent,
    letterSpacing: 0.5,
  },

  // ── Pagination ──
  paginationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    paddingTop: 16,
  },
  pageBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.borderHi,
    backgroundColor: Colors.bgCard,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  pageBtnDisabled: {
    opacity: 0.4,
  },
  pageBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.textPrimary,
  },
  pageIndicator: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
  },
});
