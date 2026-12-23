import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TextInput,
  TouchableOpacity,
  Dimensions,
  StatusBar,
  RefreshControl,
  FlatList,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@/components/BrandIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { formatPrice, AuctionListing } from '../../data/listings';
import { mapCategory } from '../../lib/listingsApi';
import { HamburgerButton } from '../../components/HamburgerButton';
import { WebsiteTopBar } from '../../components/WebsiteTopBar';
import { Colors, themeStatusBarStyle } from '../../constants/colors';
import { AuctionFilterSheet } from '../../components/filters/AuctionFilterSheet';
import {
  AUCTION_SORT_OPTIONS,
  AuctionFilterState,
  INITIAL_AUCTION_FILTERS,
  compareAuctions,
  countActiveAuctionFilters,
  matchesAuctionFilters,
} from '../../components/filters/auctionFilters';
import { FontFamily, FontSize } from '../../constants/typography';
import { Elevation, Radius } from '../../constants/spacing';
import { MainStackParamList } from '../../navigation/MainStackNavigator';
import { getActiveAuctions, getAllScheduledAuctions, AuctionDetail } from '../../lib/auctionApi';
import { Skeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorBanner } from '../../components/ui/ErrorBanner';
import { useAuthStore } from '../../store/authStore';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { WorkspaceRequirement } from '../../components/WorkspaceBoundary';
import { openSignIn } from '../../components/SignInRequired';
import { useDealerAccess } from '../../hooks/useDealerAccess';
import { ImageCarousel } from '../../components/ImageCarousel';
import { ImageLightbox } from '../../components/ImageLightbox';
import { GradeChip } from '../../components/GradeChip';
import { AuctionCardChips, AuctionCardTrustBadges } from '../../components/AuctionCardBadges';
import { WishlistHeart } from '../../components/WishlistHeart';
import { getAuctionFirstOfferFloor } from '../../lib/auctionPricing';
import { mapTransmission } from '../../lib/listingsApi';
import { useTabBarClearance } from '../../hooks/useTabBarClearance';

type NavProp = NativeStackNavigationProp<MainStackParamList>;

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Individual digit flip box component
const DigitBox: React.FC<{ value: string }> = ({ value }) => (
  <View style={styles.digitBox}>
    <Text style={styles.digitText}>{value}</Text>
  </View>
);

// Timer display as flip-digit boxes
const FlipTimer: React.FC<{ seconds: number }> = ({ seconds }) => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const hStr = pad(h);
  const mStr = pad(m);
  const sStr = pad(s);

  return (
    <View style={styles.timerContainer}>
      <View style={styles.digitGroup}>
        <DigitBox value={hStr[0]} />
        <DigitBox value={hStr[1]} />
      </View>
      <Text style={styles.timerColon}>:</Text>
      <View style={styles.digitGroup}>
        <DigitBox value={mStr[0]} />
        <DigitBox value={mStr[1]} />
      </View>
      <Text style={styles.timerColon}>:</Text>
      <View style={styles.digitGroup}>
        <DigitBox value={sStr[0]} />
        <DigitBox value={sStr[1]} />
      </View>
    </View>
  );
};

/**
 * Owns its own 1s tick. The screen used to hold a global `now` that
 * re-rendered every card (and its photo carousel) once a second, which made
 * scrolling Live Auctions visibly jerky.
 */
const LiveFlipTimer: React.FC<{ endsAt: Date | string }> = React.memo(({ endsAt }) => {
  const endMs = new Date(endsAt).getTime();
  const [secs, setSecs] = useState(() => Math.max(0, Math.floor((endMs - Date.now()) / 1000)));
  useEffect(() => {
    const tick = () => setSecs(Math.max(0, Math.floor((endMs - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [endMs]);
  return <FlipTimer seconds={secs} />;
});

export const LiveScreen: React.FC<{ embeddedDealerHub?: boolean; headerContent?: React.ReactNode }> = ({ embeddedDealerHub = false, headerContent }) => {
  // Clear the floating tab bar, which grows with the system font size.
  const tabBarClearance = useTabBarClearance();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NavProp>();
  const currentUser = useAuthStore((s) => s.user);
  const accountRole = useAuthStore((s) => s.accountRole);
  const workspace = useWorkspaceStore(s => s.selected);
  const hasDealerWorkspace = useWorkspaceStore(s => s.choices.some(choice => choice.kind === 'dealer'));
  const dealerMode = workspace?.kind === 'dealer';
  // /auctions/active and /auctions/scheduled are behind the backend's
  // VerifiedDealerGuard. Mirror the website (/auctions/browse): retail
  // buyers and unverified dealers get an explanation and the next step,
  // not a 403 error banner with a Retry button that can never succeed.
  const { access, loading: accessLoading, error: accessError, hasPermission, refresh: refreshAccess } = useDealerAccess(dealerMode);
  const hasTradeAccess = accountRole === 'admin'
    || (dealerMode && !accessLoading && access?.isVerified === true && hasPermission('VIEW_TRADE'));
  const canCreateAuction = dealerMode && !accessLoading && hasPermission('MANAGE_INVENTORY');
  const canPlaceDealerBid = dealerMode && !accessLoading && hasPermission('PLACE_BID');

  // Live states for dynamic API data
  const [liveAuctions, setLiveAuctions] = useState<AuctionListing[]>([]);
  const [upcomingAuctions, setUpcomingAuctions] = useState<AuctionDetail[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [auctionLoadError, setAuctionLoadError] = useState<string | null>(null);


  // Make/model search — web's /auctions page has this, mobile didn't
  // (mobile-production-readiness-plan.md F15). Filters client-side like
  // web does; no dedicated backend search param for auctions exists.
  const [searchQuery, setSearchQuery] = useState('');
  const [filters, setFilters] = useState<AuctionFilterState>(INITIAL_AUCTION_FILTERS);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [photoViewer, setPhotoViewer] = useState<{ images: string[]; index: number } | null>(null);

  const fetchData = useCallback(async () => {
    setAuctionLoadError(null);
    if (!hasTradeAccess) {
      setIsLoading(false);
      setIsRefreshing(false);
      return;
    }
    try {
      // Both endpoints enforce verified-dealer access. Fetch all scheduled
      // pages and only commit both lists once the complete response succeeds.
      const [activeData, upcomingData] = await Promise.all([
        getActiveAuctions(),
        getAllScheduledAuctions(),
      ]);
      if (!Array.isArray(activeData)) {
        throw new Error('Invalid live auction response.');
      }

      // Map dynamic active auctions to UI component-friendly shapes
      // A lot whose listing was removed must not take down every other card.
      const mappedActive = activeData.filter((a) => !!a?.listing).map((a) => {
        const totalBidsCount = a.listing._count?.bids ?? a.listing.bids?.length ?? 0;
        const latestBid = totalBidsCount > 0 && a.listing.bids && a.listing.bids.length > 0
          ? Number(a.listing.bids[0].amount)
          : 0;
        const seller = a.listing.seller;
        const sellerName = seller ? `${seller.firstName ?? ''} ${seller.lastName ?? ''}`.trim() : '';

        return {
          id: a.listing.id,
          auctionId: a.id,
          // Heart buttons must retain the live-auction identity; otherwise a
          // saved dealer lot opens the retail purchase screen instead of bids.
          listingType: 'AUCTION',
          auction: { id: a.id, status: a.status, endTime: a.endTime },
          make: a.listing.make,
          model: a.listing.model,
          variant: a.listing.variant || '',
          year: a.listing.year,
          price: Number(a.listing.price),
          mileage: a.listing.mileage,
          fuelType: a.listing.fuelType as any,
          transmission: mapTransmission(a.listing.transmission),
          category: mapCategory(a.listing.bodyType ?? a.listing.category),
          bodyTypeRaw: a.listing.bodyType ?? null,
          condition: (a.listing.condition as any) || 'Used',
          colour: a.listing.colour || '',
          bhp: a.listing.bhp || 0,
          zeroToSixty: a.listing.zeroToSixty || 0,
          topSpeed: a.listing.topSpeed || 0,
          location: a.listing.location || '',
          dealer: seller?.dealerProfile?.companyName || sellerName || 'Private Seller',
          rating: seller?.sellerProfile?.reliabilityScore || 0,
          seller: seller?.id ? { id: seller.id } : undefined,
          images: a.listing.images ?? [],
          isFeatured: a.listing.isFeatured === true,
          badgeTier: a.listing.badgeTier ?? null,
          isDepartedSale: a.listing.isDepartedSale ?? false,
          isImported: a.listing.isImported ?? false,
          isNew: false,
          description: a.listing.description || '',
          features: Array.isArray(a.listing.features) ? a.listing.features : [],
          currentBid: latestBid,
          startingBid: Number(a.startingBid),
          totalBids: totalBidsCount,
          endsAt: new Date(a.endTime),
          isLive: a.status === 'ACTIVE',
          viewers: a.listing.viewCount || 0,
          reserve: Number(a.reservePrice),
          reserveMet: totalBidsCount > 0 && latestBid >= Number(a.reservePrice),
          buyItNowPrice: a.buyItNowPrice ?? null,
          // Carried through purely so the "Newest listed" sort has something to
          // order by — the mapper dropped it, which would have made that option
          // silently do nothing rather than visibly not exist.
          createdAt: a.createdAt,
        } as AuctionListing & { createdAt?: string };
      });

      setLiveAuctions(mappedActive);
      setUpcomingAuctions(Array.isArray(upcomingData) ? upcomingData.filter((u) => !!u?.listing) : []);
    } catch (error: any) {
      // A 403, network outage or partial scheduled list must not be displayed
      // as 'No auctions right now'. Retain the last known cards with a visible
      // retry prompt, and let the backend own the dealer verification gate.
      console.error('Error loading backend auctions:', error);
      setAuctionLoadError(error?.message || 'Could not load auctions. Check your dealer verification or connection.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [hasTradeAccess]);

  // Tab screens stay mounted; refresh the latest bids and auction status on
  // every return from detail, KYC or saved auctions, not just initial mount.
  useFocusEffect(useCallback(() => {
    void fetchData();
  }, [fetchData]));

  const onRefresh = () => {
    setIsRefreshing(true);
    fetchData();
  };


  const activeList = liveAuctions;
  const upcomingList = upcomingAuctions;
  const topActiveAuction = activeList.length > 0
    ? [...activeList].sort((a, b) => b.currentBid - a.currentBid)[0]
    : null;

  const q = searchQuery.trim().toLowerCase();
  const matchesQuery = (make: string, model: string) =>
    !q || `${make} ${model}`.toLowerCase().includes(q);

  // Makes actually present in the current results — offering the full make list
  // would let the user pick one that can never match anything on this screen.
  const availableMakes = useMemo(() => {
    const set = new Set<string>();
    for (const a of activeList) if (a.make) set.add(a.make);
    for (const u of upcomingList) if (u.listing?.make) set.add(u.listing.make);
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [activeList, upcomingList]);

  const activeFilterCount = countActiveAuctionFilters(filters);

  const filteredActive = useMemo(() => {
    const out = activeList.filter(
      (a) => matchesQuery(a.make, a.model) && matchesAuctionFilters(a, filters, a.totalBids > 0 ? a.currentBid : a.startingBid),
    );
    return out.sort(compareAuctions(filters.sortBy));
  }, [activeList, q, filters]);

  const filteredUpcoming = useMemo(
    () =>
      upcomingList.filter(
        (u) =>
          matchesQuery(u.listing.make, u.listing.model) &&
          // Upcoming lots have no bids yet, so bid bounds can't apply to them —
          // passing currentBid here would filter every upcoming auction out the
          // moment a minimum bid was set.
          matchesAuctionFilters(u.listing as any, { ...filters, minBid: '', maxBid: '' }),
      ),
    [upcomingList, q, filters],
  );

  if (currentUser && !dealerMode && accountRole !== 'admin' && hasDealerWorkspace) return <WorkspaceRequirement requirement="work"/>;
  if (dealerMode && accessLoading) return <View style={styles.container}><WebsiteTopBar/><ActivityIndicator color={Colors.accent}/></View>;
  if (!hasTradeAccess) {
    const isUnverifiedDealer = dealerMode && workspace?.isOwner === true && !access?.isVerified;
    const employeeWorkspace = dealerMode && workspace?.isOwner === false;
    return (
      <View style={styles.container}>
        <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />
        {dealerMode && !embeddedDealerHub && <WebsiteTopBar />}
        <ScrollView style={{ flex: 1 }} contentContainerStyle={[styles.scrollContent, { paddingTop: dealerMode ? 12 : insets.top + 16, paddingBottom: tabBarClearance + 24 }]} showsVerticalScrollIndicator>
          <View style={styles.header}>
            <View>
              <Text style={styles.headerMeta}>VERIFIED DEALERS</Text>
              <Text style={styles.headerTitle}>Live Auctions</Text>
            </View>
            {!dealerMode && <HamburgerButton />}
          </View>
          <EmptyState
            accent
            icon="shield-checkmark-outline"
            title={accessError ? 'Workplace access unavailable' : 'Verified Dealer Access Required'}
            subtitle={accessError || (employeeWorkspace
              ? 'Your workplace must be verified and grant you permission to view trade auctions. Contact the business owner to check your access.'
              : isUnverifiedDealer
              ? 'Live vehicle auctions are available only to verified, KYC-approved motor dealers. Finish your business verification to start bidding.'
              : 'Live vehicle auctions are available only to verified, KYC-approved motor dealers. Selling your own car? Auction listings are FREE.')}
            ctaLabel={accessError ? 'Retry access check' : !currentUser ? 'Dealer Sign In' : employeeWorkspace ? 'Open Work dashboard' : isUnverifiedDealer ? 'Complete Verification' : 'Become a Dealer'}
            onCtaPress={() => {
              if (accessError) { void refreshAccess(true); return; }
              if (!currentUser) {
                openSignIn(navigation, 'Login', { name: 'Tabs', params: { screen: 'Live' } });
                return;
              }
              if (employeeWorkspace) { navigation.navigate('Tabs', { screen: 'DealerHome' }); return; }
              navigation.navigate(isUnverifiedDealer ? 'DealerKYC' : 'DealerOnboarding');
            }}
          />
          <TouchableOpacity
            style={styles.gateSecondaryBtn}
            onPress={() => navigation.navigate('Tabs' as any, { screen: 'Search' } as any)}
            accessibilityRole="button"
          >
            <Text style={styles.gateSecondaryText}>Browse Retail Listings</Text>
          </TouchableOpacity>
          {!isUnverifiedDealer && (
            <TouchableOpacity
              style={styles.gateSecondaryBtn}
              onPress={() => navigation.navigate('SellLanding')}
              accessibilityRole="button"
            >
              <Text style={styles.gateSecondaryText}>Sell My Car at Auction (FREE)</Text>
            </TouchableOpacity>
          )}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />

      {dealerMode && !embeddedDealerHub && <WebsiteTopBar />}
      {/* Virtualised: only on-screen auction cards are mounted. A ScrollView
          rendered every lot (photos, shadows, gradients) at once, so Live
          Auctions kept juddering even after the per-card timer fix. */}
      <FlatList
        data={filteredActive}
        keyExtractor={(auction) => String(auction.id)}
        renderItem={({ item: auction }) => {
          // Reserve is never shown to buyers — enforced server-side (Ground
          // Rules). Show Buy It Now instead when the seller set one.

          return (
            <View style={styles.auctionCard}>
              {/* Image Block */}
              <View style={styles.imageBlock}>
                <ImageCarousel
                  images={auction.images}
                  width={SCREEN_WIDTH - 48}
                  height={196}
                  onPress={index => setPhotoViewer({ images: auction.images, index })}
                />

                <View style={styles.liveBadge} pointerEvents="none">
                  <View style={styles.liveDot} />
                  <Text style={styles.liveBadgeText}>LIVE</Text>
                </View>
                <WishlistHeart listing={auction} />
                {/* Trust badges sit below the LIVE pill, same left offset */}
                <View style={{ position: 'absolute', top: 38, left: 12, right: 12 }} pointerEvents="none">
                  <AuctionCardTrustBadges
                    badgeTier={auction.badgeTier}
                    isFeatured={auction.isFeatured}
                    isDepartedSale={auction.isDepartedSale}
                  />
                </View>

              </View>
              <View style={styles.imageNameContainer}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Text style={styles.imageCarMake}>
                      {auction.make.toUpperCase()}
                    </Text>
                    <GradeChip grade={auction.exteriorGrade} />
                  </View>
                  <Text style={styles.imageCarModel} numberOfLines={3}>
                    {auction.model} {auction.variant}
                  </Text>
                </View>

              {/* Meta chips — year / mileage / fuel / body / location / delivery */}
              <View style={{ paddingHorizontal: 18, paddingTop: 14 }}>
                <AuctionCardChips
                  year={auction.year}
                  mileage={auction.mileage}
                  fuelType={auction.fuelType}
                  transmission={auction.transmission}
                  bodyType={auction.category}
                  location={auction.location}
                  deliveryAvailable={auction.deliveryAvailable}
                />
              </View>

              {/* Stats Row */}
              <View style={styles.statsRow}>
                <View style={styles.statsLeft}>
                  <Text style={styles.statsLabel}>{auction.totalBids > 0 ? 'CURRENT BID' : 'STARTING BID'}</Text>
                  <Text style={styles.statsPrice} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65}>
                    {formatPrice(auction.totalBids > 0 ? auction.currentBid : auction.startingBid)}
                  </Text>
                  {auction.totalBids === 0 && (
                    <View style={styles.statsSubRow}>
                      <Text style={[styles.statsAboveReserve, { color: Colors.warning }]}>
                        First offer from {formatPrice(getAuctionFirstOfferFloor(auction.startingBid, auction.reserve))}
                      </Text>
                    </View>
                  )}
                  {!!auction.buyItNowPrice && (
                    <View style={styles.statsSubRow}>
                      <Text style={styles.statsAboveReserve}>Buy it now: {formatPrice(auction.buyItNowPrice)}</Text>
                    </View>
                  )}
                </View>
                <View style={styles.statsRight}>
                  <Text style={styles.statsLabel}>ENDS IN</Text>
                  <LiveFlipTimer endsAt={auction.endsAt} />
                </View>
              </View>

              {/* BID NOW Button — was unconditional on every card, including
                  the viewer's own auction. Not actually exploitable (the
                  real seller/dealer-only gate lives on AuctionDetailScreen
                  and the backend), but misleading (mobile-production-
                  readiness-plan.md F36). */}
              {(() => {
                const isOwnAuction = !!currentUser?.id && auction.seller?.id === currentUser.id;
                return (
                  <TouchableOpacity
                    style={[styles.bidNowBtn, isOwnAuction && styles.bidNowBtnOwn]}
                    activeOpacity={0.8}
                    onPress={() =>
                      navigation.navigate('LiveAuctionDetailed', { listing: auction })
                    }
                  >
                    <MaterialCommunityIcons name={isOwnAuction ? 'eye-outline' : 'gavel'} size={16} color={Colors.onAccent} style={styles.bidBtnIcon} />
                    <Text style={styles.bidNowBtnText}>{isOwnAuction ? 'YOUR AUCTION' : 'BID NOW'}</Text>
                    <Ionicons name="arrow-forward" size={15} color={Colors.onAccent} style={styles.bidBtnArrow} />
                  </TouchableOpacity>
                );
              })()}
            </View>
          );
        }}
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={5}
        removeClippedSubviews={Platform.OS === 'android'}
        contentContainerStyle={[styles.scrollContent, { paddingTop: headerContent ? 0 : dealerMode ? 12 : insets.top + 16 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={onRefresh}
            tintColor={Colors.accent}
            colors={[Colors.accent]}
          />
        }
        ListHeaderComponent={<>
        {/* Dealer hub heading (title, Create Auction) scrolls with the list
            instead of staying fixed above it. */}
        {headerContent}
        {/* ─── Header ──────────────────────────────────────────────── */}
        <View style={styles.header}>
          <View>
            <Text style={styles.headerMeta}>{currentUser ? `${activeList.length} LIVE NOW · UPCOMING` : 'LIVE NOW · UPCOMING'}</Text>
            <Text style={styles.headerTitle}>Live Auctions</Text>
          </View>
          {!dealerMode && <HamburgerButton />}
        </View>

        {auctionLoadError && (
          <ErrorBanner message={auctionLoadError} onRetry={() => void fetchData()} />
        )}

        {/* ─── Search ──────────────────────────────────────────────── */}
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={18} color={Colors.textMuted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search make or model…"
            placeholderTextColor={Colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            returnKeyType="search"
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Ionicons name="close" size={16} color={Colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>

        {/* ─── Filters ─────────────────────────────────────────────────
            Web rebuilt the /auctions filter panel to match Buy Cars
            (commit 5a99b5d0); this screen had only the text query above. */}
        <View style={styles.filterRow}>
          <TouchableOpacity
            style={[styles.filterBtn, activeFilterCount > 0 && styles.filterBtnActive]}
            onPress={() => setFilterSheetOpen(true)}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={
              activeFilterCount > 0
                ? `Filters, ${activeFilterCount} active`
                : 'Filters'
            }
          >
            <Ionicons
              name="options-outline"
              size={15}
              color={activeFilterCount > 0 ? Colors.onAccent : Colors.textSecondary}
            />
            <Text
              style={[styles.filterBtnText, activeFilterCount > 0 && styles.filterBtnTextActive]}
            >
              Filters
            </Text>
            {activeFilterCount > 0 && (
              <View style={styles.filterCountBadge}>
                <Text style={styles.filterCountText}>{activeFilterCount}</Text>
              </View>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.sortControl} onPress={() => setSortMenuOpen(v => !v)} accessibilityRole="button" accessibilityLabel="Sort live auctions" accessibilityState={{ expanded: sortMenuOpen }}>
            <Text style={styles.sortLabel}>{AUCTION_SORT_OPTIONS.find(o => o.value === filters.sortBy)?.label}</Text>
            <Ionicons name={sortMenuOpen ? 'chevron-up' : 'chevron-down'} size={15} color={Colors.textSecondary} />
          </TouchableOpacity>

          {activeFilterCount > 0 && (
            <TouchableOpacity
              style={styles.clearFiltersBtn}
              onPress={() => setFilters({ ...INITIAL_AUCTION_FILTERS, sortBy: filters.sortBy })}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel="Clear all filters"
            >
              <Text style={styles.clearFiltersText}>Clear</Text>
            </TouchableOpacity>
          )}
        </View>

        {sortMenuOpen && <View style={styles.sortOptions}>
          {AUCTION_SORT_OPTIONS.map(option => (
            <TouchableOpacity key={option.value} style={[styles.filterBtn, filters.sortBy === option.value && styles.filterBtnActive]}
              accessibilityRole="button" accessibilityState={{ selected: filters.sortBy === option.value }}
              onPress={() => { setFilters(previous => ({ ...previous, sortBy: option.value })); setSortMenuOpen(false); }}>
              <Text style={[styles.filterBtnText, filters.sortBy === option.value && styles.filterBtnTextActive]}>{option.label}</Text>
            </TouchableOpacity>
          ))}
        </View>}
        {/* Dealer staff without MANAGE_INVENTORY must not see a seller CTA. */}
        {canCreateAuction && (
        <TouchableOpacity
          style={styles.auctionCtaBanner}
          activeOpacity={0.85}
          onPress={() => navigation.navigate('SellCarFlow' as any)}
        >
          <View style={styles.auctionCtaLeft}>
            <MaterialCommunityIcons name="gavel" size={18} color={Colors.warning} />
            <View>
              <Text style={styles.auctionCtaTitle}>Auction your car</Text>
              <Text style={styles.auctionCtaSub}>List it now — bidding starts today</Text>
            </View>
          </View>
          <Ionicons name="arrow-forward" size={16} color={Colors.warning} />
        </TouchableOpacity>
        )}

        {/* ─── Live Alert Banner ──────────────────────────────────── */}
        {!auctionLoadError && liveAuctions.length > 0 && <View style={styles.alertBanner}>
          <View style={styles.alertDot} />
          <Text style={styles.alertText}>
            {canPlaceDealerBid
              ? 'Bidding is live — place your bid before the gavel drops.'
              : 'Browse live auctions. Bidding requires dealer bidding permission.'}
          </Text>
        </View>}

        {/* ─── LIVE NOW Section ──────────────────────────────────── */}
        <Text style={styles.sectionTitle}>LIVE NOW</Text>

        {isLoading ? (
          <View style={{ gap: 16, marginBottom: 8 }}>
            {[0, 1].map((i) => (
              <View key={i} style={[styles.auctionCard, { overflow: 'hidden' }]}>
                {/* Image block skeleton */}
                <Skeleton w={SCREEN_WIDTH - 48} h={196} r={0} />
                {/* Stats row skeleton */}
                <View style={{ flexDirection: 'row', paddingHorizontal: 18, paddingTop: 16, paddingBottom: 14, gap: 12 }}>
                  <View style={{ flex: 1, gap: 8 }}>
                    <Skeleton w={80} h={10} r={5} />
                    <Skeleton w={120} h={24} r={6} />
                    <Skeleton w={100} h={10} r={5} />
                  </View>
                  <View style={{ alignItems: 'flex-end', gap: 8 }}>
                    <Skeleton w={60} h={10} r={5} />
                    <Skeleton w={100} h={26} r={6} />
                    <Skeleton w={70} h={10} r={5} />
                  </View>
                </View>
                {/* Button skeleton */}
                <View style={{ marginHorizontal: 16, marginBottom: 14 }}>
                  <Skeleton w={SCREEN_WIDTH - 80} h={50} r={13} />
                </View>
              </View>
            ))}
          </View>
        ) : filteredActive.length === 0 && !auctionLoadError ? (
          <EmptyState
            icon="flame-outline"
            title={q ? 'No live auctions match your search' : 'No live auctions right now'}
            subtitle={q ? 'Try a different make or model.' : 'Check back soon — new lots go live throughout the day.'}
            ctaLabel={q ? undefined : 'Browse listings'}
            onCtaPress={q ? undefined : () => navigation.navigate('Tabs' as any, { screen: 'Search' } as any)}
          />
        ) : null}

        </>}
        ListFooterComponent={<>

        {/* ─── UPCOMING Section ─────────────────────────────────── */}
        <View style={styles.upcomingHeaderRow}>
          <Text style={styles.sectionTitle}>UPCOMING</Text>
        </View>

        {filteredUpcoming.length > 0 ? (
          filteredUpcoming.map((auc) => {
            // Reserve price is never shown to buyers — it's enforced
            // server-side (Ground Rules). Show Buy It Now if the seller set
            // one, otherwise just the starting bid.
            const estPriceRange = auc.buyItNowPrice
              ? `From £${Math.round(Number(auc.startingBid) / 1000)}k · Buy Now £${Math.round(Number(auc.buyItNowPrice) / 1000)}k`
              : `Starting at £${Math.round(Number(auc.startingBid) / 1000)}k`;
            const startTimeDate = new Date(auc.startTime);
            const timeText = `Starts ${startTimeDate.toLocaleDateString('en-GB')} ${startTimeDate.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;

            // Convert backend AuctionDetail shape to UI CarListing shape for compatibility
            const upcomingSeller = auc.listing.seller;
            const upcomingSellerName = upcomingSeller ? `${upcomingSeller.firstName ?? ''} ${upcomingSeller.lastName ?? ''}`.trim() : '';
            const mappedListing = {
              id: auc.listing.id,
              auctionId: auc.id,
              listingType: 'AUCTION',
              auction: { id: auc.id, status: auc.status, endTime: auc.endTime },
              make: auc.listing.make,
              model: auc.listing.model,
              variant: auc.listing.variant || '',
              year: auc.listing.year,
              price: Number(auc.listing.price),
              mileage: auc.listing.mileage,
              fuelType: auc.listing.fuelType as any,
              transmission: mapTransmission(auc.listing.transmission),
              category: mapCategory(auc.listing.bodyType ?? auc.listing.category),
              bodyTypeRaw: auc.listing.bodyType ?? null,
              condition: (auc.listing.condition as any) || 'Used',
              colour: auc.listing.colour || '',
              bhp: auc.listing.bhp || 0,
              zeroToSixty: auc.listing.zeroToSixty || 0,
              topSpeed: auc.listing.topSpeed || 0,
              location: auc.listing.location || '',
              dealer: upcomingSeller?.dealerProfile?.companyName || upcomingSellerName || 'Private Seller',
              rating: upcomingSeller?.sellerProfile?.reliabilityScore || 0,
              images: auc.listing.images ?? [],
              isFeatured: auc.listing.isFeatured === true,
              badgeTier: auc.listing.badgeTier ?? null,
              isDepartedSale: auc.listing.isDepartedSale ?? false,
              isImported: auc.listing.isImported ?? false,
              isNew: false,
              description: auc.listing.description || '',
              features: Array.isArray(auc.listing.features) ? auc.listing.features : [],
              currentBid: Number(auc.startingBid),
              startingBid: Number(auc.startingBid),
              totalBids: 0,
              endsAt: new Date(auc.endTime),
              isLive: false,
              viewers: 0,
              reserve: Number(auc.reservePrice),
              reserveMet: false,
            } as any;

            return (
              <TouchableOpacity
                key={auc.id}
                style={styles.upcomingItem}
                activeOpacity={0.9}
                onPress={() => navigation.navigate('LiveAuctionDetailed', { listing: mappedListing })}
              >
                <View style={styles.upcomingImage}>
                  <ImageCarousel
                    images={auc.listing.images ?? []}
                    width={58}
                    height={58}
                    onPress={index => setPhotoViewer({ images: auc.listing.images ?? [], index })}
                    showIndicator={false}
                  />
                  <WishlistHeart
                    listing={mappedListing}
                    style={{ top: 2, right: 2, width: 20, height: 20, borderRadius: 6 }}
                  />
                </View>
                <View style={styles.upcomingInfo}>
                  <View style={styles.upcomingTitleRow}>
                    <Text style={styles.upcomingCarName} numberOfLines={1}>
                      {auc.listing.make} {auc.listing.model}
                    </Text>
                    {/* No lot number is supplied by this endpoint; never invent one. */}
                  </View>
                  <Text style={styles.upcomingSpecs} numberOfLines={1}>
                    {auc.listing.year} · {auc.listing.colour || 'Verified Spec'}
                  </Text>
                  <View style={styles.upcomingFooter}>
                    <Text style={styles.upcomingTime}>{timeText}</Text>
                    <Text style={styles.upcomingEst}>{estPriceRange}</Text>
                  </View>
                </View>
              </TouchableOpacity>
            );
          })
        ) : !isLoading ? (
          <View style={styles.emptyUpcoming}>
            <Ionicons name="calendar-clear-outline" size={28} color={Colors.textMuted} />
            <Text style={styles.emptyUpcomingText}>
              {q ? 'No upcoming auctions match your search' : 'No upcoming auctions scheduled right now'}
            </Text>
          </View>
        ) : null}

        {/* ─── Market Insight ───────────────────────────────────── */}
        {topActiveAuction && (
          <View style={styles.marketAiBanner}>
            <View style={styles.marketAiIconWrap}>
              <Ionicons name="bulb-outline" size={16} color={Colors.accentGlow} />
            </View>
            <View style={styles.marketAiBody}>
              <Text style={styles.marketAiTitle}>MARKET INSIGHT</Text>
              <Text style={styles.marketAiText}>
                {/* Reserve status is seller-only info — never surfaced here
                    (Ground Rules: reserve is enforced server-side, display-only). */}
                {topActiveAuction.totalBids > 0 ? (
                  <>
                    {topActiveAuction.make} {topActiveAuction.model} is currently leading at{' '}
                    {formatPrice(topActiveAuction.currentBid)}
.
                  </>
                ) : (
                  <>
                    {topActiveAuction.make} {topActiveAuction.model} has no dealer bids yet. First offers are accepted from{' '}
                    {formatPrice(getAuctionFirstOfferFloor(topActiveAuction.startingBid, topActiveAuction.reserve))}.
                  </>
                )}
              </Text>
            </View>
          </View>
        )}

        {/* Bottom spacing so last element clears the tab bar */}
        <View style={{ height: Math.max(120, tabBarClearance) }} />
        </>}
      />

      <ImageLightbox
        visible={photoViewer !== null}
        images={photoViewer?.images ?? []}
        initialIndex={photoViewer?.index ?? 0}
        onClose={() => setPhotoViewer(null)}
      />
      <AuctionFilterSheet
        visible={filterSheetOpen}
        onClose={() => setFilterSheetOpen(false)}
        value={filters}
        onApply={setFilters}
        availableMakes={availableMakes}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  gateSecondaryBtn: {
    marginTop: 12,
    marginHorizontal: 24,
    paddingVertical: 14,
    borderRadius: Radius.inline,
    borderWidth: 1,
    alignItems: 'center',
    backgroundColor: Colors.bgCard,
    borderColor: Colors.borderHi,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  gateSecondaryText: {
    fontFamily: FontFamily.semiBold,
    fontSize: FontSize.base,
    color: Colors.textPrimary,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 12,
  },
  filterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.bgCard,
    borderBottomWidth: 2,
    ...Elevation.card,
  },
  filterBtnActive: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
    borderBottomColor: Colors.accentDark,
    ...Elevation.neon,
  },
  filterBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.textSecondary,
  },
  filterBtnTextActive: {
    color: Colors.onAccent,
  },
  filterCountBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.onAccent,
  },
  filterCountText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.accent,
  },
  sortControl: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40, borderWidth: 1, borderColor: Colors.border, borderRadius: 10, paddingHorizontal: 10 },
  sortOptions: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: 20, paddingBottom: 12 },
  sortLabel: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size11_5,
    color: Colors.textMuted,
  },
  // Raised outline chip: "Clear" is an action, not a link.
  clearFiltersBtn: {
    minHeight: 34,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1.5,
    borderBottomWidth: 3,
    borderColor: Colors.accent,
    backgroundColor: Colors.bgCard,
  },
  clearFiltersText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.accent,
  },
  container: {
    flex: 1,
    backgroundColor: Colors.bgPrimary,
  },
  scrollContent: {
    paddingHorizontal: 24,
    paddingBottom: 8,
  },

  // ─── Header ────────────────────────────────────────────────────
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 22,
  },
  headerMeta: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.textFaint,
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  headerTitle: {
    fontFamily: FontFamily.extraBold,
    fontSize: FontSize.size26,
    color: Colors.white,
    letterSpacing: -0.5,
  },
  avatarBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: Colors.deepBlue_1c1c22,
    borderWidth: 1,
    borderColor: Colors.darkBlue_2a2a35,
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarInner: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },

  // ─── Search ────────────────────────────────────────────────────
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.inline,
    borderWidth: 1,
    paddingHorizontal: 16,
    gap: 10,
    marginBottom: 14,
    minHeight: 48,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.border,
    ...Elevation.card,
  },
  searchInput: {
    flex: 1,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size14,
    color: Colors.white,
  },

  // ─── Auction CTA Banner ─────────────────────────────────────────
  auctionCtaBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    marginBottom: 14,
    gap: 10,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.warning,
    borderRadius: Radius.card,
    ...Elevation.card,
  },
  auctionCtaLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  auctionCtaTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.warning,
  },
  auctionCtaSub: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    marginTop: 2,
  },

  // ─── Alert Banner ───────────────────────────────────────────────
  alertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: Radius.inline,
    paddingHorizontal: 16,
    paddingVertical: 13,
    marginBottom: 28,
    gap: 10,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.borderAccent,
    ...Elevation.card,
  },
  alertDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: Colors.accent,
  },
  alertText: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.accent,
    lineHeight: 16,
  },

  // ─── Section Titles ─────────────────────────────────────────────
  sectionTitle: {
    fontFamily: FontFamily.extraBold,
    fontSize: FontSize.size12,
    color: Colors.white,
    letterSpacing: 1.4,
    marginBottom: 16,
    marginTop: 4,
  },

  // ─── Empty states ───────────────────────────────────────────────
  emptyUpcoming: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 36,
    gap: 10,
    borderRadius: Radius.card,
    borderWidth: 1,
    marginBottom: 24,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.border,
    ...Elevation.card,
  },
  emptyUpcomingText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
    color: Colors.textMuted,
    textAlign: 'center',
    paddingHorizontal: 32,
  },

  // ─── Auction Card ───────────────────────────────────────────────
  auctionCard: {
    borderWidth: 1,
    borderRadius: Radius.card,
    overflow: 'hidden',
    marginBottom: 24,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.border,
    ...Elevation.card,
  },

  // Image block
  imageBlock: {
    width: '100%',
    height: 196,
    position: 'relative',
  },
  cardImage: {
    width: '100%',
    height: '100%',
  },
  imageGradient: {
    ...StyleSheet.absoluteFillObject,
    // Subtle top-to-bottom dark scrim so text reads over image
    backgroundColor: 'rgba(0,0,0,0.28)',
  },

  // Badges
  liveBadge: {
    position: 'absolute',
    top: 12,
    left: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.accent,
    borderRadius: 7,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  liveDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: Colors.onAccent,
  },
  liveBadgeText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.onAccent,
    letterSpacing: 0.5,
  },
  viewerBadge: {
    position: 'absolute',
    top: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.blackAlpha55,
    borderRadius: 7,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha08,
  },
  viewerCount: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.onAccentMuted,
  },

  // Car name overlay on image
  imageNameScrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '55%' },
  imageNameContainer: { paddingHorizontal: 16, paddingTop: 12, gap: 3 },
  imageCarMake: { fontFamily: FontFamily.semiBold, fontSize: 11, color: Colors.textMuted, flexShrink: 1 },
  imageCarModel: { fontFamily: FontFamily.bold, fontSize: 16, lineHeight: 23, color: Colors.textPrimary },

  // Stats row (below image)
  statsRow: {
    flexDirection: 'column',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: Colors.deepBlue_1e1e26,
  },
  statsLeft: { width: '100%' },
  statsRight: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 },
  statsLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size8,
    color: Colors.textFaint,
    letterSpacing: 0.6,
    marginBottom: 4,
  },
  statsPrice: {
    fontFamily: FontFamily.mono,
    fontSize: 20,
    color: Colors.textPrimary,
    marginBottom: 3,
    letterSpacing: -0.5,
  },
  statsSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statsAboveReserve: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size10,
    color: Colors.success,
  },
  statsBidderCount: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size10,
    color: Colors.textFaint,
    marginTop: 3,
  },

  // Flip-digit timer
  timerContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginBottom: 3,
  },
  digitGroup: {
    flexDirection: 'row',
    gap: 2,
  },
  digitBox: {
    width: 22,
    height: 26,
    backgroundColor: Colors.deepBlue_1a1a22,
    borderRadius: 5,
    borderWidth: 1,
    borderColor: Colors.darkBlue_2a2a36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  digitText: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.sm,
    color: Colors.white,
    letterSpacing: 0,
  },
  timerColon: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.size14,
    color: Colors.white,
    paddingBottom: 1,
  },

  // BID NOW button
  bidNowBtn: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.accent,
    marginHorizontal: 16,
    marginVertical: 14,
    height: 50,
    borderRadius: Radius.inline,
    gap: 6,
  },
  bidNowBtnOwn: {
    backgroundColor: Colors.bgTertiary,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
  },
  bidBtnIcon: {
    marginRight: 2,
  },
  bidNowBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.onAccent,
    letterSpacing: 0.6,
  },
  bidBtnArrow: {
    marginLeft: 2,
  },

  // ─── Upcoming Section ──────────────────────────────────────────
  upcomingHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
    marginTop: 6,
  },
  upcomingItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.bgSecondary,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    borderRadius: Radius.inline,
    padding: 14,
    marginBottom: 12,
  },
  upcomingImage: {
    width: 58,
    height: 58,
    borderRadius: 11,
    marginRight: 14,
    overflow: 'hidden',
    position: 'relative',
  },
  upcomingInfo: {
    flex: 1,
  },
  upcomingTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 3,
  },
  upcomingCarName: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.white,
  },
  upcomingLot: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.textFaint,
  },
  upcomingSpecs: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textFaint,
    marginBottom: 4,
  },
  upcomingFooter: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
  },
  upcomingTime: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.warning,
  },
  upcomingEst: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
  },
  // ─── Market AI Banner ─────────────────────────────────────────
  marketAiBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: Colors.deepPurple,
    borderWidth: 1,
    borderColor: Colors.darkPink_3b1e2b,
    borderRadius: Radius.inline,
    padding: 14,
    marginTop: 8,
    gap: 12,
  },
  marketAiIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: Colors.accentAlpha12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  marketAiBody: {
    flex: 1,
  },
  marketAiTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.accent,
    letterSpacing: 0.8,
    marginBottom: 5,
  },
  marketAiText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
    lineHeight: 17,
  },
});
