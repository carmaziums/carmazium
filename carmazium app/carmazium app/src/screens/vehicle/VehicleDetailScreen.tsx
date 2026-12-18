import { ImageLightbox } from '../../components/ImageLightbox';
import { ListingText as Text } from '../../components/ListingText';
import { shareVehicle } from '../../lib/shareVehicle';
import { clampPhotoIndex, getNextFullscreenPhotoIndex, fullscreenPhotoCounter, fullscreenPhotoAccessibilityLabel } from '../../lib/fullscreenGalleryNavigation';
import { SellerServiceBadges } from '../../components/SellerServiceBadges';
import React, { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { useScrollLocked } from '../../lib/scrollLock';
import {
  View,
  Platform,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  useWindowDimensions,
  StatusBar,
  Alert,
  Modal,
  TextInput,
  ActivityIndicator,
  Linking,
  LayoutAnimation,
  type GestureResponderEvent,
} from 'react-native';
// expo-image: caching/recycling for the swipeable photo gallery + thumbnail
// strip — users flick through many high-res car photos per listing here.
import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import { Ionicons } from '@/components/BrandIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  runOnJS,
  clamp,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { MainStackParamList } from '../../navigation/MainStackNavigator';
import { formatPrice, formatMileage, CarListing } from '../../data/listings';
import { LinearGradient } from 'expo-linear-gradient';
import { Colors, themeStatusBarStyle } from '../../constants/colors';
import { FontFamily, FontSize, TextPresets } from '../../constants/typography';
import { Elevation, Radius } from '../../constants/spacing';
import { useWatchlistStore } from '../../store/watchlistStore';
import { apiClient } from '../../lib/apiClient';
import { getListingById, getRawListingById, type ApiListing } from '../../lib/listingsApi';
import { BuyerVehicleFacts } from '../../components/BuyerVehicleFacts';
import {
  getHpiSummary, openHpiPdf, isReportReady, HPI_CHECK_DEFINITIONS,
  type HpiSummaryResponse,
} from '../../lib/hpiApi';
import { createChatRoom } from '../../lib/chatApi';
import { useChat } from '../../context/ChatContext';
import { BuyerDamageViewer } from '../../components/damage/BuyerDamageViewer';
import { GradeChip } from '../../components/GradeChip';
import { getServiceSettings } from '../../lib/servicesApi';
import { useAuthStore } from '../../store/authStore';
import { openSignIn } from '../../components/SignInRequired';
import { haptics } from '../../lib/haptics';
import { ErrorBanner } from '../../components/ui/ErrorBanner';
import { createDeliveryRequest, getDeliveryQuote, DeliveryQuote } from '../../lib/deliveryApi';
import { StripeCheckoutModal } from '../../components/StripeCheckoutModal';
import { BottomSheet } from '../../components/BottomSheet';
import { EnquireModal } from '../../components/listing/EnquireModal';
import { useLocation } from '../../context/LocationContext';

import { IconButton } from '../../components/IconButton';
import { Layout } from '../../constants/layout';

const FINANCE_MIN_APR = 9;
const FINANCE_MAX_APR = 49;
const FINANCE_DEFAULT_APR = 19;
type Props = NativeStackScreenProps<MainStackParamList, 'VehicleDetail'>;

const GALLERY_HEIGHT = 320;

function extractYouTubeId(url: string): string | null {
  const match = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/);
  return match ? match[1] : null;
}

function getVideoPlatformLabel(url: string): string {
  if (/instagram\.com/i.test(url)) return 'Instagram';
  if (/facebook\.com|fb\.watch/i.test(url)) return 'Facebook';
  if (/(?:^|\/\/)x\.com|twitter\.com/i.test(url)) return 'X';
  return 'Video';
}


// ─── Specification model ──────────────────────────────────────────────────────
// Data-driven so rows with no value disappear rather than printing "Not
// disclosed" a dozen times down the card. Grouped so the screen is scannable:
// a buyer looking for MOT expiry shouldn't have to read past torque.

type SpecRow = { label: string; value: string | null; tone?: 'good' | 'warn' };

/** ENUM_VALUE -> "Enum value". Backend enums are SCREAMING_SNAKE and were
 *  previously either shown raw or collapsed into lossy display buckets. */
const prettyEnum = (v?: string | null): string | null =>
  v ? v.charAt(0).toUpperCase() + v.slice(1).toLowerCase().replace(/_/g, ' ') : null;

const gbDate = (d?: string | null): string | null =>
  d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;

const SPEC_GROUPS: { title: string; rows: (l: CarListing) => SpecRow[] }[] = [
  {
    title: 'VEHICLE',
    rows: (l) => [
      // Web shows the registration free on its vehicle page; mobile only ever
      // revealed it after a £9.99 HPI purchase, because it was never a typed
      // field on CarListing at all.
      { label: 'Registration', value: l.vrm ?? null },
      { label: 'Body type', value: prettyEnum(l.bodyTypeRaw) ?? (l.category === 'Sports' ? 'Coupé' : l.category) },
      { label: 'Colour', value: l.colour || null },
      { label: 'Doors / Seats', value: l.doors != null || l.seats != null ? `${l.doors ?? '—'} / ${l.seats ?? '—'}` : null },
      // conditionRaw carries CAT_S / CAT_N, which the 2-bucket display
      // `condition` throws away — and a write-off category is exactly the sort
      // of thing a buyer must not have hidden from them.
      { label: 'Condition', value: prettyEnum(l.conditionRaw) ?? l.condition ?? null },
      { label: 'First registered', value: gbDate(l.monthOfFirstRegistration) },
      { label: 'Wheelplan', value: prettyEnum(l.wheelplan) },
    ],
  },
  {
    title: 'PERFORMANCE',
    rows: (l) => [
      {
        label: 'Engine',
        value: l.engineSize
          ? `${(l.engineSize / 1000).toFixed(1)}L${l.bhp ? ` · ${l.bhp} bhp` : ''}`
          : l.bhp ? `${l.bhp} bhp` : null,
      },
      { label: 'Torque', value: l.torqueNm != null ? `${l.torqueNm} Nm` : null },
      { label: '0-60 mph', value: l.zeroToSixty ? `${l.zeroToSixty}s` : null },
      { label: 'Top speed', value: l.topSpeed ? `${l.topSpeed} mph` : null },
      { label: 'Transmission', value: l.transmission || null },
    ],
  },
  {
    title: 'RUNNING COSTS',
    rows: (l) => [
      {
        label: 'Fuel economy',
        value: [
          l.combinedMpg != null ? `${l.combinedMpg} mpg combined` : null,
          l.extraUrbanMpg != null ? `${l.extraUrbanMpg} mpg extra-urban` : null,
        ].filter(Boolean).join(' · ') || null,
      },
      { label: 'CO₂ emissions', value: l.co2Emissions != null ? `${l.co2Emissions} g/km` : null },
      // ULEZ and Euro standard are real backend columns that the mapper was
      // silently dropping. In a UK marketplace ULEZ status is a buying
      // decision, not a detail — so it's toned rather than left as plain text.
      {
        label: 'ULEZ',
        value: l.ulezCompliant == null ? null : l.ulezCompliant ? 'Compliant' : 'Not compliant',
        tone: l.ulezCompliant == null ? undefined : l.ulezCompliant ? 'good' : 'warn',
      },
      { label: 'Euro standard', value: prettyEnum(l.euroStandard) },
      { label: 'Tax status', value: prettyEnum(l.taxStatus) },
      { label: 'Tax due', value: gbDate(l.taxDueDate) },
    ],
  },
  {
    title: 'HISTORY',
    rows: (l) => [
      { label: 'Owners', value: l.owners != null ? String(l.owners) : 'Not disclosed' },
      { label: 'Service history', value: prettyEnum(l.serviceHistory) },
      { label: 'MOT status', value: prettyEnum(l.motStatus) },
      { label: 'MOT until', value: gbDate(l.motExpiry) ?? 'Not disclosed' },
      { label: 'Type approval', value: prettyEnum(l.typeApproval) },
    ],
  },
];

export const VehicleDetailScreen: React.FC<Props> = ({ route, navigation }) => {
  // Paused while a finger is on the 3D damage viewer (lib/scrollLock.ts).
  const scrollLocked = useScrollLocked();
  const { listing } = route.params;
  const insets = useSafeAreaInsets();
  const { width: viewportWidth } = useWindowDimensions();
  const responsiveStyles = React.useMemo(() => StyleSheet.create({
    viewport: { width: viewportWidth },
    fullscreenImage: { width: viewportWidth, height: viewportWidth },
    historyBox: { width: (viewportWidth - 60) / 3 },
  }), [viewportWidth]);
  const [activeImage, setActiveImage] = useState(0);
  const { isSaved, save, unsave } = useWatchlistStore();
  const { refreshRooms } = useChat();

  // Search cards carry a reduced projection. Fetch the full public listing
  // once so saved DVSA/MOT fields are available even when browsing from Home.
  const [fullVehicleFacts, setFullVehicleFacts] = useState<ApiListing | null>(null);
  const [vehicleFactsState, setVehicleFactsState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const [vehicleFactsAttempt, setVehicleFactsAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setFullVehicleFacts(null);
    setVehicleFactsState('loading');
    // getRawListingById returns null on network/HTTP failure. It does not
    // throw, so a catch-only handler used to disguise missing MOT/DVLA facts
    // as if the seller had never supplied them.
    getRawListingById(listing.id).then(record => {
      if (cancelled) return;
      setFullVehicleFacts(record);
      setVehicleFactsState(record ? 'loaded' : 'failed');
    }).catch(() => {
      if (!cancelled) setVehicleFactsState('failed');
    });
    return () => { cancelled = true; };
  }, [listing.id, vehicleFactsAttempt]);

  const isCaravan = listing.bodyTypeRaw === 'CARAVAN' || (fullVehicleFacts as any)?.bodyType === 'CARAVAN';

  const images = listing.images ?? [];

  // ── Gallery gesture values ──────────────────────────────────────────────────
  const translateX = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const galleryViewportWidth = useSharedValue(viewportWidth);
  const galleryImageIndex = useSharedValue(0);
  const totalImages = images.length;

  const selectGalleryImage = useCallback((index: number, animated: boolean) => {
    'worklet';
    galleryImageIndex.value = index;
    const target = -index * galleryViewportWidth.value;
    translateX.value = animated ? withSpring(target, { damping: 20, stiffness: 200 }) : target;
    savedTranslateX.value = target;
    runOnJS(setActiveImage)(index);
  }, [galleryImageIndex, galleryViewportWidth, translateX, savedTranslateX]);

  // ── Full-screen viewer state + gesture values ───────────────────────────────
  const [fullscreenVisible, setFullscreenVisible] = useState(false);
  const [stickyCTAHeight, setStickyCTAHeight] = useState(96);
  const [fullscreenIndex, setFullscreenIndex] = useState(0);
  const pinchScale = useSharedValue(1);
  const pinchFocalX = useSharedValue(0);
  const pinchFocalY = useSharedValue(0);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const savedPanX = useSharedValue(0);
  const savedPanY = useSharedValue(0);

  // Width, selection and offsets are reconciled together on the UI thread.
  // A swipe's React state update may still be queued when the window resizes.
  useLayoutEffect(() => {
    scheduleOnUI((width: number) => {
      'worklet';
      galleryViewportWidth.value = width;
      const target = -galleryImageIndex.value * width;
      translateX.value = target;
      savedTranslateX.value = target;
    }, viewportWidth);
  }, [viewportWidth, galleryViewportWidth, galleryImageIndex, translateX, savedTranslateX]);

  // Keep inline gallery and its photo number in sync with the fullscreen viewer.
  // Closing fullscreen now returns to the photo that was actually selected.
  useEffect(() => {
    if (!fullscreenVisible) return;
    scheduleOnUI(selectGalleryImage, fullscreenIndex, false);
  }, [fullscreenVisible, fullscreenIndex, selectGalleryImage]);

  const saved = isSaved(listing.id);

  // Dynamic States for Make an Offer
  const [offerModalVisible, setOfferModalVisible] = useState(false);
  // Prefilled at 90% of asking, matching web (`VehicleDetailsPageClient.tsx:118`).
  // Was a flat `price - 2500`, which on a cheap car could open the modal already
  // below the 70% floor (BUY-022).
  const [offerAmount, setOfferAmount] = useState(Math.round(listing.price * 0.9));
  // Web and backend both support an optional buyer note on create/amend.
  // Keep it on mobile too so the same offer means the same thing everywhere.
  const [offerMessage, setOfferMessage] = useState('');
  const [offerSubmitted, setOfferSubmitted] = useState(false);
  const [isSubmittingOffer, setIsSubmittingOffer] = useState(false);

  // Enquire modal — structured form the buyer fills before landing in chat.
  const [enquireVisible, setEnquireVisible] = useState(false);

  // Dynamic States for Live Chat simulation
  const [chatVisible, setChatVisible] = useState(false);
  const [chatMessages, setChatMessages] = useState([
    { id: '1', text: `Hi there! How can we help you with the ${listing.make} ${listing.model} today?`, isUser: false },
  ]);
  const [isTyping, setIsTyping] = useState(false);

  // Vehicle Features dropdown — collapsed by default (Prompt M1)
  const [featuresExpanded, setFeaturesExpanded] = useState(false);
  const [extraSpecsExpanded, setExtraSpecsExpanded] = useState(false);
  const toggleFeatures = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setFeaturesExpanded(prev => !prev);
  };

  // HPI
  const [hpiData, setHpiData] = useState<HpiSummaryResponse | null>(null);
  // Opening the report PDF is a download + share-sheet round trip, so it needs
  // its own spinner rather than reusing the checkout one.
  const [hpiPdfLoading, setHpiPdfLoading] = useState(false);
  const [hpiLoading, setHpiLoading] = useState(false);
  const [hpiModalVisible, setHpiModalVisible] = useState(false);
  const [hpiError, setHpiError] = useState<string | null>(null);
  // In-app Stripe hosted checkout URL for HPI (£9.99). We use the WebView
  // path here rather than the native Payment Sheet because the backend HPI
  // report generation is triggered specifically by the /payments/hpi-checkout
  // webhook — a plain /payments/intent payment would charge the buyer but
  // never actually run HpiService.fetchAndSaveReport.
  const [hpiCheckoutUrl, setHpiCheckoutUrl] = useState<string | null>(null);

  // Damage records
  const [damageRecords, setDamageRecords] = useState<any[]>([]);
  const [damageLoading, setDamageLoading] = useState(true);
  const [damageError, setDamageError] = useState(false);

  // Seller contact phone — server-side rule also exposes ACTIVE PREMIUM retail
  // contact publicly, using this listing id as the entitlement context.
  const [sellerPhone, setSellerPhone] = useState<string | null>(null);
  const [sellerPhoneAvailable, setSellerPhoneAvailable] = useState(false);

  // Finance calculator
  const [financeEnabled, setFinanceEnabled] = useState(false);
  useEffect(() => {
    let active = true;
    setFinanceEnabled(false);
    apiClient<{data:{enabled:boolean}}>(`/finance/referrals/listing/${encodeURIComponent(listing.id)}`).then(r => { if (active) setFinanceEnabled(r.data.enabled); }).catch(() => { if (active) setFinanceEnabled(false); });
    return () => { active = false; };
  }, [listing.id]);
  const [financeExpanded, setFinanceExpanded] = useState(false);
  const [depositPct, setDepositPct] = useState(10); // % of price as deposit
  const [termMonths, setTermMonths] = useState(48);
  // Same 9–49% adjustable range and 19% default as web's FinanceCalculator.
  const [aprPct, setAprPct] = useState(FINANCE_DEFAULT_APR);

  // Delivery
  const [offerStatus, setOfferStatus] = useState<string | null>(null);
  const [deliveryModalVisible, setDeliveryModalVisible] = useState(false);
  const [deliveryStreet, setDeliveryStreet] = useState('');
  const [deliveryCity, setDeliveryCity] = useState('');
  const [deliveryPostcode, setDeliveryPostcode] = useState('');
  const [deliveryNotes, setDeliveryNotes] = useState('');
  const [deliverySubmitting, setDeliverySubmitting] = useState(false);
  const [deliverySubmitted, setDeliverySubmitted] = useState(false);
  const [deliveryError, setDeliveryError] = useState<string | null>(null);

  // Postcode entry inline in the delivery card — buyers who haven't set one
  // yet can type it here without leaving the listing.
  const {
    postcode: userPostcode,
    setPostcode: savePostcode,
  } = useLocation();
  const [postcodeDraft, setPostcodeDraft] = useState('');
  const [postcodeSaving, setPostcodeSaving] = useState(false);

  // Real server-computed estimate (road distance x the listing's own
  // deliveryPricePerMile) — replaces a client-side haversine distance + a
  // hardcoded tiered fee formula + a fabricated x1.2 "VAT" markup that
  // didn't match what the backend actually charges (the backend has no VAT
  // concept for delivery at all). mobile-production-readiness-plan.md F24.
  const [deliveryQuote, setDeliveryQuote] = useState<DeliveryQuote | null>(null);
  const [deliveryQuoteLoading, setDeliveryQuoteLoading] = useState(false);

  useEffect(() => {
    if (!listing.id || !listing.deliveryAvailable || !userPostcode) {
      setDeliveryQuote(null);
      return;
    }
    let cancelled = false;
    setDeliveryQuoteLoading(true);
    getDeliveryQuote(listing.id, userPostcode)
      .then(q => { if (!cancelled) setDeliveryQuote(q); })
      .catch(() => { if (!cancelled) setDeliveryQuote(null); })
      .finally(() => { if (!cancelled) setDeliveryQuoteLoading(false); });
    return () => { cancelled = true; };
  }, [listing.id, listing.deliveryAvailable, userPostcode]);

  const deliveryDistanceMiles: number | null =
    deliveryQuote ? Math.round(deliveryQuote.distanceMiles) : null;

  const deliveryFee: number | null =
    deliveryQuote ? deliveryQuote.estimatedCostGbp : null;

  const outsideRadius = deliveryQuote ? !deliveryQuote.withinRadius : false;

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .map((w) => w.charAt(0))
      .join('')
      .toUpperCase()
      .slice(0, 2);
  };

  const handleToggleSaved = () => {
    if (isSaved(listing.id)) {
      unsave(listing.id);
    } else {
      save(listing);
    }
  };

  const handleThumbnailPress = (index: number) => {
    scheduleOnUI(selectGalleryImage, index, true);
  };

  // Floor is the backend's rule, not a local one: `POST /offers` rejects
  // anything below `Math.floor(askingPrice * 0.7)`
  // (`backend/src/offers/offers.service.ts:55-64`), and web mirrors that exactly
  // (`VehicleDetailsPageClient.tsx:115-116`).
  //
  // This used to be an absolute `price - 15000` window, which diverged from the
  // contract in both directions (BUY-022): on a £10k car the floor went
  // *negative*, so the app happily submitted offers the server then rejected
  // with a generic alert; on a £100k car the floor was £85k, silently blocking
  // offers down to £70k that the backend would have accepted.
  //
  // Ceiling is a local UX rule — the ± steppers otherwise had no upper bound.
  const OFFER_MIN = Math.floor(listing.price * 0.7);
  const OFFER_MAX = listing.price;
  const clampOffer = (v: number) => Math.min(OFFER_MAX, Math.max(OFFER_MIN, v));

  const [offerAmountDraft, setOfferAmountDraft] = useState(String(offerAmount));
  useEffect(() => { setOfferAmountDraft(String(offerAmount)); }, [offerModalVisible]);

  const adjustOffer = (amount: number) => {
    // Must update BOTH the numeric state and the visible-text state — the
    // TextInput binds to offerAmountDraft (a raw-digit string), so updating
    // only offerAmount would change the internal number without ever
    // repainting the input the user sees.
    setOfferAmount((prev) => {
      const next = clampOffer(prev + amount);
      setOfferAmountDraft(String(next));
      return next;
    });
  };

  const handleOfferAmountChange = (text: string) => {
    const digits = text.replace(/[^0-9]/g, '');
    setOfferAmountDraft(digits);
    if (digits) setOfferAmount(clampOffer(parseInt(digits, 10)));
  };

  const handleOfferAmountBlur = () => {
    // Snap the visible text back to the clamped numeric value once the user
    // finishes typing (e.g. a value that got clamped, or an empty field).
    setOfferAmountDraft(String(offerAmount));
  };

  const handleSubmitOffer = async () => {
    if (!listing.id) return;
    setIsSubmittingOffer(true);
    try {
      const isEditing = myOffer?.status === 'PENDING' && !!myOffer.id;
      const response = isEditing
        ? await apiClient<{ data: any }>(`/offers/${myOffer.id}/amend`, {
            method: 'PATCH',
            body: JSON.stringify({
              amount: offerAmount,
              message: offerMessage.trim() || undefined,
            }),
          })
        : await apiClient<{ data: any }>('/offers', {
            method: 'POST',
            body: JSON.stringify({
              listingId: listing.id,
              amount: offerAmount,
              message: offerMessage.trim() || undefined,
            }),
          });
      if (response?.data) {
        setMyOffer({
          id: response.data.id,
          amount: Number(response.data.amount),
          status: response.data.status,
          message: response.data.message ?? null,
        });
        setOfferStatus(response.data.status);
      }
      setOfferSubmitted(true);
    } catch (err: any) {
      Alert.alert('Offer Failed', err.message || 'Could not submit offer. Please try again.');
    } finally {
      setIsSubmittingOffer(false);
    }
  };

  const closeOfferFlow = () => {
    setOfferModalVisible(false);
    // Reset state after closing
    setTimeout(() => {
      setOfferSubmitted(false);
    }, 300);
  };

  // "Also in Live Auction" banner used to just alert() with no real navigation
  // (mobile-ui-ux-audit.md §C13). LiveAuctionDetailed needs a full CarListing,
  // and listing.linkedListing only carries {id, type, auction}, so fetch the
  // real linked listing before navigating rather than faking the missing fields.
  const [openingLinkedAuction, setOpeningLinkedAuction] = useState(false);
  const handleOpenLinkedAuction = async () => {
    if (!listing.linkedListing?.id || openingLinkedAuction) return;
    setOpeningLinkedAuction(true);
    try {
      const linked = await getListingById(listing.linkedListing.id);
      if (linked) navigation.navigate('LiveAuctionDetailed', { listing: linked });
    } finally {
      setOpeningLinkedAuction(false);
    }
  };

  const handleOpenChat = async () => {
    if (!requireAccount()) return;
    try {
      if (listing.seller?.id) {
        const room = await createChatRoom(listing.seller.id, listing.id);
        // Refresh ChatContext so the new room is in the list before ChatScreen mounts
        await refreshRooms();
        navigation.navigate('ChatScreen', { threadId: room.id });
      } else {
        setChatVisible(true);
      }
    } catch {
      setChatVisible(true);
    }
  };

  const handleQuickReply = (text: string) => {
    // Add user message
    const userMsg = { id: String(Date.now()), text, isUser: true };
    setChatMessages((prev) => [...prev, userMsg]);
    setIsTyping(true);

    // Simulate smart dealer reply
    setTimeout(() => {
      setIsTyping(false);
      let replyText = "Thank you for your message. A representative will get back to you shortly!";
      if (text.includes("available")) {
        replyText = `Yes, this ${listing.make} is currently available in our showroom! Would you like to schedule a private viewing?`;
      } else if (text.includes("test drive")) {
        replyText = `We have test drive appointments open tomorrow. Let us know a time that works best for you.`;
      } else if (text.includes("lowest price")) {
        replyText = `We are open to negotiation. Try using the "Make an Offer" button to submit your best proposal!`;
      }
      setChatMessages((prev) => [...prev, { id: String(Date.now() + 1), text: replyText, isUser: false }]);
    }, 1200);
  };

  const resetChat = () => {
    setChatMessages([
      { id: '1', text: `Hi there! How can we help you with the ${listing.make} ${listing.model} today?`, isUser: false },
    ]);
  };

  // Extracted so the buyer damage viewer's retry button can re-run the exact
  // same fetch (mobile-production-readiness-plan.md F41) — a failed fetch
  // used to be swallowed silently and render identically to "no damage
  // recorded," indistinguishable from the 3D model failing to load.
  const fetchDamageRecords = useCallback(() => {
    if (!listing.id) return;
    setDamageLoading(true);
    setDamageError(false);
    apiClient<{ success: boolean; data: any[] }>(`/damage/${listing.id}`)
      .then(res => { if (res.success) setDamageRecords(res.data || []); })
      .catch(() => setDamageError(true))
      .finally(() => setDamageLoading(false));
  }, [listing.id]);

  useEffect(() => {
    fetchDamageRecords();
  }, [fetchDamageRecords]);

  // Fetch the seller's gated contact phone (web parity: BlurredPhone / SellerContactPhone)
  useEffect(() => {
    if (!listing.seller?.id) return;
    apiClient<{ success: boolean; data: { phone: string | null; phoneAvailable: boolean } }>(
      `/sellers/${listing.seller.id}/phone?listingId=${encodeURIComponent(listing.id)}`
    )
      .then(res => {
        if (res.success && res.data) {
          setSellerPhone(res.data.phone);
          setSellerPhoneAvailable(res.data.phoneAvailable);
        }
      })
      .catch(() => {});
  }, [listing.seller?.id, listing.id]);

  // Fetch the current user's offer status for this listing (to gate "Request Delivery")
  const currentUser = useAuthStore((s) => s.user);
  const [inspectionAvailable,setInspectionAvailable] = useState(false);
  useEffect(()=>{let active=true; getServiceSettings().then(settings=>{if(active)setInspectionAvailable(settings.availability?.INSPECTION !== false)}).catch(()=>{});return()=>{active=false}},[]);
  // Guests can view every public listing; acting on one (offer, enquiry,
  // chat, delivery, history check) needs an account, as on the website.
  const requireAccount = (): boolean => {
    if (currentUser) return true;
    openSignIn(navigation, 'Login', { name: 'VehicleDetail', params: route.params });
    return false;
  };
  // Full offer object — kept alongside offerStatus so we can render the
  // OfferStatusChip on this screen with the amount, matching web
  // VehicleDetailPageClient.tsx L31-90 wording.
  const [myOffer, setMyOffer] = useState<{ id: string; amount: number; status: string; message?: string | null } | null>(null);
  useEffect(() => {
    if (!listing.id || !currentUser) return;
    let cancelled = false;
    apiClient<{ data: { id: string; status: string; amount: number; message?: string | null } | null }>(`/offers/my/${listing.id}`)
      .then(res => {
        if (cancelled) return;
        if (res?.data?.status) {
          setOfferStatus(res.data.status);
          setMyOffer({
            id: res.data.id,
            amount: Number(res.data.amount),
            status: res.data.status,
            message: res.data.message ?? null,
          });
        } else {
          setMyOffer(null);
          setOfferStatus(null);
        }
        // Saved Cars uses the same native offer form. Opening it never submits an offer.
        if (route.params.makeOffer) {
          navigation.setParams({ makeOffer: false });
          if (listing.status !== 'ACTIVE' || listing.listingType === 'AUCTION' || listing.seller?.id === currentUser.id) return;
          if (res.data?.status === 'COUNTERED' || res.data?.status === 'ACCEPTED') { navigation.navigate('BuyerOffers'); return; }
          if (res.data?.status === 'PENDING') {
            const amount = Number(res.data.amount);
            setOfferAmount(amount); setOfferAmountDraft(String(amount));
            setOfferMessage(res.data.message ?? '');
          }
          setOfferModalVisible(true);
        }
      })
      .catch(() => {
        if (!cancelled && route.params.makeOffer) Alert.alert('Unable to load your offer', 'Please try again from the vehicle page.');
      });
    return () => { cancelled = true; };
  }, [listing.id, currentUser, route.params.makeOffer]);

  const handleDeliveryRequest = async () => {
    if (!requireAccount()) return;
    if (!deliveryStreet.trim() || !deliveryCity.trim() || !deliveryPostcode.trim()) {
      setDeliveryError('Street, city and postcode are required.');
      return;
    }
    setDeliverySubmitting(true);
    setDeliveryError(null);
    try {
      await createDeliveryRequest({
        listingId: listing.id,
        deliveryAddress: {
          street: deliveryStreet.trim(),
          city: deliveryCity.trim(),
          postcode: deliveryPostcode.trim().toUpperCase(),
        },
        deliveryNotes: deliveryNotes.trim() || undefined,
      });
      haptics.success();
      setDeliverySubmitted(true);
      // Close the modal so the user actually sees the "Delivery request sent"
      // success row (rendered further down the page) — previously the modal
      // stayed open with the same form fields and no visible acknowledgement.
      setDeliveryModalVisible(false);
      Alert.alert('Delivery request sent', 'The seller will confirm and arrange logistics — you can track the status on this page.');
    } catch (err: any) {
      setDeliveryError(err?.message ?? 'Could not request delivery. Please try again.');
    } finally {
      setDeliverySubmitting(false);
    }
  };

  /**
   * Load whatever report already exists for this listing.
   *
   * This has to happen on mount rather than only after a purchase: a listing
   * now publishes while its report is still being prepared, so a buyer can
   * arrive at a vehicle whose report is pending, or one the seller already
   * paid for. Without this the CTA below would push them to a £9.99 checkout
   * for a report that already exists.
   */
  useEffect(() => {
    let cancelled = false;
    if (!listing?.id) return;
    (async () => {
      try {
        const summary = await getHpiSummary(listing.id);
        if (!cancelled) setHpiData(summary);
      } catch {
        // No report, or not signed in — the CTA falls back to the purchase
        // path, which is the correct outcome either way.
      }
    })();
    return () => { cancelled = true; };
  }, [listing?.id]);

  const handleOpenHpiPdf = async () => {
    if (!listing?.id) return;
    setHpiPdfLoading(true);
    setHpiError(null);
    try {
      await openHpiPdf(listing.id, hpiData?.vrm);
    } catch (err: any) {
      setHpiError(err?.message ?? 'Could not open the report PDF.');
    } finally {
      setHpiPdfLoading(false);
    }
  };

  const handleHpiCheck = async () => {
    if (!requireAccount()) return;
    if (!listing.id) return;
    // A report already exists — whether it's finished or still being prepared,
    // open the sheet rather than charging for another one.
    if (hpiData) { setHpiModalVisible(true); return; }
    setHpiLoading(true);
    setHpiError(null);
    try {
      // Kick off the hosted Stripe checkout for the HPI report (£9.99).
      // The backend records HPI intent metadata and, on webhook success,
      // triggers HpiService.fetchAndSaveReport for this listing.
      const vrm = (listing as any).vrm ?? undefined;
      const res = await apiClient<{ success: boolean; data: { url: string } }>(
        '/payments/hpi-checkout',
        {
          method: 'POST',
          body: JSON.stringify({ listingId: listing.id, ...(vrm ? { vrm } : {}) }),
        },
      );
      const url = res?.data?.url;
      if (!url) throw new Error('No checkout URL returned');
      setHpiCheckoutUrl(url);
    } catch (err: any) {
      setHpiError(err.message ?? 'Vehicle history check failed');
    } finally {
      setHpiLoading(false);
    }
  };

  // Called when the WebView reaches /checkout/success. The webhook lands
  // slightly after the redirect, so we retry the summary fetch a few times.
  const handleHpiCheckoutSuccess = async () => {
    setHpiCheckoutUrl(null);
    setHpiLoading(true);
    haptics.success();
    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const res = await apiClient<{ success: boolean; data: any }>(
            `/hpi/listing/${listing.id}/summary`,
          );
          if (res.success && res.data) {
            setHpiData(res.data);
            setHpiModalVisible(true);
            return;
          }
        } catch { /* not ready yet — retry */ }
        await new Promise(r => setTimeout(r, 1500));
      }
      setHpiError('Report is still generating — check back in a minute.');
    } finally {
      setHpiLoading(false);
    }
  };

  const calcMonthlyPayment = (): number => {
    const deposit = listing.price * (depositPct / 100);
    const principal = listing.price - deposit;
    // Was 9.9% — web's FinanceCalculator.tsx uses a 9–49% adjustable range
    // with a 19% representative default; mobile's fixed rate undershot the
    // real quoted figure by ~15-20% for the same inputs.
    const monthlyRate = aprPct / 1200;
    if (monthlyRate === 0) return principal / termMonths;
    return principal * (monthlyRate * Math.pow(1 + monthlyRate, termMonths)) / (Math.pow(1 + monthlyRate, termMonths) - 1);
  };

  // ── Gallery pan gesture ─────────────────────────────────────────────────────
  const galleryPanGesture = Gesture.Pan()
    .onUpdate((e) => {
      translateX.value = savedTranslateX.value + e.translationX;
    })
    .onEnd((e) => {
      const threshold = galleryViewportWidth.value * 0.3;
      const currentIndex = galleryImageIndex.value;
      let newIndex = currentIndex;
      if (e.translationX < -threshold && currentIndex < totalImages - 1) {
        newIndex = currentIndex + 1;
      } else if (e.translationX > threshold && currentIndex > 0) {
        newIndex = currentIndex - 1;
      }
      selectGalleryImage(newIndex, true);
    });

  const galleryAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  // ── Full-screen pinch + pan gesture ────────────────────────────────────────
  const pinchGesture = Gesture.Pinch()
    .onUpdate((e) => {
      pinchScale.value = clamp(e.scale, 0.5, 4);
    })
    .onEnd(() => {
      if (pinchScale.value < 1) {
        pinchScale.value = withSpring(1, { damping: 20, stiffness: 200 });
        panX.value = withSpring(0, { damping: 20, stiffness: 200 });
        panY.value = withSpring(0, { damping: 20, stiffness: 200 });
        savedPanX.value = 0;
        savedPanY.value = 0;
      }
    });

  // On some Android fullscreen modals GestureDetector receives a pan update
  // but never sends its onEnd callback. The native touch stream below provides
  // a second route to the SAME bounded photo-index logic. Deduplicate both
  // routes so a correctly recognised gesture never skips two photos.
  const fullscreenTouchStart = useRef<{ x: number; y: number } | null>(null);
  const lastFullscreenSwipeAt = useRef(0);
  const advanceFullscreenFromSwipe = useCallback((translationX: number, velocityX: number) => {
    const threshold = Math.max(55, viewportWidth * 0.18);
    const validSwipe = Math.abs(translationX) >= threshold ||
      (Math.abs(translationX) > 24 && Math.abs(velocityX) >= 650);
    if (!validSwipe) return;
    const now = Date.now();
    if (now - lastFullscreenSwipeAt.current < 260) return;
    lastFullscreenSwipeAt.current = now;
    setFullscreenIndex(currentIndex => getNextFullscreenPhotoIndex({
      currentIndex, photoCount: totalImages, translationX, velocityX,
      zoomScale: 1, viewportWidth,
    }));
  }, [totalImages, viewportWidth]);

  const beginFullscreenTouch = useCallback((event: GestureResponderEvent) => {
    const { touches, pageX, pageY } = event.nativeEvent;
    fullscreenTouchStart.current = touches?.length === 1
      ? { x: pageX, y: pageY } : null;
  }, []);

  const finishFullscreenTouch = useCallback((event: GestureResponderEvent) => {
    const start = fullscreenTouchStart.current;
    fullscreenTouchStart.current = null;
    if (!start || !fullscreenVisible || pinchScale.value > 1.05) return;
    const point = event.nativeEvent.changedTouches?.[0] ?? event.nativeEvent;
    const translationX = point.pageX - start.x;
    const translationY = point.pageY - start.y;
    // Ignore vertical drags and short taps; these must not change photographs.
    if (Math.abs(translationX) < Math.max(55, viewportWidth * 0.18) ||
        Math.abs(translationX) < Math.abs(translationY) * 1.4) return;
    advanceFullscreenFromSwipe(translationX, 0);
  }, [advanceFullscreenFromSwipe, fullscreenVisible, pinchScale, viewportWidth]);

  const moveFullscreenBy = useCallback((delta: number) => {
    setFullscreenIndex(current => clampPhotoIndex(current + delta, totalImages));
    // Each photo starts unzoomed, with a centred image.
    pinchScale.value = 1;
    panX.value = 0;
    panY.value = 0;
    savedPanX.value = 0;
    savedPanY.value = 0;
  }, [totalImages, pinchScale, panX, panY, savedPanX, savedPanY]);

  const fullscreenPanGesture = Gesture.Pan()
    .minDistance(12)
    .maxPointers(1)
    .onUpdate((e) => {
      if (pinchScale.value > 1.05) {
        // Single-finger panning is reserved for zoomed photographs.
        panX.value = savedPanX.value + e.translationX;
        panY.value = savedPanY.value + e.translationY;
      } else {
        // At normal zoom, horizontal movement is a photo-swipe preview.
        panX.value = e.translationX * 0.65;
        panY.value = 0;
      }
    })
    .onEnd((e) => {
      if (pinchScale.value > 1.05) {
        savedPanX.value = panX.value;
        savedPanY.value = panY.value;
      } else {
        runOnJS(advanceFullscreenFromSwipe)(e.translationX, e.velocityX);
        panX.value = withSpring(0, { damping: 20, stiffness: 200 });
        panY.value = withSpring(0, { damping: 20, stiffness: 200 });
        savedPanX.value = 0;
        savedPanY.value = 0;
      }
    })
    .onFinalize(() => {
      if (pinchScale.value <= 1.05) {
        panX.value = withSpring(0, { damping: 20, stiffness: 200 });
        panY.value = 0;
      }
    });

  const combinedFullscreenGesture = Gesture.Simultaneous(pinchGesture, fullscreenPanGesture);

  const fullscreenAnimatedStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: pinchScale.value },
      { translateX: panX.value },
      { translateY: panY.value },
    ],
  }));

  const openFullscreen = (index: number) => {
    setFullscreenIndex(index);
    pinchScale.value = 1;
    panX.value = 0;
    panY.value = 0;
    savedPanX.value = 0;
    savedPanY.value = 0;
    setFullscreenVisible(true);
  };

  // Render horizontal thumbnail selector bar under main gallery image
  const renderThumbnails = () => {
    const maxThumbnails = 5;
    const totalImages = images.length;
    const itemsToShow = images.slice(0, maxThumbnails);
    const extraCount = totalImages - maxThumbnails;

    return (
      <View style={styles.thumbnailRow}>
        {itemsToShow.map((img, idx) => {
          const isActive = activeImage === idx;
          const isLast = idx === maxThumbnails - 1;
          return (
            <TouchableOpacity
              key={idx}
              activeOpacity={0.8}
              style={[
                styles.thumbnailWrapper,
                isActive && styles.thumbnailActive,
              ]}
              onPress={() => handleThumbnailPress(idx)}
            >
              <Image source={{ uri: img }} style={styles.thumbnailImage} contentFit="cover" transition={150} cachePolicy="memory-disk" />
              {isLast && extraCount > 0 && (
                <View style={styles.thumbnailOverlay}>
                  <Text style={styles.thumbnailOverlayText}>+{extraCount + 1}</Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />

      {/* Main Scrollable Content */}
      <ScrollView
        scrollEnabled={!scrollLocked}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom + 120, stickyCTAHeight + 24) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        {/* Gallery Section — spring-snap gesture gallery */}
        <View style={[styles.galleryContainer, responsiveStyles.viewport]}>
          <GestureDetector gesture={galleryPanGesture}>
            <Animated.View style={[styles.galleryStrip, galleryAnimatedStyle]}>
              {images.map((img, idx) => (
                <TouchableOpacity
                  key={idx}
                  activeOpacity={0.95}
                  onPress={() => openFullscreen(idx)}
                  style={[styles.galleryImageWrap, responsiveStyles.viewport]}
                >
                  <Image
                    source={{ uri: img }}
                    style={[styles.galleryImage, responsiveStyles.viewport]}
                    contentFit="cover"
                    transition={200}
                    cachePolicy="memory-disk"
                    placeholderContentFit="cover"
                  />
                </TouchableOpacity>
              ))}
            </Animated.View>
          </GestureDetector>

          {/* Page dot indicator */}
          {totalImages > 1 && (
            <View style={styles.pageDots}>
              {images.map((_, idx) => (
                <View
                  key={idx}
                  style={[styles.pageDot, activeImage === idx && styles.pageDotActive]}
                />
              ))}
            </View>
          )}

          {/* Photo counter */}
          <View style={styles.photoCounter} accessible accessibilityRole="text" accessibilityLabel={fullscreenPhotoAccessibilityLabel(activeImage, totalImages)}>
            <Text style={styles.photoCounterText}>{fullscreenPhotoCounter(activeImage, totalImages)}</Text>
          </View>

          {/* Floating Header Actions */}
          <View style={[styles.floatingHeader, { top: insets.top + 8 }]}>
            <IconButton style={styles.iconCircleBtn} icon={<Ionicons name="chevron-back" size={20} color={Colors.onAccent} />} onPress={() => navigation.goBack()} accessibilityLabel="Go back" />

            <View style={styles.headerRightActions}>
              <IconButton style={styles.iconCircleBtn} icon={<Ionicons name="git-compare-outline" size={18} color={Colors.onAccent} />} onPress={() => navigation.navigate('Compare', { initialListing: listing })} accessibilityLabel="Compare this car" />
              <IconButton style={styles.iconCircleBtn} icon={<Ionicons name="share-social-outline" size={18} color={Colors.onAccent} />} onPress={() => void shareVehicle({ id: listing.id, title: [listing.year, listing.make, listing.model].filter(Boolean).join(' '), type: 'CLASSIFIED' })} accessibilityLabel="Share this listing" />
              <IconButton style={styles.iconCircleBtn} icon={<Ionicons name={saved ? 'heart' : 'heart-outline'} size={18} color={saved ? Colors.accent : Colors.onAccent} />} onPress={handleToggleSaved} accessibilityLabel={saved ? 'Remove from watchlist' : 'Save to watchlist'} />
            </View>
          </View>

          {/* Inline thumbnails block overlaid on the bottom of gallery view */}
          {renderThumbnails()}
        </View>

        {/* Content Details Block */}
        <View style={styles.detailsBlock}>
          {/* Subtitle / Verification Tag */}
          <View style={styles.verifiedHeaderRow}>
            <Text style={styles.colorLabel}>
              {listing.colour.toUpperCase()}
            </Text>
            {listing.isSellerVerified === true && (
              <View style={styles.verifiedBadge}>
                <Text style={styles.verifiedText}>✓ VERIFIED</Text>
              </View>
            )}
          </View>

          {/* Seller-set banner ribbon (e.g. "Price Drop", "Just Arrived") */}
          {listing.bannerLabel && (
            <View style={styles.detailBannerChip}>
              <Text style={styles.detailBannerText}>{listing.bannerLabel}</Text>
            </View>
          )}

          {/* Car Name & Model */}
          <Text style={styles.carTitle}>
            {listing.year} {listing.make} {listing.model}
          </Text>
          {!!listing.variant && <Text style={styles.variantLabel}>{listing.variant}</Text>}

          {/* Location row — hidden entirely (not a dangling icon) when the
              listing has no location, same pattern as GradeChip's null case */}
          {!!listing.location && (
            <View style={styles.locationRow}>
              <Ionicons name="location-outline" size={14} color={Colors.textFaint} />
              <Text style={styles.locationText}>{listing.location}</Text>
            </View>
          )}

          {/* Listing status warning banner — mirrors web's VehicleDetailPageClient
              behavior (SOLD is prominent red, DRAFT/PENDING_REVIEW/REJECTED show
              amber "not yet live" banners). Buyers must see immediately when a
              listing is unavailable or in review; otherwise they might try to
              make an offer that will silently fail. */}
          {listing.status && listing.status !== 'ACTIVE' && (() => {
            const s = String(listing.status);
            const isSold = s === 'SOLD';
            const label =
              s === 'DRAFT' ? 'Preview only — Draft (not live yet)' :
              s === 'PENDING_REVIEW' ? 'Under admin review — not live yet' :
              s === 'REJECTED' ? 'Rejected — not listed' :
              isSold ? 'SOLD — this vehicle is no longer available' :
              s;
            return (
              <View style={[styles.statusBanner, isSold ? styles.statusBannerSold : styles.statusBannerWarning]}>
                <Ionicons
                  name={isSold ? 'close-circle' : 'alert-circle-outline'}
                  size={18}
                  color={isSold ? Colors.error : Colors.warning}
                />
                <Text style={[styles.statusBannerText, { color: isSold ? Colors.error : Colors.warning }]}>
                  {label}
                </Text>
              </View>
            );
          })()}

          {/* Price & Monthly Pricing */}
          <View style={styles.priceContainerRow}>
            <Text style={styles.priceText}>
              {formatPrice(listing.price)}
            </Text>
            <Text style={styles.monthlyText}>
              {listing.monthlyPayment
                ? `Indicative: ${listing.monthlyPayment}`
                : `Est. £${Math.round(calcMonthlyPayment()).toLocaleString('en-GB')}/mo*`}
            </Text>
          </View>
          <Text style={styles.financeDisclaimer}>*Illustrative monthly estimate only, not a finance offer. Terms and eligibility may vary.</Text>
          {/* Buyer's own offer status chip — copy mirrors web's OfferStatusChip
              (VehicleDetailPageClient.tsx L31-90). Hidden on the buyer's own
              listings and when there's no offer yet. */}
          {myOffer && listing.seller?.id !== currentUser?.id && (() => {
            const amt = formatPrice(myOffer.amount);
            const s = myOffer.status;
            const config =
              s === 'PENDING' ? {
                icon: 'time-outline', color: Colors.warning,
                text: `Your offer of ${amt} is awaiting the seller's response.`,
              } :
              s === 'REJECTED' ? {
                icon: 'close-circle', color: Colors.error,
                text: `Your offer of ${amt} was declined. You may submit a new one.`,
              } :
              s === 'ACCEPTED' ? {
                icon: 'checkmark-circle', color: Colors.success,
                text: `🎉 Your offer of ${amt} was accepted! Contact the seller to proceed.`,
              } :
              s === 'WITHDRAWN' ? {
                icon: 'close-circle', color: Colors.textMuted,
                text: `Your previous offer of ${amt} was withdrawn. You can make a new offer.`,
              } :
              s === 'COUNTERED' ? {
                icon: 'time-outline', color: Colors.infoBlue,
                text: 'The seller countered your offer. Tap to review it in your dashboard.',
              } : null;
            if (!config) return null;
            const isCounter = s === 'COUNTERED';
            const chipInner = (
              <>
                <Ionicons name={config.icon} size={13} color={config.color} />
                <Text style={[styles.offerStatusChipText, { color: config.color }]}>{config.text}</Text>
                {isCounter && <Ionicons name="chevron-forward" size={13} color={config.color} />}
              </>
            );
            return isCounter ? (
              <TouchableOpacity
                style={[styles.offerStatusChip, { borderColor: config.color + '55', backgroundColor: config.color + '18' }]}
                onPress={() => navigation.navigate('BuyerOffers')}
                activeOpacity={0.75}
              >
                {chipInner}
              </TouchableOpacity>
            ) : (
              <View style={[styles.offerStatusChip, { borderColor: config.color + '55', backgroundColor: config.color + '18' }]}>
                {chipInner}
              </View>
            );
          })()}

          {/* Vehicle-origin import badge — separate from "imported listing from another platform". */}
          {listing.isImported ? (
            <View style={styles.vehicleImportBadge}>
              <Ionicons name="globe-outline" size={12} color={Colors.vehicleImportInk} />
              <Text style={styles.vehicleImportBadgeText}>IMPORTED VEHICLE</Text>
            </View>
          ) : null}

          {/* Imported-from badge — links to the original listing on the external platform */}
          {listing.importedFromUrl ? (
            <TouchableOpacity
              style={styles.importedBadge}
              onPress={() => Linking.openURL(listing.importedFromUrl!)}
              activeOpacity={0.7}
            >
              <Ionicons name="globe-outline" size={11} color={Colors.textMuted} />
              <Text style={styles.importedBadgeText}>
                {`See on ${
                  listing.importedSource === 'AUTOTRADER' ? 'AutoTrader' :
                  listing.importedSource === 'CARGURUS'   ? 'CarGurus'   :
                  listing.importedSource === 'CARWOW'     ? 'CarWow'     :
                  'Original Platform'
                }`}
              </Text>
            </TouchableOpacity>
          ) : null}

          {/* Show the complete gearbox value: semi-automatic, CVT and missing
              source data must never be represented as "Manual". */}
          <View style={styles.specBadgesRow}>
            <View style={styles.specBadgeBox}>
              <Text style={styles.specBadgeLabel}>YEAR</Text>
              <Text style={styles.specBadgeValue}>{listing.year}</Text>
            </View>
            <View style={styles.specBadgeBox}>
              <Text style={styles.specBadgeLabel}>MILEAGE</Text>
              <Text style={styles.specBadgeValue}>
                {Number(listing.mileage).toLocaleString('en-GB')} mi
              </Text>
            </View>
            <View style={styles.specBadgeBox}>
              <Text style={styles.specBadgeLabel}>FUEL</Text>
              <Text style={styles.specBadgeValue}>{listing.fuelType}</Text>
            </View>
            <View style={styles.specBadgeBox}>
              <Text style={styles.specBadgeLabel}>TRANSMISSION</Text>
              <Text style={styles.specBadgeValue}>{listing.transmission || 'Not specified'}</Text>
            </View>
          </View>

          <View style={styles.buyerJourneyNote}>
            <Ionicons name="information-circle-outline" size={18} color={Colors.infoBlueLight} />
            <Text style={styles.buyerJourneyText}>Contact the seller or make a private offer. Once agreed, arrange inspection or collection and pay the seller directly — CarMazium does not take vehicle sale payments.</Text>
          </View>
          {listing.ulezCompliant === false && (
            <View style={styles.ulezWarning}>
              <Ionicons name="alert-circle-outline" size={17} color={Colors.warning} />
              <Text style={styles.ulezWarningText}>Seller data indicates this car is not ULEZ compliant. Check the rules for your area.</Text>
            </View>
          )}

          {/* Dual-channel: linked live auction cross-link */}
          {listing.linkedListing?.auction?.status === 'ACTIVE' && (
            <TouchableOpacity
              style={styles.linkedAuctionBanner}
              activeOpacity={0.75}
              onPress={handleOpenLinkedAuction}
              disabled={openingLinkedAuction}
            >
              <Ionicons name="hammer-outline" size={14} color={Colors.warning} />
              <Text style={styles.linkedAuctionText}>
                {'Also in Live Auction — ends '}
                {new Date(listing.linkedListing.auction.endTime).toLocaleString('en-GB', {
                  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
                })}
              </Text>
              <Text style={styles.linkedAuctionCta}>View →</Text>
            </TouchableOpacity>
          )}

          {/* Section: About This Car */}
          <View style={styles.sectionContainer}>
            <Text style={styles.sectionHeaderTitle}>ABOUT THIS CAR</Text>
            {listing.description ? (
              <Text style={styles.aboutText}>{listing.description}</Text>
            ) : (
              <Text style={[styles.aboutText, { color: Colors.textMuted, fontStyle: 'italic' }]}>
                No description provided
              </Text>
            )}
          </View>

          {/* Section: Vehicle Features — collapsed by default, same label web
              uses (VehicleDetailsPageClient.tsx: "Vehicle Features"). Web
              always shows the full list; mobile collapses it since feature
              lists can run long on a small screen (Prompt M1). */}
          {listing.features && listing.features.length > 0 && (
            <View style={styles.sectionContainer}>
              <TouchableOpacity
                style={styles.featuresHeaderRow}
                activeOpacity={0.7}
                onPress={toggleFeatures}
                accessibilityRole="button"
                accessibilityState={{ expanded: featuresExpanded }}
              >
                <Text style={[styles.sectionHeaderTitle, { marginBottom: 0 }]}>
                  VEHICLE FEATURES ({listing.features.length})
                </Text>
                <Ionicons
                  name={featuresExpanded ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={Colors.textMuted}
                />
              </TouchableOpacity>
              {featuresExpanded && (
                <View style={styles.featuresGrid}>
                  {listing.features.map((feature, idx) => (
                    <View key={`${feature}-${idx}`} style={styles.featureChip}>
                      <Ionicons name="checkmark-circle" size={12} color={Colors.accentGreen} />
                      <Text style={styles.featureChipText}>{feature}</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          )}

          {/* Section: Videos — YouTube gets a tappable thumbnail, other
              platforms (Instagram/Facebook/X) get a labelled link chip */}
          {listing.videoUrls != null && listing.videoUrls.length > 0 && (
            <View style={styles.sectionContainer}>
              <Text style={styles.sectionHeaderTitle}>VIDEOS</Text>
              <ScrollView horizontal
        style={Layout.hScroll} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                {listing.videoUrls.map((url, i) => {
                  const ytId = extractYouTubeId(url);
                  if (ytId) {
                    return (
                      <TouchableOpacity
                        key={`video-${i}`}
                        style={styles.videoThumbWrap}
                        activeOpacity={0.85}
                        onPress={() => Linking.openURL(url)}
                        accessibilityLabel="Play video"
                        accessibilityRole="button"
                      >
                        <Image
                          source={{ uri: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg` }}
                          style={styles.videoThumb}
                          contentFit="cover"
                        />
                        <View style={styles.videoPlayOverlay}>
                          <Ionicons name="play-circle" size={36} color={Colors.white} />
                        </View>
                      </TouchableOpacity>
                    );
                  }
                  const platform = getVideoPlatformLabel(url);
                  return (
                    <TouchableOpacity
                      key={`video-${i}`}
                      style={styles.videoLinkChip}
                      activeOpacity={0.85}
                      onPress={() => Linking.openURL(url)}
                    >
                      <Ionicons name="videocam-outline" size={16} color={Colors.accent} />
                      <Text style={styles.videoLinkText}>{platform}</Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {/* Section: Specifications
              Was a flat run of ~12 undifferentiated rows. Now grouped —
              Vehicle / Performance / Running costs / History — because a buyer
              scanning for MOT expiry shouldn't have to read past torque to
              find it. Built from data so a row with no value drops out
              entirely instead of printing "Not disclosed" a dozen times; only
              genuinely decision-relevant fields keep an explicit "Not
              disclosed", where the absence is itself information. */}
          <TouchableOpacity
            style={styles.extraSpecToggle}
            activeOpacity={0.8}
            onPress={() => setExtraSpecsExpanded(v => !v)}
            accessibilityRole="button"
            accessibilityState={{ expanded: extraSpecsExpanded }}
            accessibilityLabel={extraSpecsExpanded ? 'Hide extra vehicle specifications' : 'Show extra vehicle specifications'}
          >
            <Text style={styles.extraSpecToggleText}>{extraSpecsExpanded ? 'Hide extra specifications' : 'View performance and running costs'}</Text>
            <Ionicons name={extraSpecsExpanded ? 'chevron-up' : 'chevron-down'} size={19} color={Colors.accent} />
          </TouchableOpacity>
          {!isCaravan && SPEC_GROUPS.filter(group => extraSpecsExpanded || (group.title !== 'PERFORMANCE' && group.title !== 'RUNNING COSTS')).map((group) => {
            const rows = group.rows(listing).filter((r) => r.value != null && r.value !== '');
            if (rows.length === 0) return null;
            return (
              <View key={group.title} style={styles.sectionContainer}>
                <Text style={styles.sectionHeaderTitle}>{group.title}</Text>
                <View style={styles.specCardContainer}>
                  {rows.map((r, i) => (
                    <View
                      key={r.label}
                      style={[styles.specRow, i === rows.length - 1 && { borderBottomWidth: 0 }]}
                    >
                      <Text style={styles.specRowLabel}>{r.label}</Text>
                      <Text
                        style={[
                          styles.specRowValue,
                          r.tone === 'good' && styles.specValueGood,
                          r.tone === 'warn' && styles.specValueWarn,
                        ]}
                      >
                        {r.value}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            );
          })}

          {/* The search card is incomplete by design. A failed full fetch
              must not quietly masquerade as "no MOT data exists". */}
          {vehicleFactsState === 'loading' && (
            <Text style={{ color: Colors.textSecondary, marginVertical: 10, fontSize: FontSize.sm - 1 }}>
              Loading saved vehicle specifications and MOT history…
            </Text>
          )}
          {vehicleFactsState === 'failed' && (
            <View style={{ marginVertical: 12, padding: 13, borderWidth: 1, borderColor: Colors.warning, borderRadius: 11, gap: 9 }}>
              <Text style={{ color: Colors.textPrimary, fontSize: FontSize.sm - 1 }}>
                Could not retrieve the complete vehicle information. The basic listing is shown below; MOT and DVLA records may be missing.
              </Text>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry loading full vehicle information"
                style={{ paddingVertical: 10, alignItems: 'center', borderRadius: 8, backgroundColor: Colors.bgElevated }}
                onPress={() => setVehicleFactsAttempt(previous => previous + 1)}>
                <Text style={{ fontSize: FontSize.sm, color: Colors.infoBlue, fontFamily: FontFamily.bold }}>Retry full vehicle details</Text>
              </TouchableOpacity>
            </View>
          )}
          {/* Same comprehensive DVLA/MOT panel as the auction detail page. */}
          <BuyerVehicleFacts record={fullVehicleFacts ?? listing} />

          {/* Section: Vehicle History — real DVLA/seller-declared fields only.
              Paid HPI report below (:314-360, 1399-1406) is the actual verified check;
              this grid must never imply that outcome for free. */}
          <View style={styles.sectionContainer}>
            <Text style={styles.sectionHeaderTitle}>VEHICLE HISTORY</Text>
            <View style={styles.historyGrid}>
              <View style={[styles.historyBox, responsiveStyles.historyBox]}>
                <Text style={styles.historyLabel}>WRITE-OFF</Text>
                <Text style={[
                  styles.historyValue,
                  listing.writeOffCategory == null ? undefined
                    : listing.writeOffCategory === 'NONE' ? styles.greenText : styles.warnText,
                ]}>
                  {listing.writeOffCategory == null
                    ? 'Not disclosed'
                    : listing.writeOffCategory === 'NONE' ? 'None' : listing.writeOffCategory}
                </Text>
              </View>
              <View style={[styles.historyBox, responsiveStyles.historyBox]}>
                <Text style={styles.historyLabel}>FINANCE</Text>
                <Text style={[
                  styles.historyValue,
                  listing.hasOutstandingFinance == null ? undefined
                    : listing.hasOutstandingFinance ? styles.warnText : styles.greenText,
                ]}>
                  {listing.hasOutstandingFinance == null
                    ? 'Not disclosed'
                    : listing.hasOutstandingFinance ? 'Outstanding' : 'None declared'}
                </Text>
              </View>
              <View style={[styles.historyBox, responsiveStyles.historyBox]}>
                <Text style={styles.historyLabel}>STOLEN</Text>
                <Text style={[
                  styles.historyValue,
                  listing.stolenRecovered == null ? undefined
                    : listing.stolenRecovered ? styles.warnText : styles.greenText,
                ]}>
                  {listing.stolenRecovered == null
                    ? 'Not disclosed'
                    : listing.stolenRecovered ? 'Marker found' : 'No marker'}
                </Text>
              </View>
              <View style={[styles.historyBox, responsiveStyles.historyBox]}>
                <Text style={styles.historyLabel}>OWNERS</Text>
                <Text style={styles.historyValue}>
                  {listing.owners != null ? String(listing.owners) : 'Not disclosed'}
                </Text>
              </View>
              <View style={[styles.historyBox, responsiveStyles.historyBox]}>
                <Text style={styles.historyLabel}>MOT</Text>
                <Text style={[
                  styles.historyValue,
                  listing.motStatus == null ? undefined
                    : listing.motStatus.toLowerCase() === 'valid' ? styles.greenText : styles.warnText,
                ]}>
                  {listing.motStatus ?? 'Not disclosed'}
                </Text>
              </View>
              <View style={[styles.historyBox, responsiveStyles.historyBox]}>
                <Text style={styles.historyLabel}>TAX</Text>
                <Text style={[
                  styles.historyValue,
                  listing.taxStatus == null ? undefined
                    : listing.taxStatus.toLowerCase() === 'taxed' ? styles.greenText : styles.warnText,
                ]}>
                  {listing.taxStatus ?? 'Not disclosed'}
                </Text>
              </View>
            </View>
          </View>

          {/* Section: HPI Report CTA */}
          {!isCaravan && <View style={styles.sectionContainer}>
            {hpiError ? (
              <ErrorBanner message={hpiError} onRetry={handleHpiCheck} />
            ) : null}
            {hpiData ? (
              /* A report exists. It is either ready, or still being prepared —
                 the pending case is normal now that a listing publishes without
                 waiting for its report, so it gets an honest amber state rather
                 than a green tick it hasn't earned. */
              isReportReady(hpiData) ? (
                <TouchableOpacity
                  style={styles.hpiButton}
                  activeOpacity={0.8}
                  onPress={() => setHpiModalVisible(true)}
                >
                  <View style={styles.hpiReportLeft}>
                    <View style={styles.hpiIconBg}>
                      <Ionicons
                        name={hpiData.isClear ? 'shield-checkmark' : 'warning'}
                        size={16}
                        color={hpiData.isClear ? Colors.success : Colors.warning}
                      />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.hpiReportTitle}>Vehicle History Report</Text>
                      <Text style={styles.hpiReportSub}>
                        {hpiData.isClear ? 'All checks passed · tap to view' : 'Adverse history — tap to review'}
                      </Text>
                    </View>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  style={styles.hpiButton}
                  activeOpacity={0.8}
                  onPress={() => setHpiModalVisible(true)}
                >
                  <View style={styles.hpiReportLeft}>
                    <View style={[styles.hpiIconBg, { backgroundColor: Colors.warningAlpha08 }]}>
                      <Ionicons name="time-outline" size={16} color={Colors.warning} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.hpiReportTitle}>Vehicle History Report</Text>
                      <Text style={[styles.hpiReportSub, { color: Colors.warning }]}>
                        Requested — being prepared by our team
                      </Text>
                    </View>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
                </TouchableOpacity>
              )
            ) : (
              <TouchableOpacity
                style={styles.hpiButton}
                activeOpacity={0.8}
                onPress={handleHpiCheck}
                disabled={hpiLoading}
              >
                <View style={styles.hpiReportLeft}>
                  <View style={styles.hpiIconBg}>
                    <Ionicons name="document-text-outline" size={16} color={Colors.infoBlue} />
                  </View>
                  <View>
                    <Text style={styles.hpiReportTitle}>Vehicle History Check (£9.99)</Text>
                    <Text style={styles.hpiReportSub}>Stolen · Finance · Write-off · Plate changes</Text>
                  </View>
                </View>
                {hpiLoading
                  ? <ActivityIndicator size="small" color={Colors.textMuted} />
                  : <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
                }
              </TouchableOpacity>
            )}
          </View>}

          {/* Section: Condition & Damage — always renders (Prompt 6). Grade
              pill is the ONLY place exteriorGrade appears on this screen —
              never duplicated in the specs grid above. */}
          <View style={styles.sectionContainer}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
              <Text style={[styles.sectionHeaderTitle, { marginBottom: 0, flexShrink: 1 }]}>CONDITION & DAMAGE</Text>
              <GradeChip grade={listing.exteriorGrade} variant="pill" />
            </View>
            {!isCaravan && listing.bodyTypeRaw !== 'CAMPERVAN' && <BuyerDamageViewer records={damageRecords} isLoading={damageLoading} bodyTypeLabel={listing.bodyTypeRaw ?? listing.category} hasError={damageError} onRetry={fetchDamageRecords} />}
            {listing.mechanicalIssues ? (
              <View style={{ marginTop: 14, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: 'rgba(245,158,11,0.28)', backgroundColor: 'rgba(245,158,11,0.07)' }}>
                <Text style={{ color: Colors.warning, fontFamily: FontFamily.bold, fontSize: FontSize.xs, marginBottom: 6 }}>KNOWN MECHANICAL PROBLEMS</Text>
                <Text style={{ color: Colors.textSecondary, fontSize: FontSize.sm, lineHeight: 20 }}>{listing.mechanicalIssues}</Text>
              </View>
            ) : null}
            {listing.electricalIssues ? (
              <View style={{ marginTop: 10, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: Colors.infoBlueAlpha28, backgroundColor: Colors.vehicleElectricalBg }}>
                <Text style={{ color: Colors.infoBlueLight, fontFamily: FontFamily.bold, fontSize: FontSize.xs, marginBottom: 6 }}>KNOWN ELECTRICAL PROBLEMS</Text>
                <Text style={{ color: Colors.textSecondary, fontSize: FontSize.sm, lineHeight: 20 }}>{listing.electricalIssues}</Text>
              </View>
            ) : null}
          </View>

          <SellerServiceBadges seller={listing.seller} />
          {/* Section: Seller */}
          <View style={styles.sectionContainer}>
            <Text style={styles.sectionHeaderTitle}>SELLER</Text>
            <TouchableOpacity
              activeOpacity={0.8}
              style={styles.sellerCard}
              onPress={() => {
                if (listing.seller?.id) {
                  navigation.navigate('SellerProfile', { sellerId: listing.seller.id });
                } else {
                  handleOpenChat();
                }
              }}
            >
              <View style={styles.sellerAvatar}>
                <Text style={styles.sellerAvatarText}>
                  {getInitials(listing.dealer)}
                </Text>
              </View>
              <View style={styles.sellerInfo}>
                <View style={styles.sellerNameRow}>
                  <Text style={styles.sellerName} numberOfLines={1}>{listing.dealer}</Text>
                  {/* This tick used to render unconditionally, so EVERY seller
                      looked verified — the same fake-trust-chrome problem a
                      previous audit removed elsewhere in the app. Now gated on
                      real verification. */}
                  {(listing.seller?.isVerifiedDealer || listing.isSellerVerified) && (
                    <Ionicons name="checkmark-circle" size={15} color={Colors.infoBlue} style={styles.blueCheck} />
                  )}
                </View>
                <Text style={styles.sellerSubtext} numberOfLines={1}>
                  {[
                    listing.location,
                    listing.rating != null ? `${listing.rating} ★` : null,
                    listing.seller?.activeListings != null
                      ? `${listing.seller.activeListings} listing${listing.seller.activeListings === 1 ? '' : 's'}`
                      : null,
                    listing.totalSales != null ? `${listing.totalSales} sales` : null,
                  ].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {sellerPhoneAvailable && sellerPhone && (
                <TouchableOpacity
                  activeOpacity={0.7}
                  style={[styles.sellerChatBtn, { backgroundColor: Colors.successAlpha06, borderColor: Colors.successAlpha20 }]}
                  onPress={(e) => {
                    e.stopPropagation();
                    if (currentUser && (listing.seller?.companyName || listing.seller?.isVerifiedDealer)) {
                      void apiClient('/dealers/leads/activity/call', {
                        method: 'POST',
                        body: JSON.stringify({ listingId: listing.id }),
                      }).catch((error) => {
                        console.warn('[DealerCallTracking] Could not record phone click', error);
                      });
                    }
                    Linking.openURL(`tel:${sellerPhone}`);
                  }}
                  accessibilityLabel={`Call ${sellerPhone}`}
                >
                  <Ionicons name="call" size={15} color={Colors.success} />
                </TouchableOpacity>
              )}
              <TouchableOpacity
                activeOpacity={0.7}
                style={styles.sellerChatBtn}
                onPress={(e) => {
                  e.stopPropagation();
                  if (listing.seller?.id) {
                    if (requireAccount()) setEnquireVisible(true);
                  } else {
                    handleOpenChat();
                  }
                }}
              >
                <Ionicons name="chatbubble-ellipses-outline" size={17} color={Colors.white} />
              </TouchableOpacity>
              <Ionicons name="chevron-forward" size={18} color={Colors.textFaint} accessibilityElementsHidden importantForAccessibility="no" />
            </TouchableOpacity>

            {/* Dealer detail — the backend returns the full dealerProfile on
                every listing fetch, but mobile's mapper discarded everything
                except the company name, so a dealership's own description of
                itself and its website never reached a buyer. Only rendered
                when the dealer actually filled the fields in. */}
            {(listing.seller?.description || listing.seller?.website || listing.seller?.memberSince) && (
              <View style={styles.dealerDetailCard}>
                {!!listing.seller?.description && (
                  <Text style={styles.dealerDescription} numberOfLines={5}>
                    {listing.seller.description}
                  </Text>
                )}
                <View style={styles.dealerMetaRow}>
                  {!!listing.seller?.memberSince && (
                    <View style={styles.dealerMetaItem}>
                      <Ionicons name="calendar-outline" size={12} color={Colors.textMuted} />
                      <Text style={styles.dealerMetaText}>
                        Member since{' '}
                        {new Date(listing.seller.memberSince).toLocaleDateString('en-GB', {
                          month: 'short',
                          year: 'numeric',
                        })}
                      </Text>
                    </View>
                  )}
                  {!!listing.seller?.businessAddress && (
                    <View style={styles.dealerMetaItem}>
                      <Ionicons name="business-outline" size={12} color={Colors.textMuted} />
                      <Text style={styles.dealerMetaText} numberOfLines={1}>
                        {listing.seller.businessAddress}
                      </Text>
                    </View>
                  )}
                </View>
                {!!listing.seller?.website && (
                  <TouchableOpacity
                    style={styles.dealerWebsiteBtn}
                    activeOpacity={0.75}
                    accessibilityRole="link"
                    onPress={() => {
                      const raw = listing.seller!.website!;
                      // Dealers type these by hand and rarely include a scheme.
                      Linking.openURL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
                    }}
                  >
                    <Ionicons name="globe-outline" size={13} color={Colors.accent} />
                    <Text style={styles.dealerWebsiteText} numberOfLines={1}>
                      {listing.seller.website.replace(/^https?:\/\//i, '')}
                    </Text>
                    <Ionicons name="open-outline" size={12} color={Colors.accent} />
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Seller reviews — the backend has been returning the five most
                recent with reviewer names and photos on every listing fetch
                (listings.service.ts:586-601) and mobile never read them. For a
                buyer deciding whether to trust a stranger with several
                thousand pounds, this is the most useful thing on the screen
                after the price. */}
            {!!listing.seller?.reviews?.length && (
              <View style={styles.reviewsBlock}>
                <View style={styles.reviewsHeader}>
                  <Text style={styles.reviewsTitle}>
                    Reviews ({listing.seller.reviews.length})
                  </Text>
                  {listing.seller.responseRate != null && listing.seller.responseRate > 0 && (
                    <Text style={styles.reviewsResponse}>
                      Replies to {Math.round(listing.seller.responseRate)}% of enquiries
                    </Text>
                  )}
                </View>

                {listing.seller.reviews.map((r) => (
                  <View key={r.id} style={styles.reviewCard}>
                    <View style={styles.reviewTop}>
                      <View style={styles.reviewAvatar}>
                        {r.reviewerImage ? (
                          <Image source={{ uri: r.reviewerImage }} style={styles.reviewAvatarImg} contentFit="cover" />
                        ) : (
                          <Text style={styles.reviewAvatarText}>{getInitials(r.reviewerName)}</Text>
                        )}
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={styles.reviewerName} numberOfLines={1}>{r.reviewerName}</Text>
                        <Text style={styles.reviewDate}>
                          {new Date(r.createdAt).toLocaleDateString('en-GB', {
                            day: 'numeric',
                            month: 'short',
                            year: 'numeric',
                          })}
                        </Text>
                      </View>
                      {/* These ARE 1-5 star ratings, unlike the seller's
                          reliabilityScore, which is a weighted composite and
                          must not be drawn as stars. */}
                      <View style={styles.reviewStars}>
                        {[1, 2, 3, 4, 5].map((n) => (
                          <Ionicons
                            key={n}
                            name={n <= r.rating ? 'star' : 'star-outline'}
                            size={11}
                            color={n <= r.rating ? Colors.warning : Colors.textDisabled}
                          />
                        ))}
                      </View>
                    </View>
                    {!!r.comment && (
                      <Text style={styles.reviewComment}>{r.comment}</Text>
                    )}
                  </View>
                ))}
              </View>
            )}
          </View>

          {/* Finance Calculator — same inputs and maths as web's
              components/features/FinanceCalculator.tsx. CarMazium isn't a
              lender, so the CTA opens the website's finance enquiry. */}
          {financeEnabled && <TouchableOpacity
            style={styles.financeCard}
            activeOpacity={0.85}
            onPress={() => setFinanceExpanded(!financeExpanded)}
            accessibilityRole="button"
            accessibilityState={{ expanded: financeExpanded }}
          >
            <View style={styles.financeIconWrapper}>
              <Ionicons name="calculator-outline" size={18} color={Colors.accent} />
            </View>
            <View style={styles.financeTextContent}>
              <Text style={styles.financeTitle}>
                Finance Calculator
              </Text>
              <Text style={styles.financeSubtext}>
                Estimate your monthly payments · tap to expand
              </Text>
            </View>
            <Ionicons
              name={financeExpanded ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={Colors.textMuted}
              style={{ marginLeft: 8 }}
            />
          </TouchableOpacity>}

          {financeEnabled && financeExpanded && (
            <View style={styles.financeCalcBody}>
              <View style={styles.calcRow}>
                <Text style={styles.calcLabel}>DEPOSIT</Text>
                <Text style={styles.calcValue}>
                  {depositPct}% — £{Math.round(listing.price * depositPct / 100).toLocaleString('en-GB')}
                </Text>
              </View>
              <View style={styles.depositStepsRow}>
                {[0, 10, 20, 30, 40, 50].map(pct => (
                  <TouchableOpacity
                    key={pct}
                    style={[styles.depositStep, depositPct === pct && styles.depositStepActive]}
                    onPress={() => setDepositPct(pct)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: depositPct === pct }}
                    accessibilityLabel={`${pct}% deposit`}
                  >
                    <Text style={[styles.depositStepText, depositPct === pct && styles.depositStepTextActive]}>
                      {pct}%
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={[styles.calcRow, styles.calcRowSpaced]}>
                <Text style={styles.calcLabel}>FINANCE TERM</Text>
                <Text style={styles.calcValue}>{termMonths} months</Text>
              </View>
              <View style={styles.depositStepsRow}>
                {[12, 24, 36, 48, 60].map(t => (
                  <TouchableOpacity
                    key={t}
                    style={[styles.depositStep, termMonths === t && styles.depositStepActive]}
                    onPress={() => setTermMonths(t)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: termMonths === t }}
                    accessibilityLabel={`${t} months`}
                  >
                    <Text style={[styles.depositStepText, termMonths === t && styles.depositStepTextActive]}>
                      {t}m
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={[styles.calcRow, styles.calcRowSpaced]}>
                <Text style={styles.calcLabel}>ILLUSTRATIVE APR</Text>
                <View style={styles.aprStepper}>
                  <TouchableOpacity
                    style={styles.aprStepBtn}
                    onPress={() => setAprPct(a => Math.max(FINANCE_MIN_APR, a - 1))}
                    disabled={aprPct <= FINANCE_MIN_APR}
                    accessibilityRole="button"
                    accessibilityLabel="Decrease APR"
                  >
                    <Ionicons name="remove" size={16} color={Colors.textPrimary} />
                  </TouchableOpacity>
                  <Text style={styles.calcValue}>{aprPct}%</Text>
                  <TouchableOpacity
                    style={styles.aprStepBtn}
                    onPress={() => setAprPct(a => Math.min(FINANCE_MAX_APR, a + 1))}
                    disabled={aprPct >= FINANCE_MAX_APR}
                    accessibilityRole="button"
                    accessibilityLabel="Increase APR"
                  >
                    <Ionicons name="add" size={16} color={Colors.textPrimary} />
                  </TouchableOpacity>
                </View>
              </View>

              <View style={styles.financeResultBox}>
                <Text style={styles.calcLabel}>MONTHLY PAYMENT</Text>
                <Text style={styles.financeResultValue}>
                  £{Math.round(calcMonthlyPayment()).toLocaleString('en-GB')}
                </Text>
                <Text style={styles.financeResultTotal}>
                  Total Payable: £{Math.round(calcMonthlyPayment() * termMonths + listing.price * depositPct / 100).toLocaleString('en-GB')}
                </Text>
                <TouchableOpacity
                  style={styles.financeEnquiryBtn}
                  onPress={() => {
                    navigation.navigate('Finance', { listingId: listing.id });
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.financeEnquiryText}>Apply for Finance</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.financeCalcDisclaimer}>
                Illustrative estimates only, not an offered APR. Applications continue with Jigsaw Finance, subject to status and lender approval. CarMazium does not provide finance.
              </Text>
            </View>
          )}

          {/* Vehicle-history status must reflect the actual report state. */}
          <View style={[
            styles.protectionCard,
            !(hpiData && isReportReady(hpiData) && hpiData.isClear) && {
              backgroundColor: Colors.whiteAlpha03,
              borderColor: Colors.whiteAlpha08,
            },
          ]}>
            <Ionicons
              name={hpiData && isReportReady(hpiData) && hpiData.isClear ? 'shield-checkmark' : 'information-circle-outline'}
              size={16}
              color={hpiData && isReportReady(hpiData) && hpiData.isClear ? Colors.midGreen_00d28e : Colors.textMuted}
            />
            <Text style={[
              styles.protectionText,
              !(hpiData && isReportReady(hpiData) && hpiData.isClear) && { color: Colors.textSecondary },
            ]}>
              {hpiData && isReportReady(hpiData)
                ? (hpiData.isClear ? 'Vehicle history report clear' : 'Vehicle history report available — review before purchase')
                : hpiData
                  ? 'Vehicle history report is being prepared'
                  : 'Vehicle history report not supplied · a vehicle history check is optional'}
            </Text>
          </View>

          {/* ── Delivery section — only when seller offers delivery ── */}
          {inspectionAvailable && listing.status === 'ACTIVE' && listing.listingType !== 'AUCTION' && (
            <View style={styles.deliveryCard}>
              <Text style={styles.financeTitle}>Independent vehicle inspection</Text>
              <Text style={styles.financeSubtext}>Compare quotes for this vehicle before buying. Inspection is a separate paid service.</Text>
              <TouchableOpacity accessibilityRole="button" style={styles.financeEnquiryBtn} onPress={()=>{if(!requireAccount())return;navigation.navigate('CreateServiceJob',{serviceType:'INSPECTION',purchase:{listingId:listing.id,title:[listing.make,listing.model].join(' '),registration:listing.vrm,make:listing.make,model:listing.model,year:listing.year}})}}>
                <Text style={styles.financeEnquiryText}>Request inspection</Text>
              </TouchableOpacity>
            </View>
          )}
          {listing.deliveryAvailable && (
            <View style={styles.deliveryCard}>
              {/* Header row */}
              <View style={styles.deliveryHeader}>
                <View style={styles.deliveryIconWrap}>
                  <Ionicons name="car-outline" size={16} color={Colors.accentGreen} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.deliveryTitle}>Delivery available</Text>
                  {listing.deliveryMaxMiles ? (
                    <Text style={styles.deliverySubtitle}>
                      Up to {listing.deliveryMaxMiles} miles from the seller
                    </Text>
                  ) : null}
                </View>
                <View style={styles.deliveryFeeWrap}>
                  {deliveryQuoteLoading ? (
                    <ActivityIndicator size="small" color={Colors.accentGreen} />
                  ) : deliveryFee != null ? (
                    <>
                      <Text style={styles.deliveryFeeLabel}>ESTIMATE</Text>
                      <Text style={styles.deliveryFeeValue}>£{deliveryFee}</Text>
                    </>
                  ) : listing.deliveryPricePerMile ? (
                    <>
                      <Text style={styles.deliveryFeeLabel}>FROM</Text>
                      <Text style={styles.deliveryFeeValue}>£{listing.deliveryPricePerMile}/mi</Text>
                    </>
                  ) : (
                    <Text style={styles.deliveryFeeHint}>Enter postcode for a quote</Text>
                  )}
                </View>
              </View>

              {/* Distance / postcode summary row */}
              {userPostcode ? (
                <Text style={styles.deliveryDistanceLine}>
                  {deliveryDistanceMiles != null
                    ? `≈ ${deliveryDistanceMiles} mi from ${userPostcode}`
                    : `From ${userPostcode} — seller location coordinates missing, server will validate`}
                </Text>
              ) : (
                <View style={styles.postcodeEntryRow}>
                  <Ionicons name="location-outline" size={13} color={Colors.infoBlueLight} />
                  <TextInput
                    style={styles.postcodeInput}
                    value={postcodeDraft}
                    onChangeText={setPostcodeDraft}
                    autoCapitalize="characters"
                    placeholder="Enter your postcode"
                    placeholderTextColor={Colors.iconMuted}
                    editable={!postcodeSaving}
                    returnKeyType="done"
                    onSubmitEditing={async () => {
                      const trimmed = postcodeDraft.trim();
                      if (!trimmed) return;
                      setPostcodeSaving(true);
                      try {
                        await savePostcode(trimmed);
                        setPostcodeDraft('');
                      } finally {
                        setPostcodeSaving(false);
                      }
                    }}
                  />
                  <TouchableOpacity
                    disabled={postcodeSaving || !postcodeDraft.trim()}
                    onPress={async () => {
                      const trimmed = postcodeDraft.trim();
                      if (!trimmed) return;
                      setPostcodeSaving(true);
                      try {
                        await savePostcode(trimmed);
                        setPostcodeDraft('');
                      } finally {
                        setPostcodeSaving(false);
                      }
                    }}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    {postcodeSaving ? (
                      <ActivityIndicator size="small" color={Colors.infoBlueLight} />
                    ) : (
                      <Text style={styles.postcodeSaveText}>Save</Text>
                    )}
                  </TouchableOpacity>
                </View>
              )}

              {/* Outside-radius warning */}
              {outsideRadius && (
                <View style={styles.deliveryOutsideRadius}>
                  <Ionicons name="alert-circle-outline" size={13} color={Colors.paleRed_f87171} />
                  <Text style={styles.deliveryOutsideRadiusText}>
                    Outside your delivery radius ({deliveryDistanceMiles} mi &gt; {listing.deliveryMaxMiles} mi)
                  </Text>
                </View>
              )}

              {/* Request Delivery button — only when offer is ACCEPTED and inside radius */}
              {offerStatus === 'ACCEPTED' && !deliverySubmitted && !outsideRadius && (
                <TouchableOpacity
                  style={styles.deliveryRequestBtn}
                  onPress={() => setDeliveryModalVisible(true)}
                  activeOpacity={0.85}
                >
                  <Ionicons name="car-outline" size={15} color={Colors.onAccent} />
                  <Text style={styles.deliveryRequestBtnText}>Request Delivery</Text>
                </TouchableOpacity>
              )}
              {deliverySubmitted && (
                <View style={styles.deliverySuccessRow}>
                  <Ionicons name="checkmark-circle" size={14} color={Colors.accentGreen} />
                  <Text style={styles.deliverySuccessText}>Delivery request sent — seller will confirm soon.</Text>
                </View>
              )}
              {offerStatus !== 'ACCEPTED' && !deliverySubmitted && !outsideRadius && (
                <Text style={styles.deliveryPendingHint}>
                  Request delivery once your offer is accepted.
                </Text>
              )}
            </View>
          )}
        </View>
      </ScrollView>

      {/* ── Delivery Request Modal ── */}
      <BottomSheet
        visible={deliveryModalVisible}
        onClose={() => { setDeliveryModalVisible(false); setDeliveryError(null); }}
        title="Request Delivery"
        avoidKeyboard
      >
        <Text style={styles.modalSheetSubtitle}>
          Enter your delivery address. The seller will confirm and arrange logistics.
        </Text>

        {/* Street */}
        <Text style={styles.deliveryInputLabel}>STREET ADDRESS</Text>
        <TextInput
          style={styles.deliveryInput}
          value={deliveryStreet}
          onChangeText={v => { setDeliveryStreet(v); setDeliveryError(null); }}
          placeholder="e.g. 42 Park Lane"
          placeholderTextColor={Colors.inputPlaceholder}
          autoCapitalize="words"
        />

        {/* City */}
        <Text style={styles.deliveryInputLabel}>CITY / TOWN</Text>
        <TextInput
          style={styles.deliveryInput}
          value={deliveryCity}
          onChangeText={v => { setDeliveryCity(v); setDeliveryError(null); }}
          placeholder="e.g. London"
          placeholderTextColor={Colors.inputPlaceholder}
          autoCapitalize="words"
        />

        {/* Postcode */}
        <Text style={styles.deliveryInputLabel}>POSTCODE</Text>
        <TextInput
          style={styles.deliveryInput}
          value={deliveryPostcode}
          onChangeText={v => { setDeliveryPostcode(v.toUpperCase()); setDeliveryError(null); }}
          placeholder="e.g. SW1A 1AA"
          placeholderTextColor={Colors.inputPlaceholder}
          autoCapitalize="characters"
        />

        {/* Notes (optional) */}
        <Text style={styles.deliveryInputLabel}>NOTES (OPTIONAL)</Text>
        <TextInput
          style={[styles.deliveryInput, { height: 72, textAlignVertical: 'top', paddingTop: 12 }]}
          value={deliveryNotes}
          onChangeText={setDeliveryNotes}
          placeholder="e.g. Leave at reception, call on arrival…"
          placeholderTextColor={Colors.inputPlaceholder}
          multiline
        />

        {deliveryError && (
          <ErrorBanner message={deliveryError} />
        )}

        <TouchableOpacity
          style={[styles.deliveryModalSubmitBtn, deliverySubmitting && { opacity: 0.6 }]}
          onPress={handleDeliveryRequest}
          disabled={deliverySubmitting}
          activeOpacity={0.85}
        >
          {deliverySubmitting ? (
            <ActivityIndicator color={Colors.onAccent} size="small" />
          ) : (
            <Text style={styles.deliveryModalSubmitText}>Confirm Delivery Request</Text>
          )}
        </TouchableOpacity>
      </BottomSheet>

      {/* Sticky Bottom Actions Bar */}
      {/* The kit fades the content out under the CTA rather than cutting it
          with a hairline and an opaque slab — the bar reads as floating over
          the page instead of bolted to the bottom of it. */}
      <View style={[styles.stickyCTAOuter, { paddingBottom: insets.bottom + 12 }]} pointerEvents="box-none"
        onLayout={event => setStickyCTAHeight(event.nativeEvent.layout.height)}>
        <LinearGradient
          colors={[Colors.groundClear, Colors.bgPrimary, Colors.bgPrimary]}
          locations={[0, 0.45, 1]}
          style={StyleSheet.absoluteFillObject}
          pointerEvents="none"
        />
        <IconButton style={styles.chatButton} icon={<Ionicons name="chatbubble-ellipses-outline" size={20} color={Colors.white} />} onPress={() => {
            if (listing.seller?.id) {
              if (requireAccount()) setEnquireVisible(true);
            } else {
              handleOpenChat();
            }
          }} accessibilityLabel="Message seller" />

        {/* Disable the offer CTA when the listing isn't ACTIVE, matching web —
            web disables + relabels the button for SOLD/DRAFT/PENDING_REVIEW/
            REJECTED (VehicleDetailPageClient.tsx L679-683) so a buyer can't
            submit an offer that the backend will reject. */}
        {(() => {
          const s = listing.status ? String(listing.status) : 'ACTIVE';
          const isActive = s === 'ACTIVE';
          const disabledLabel =
            s === 'SOLD' ? 'SOLD' :
            s === 'OFFER_ACCEPTED' ? 'SALE PENDING' :
            s === 'DRAFT' ? 'PREVIEW ONLY (DRAFT)' :
            s === 'PENDING_REVIEW' ? 'UNDER ADMIN REVIEW' :
            s === 'REJECTED' ? 'REJECTED — NOT LISTED' :
            s;
          return isActive ? (
            <TouchableOpacity
              style={styles.makeOfferButton}
              accessibilityRole="button"
              activeOpacity={0.8}
              onPress={() => {
                if (myOffer?.status === 'COUNTERED') {
                  navigation.navigate('BuyerOffers');
                  return;
                }
                if (myOffer?.status === 'PENDING') {
                  const value = Number(myOffer.amount);
                  setOfferAmount(value);
                  setOfferAmountDraft(String(value));
                  setOfferMessage(myOffer.message ?? '');
                } else {
                  setOfferMessage('');
                }
                if (requireAccount()) setOfferModalVisible(true);
              }}
            >
              <Text style={styles.makeOfferText}>
                {myOffer?.status === 'PENDING'
                  ? 'EDIT MY OFFER'
                  : myOffer?.status === 'COUNTERED'
                    ? 'MANAGE COUNTER'
                    : 'MAKE A PRIVATE OFFER'}
              </Text>
              <Ionicons name="arrow-forward" size={18} color={Colors.onAccent} style={styles.offerArrow} />
            </TouchableOpacity>
          ) : (
            <View style={[styles.makeOfferButton, styles.makeOfferButtonDisabled]}>
              <Text style={styles.makeOfferText}>{disabledLabel}</Text>
            </View>
          );
        })()}
      </View>

      {/* DYNAMIC MAKE AN OFFER MODAL */}
      <BottomSheet
        visible={offerModalVisible}
        onClose={closeOfferFlow}
        title={myOffer?.status === 'PENDING' ? 'Edit My Offer' : 'Make a Private Offer'}
        avoidKeyboard
      >
        {!offerSubmitted ? (
          <View style={styles.modalBody}>
            <Text style={styles.modalSubheading}>
              Submit a custom purchase offer to {listing.dealer}.
            </Text>

            {/* Offer details */}
            <View style={styles.offerBoxContainer}>
              <Text style={styles.offerLabel}>ASKING PRICE</Text>
              <Text style={styles.askingPriceValue}>{formatPrice(listing.price)}</Text>
            </View>

            {/* Adjuster input */}
            <View style={styles.offerAdjusterContainer}>
              <Text style={styles.offerLabel}>YOUR OFFER</Text>
              <View style={styles.adjusterRow}>
                <IconButton
                  style={styles.adjustBtn}
                  icon={<Ionicons name="remove" size={20} color={Colors.white} />}
                  onPress={() => adjustOffer(-500)}
                  disabled={offerAmount <= OFFER_MIN}
                  accessibilityLabel="Decrease offer by £500"
                />

                <View style={styles.offerAmountInputWrap}>
                  <Text style={styles.offerAmountCurrency}>£</Text>
                  <TextInput
                    style={styles.offerAmountInput}
                    value={offerAmountDraft}
                    onChangeText={handleOfferAmountChange}
                    onBlur={handleOfferAmountBlur}
                    keyboardType="number-pad"
                    placeholder="0"
                    placeholderTextColor={Colors.textSecondary}
                    selectTextOnFocus
                    accessibilityLabel="Your offer amount"
                  />
                </View>

                <IconButton
                  style={styles.adjustBtn}
                  icon={<Ionicons name="add" size={20} color={Colors.white} />}
                  onPress={() => adjustOffer(500)}
                  disabled={offerAmount >= OFFER_MAX}
                  accessibilityLabel="Increase offer by £500"
                />
              </View>
              <Text style={styles.offerRangeHint}>
                Range: {formatPrice(OFFER_MIN)} – {formatPrice(OFFER_MAX)}
              </Text>
              {offerAmount >= OFFER_MAX && (
                <Text style={styles.offerLimitHint}>You've reached the asking price</Text>
              )}
              {offerAmount <= OFFER_MIN && (
                <Text style={styles.offerLimitHint}>
                  Minimum offer is {formatPrice(OFFER_MIN)} — 70% of the asking price
                </Text>
              )}
            </View>

            <View style={styles.offerBoxContainer}>
              <Text style={styles.offerLabel}>MESSAGE TO SELLER · OPTIONAL</Text>
              <TextInput
                style={styles.offerMessageInput}
                value={offerMessage}
                onChangeText={setOfferMessage}
                placeholder="e.g. I can collect this weekend."
                placeholderTextColor={Colors.textSecondary}
                multiline
                maxLength={500}
                textAlignVertical="top"
                accessibilityLabel="Optional message to seller"
              />
              <Text style={styles.offerMessageCount}>{offerMessage.length}/500</Text>
            </View>

            <TouchableOpacity
              style={[styles.submitOfferBtn, isSubmittingOffer && { opacity: 0.7 }]}
              activeOpacity={0.8}
              onPress={handleSubmitOffer}
              disabled={isSubmittingOffer}
            >
              {isSubmittingOffer ? (
                <ActivityIndicator size="small" color={Colors.onAccent} />
              ) : (
                <Text style={styles.submitOfferText}>{myOffer?.status === 'PENDING' ? 'Update Offer' : 'Submit Private Offer'}</Text>
              )}
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.successContainer}>
            <View style={styles.successIconWrapper}>
              <Ionicons name="checkmark" size={32} color={Colors.onAccent} />
            </View>
            <Text style={styles.successTitle}>{myOffer?.status === 'PENDING' ? 'Offer Updated!' : 'Offer Sent!'}</Text>
            <Text style={styles.successSubtitle}>
              We have forwarded your offer of <Text style={styles.boldText}>{formatPrice(offerAmount)}</Text> to {listing.dealer}. They will review and respond to you shortly.
            </Text>
            <TouchableOpacity
              style={styles.successCloseBtn}
              activeOpacity={0.8}
              onPress={closeOfferFlow}
            >
              <Text style={styles.successCloseText}>Close</Text>
            </TouchableOpacity>
          </View>
        )}
      </BottomSheet>

      {/* ENQUIRE MODAL — structured form the buyer fills before chatting */}
      <EnquireModal
        visible={enquireVisible}
        onClose={() => setEnquireVisible(false)}
        listing={{
          id: listing.id,
          make: listing.make,
          model: listing.model,
          year: listing.year,
        }}
        sellerId={listing.seller?.id}
        onSent={async (roomId) => {
          setEnquireVisible(false);
          // Make sure the ChatContext room list has the new/found room before
          // ChatScreen mounts so the header + last message render immediately.
          await refreshRooms();
          navigation.navigate('ChatScreen', { threadId: roomId });
        }}
      />

      {/* HPI CHECKOUT MODAL — hosted Stripe checkout for £9.99 report */}
      <StripeCheckoutModal
        url={hpiCheckoutUrl}
        title="Vehicle History Check Checkout"
        onSuccess={handleHpiCheckoutSuccess}
        onCancel={() => setHpiCheckoutUrl(null)}
        onClose={() => setHpiCheckoutUrl(null)}
      />

      {/* HPI REPORT MODAL */}
      <BottomSheet
        visible={hpiModalVisible}
        onClose={() => setHpiModalVisible(false)}
        maxHeightPercent={85}
      >
        {/* Custom header (with vrm/make/model subline) kept as content —
            BottomSheet's own title row only supports a single line of text. */}
        <View style={styles.modalHeader}>
          <View>
            <Text style={styles.modalTitle}>Vehicle History Report</Text>
            {hpiData && (
              <Text style={{ fontFamily: FontFamily.medium, fontSize: FontSize.xs, color: Colors.textMuted, marginTop: 2 }}>
                {[
                  hpiData.vrm,
                  hpiData.format === 'LEGACY'
                    ? `${hpiData.make ?? ''} ${hpiData.model ?? ''}`.trim()
                    : `${hpiData.report?.vehicle?.make ?? ''} ${hpiData.report?.vehicle?.model ?? ''}`.trim(),
                ].filter(Boolean).join(' · ')}
              </Text>
            )}
          </View>
          <IconButton style={styles.modalCloseBtn} icon={<Ionicons name="close" size={20} color={Colors.white} />} onPress={() => setHpiModalVisible(false)} accessibilityLabel="Close" />
        </View>

        {hpiData && !isReportReady(hpiData) && (
          /* Paid for, not yet produced. Reachable on a perfectly normal live
             listing now that publishing doesn't wait for the report. */
          <View style={{ alignItems: 'center', paddingVertical: 36, paddingHorizontal: 24 }}>
            <Ionicons name="time-outline" size={40} color={Colors.warning} />
            <Text style={[styles.hpiOverallText, { color: Colors.white, marginTop: 14, textAlign: 'center' }]}>
              Report being prepared
            </Text>
            <Text style={[styles.hpiCheckDetail, { textAlign: 'center', marginTop: 8, lineHeight: 18 }]}>
              Our team is compiling the vehicle history report for this car. It&apos;ll appear
              here as soon as it&apos;s ready.
            </Text>
          </View>
        )}

        {hpiData && isReportReady(hpiData) && (
          <ScrollView showsVerticalScrollIndicator={false} style={{ marginTop: 8 }}>
            {hpiError ? <ErrorBanner message={hpiError} /> : null}

            {/* Overall status */}
            <View style={[styles.hpiOverallBanner, { backgroundColor: hpiData.isClear ? Colors.successAlpha08 : Colors.errorAlpha08, borderColor: hpiData.isClear ? Colors.successAlpha25 : Colors.errorAlpha25 }]}>
              <Ionicons name={hpiData.isClear ? 'shield-checkmark' : 'warning'} size={20} color={hpiData.isClear ? Colors.success : Colors.error} />
              <Text style={[styles.hpiOverallText, { color: hpiData.isClear ? Colors.success : Colors.error }]}>
                {hpiData.isClear ? 'NO ISSUES FOUND — Review report' : 'ISSUES DETECTED — Review checks below'}
              </Text>
            </View>

            {/* Legacy OneAutoAPI rows carry their own check shape, with a
                human-written detail line per check. */}
            {hpiData.format === 'LEGACY' && hpiData.checks && Object.entries(hpiData.checks).map(([key, check]: [string, any]) => {
              const labels: Record<string, string> = {
                stolen: 'Stolen Check',
                writeOff: 'Insurance Write-Off',
                scrapped: 'Scrapped',
                financeOutstanding: 'Outstanding Finance',
                plateChange: 'Plate Changes',
                mileageAnomaly: 'Mileage Anomaly',
              };
              return (
                <View key={key} style={styles.hpiCheckRow}>
                  <Ionicons
                    name={check.passed ? 'checkmark-circle' : 'close-circle'}
                    size={18}
                    color={check.passed ? Colors.success : Colors.error}
                  />
                  <View style={styles.hpiCheckText}>
                    <Text style={styles.hpiCheckLabel}>{labels[key] || key}</Text>
                    <Text style={styles.hpiCheckDetail}>{check.detail}</Text>
                  </View>
                </View>
              );
            })}

            {/* Admin-prepared via the structured form — the 11 checks are a
                fixed list, so they render from the definitions rather than
                from whatever keys happen to be present. */}
            {hpiData.format === 'ADMIN' && hpiData.report && HPI_CHECK_DEFINITIONS.map((def) => {
              const entry = hpiData.report!.checks?.[def.key];
              const passed = entry?.passed !== false;
              return (
                <View key={def.key} style={styles.hpiCheckRow}>
                  <Ionicons
                    name={passed ? 'checkmark-circle' : 'close-circle'}
                    size={18}
                    color={passed ? Colors.success : Colors.error}
                  />
                  <View style={styles.hpiCheckText}>
                    <Text style={styles.hpiCheckLabel}>{def.label}</Text>
                    {!passed && entry?.note ? (
                      <Text style={styles.hpiCheckDetail}>{entry.note}</Text>
                    ) : null}
                  </View>
                </View>
              );
            })}

            {/* Uploaded PDF with no structured data behind it — the file is
                the whole report, so there are no rows to show. */}
            {hpiData.format === 'ADMIN' && !hpiData.report && hpiData.hasPdf && (
              <Text style={[styles.hpiCheckDetail, { marginTop: 4, marginBottom: 4, lineHeight: 18 }]}>
                The full vehicle history check is in the report document below.
              </Text>
            )}

            {/* Every admin-prepared report has a PDF — either the uploaded one
                or the branded one rendered from the form data. */}
            {hpiData.format === 'ADMIN' && (
              <TouchableOpacity
                style={styles.hpiViewFullBtn}
                activeOpacity={0.8}
                onPress={handleOpenHpiPdf}
                disabled={hpiPdfLoading}
              >
                {hpiPdfLoading
                  ? <ActivityIndicator size="small" color={Colors.infoBlue} />
                  : <Text style={styles.hpiViewFullText}>Open full report (PDF)</Text>}
                <Ionicons name="download-outline" size={14} color={Colors.infoBlue} accessibilityElementsHidden importantForAccessibility="no" />
              </TouchableOpacity>
            )}

            <Text style={[styles.hpiCheckDetail, { marginTop: 14, lineHeight: 16 }]}>
              CarMazium presents vehicle-history information from a supplied third-party check.
              CarMazium did not originate or independently verify the underlying data.
            </Text>

            <View style={{ height: 20 }} />
          </ScrollView>
        )}
      </BottomSheet>

      {/* DYNAMIC LIVE CHAT MODAL */}
      <BottomSheet
        visible={chatVisible}
        onClose={() => setChatVisible(false)}
        maxHeightPercent={80}
      >
        <>
            {/* Header */}
            <View style={styles.chatHeader}>
              <View style={styles.chatHeaderLeft}>
                <View style={styles.sellerAvatarSmall}>
                  <Text style={styles.sellerAvatarTextSmall}>
                    {getInitials(listing.dealer)}
                  </Text>
                </View>
                <View>
                  <Text style={styles.chatDealerName}>{listing.dealer}</Text>
                  <Text style={styles.chatOnlineStatus}>Active now</Text>
                </View>
              </View>
              <View style={styles.chatHeaderRight}>
                <IconButton style={styles.chatResetBtn} icon={<Ionicons name="refresh" size={16} color={Colors.textFaint} />} onPress={resetChat} accessibilityLabel="Reset conversation" />
                <IconButton style={styles.modalCloseBtn} icon={<Ionicons name="close" size={20} color={Colors.white} />} onPress={() => setChatVisible(false)} accessibilityLabel="Close" />
              </View>
            </View>

            {/* Message History list */}
            <ScrollView
              style={styles.chatScroll}
              contentContainerStyle={styles.chatScrollContent}
              ref={(ref) => ref?.scrollToEnd({ animated: true })}
            >
              {chatMessages.map((msg) => (
                <View
                  key={msg.id}
                  style={[
                    styles.messageBubble,
                    msg.isUser ? styles.userBubble : styles.dealerBubble,
                  ]}
                >
                  <Text style={styles.messageText}>{msg.text}</Text>
                </View>
              ))}

              {isTyping && (
                <View style={[styles.messageBubble, styles.dealerBubble, styles.typingBubble]}>
                  <Text style={styles.typingText}>Dealer is typing...</Text>
                </View>
              )}
            </ScrollView>

            {/* Quick replies footer */}
            <View style={styles.quickRepliesContainer}>
              <ScrollView
                horizontal
        style={Layout.hScroll}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.quickRepliesContent}
              >
                <TouchableOpacity
                  style={styles.quickReplyPill}
                  onPress={() => handleQuickReply("Is this vehicle still available?")}
                >
                  <Text style={styles.quickReplyPillText}>Is this available?</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.quickReplyPill}
                  onPress={() => handleQuickReply("Can I book a test drive?")}
                >
                  <Text style={styles.quickReplyPillText}>Book a test drive</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.quickReplyPill}
                  onPress={() => handleQuickReply("What is the lowest price you would accept?")}
                >
                  <Text style={styles.quickReplyPillText}>Lowest price?</Text>
                </TouchableOpacity>
              </ScrollView>
            </View>
        </>
      </BottomSheet>

      {/* FULLSCREEN PHOTO VIEWER (pinch-to-zoom) */}
      {Platform.OS === 'android' ? <ImageLightbox
        visible={fullscreenVisible} images={images} initialIndex={fullscreenIndex}
        onIndexChange={setFullscreenIndex} onClose={() => setFullscreenVisible(false)}
      /> : <Modal
        visible={fullscreenVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setFullscreenVisible(false)}
      >
        <View style={styles.fullscreenBackdrop}>
          {/* Close button */}
          <IconButton style={[styles.fullscreenCloseBtn, { top: insets.top + 12 }]} icon={<Ionicons name="close" size={22} color={Colors.onAccent} />} onPress={() => setFullscreenVisible(false)} accessibilityLabel="Close" />

          {/* Photo counter */}
          <View
            style={[styles.fullscreenCounter, { top: insets.top + 14 }]}
            accessible
            accessibilityRole="text"
            accessibilityLabel={fullscreenPhotoAccessibilityLabel(fullscreenIndex, totalImages)}
          >
            <Text style={styles.fullscreenCounterText}>{fullscreenPhotoCounter(fullscreenIndex, totalImages)}</Text>
          </View>

          {/* Zoomable image */}
          <GestureDetector gesture={combinedFullscreenGesture}>
            <Animated.View
              style={[styles.fullscreenImageWrap, responsiveStyles.viewport, fullscreenAnimatedStyle]}
              onTouchStart={beginFullscreenTouch}
              onTouchEnd={finishFullscreenTouch}
              onTouchCancel={() => { fullscreenTouchStart.current = null; }}
            >
              <Image
                pointerEvents="none"
                source={{ uri: images[fullscreenIndex] }}
                style={responsiveStyles.fullscreenImage}
                contentFit="contain"
                transition={200}
                cachePolicy="memory-disk"
                placeholderContentFit="cover"
              />
            </Animated.View>
          </GestureDetector>
          {totalImages > 1 && <>
            <TouchableOpacity
              style={[styles.fullscreenArrowButton, styles.fullscreenPrevArrow, fullscreenIndex === 0 && styles.fullscreenArrowDisabled]}
              onPress={() => moveFullscreenBy(-1)}
              disabled={fullscreenIndex === 0}
              accessibilityRole="button"
              accessibilityLabel="Previous vehicle photo"
            >
              <Ionicons name="chevron-back" size={26} color={Colors.onAccent} />
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.fullscreenArrowButton, styles.fullscreenNextArrow, fullscreenIndex >= totalImages - 1 && styles.fullscreenArrowDisabled]}
              onPress={() => moveFullscreenBy(1)}
              disabled={fullscreenIndex >= totalImages - 1}
              accessibilityRole="button"
              accessibilityLabel="Next vehicle photo"
            >
              <Ionicons name="chevron-forward" size={26} color={Colors.onAccent} />
            </TouchableOpacity>
            <View style={[styles.fullscreenHint, { bottom: insets.bottom + 22 }]} pointerEvents="none">
              <Text style={styles.fullscreenHintText}>Swipe left or right to change photos · Pinch to zoom</Text>
            </View>
          </>}
        </View>
      </Modal>}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bgPrimary,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 20,
  },
  // Gallery — spring-snap strip
  galleryContainer: {
    height: GALLERY_HEIGHT,
    backgroundColor: Colors.bgTertiary,
    overflow: 'hidden',
    position: 'relative',
  },
  galleryStrip: {
    flexDirection: 'row',
    width: '100%',
  },
  galleryImageWrap: {
    height: GALLERY_HEIGHT,
  },
  galleryImage: {
    height: GALLERY_HEIGHT,
  },
  pageDots: {
    position: 'absolute',
    bottom: 8,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 5,
    zIndex: 91,
  },
  pageDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.35)',
  },
  pageDotActive: {
    backgroundColor: Colors.onAccent,
    width: 18,
    borderRadius: 3,
  },
  photoCounter: {
    position: 'absolute',
    top: 8, right: 16, zIndex: 102,
    backgroundColor: Colors.blackAlpha75,
    borderRadius: 12, borderWidth: 1, borderColor: Colors.whiteAlpha20,
    minWidth: 75, alignItems: 'center',
    paddingHorizontal: 12, paddingVertical: 8,
  },
  photoCounterText: {
    fontFamily: FontFamily.extraBold,
    fontSize: FontSize.base,
    color: Colors.onAccent,
  },
  floatingHeader: {
    position: 'absolute',
    left: 18,
    right: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    zIndex: 99,
  },
  iconCircleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: Colors.blackAlpha45,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerRightActions: {
    flexDirection: 'row',
    gap: 8,
  },
  // Thumbnails row
  thumbnailRow: {
    position: 'absolute',
    bottom: 12,
    left: 16,
    right: 16,
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    zIndex: 90,
  },
  thumbnailWrapper: {
    width: 48,
    height: 48,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: Colors.whiteAlpha15,
    overflow: 'hidden',
    position: 'relative',
  },
  thumbnailActive: {
    borderColor: Colors.onAccent,
  },
  thumbnailImage: {
    width: '100%',
    height: '100%',
  },
  thumbnailOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  thumbnailOverlayText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.onAccent,
  },
  // Details Block
  detailsBlock: {
    paddingHorizontal: 24,
    paddingTop: 24,
  },
  verifiedHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  colorLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size10,
    color: Colors.textFaint,
    letterSpacing: 1,
  },
  verifiedBadge: {
    backgroundColor: Colors.darkBlue_1e293b,
    borderColor: Colors.infoBlueAlpha30,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  verifiedText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size8,
    color: Colors.infoBlue,
    letterSpacing: 0.5,
  },
  detailBannerChip: {
    alignSelf: 'flex-start',
    backgroundColor: Colors.infoBlueAlpha14,
    borderWidth: 1,
    borderColor: 'rgba(59,130,246,0.35)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    marginTop: 8,
  },
  detailBannerText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.infoBlueLight,
    letterSpacing: 0.3,
  },
  carTitle: {
    fontFamily: FontFamily.extraBold,
    fontSize: FontSize.size26,
    color: Colors.white,
    marginBottom: 6,
  },
  variantLabel: { fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.textSecondary, marginBottom: 8 },
  financeDisclaimer: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textMuted, lineHeight: 18, marginTop: -12, marginBottom: 16 },
  buyerJourneyNote: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.infoBlueAlpha20, backgroundColor: Colors.infoBlueAlpha08, padding: 13, marginBottom: 16 },
  buyerJourneyText: { flex: 1, fontFamily: FontFamily.medium, fontSize: FontSize.xs, color: Colors.textSecondary, lineHeight: 19 },
  ulezWarning: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, backgroundColor: Colors.warningAlpha08, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.warningAlpha20, padding: 12, marginBottom: 16 },
  ulezWarningText: { flex: 1, fontFamily: FontFamily.medium, fontSize: FontSize.xs, color: Colors.warning, lineHeight: 19 },
  extraSpecToggle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 50, paddingHorizontal: 14, borderRadius: Radius.inline, marginBottom: 20, backgroundColor: Colors.bgSecondary, borderWidth: 1, borderColor: Colors.borderHi },
  extraSpecToggleText: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.accent, flex: 1, paddingRight: 10 },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginBottom: 16,
  },
  locationText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
    color: Colors.textFaint,
  },
  priceContainerRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 20,
  },
  priceText: {
    // The hero price is the brand's signature element and was rendering in
    // Poppins like a heading. Prices are mono at heavy weight throughout
    // CarMazium — the design kit's vehicle screen sets this exact treatment.
    ...TextPresets.monoPrice,
    fontSize: FontSize['3xl'],
    color: Colors.white,
  },
  monthlyText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.textFaint,
  },
  linkedAuctionBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 16,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.warning,
    borderRadius: Radius.card,
    ...Elevation.card,
  },
  linkedAuctionText: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.lightYellow,
    lineHeight: 17,
  },
  linkedAuctionCta: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.warning,
    flexShrink: 0,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radius.chip,
    borderWidth: 1.5,
    borderBottomWidth: 3,
    borderColor: Colors.warning,
    backgroundColor: Colors.bgCard,
    overflow: 'hidden',
  },
  vehicleImportBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.vehicleImportYellow,
    borderWidth: 1,
    borderColor: Colors.vehicleImportBorder,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    marginTop: 8,
  },
  vehicleImportBadgeText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.vehicleImportInk,
    letterSpacing: 0.6,
  },
  importedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    backgroundColor: Colors.whiteAlpha06,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
    borderRadius: 20,
    paddingHorizontal: 10,
    paddingVertical: 4,
    marginBottom: 12,
  },
  importedBadgeText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
  },
  // Specs boxes row
  specBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 18,
  },
  specBadgeBox: {
    flexBasis: '47%',
    flexGrow: 1,
    minHeight: 65,
    borderRadius: 12,
    justifyContent: 'center',
    paddingHorizontal: 12,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Elevation.card,
  },
  specBadgeLabel: {
    ...TextPresets.eyebrow,
    fontSize: FontSize.size9,
    color: Colors.textMuted,
    marginBottom: 2,
  },
  specBadgeValue: {
    // Figures in the spec strip are mono, per the kit.
    fontFamily: FontFamily.mono,
    fontSize: FontSize.sm,
    color: Colors.white,
    flexShrink: 1,
  },
  // Sections container
  sectionContainer: {
    marginBottom: 34,
  },
  sectionHeaderTitle: {
    fontFamily: FontFamily.extraBold,
    fontSize: FontSize.size12,
    color: Colors.white,
    letterSpacing: 1.2,
    marginBottom: 16,
  },
  aboutText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size14,
    color: Colors.textSecondary,
    lineHeight: 22,
  },
  // Vehicle Features dropdown
  featuresHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  featuresGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 14,
  },
  featureChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.whiteAlpha04,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha08,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  featureChipText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.textSecondary,
  },
  // Videos
  videoThumbWrap: {
    width: 160,
    height: 90,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: Colors.bgSecondary,
  },
  videoThumb: {
    width: '100%',
    height: '100%',
  },
  videoPlayOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  videoLinkChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 90,
    paddingHorizontal: 16,
    borderRadius: Radius.inline,
    backgroundColor: Colors.bgSecondary,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
  },
  videoLinkText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.accent,
  },
  // Specifications Table Card
  specCardContainer: {
    borderRadius: Radius.card,
    paddingHorizontal: 18,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Elevation.card,
  },
  specRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    height: 52,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
  },
  specRowLabel: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
    color: Colors.textFaint,
  },
  specRowValue: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.white,
    flexShrink: 1,
    textAlign: 'right',
  },
  // ULEZ status is the one spec row worth colouring — it's a cost decision for
  // a London buyer, not a footnote.
  specValueGood: { color: Colors.successLight },
  specValueWarn: { color: Colors.warningLight },
  // Vehicle History Grid
  historyGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  historyBox: {
    borderRadius: Radius.inline,
    justifyContent: 'center',
    paddingHorizontal: 12,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Elevation.card,
    minHeight: 58,
  },
  historyLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size8,
    color: Colors.textFaint,
    marginBottom: 2,
    letterSpacing: 0.5,
  },
  historyValue: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.white,
  },
  greenText: {
    color: Colors.success,
  },
  warnText: {
    color: Colors.warning,
  },
  // Seller Card
  reviewsBlock: {
    marginTop: 10,
    gap: 8,
  },
  reviewsHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 2,
  },
  reviewsTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.white,
    letterSpacing: 0.5,
  },
  reviewsResponse: {
    flexShrink: 1,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size11_5,
    color: Colors.textMuted,
    textAlign: 'right',
  },
  reviewCard: {
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radius.card,
    padding: 14,
    gap: 8,
    ...Elevation.card,
  },
  reviewTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  reviewAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: Colors.bgSurface,
    borderWidth: 1,
    borderColor: Colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reviewAvatarImg: {
    width: '100%',
    height: '100%',
  },
  reviewAvatarText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size11_5,
    color: Colors.textSecondary,
  },
  reviewerName: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.white,
  },
  reviewDate: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size11_5,
    color: Colors.textMuted,
    marginTop: 1,
  },
  reviewStars: {
    flexDirection: 'row',
    gap: 1,
  },
  reviewComment: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    lineHeight: 20,
    color: Colors.textSecondary,
  },
  dealerDetailCard: {
    marginTop: 10,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: Radius.card,
    padding: 16,
    gap: 12,
    ...Elevation.card,
  },
  dealerDescription: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    lineHeight: 21,
    color: Colors.textSecondary,
  },
  dealerMetaRow: {
    gap: 8,
  },
  dealerMetaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  dealerMetaText: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.textMuted,
  },
  dealerWebsiteBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    alignSelf: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: Radius.inline,
    maxWidth: '100%',
    backgroundColor: Colors.bgCard,
    borderWidth: 1.5,
    borderBottomWidth: 3,
    borderColor: Colors.accent,
    ...Elevation.card,
  },
  dealerWebsiteText: {
    flexShrink: 1,
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.accent,
  },
  sellerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.card,
    paddingHorizontal: 16,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Elevation.card,
    minHeight: 68,
  },
  sellerAvatar: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
    backgroundColor: Colors.bgSurface,
    borderColor: Colors.border,
  },
  sellerAvatarText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.white,
    letterSpacing: 0.5,
  },
  sellerInfo: {
    flex: 1,
  },
  sellerNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 2,
  },
  sellerName: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.white,
  },
  blueCheck: {
    marginLeft: 4,
  },
  sellerSubtext: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textFaint,
  },
  sellerChatBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 8,
    backgroundColor: Colors.bgSurface,
    borderColor: Colors.borderHi,
    borderBottomWidth: 2,
  },
  financeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.borderAccent,
    ...Elevation.card,
  },
  financeIconWrapper: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: Colors.deepPink_33111c,
    borderWidth: 1,
    borderColor: Colors.darkPink_521626,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  financeTextContent: {
    flex: 1,
  },
  financeTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.white,
    marginBottom: 2,
  },
  financeSubtext: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textFaint,
  },
  // Green Protection Banner
  protectionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: Colors.deepGreen,
    borderWidth: 1,
    borderColor: Colors.darkGreen,
    borderRadius: Radius.inline,
    padding: 14,
  },
  protectionText: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.midGreen_00d28e,
    lineHeight: 16,
  },

  // Delivery section
  deliveryCard: {
    borderWidth: 1,
    padding: 14,
    marginTop: 12,
    gap: 12,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.accentGreenAlpha30,
    borderRadius: Radius.card,
    ...Elevation.card,
  },
  deliveryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  deliveryIconWrap: {
    width: 34,
    height: 34,
    borderRadius: Radius.inline,
    backgroundColor: Colors.accentGreenAlpha12,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  deliveryTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.accentGreen,
  },
  deliverySubtitle: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.lightGreen_6ee7b7,
    marginTop: 2,
  },
  deliveryFeeWrap: {
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  deliveryFeeLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size8,
    color: Colors.lightGreen_6ee7b7,
    letterSpacing: 0.8,
  },
  deliveryFeeValue: {
    fontFamily: FontFamily.mono,
    fontSize: FontSize.md,
    color: Colors.accentGreen,
  },
  deliveryFeeHint: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size9,
    color: Colors.lightGreen_6ee7b7,
  },
  deliveryRequestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    borderRadius: Radius.inline,
    backgroundColor: Colors.accentGreen,
    minHeight: 44,
    borderBottomWidth: 3,
    borderBottomColor: Colors.accentGreenAlpha30,
    ...Elevation.card,
  },
  deliveryRequestBtnText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.onAccent,
  },
  deliverySuccessRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  deliverySuccessText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.accentGreen,
    flex: 1,
    lineHeight: 17,
  },
  deliveryPendingHint: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.lightGreen_6ee7b7,
    opacity: 0.7,
    lineHeight: 16,
  },
  deliveryDistanceLine: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textSecondary,
  },
  postcodeEntryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: Colors.infoBlueAlpha28,
    backgroundColor: Colors.infoBlueAlpha06,
    borderRadius: Radius.inline,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  postcodeInput: {
    flex: 1,
    fontFamily: FontFamily.mono,
    fontSize: FontSize.sm,
    color: Colors.white,
    paddingVertical: 6,
  },
  postcodeSaveText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.infoBlueLight,
    letterSpacing: 0.3,
  },
  deliveryOutsideRadius: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.errorAlpha08,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.28)',
    borderRadius: Radius.inline,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  deliveryOutsideRadiusText: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.paleRed_f87171,
    lineHeight: 17,
  },

  // Delivery modal fields
  modalSheetSubtitle: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.sm,
    color: Colors.iconMuted,
    lineHeight: 19,
    marginBottom: 16,
  },
  deliveryInputLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.iconMuted,
    letterSpacing: 0.8,
    marginBottom: 6,
    marginTop: 12,
  },
  deliveryInput: {
    backgroundColor: Colors.bgSecondary,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.base,
    color: Colors.white,
  },
  deliveryModalSubmitBtn: {
    height: 50,
    borderRadius: Radius.inline,
    backgroundColor: Colors.accentGreen,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 20,
  },
  deliveryModalSubmitText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.base,
    color: Colors.onAccent,
  },

  // Bottom Sticky Actions Bar
  stickyCTAOuter: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    minHeight: 96,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingTop: 18,
    gap: 14,
  },
  chatButton: {
    width: 52,
    height: 52,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.borderHi,
    backgroundColor: Colors.bgCard,
    justifyContent: 'center',
    alignItems: 'center',
  },
  makeOfferButton: {
    flex: 1,
    minWidth: 0,
    minHeight: 52,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: Radius.inline,
    backgroundColor: Colors.accent,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    // The primary CTA is the one place the design system asks for the red glow.
    ...Elevation.neon,
  },
  makeOfferButtonDisabled: {
    backgroundColor: Colors.whiteAlpha10,
    borderWidth: 1,
    borderColor: Colors.glassBorder,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: Radius.inline,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 4,
    marginBottom: 12,
  },
  statusBannerWarning: {
    backgroundColor: Colors.warningAlpha08,
    borderColor: Colors.warningAlpha30,
  },
  statusBannerSold: {
    backgroundColor: Colors.errorAlpha10, // was a raw rgba literal with an existing token (CROSS-004 lint rule)
    borderColor: 'rgba(239,68,68,0.32)',
  },
  statusBannerText: {
    flex: 1,
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    letterSpacing: 0.2,
  },
  lastOfferTeaser: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  lastOfferTeaserText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
  },
  lastOfferTeaserAmount: {
    fontFamily: FontFamily.bold,
    color: Colors.warning,
  },
  offerStatusChip: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderRadius: Radius.inline,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  offerStatusChipText: {
    flex: 1,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
    lineHeight: 18,
  },
  makeOfferText: {
    flexShrink: 1,
    textAlign: 'center',
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.onAccent,
    letterSpacing: 0.3,
  },
  offerArrow: {
    flexShrink: 0,
    marginLeft: 6,
    marginTop: 1,
  },
  // Modals Styling
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  modalTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.lg,
    color: Colors.white,
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalBody: {
    gap: 16,
  },
  modalSubheading: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
    color: Colors.textFaint,
  },
  offerBoxContainer: {
    backgroundColor: Colors.bgPrimary,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    padding: 14,
  },
  offerLabel: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size9,
    color: Colors.textFaint,
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  askingPriceValue: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xl,
    color: Colors.white,
  },
  offerAdjusterContainer: {
    backgroundColor: Colors.bgPrimary,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    padding: 14,
  },
  adjusterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  offerLimitHint: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size10,
    color: Colors.textFaint,
    textAlign: 'center',
    marginTop: 8,
  },
  offerRangeHint: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size10,
    color: Colors.textMuted,
    textAlign: 'center',
    marginTop: 8,
  },
  adjustBtn: {
    width: 36,
    height: 36,
    borderRadius: Radius.inline,
    backgroundColor: Colors.darkBlue_1c2033,
    borderWidth: 1,
    borderColor: Colors.darkBlue_2b3252,
    justifyContent: 'center',
    alignItems: 'center',
  },
  offerAmountText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize['2xl'],
    color: Colors.white,
  },
  offerAmountInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  offerAmountCurrency: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize['2xl'],
    color: Colors.white,
  },
  offerAmountInput: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize['2xl'],
    color: Colors.white,
    minWidth: 90,
    padding: 0,
    textAlign: 'center',
  },
  offerMessageInput: {
    minHeight: 88,
    borderRadius: Radius.inline,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    backgroundColor: Colors.bgSecondaryAlt,
    color: Colors.white,
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
    lineHeight: 20,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  offerMessageCount: {
    marginTop: 6,
    textAlign: 'right',
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size9,
    color: Colors.textMuted,
  },
  submitOfferBtn: {
    height: 48,
    borderRadius: Radius.inline,
    backgroundColor: Colors.accent,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 10,
  },
  submitOfferText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.onAccent,
  },
  successContainer: {
    alignItems: 'center',
    paddingVertical: 20,
    gap: 12,
  },
  successIconWrapper: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: Colors.success,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  successTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size22,
    color: Colors.white,
  },
  successSubtitle: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
    color: Colors.textFaint,
    textAlign: 'center',
    lineHeight: 20,
    paddingHorizontal: 12,
  },
  boldText: {
    color: Colors.white,
    fontFamily: FontFamily.bold,
  },
  successCloseBtn: {
    height: 44,
    width: '100%',
    borderRadius: Radius.inline,
    backgroundColor: Colors.darkBlue_1c2033,
    borderWidth: 1,
    borderColor: Colors.darkBlue_2b3252,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 16,
  },
  successCloseText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.white,
  },
  // Chat Sheet
  chatHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: Colors.borderSubtle,
  },
  chatHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  sellerAvatarSmall: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: Colors.darkBlue_1c2033,
    borderWidth: 1,
    borderColor: Colors.darkBlue_2b3252,
    justifyContent: 'center',
    alignItems: 'center',
  },
  sellerAvatarTextSmall: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.white,
  },
  chatDealerName: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.white,
  },
  chatOnlineStatus: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size10,
    color: Colors.success,
  },
  chatHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  chatResetBtn: {
    padding: 4,
  },
  chatScroll: {
    flex: 1,
    padding: 16,
  },
  chatScrollContent: {
    gap: 12,
    paddingBottom: 24,
  },
  messageBubble: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    maxWidth: '80%',
  },
  userBubble: {
    backgroundColor: Colors.accent,
    alignSelf: 'flex-end',
    borderBottomRightRadius: 2,
  },
  dealerBubble: {
    backgroundColor: Colors.deepBlue_1a1a24,
    borderWidth: 1,
    borderColor: Colors.borderSubtle,
    alignSelf: 'flex-start',
    borderBottomLeftRadius: 2,
  },
  messageText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.sm,
    color: Colors.white,
    lineHeight: 18,
  },
  typingBubble: {
    opacity: 0.8,
  },
  typingText: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.xs,
    color: Colors.textFaint,
    fontStyle: 'italic',
  },
  quickRepliesContainer: {
    borderTopWidth: 1,
    borderTopColor: Colors.borderSubtle,
    paddingVertical: 12,
    backgroundColor: Colors.bgPrimary,
  },
  quickRepliesContent: {
    paddingHorizontal: 16,
    gap: 8,
  },
  quickReplyPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: Colors.darkBlue_1c2033,
    borderWidth: 1,
    borderColor: Colors.darkBlue_2b3252,
  },
  quickReplyPillText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size12,
    color: Colors.white,
  },

  // HPI Report button
  hpiReportBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: Radius.inline, padding: 14,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Elevation.card,
    borderBottomWidth: 3,
  },
  hpiButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: Radius.inline, padding: 14,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Elevation.card,
    borderBottomWidth: 3,
  },
  hpiReportLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  hpiIconBg: {
    width: 34, height: 34, borderRadius: Radius.inline, backgroundColor: Colors.infoBlueAlpha12,
    alignItems: 'center', justifyContent: 'center',
  },
  hpiReportTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.white },
  hpiReportSub: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 2 },

  // HPI inline card (shown after payment)
  hpiViewFullBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.chip,
    borderWidth: 1.5,
    borderBottomWidth: 3,
    borderColor: Colors.infoBlue,
    backgroundColor: Colors.bgCard,
    overflow: 'hidden',
    alignSelf: 'flex-start',
  },
  hpiViewFullText: {
    fontFamily: FontFamily.bold, fontSize: FontSize.size12, color: Colors.infoBlue,
  },

  // Finance calculator body
  financeCalcBody: { borderRadius: Radius.inline, padding: 16, marginTop: 8, marginBottom: 12,
    backgroundColor: Colors.bgCard,
    borderWidth: 1,
    borderColor: Colors.border,
    ...Elevation.card,
  },
  calcRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  calcLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.textSecondary, letterSpacing: 1 },
  calcValue: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.white },
  depositStepsRow: { flexDirection: 'row', gap: 8 },
  depositStep: {
    flex: 1, borderRadius: 8,
    borderWidth: 1, alignItems: 'center', justifyContent: 'center',
    minHeight: 34,
    backgroundColor: Colors.bgCard,
    borderColor: Colors.borderHi,
    borderBottomWidth: 2,
  },
  depositStepActive: { backgroundColor: Colors.accent, borderColor: Colors.accent, borderBottomColor: Colors.accentDark },
  depositStepText: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.textSecondary },
  depositStepTextActive: { color: Colors.onAccent },
  calcResult: {
    marginTop: 16, backgroundColor: Colors.whiteAlpha03, borderRadius: Radius.inline,
    borderWidth: 1, borderColor: Colors.whiteAlpha06, padding: 16, alignItems: 'center',
  },
  calcResultLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size9, color: Colors.textSecondary, letterSpacing: 1, marginBottom: 6 },
  calcResultValue: { fontFamily: FontFamily.bold, fontSize: FontSize['3xl'], color: Colors.white },
  calcResultSub: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary, marginTop: 4, textAlign: 'center' },
  financeApplyBtn: {
    marginTop: 14, borderRadius: Radius.inline,
    borderColor: Colors.accent, alignItems: 'center', justifyContent: 'center',
    minHeight: 44,
    backgroundColor: Colors.bgCard,
    borderWidth: 1.5,
    borderBottomWidth: 3,
    ...Elevation.card,
  },
  financeApplyBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.accent, letterSpacing: 0.5 },

  // HPI Modal
  hpiOverallBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: Radius.inline, borderWidth: 1, padding: 14, marginBottom: 16,
  },
  hpiOverallText: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, flex: 1 },
  hpiCheckRow: {
    flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 12,
    borderBottomWidth: 1, borderBottomColor: Colors.whiteAlpha04,
  },
  hpiCheckText: { flex: 1 },
  hpiCheckLabel: { fontFamily: FontFamily.semiBold, fontSize: FontSize.sm, color: Colors.white, marginBottom: 2 },
  hpiCheckDetail: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary, lineHeight: 16 },

  // Finance calculator (ported from web)
  calcRowSpaced: { marginTop: 14 },
  aprStepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  aprStepBtn: {
    width: 30, height: 30, borderRadius: Radius.chip,
    borderWidth: 1, borderColor: Colors.whiteAlpha08,
    alignItems: 'center', justifyContent: 'center',
  },
  financeResultBox: {
    alignItems: 'center',
    borderRadius: Radius.inline,
    borderWidth: 1,
    padding: 16,
    marginTop: 16,
    gap: 6,
    backgroundColor: Colors.bgSurface,
    borderColor: Colors.border,
  },
  financeResultValue: {
    ...TextPresets.monoPrice,
    color: Colors.textPrimary,
  },
  financeResultTotal: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.xs,
    color: Colors.success,
  },
  financeEnquiryBtn: {
    alignSelf: 'stretch',
    marginTop: 8,
    backgroundColor: Colors.accent,
    borderRadius: Radius.inline,
    paddingVertical: 12,
    alignItems: 'center',
    borderBottomWidth: 3,
    borderBottomColor: Colors.accentDark,
    ...Elevation.neon,
  },
  financeEnquiryText: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.sm,
    color: Colors.onAccent,
  },
  financeCalcDisclaimer: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    textAlign: 'center',
    marginTop: 12,
    lineHeight: 16,
  },

  // Fullscreen photo viewer
  fullscreenBackdrop: {
    flex: 1,
    backgroundColor: Colors.black,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullscreenCloseBtn: {
    position: 'absolute',
    left: 20,
    zIndex: 99,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: Colors.whiteAlpha10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fullscreenCounter: {
    position: 'absolute',
    right: 20,
    zIndex: 110,
    backgroundColor: Colors.blackAlpha75,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha20,
    paddingHorizontal: 16,
    paddingVertical: 10,
    minWidth: 80,
    alignItems: 'center',
  },
  fullscreenCounterText: {
    fontFamily: FontFamily.extraBold,
    fontSize: FontSize.lg,
    color: Colors.onAccent,
  },
  fullscreenArrowButton: {
    position: 'absolute',
    top: '48%',
    zIndex: 105,
    width: 44, height: 50,
    borderRadius: 15,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: Colors.blackAlpha75,
    borderWidth: 1, borderColor: Colors.whiteAlpha20,
  },
  fullscreenPrevArrow: { left: 12 },
  fullscreenNextArrow: { right: 12 },
  fullscreenArrowDisabled: { opacity: 0.25 },
  fullscreenHint: {
    position: 'absolute', left: 25, right: 25,
    zIndex: 101, alignItems: 'center',
  },
  fullscreenHintText: {
    color: Colors.onAccent, fontSize: FontSize.sm,
    fontFamily: FontFamily.medium, textAlign: 'center',
  },
  fullscreenImageWrap: {
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
});
