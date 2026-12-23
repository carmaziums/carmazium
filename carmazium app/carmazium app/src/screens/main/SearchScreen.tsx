import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, TextInput, ScrollView, TouchableOpacity,
  StatusBar, Dimensions, ActivityIndicator, FlatList,
  RefreshControl, Switch, KeyboardAvoidingView, Platform, Alert,
} from 'react-native';
import { Ionicons } from '@/components/BrandIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { LinearGradient } from 'expo-linear-gradient';
import { CarListing } from '../../data/listings';
import { searchMakes, searchModels, searchVariants, VehicleSearchOption } from '../../data/vehicleSearchOptions';
import { VEHICLE_FEATURE_GROUPS } from '../../data/vehicleFeatures';
import { searchListings, getFeaturedListings, getMakeCounts, getVehicleSearchOptions } from '../../lib/listingsApi';
import { ListPickerSheet } from '../../components/filters/ListPickerSheet';
import { EXTERIOR_GRADE_OPTIONS } from '../../lib/exteriorGrade';
import { naturalLanguageSearch } from '../../lib/aiApi';
import { HorizontalVehicleCard } from '../../components/HorizontalVehicleCard';
import { BottomSheet } from '../../components/BottomSheet';
import { useLocation } from '../../context/LocationContext';
import { Colors, themeStatusBarStyle } from '../../constants/colors';
import { getBodyTypeIcon } from '../../constants/bodyTypes';
import {FontFamily, FontSize } from '../../constants/typography';
import { Elevation, Radius } from '../../constants/spacing';
import { MainStackParamList } from '../../navigation/MainStackNavigator';
import { PrimaryCTA } from '../../components/PrimaryCTA';
import { Skeleton } from '../../components/ui/Skeleton';
import { EmptyState } from '../../components/ui/EmptyState';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useAuthStore } from '../../store/authStore';

import { IconButton } from '../../components/IconButton';
import { WebsiteTopBar } from '../../components/WebsiteTopBar';
import { Button } from '../../components/Button';
import { retailResultSections } from '../../lib/retailResultSections';
import { Layout } from '../../constants/layout';
type NavProp = NativeStackNavigationProp<MainStackParamList>;

const { width: SW } = Dimensions.get('window');

// Matches the listing form's service history options (backend serviceHistories).
const SERVICE_HISTORY_OPTS = [
  { id: 'FULL_MAIN_DEALER', label: 'Full main dealer' },
  { id: 'FULL_INDEPENDENT', label: 'Full independent' },
  { id: 'PARTIAL', label: 'Partial' },
  { id: 'NONE', label: 'None' },
];

// ─── Quick filter chips ───────────────────────────────────────────────────────

interface QuickFilter {
  id: string;
  label: string;
  params: {
    maxPrice?: number;
    fuelType?: string;
    bodyType?: string;
    minYear?: number;
    transmission?: string;
  };
}

const QUICK_FILTERS: QuickFilter[] = [
  { id: 'all',       label: 'All',          params: {} },
  { id: 'u15k',      label: 'Under £15k',   params: { maxPrice: 15000 } },
  { id: 'u30k',      label: 'Under £30k',   params: { maxPrice: 30000 } },
  { id: 'electric',  label: 'Electric',     params: { fuelType: 'ELECTRIC' } },
  { id: 'hybrid',    label: 'Hybrid',       params: { fuelType: 'HYBRID' } },
  { id: 'suv',       label: 'SUVs',         params: { bodyType: 'SUV' } },
  { id: 'sedan',     label: 'Sedan',        params: { bodyType: 'SEDAN' } },
  { id: 'new',       label: '2020+',        params: { minYear: 2020 } },
  { id: 'manual',    label: 'Manual',       params: { transmission: 'MANUAL' } },
];

// The ten shown before any search is typed. The full list is CAR_MAKES (71
// entries, byte-identical to web's `src/lib/carData.ts` — checked, no
// difference in either direction), which mobile already shipped and this screen
// simply never used: any make outside these ten was unfilterable (BUY-007).
// Web solves the same problem with a text input over a datalist; this is the
// native equivalent.
const POPULAR_MAKES = ['BMW', 'Audi', 'Mercedes-Benz', 'Volkswagen', 'Ford', 'Toyota', 'Honda', 'Porsche', 'Land Rover', 'Tesla'];
// Display labels only — the backend's FuelType enum uses different casing/wording
// for several of these ('Plug-in Hybrid' -> 'PLUGIN_HYBRID', 'Hydrogen' ->
// 'HYDROGEN_CELL', etc.), so FUEL_MAP below must run before any of these reach the
// network. Mirrors web's src/app/search/page.tsx FUEL_MAP exactly (mobile-
// production-readiness-plan.md F10 — mobile used to send these labels raw, which
// silently matched nothing since Prisma enum comparison is exact-match).
const FUELS = [
  'Petrol', 'Diesel', 'Hybrid', 'Plug-in Hybrid', 'Electric',
  'LPG', 'Hydrogen', 'Bi Fuel', 'Natural Gas',
  'Petrol Hybrid', 'Diesel Hybrid', 'Petrol Plug-in Hybrid', 'Diesel Plug-in Hybrid', 'Unlisted',
];
const FUEL_MAP: Record<string, string> = {
  'Petrol': 'PETROL', 'Diesel': 'DIESEL', 'Hybrid': 'HYBRID', 'Electric': 'ELECTRIC',
  'Plug-in Hybrid': 'PLUGIN_HYBRID', 'LPG': 'LPG', 'Hydrogen': 'HYDROGEN_CELL',
  'Bi Fuel': 'BI_FUEL', 'Natural Gas': 'NATURAL_GAS', 'Petrol Hybrid': 'PETROL_HYBRID',
  'Diesel Hybrid': 'DIESEL_HYBRID', 'Petrol Plug-in Hybrid': 'PETROL_PLUGIN_HYBRID',
  'Diesel Plug-in Hybrid': 'DIESEL_PLUGIN_HYBRID', 'Unlisted': 'UNLISTED',
};
// Icons sourced from the shared body-type set (src/constants/bodyTypes.ts) so
// Home/Search/Sell all show identical icons per body type (mobile-ui-ux-audit.md §C6).
// `id` values are the real backend BodyType enum members (mobile-production-
// readiness-plan.md F11 — used to contain invented 'SALOON'/'PICKUP' values that
// 400'd against the backend, and was missing 5 of the 13 real body types).
const BODY_TYPES = [
  { id: 'SUV', label: 'SUV', icon: getBodyTypeIcon('SUV') },
  { id: 'SEDAN', label: 'Sedan', icon: getBodyTypeIcon('SEDAN') },
  { id: 'HATCHBACK', label: 'Hatchback', icon: getBodyTypeIcon('HATCHBACK') },
  { id: 'ESTATE', label: 'Estate', icon: getBodyTypeIcon('ESTATE') },
  { id: 'STATION_WAGON', label: 'Station Wagon', icon: getBodyTypeIcon('STATION_WAGON') },
  { id: 'COUPE', label: 'Coupé', icon: getBodyTypeIcon('COUPE') },
  { id: 'SPORTS_CAR', label: 'Sports Car', icon: getBodyTypeIcon('SPORTS_CAR') },
  { id: 'CONVERTIBLE', label: 'Convertible', icon: getBodyTypeIcon('CONVERTIBLE') },
  { id: 'CROSSOVER', label: 'Crossover', icon: getBodyTypeIcon('CROSSOVER') },
  { id: 'MINIVAN', label: 'Minivan', icon: getBodyTypeIcon('MINIVAN') },
  { id: 'MPV', label: 'MPV', icon: getBodyTypeIcon('MPV') },
  { id: 'VAN', label: 'Van', icon: getBodyTypeIcon('VAN') },
  { id: 'CARAVAN', label: 'Caravan', icon: getBodyTypeIcon('CARAVAN') },
  { id: 'CAMPERVAN', label: 'Campervan', icon: getBodyTypeIcon('CAMPERVAN') },
  { id: 'PICKUP_TRUCK', label: 'Pickup Truck', icon: getBodyTypeIcon('PICKUP_TRUCK') },
];
const SORT_OPTIONS = [
  { id: 'newest', label: 'Newest first' },
  { id: 'price_asc', label: 'Price: low → high' },
  { id: 'price_desc', label: 'Price: high → low' },
  { id: 'mileage_asc', label: 'Mileage: low → high' },
  { id: 'mileage_desc', label: 'Mileage: high → low' },
  { id: 'year_asc', label: 'Year: oldest first' },
  { id: 'year_desc', label: 'Year: newest first' },
];
const CURRENT_YEAR = new Date().getFullYear();
const YEAR_OPTS = ['Any', '1990', '2000', '2010', '2015', '2018', ...Array.from(
  { length: CURRENT_YEAR - 2019 + 1 }, (_, i) => String(2019 + i),
)];
const YEAR_OPTS_MAX = YEAR_OPTS;
const MILES_OPTS = ['Any', '10k', '20k', '30k', '40k', '60k', '80k', '100k'];
const MILES_OPTS_MIN = ['Any', '5k', '10k', '20k', '30k', '40k', '60k', '80k'];
// Seller-reported condition is independent of automatically calculated exterior grade.
const CONDITIONS = [
  { id: 'EXCELLENT', label: 'Excellent' },
  { id: 'GOOD',      label: 'Good' },
  { id: 'FAIR',      label: 'Fair' },
  { id: 'POOR',      label: 'Poor' },
];

const WRITE_OFF_OPTIONS = [
  { id: 'NONE', label: 'No write-off declared' },
  { id: 'CAT_S', label: 'Cat S — structural' },
  { id: 'CAT_N', label: 'Cat N — non-structural' },
  { id: 'CAT_C', label: 'Cat C — historical' },
  { id: 'CAT_D', label: 'Cat D — historical' },
  { id: 'CAT_A', label: 'Cat A — auction salvage' },
  { id: 'CAT_B', label: 'Cat B — auction salvage' },
];

// Values are `TransmissionType` members (`backend/prisma/schema.prisma:49-56`);
// labels are display-only. Mobile used to send `SEMI_AUTO`, which is **not** a
// member of that enum — and `transmissions` has `@IsArray()` but no per-item
// `@IsEnum` (`listing-filter.dto.ts:92-96`), so the bad value passed validation
// and reached Prisma unchecked. `CVT` was missing entirely, making CVT vehicles
// unreachable through this filter (BUY-006).
const TRANSMISSIONS = [
  { id: 'AUTOMATIC',      label: 'Automatic' },
  { id: 'MANUAL',         label: 'Manual' },
  { id: 'SEMI_AUTOMATIC', label: 'Semi-Automatic' },
  { id: 'CVT',            label: 'CVT' },
];
// Mirrors web's src/app/search/page.tsx exactly — same doors/seats quick-select
// values, same Euro Standard options, same 18-item features checklist.
const DOOR_OPTS = ['2', '3', '4', '5'];
const SEAT_OPTS = ['2', '4', '5', '7'];
const EURO_OPTIONS = [
  { value: 'EURO_4', label: 'Euro 4' },
  { value: 'EURO_5', label: 'Euro 5' },
  { value: 'EURO_6', label: 'Euro 6' },
  { value: 'EURO_6D', label: 'Euro 6d' },
];
// Radius is now applied by the backend across the full inventory before
// pagination, matching web and giving accurate counts.
const DISTANCE_CHIPS = [10, 25, 50, 100, 200];

// ─── Screen ───────────────────────────────────────────────────────────────────

export const SearchScreen: React.FC = () => {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NavProp>();
  const route = useRoute<any>();
  const { postcode: userPostcode, latitude: userLat, longitude: userLng, setPostcode: saveUserPostcode } = useLocation();

  // ── Search state ──
  const [query, setQuery] = useState('');
  const [quickFilter, setQuickFilter] = useState<string>(
    (route.params?.bodyType || route.params?.fuelType || route.params?.maxPrice) ? 'custom' : 'all'
  );
  const [sortId, setSortId] = useState(route.params?.sortBy ?? 'newest');
  const [showSortMenu, setShowSortMenu] = useState(false);

  // ── Filter modal state ──
  const [filterOpen, setFilterOpen] = useState(false);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [selectedMakes, setSelectedMakes] = useState<string[]>([]);
  const [makeQuery, setMakeQuery] = useState('');
  const [picker, setPicker] = useState<null | 'make' | 'model' | 'variant'>(null);
  const [stockOptions, setStockOptions] = useState<VehicleSearchOption[]>([]);
  useEffect(() => { void getVehicleSearchOptions().then(setStockOptions); }, []);
  const [makeCounts, setMakeCounts] = useState<Record<string, number>>({});
  useEffect(() => { void getMakeCounts().then(setMakeCounts); }, []);
  const [showAllMakes, setShowAllMakes] = useState(false);
  const [featureQuery, setFeatureQuery] = useState('');
  const [minPrice, setMinPrice] = useState(0);
  const [maxPrice, setMaxPrice] = useState<number | null>(route.params?.maxPrice != null ? Number(route.params.maxPrice) : null);
  const [selectedBody, setSelectedBody] = useState<string>(route.params?.bodyType ?? '');
  const [selectedFuels, setSelectedFuels] = useState<string[]>(
    route.params?.fuelType ? [route.params.fuelType] : []
  );
  const [minYear, setMinYear] = useState<string>(
    route.params?.minYear ? String(route.params.minYear) : 'Any'
  );
  const [maxYear, setMaxYear] = useState('Any');
  const [minMiles, setMinMiles] = useState('Any');
  const [maxMiles, setMaxMiles] = useState('Any');
  const [transmissions, setTransmissions] = useState<string[]>([]);
  // New filter dimensions
  const [conditions, setConditions] = useState<string[]>([]);
  const [exteriorGrades, setExteriorGrades] = useState<number[]>([]);
  const [writeOffCategories, setWriteOffCategories] = useState<string[]>([]);
  // Match web's three-state ULEZ filter: Any / compliant / not compliant.
  const [ulezCompliant, setUlezCompliant] = useState<'' | 'yes' | 'no'>('');
  const [minBhp, setMinBhp] = useState('');
  const [maxBhp, setMaxBhp] = useState('');
  const [minEngine, setMinEngine] = useState('');
  const [maxEngine, setMaxEngine] = useState('');
  const [maxCo2, setMaxCo2] = useState('');
  const [minCombinedMpg, setMinCombinedMpg] = useState('');
  const [maxZeroTo60Mph, setMaxZeroTo60Mph] = useState('');
  const [driveTypeFilter, setDriveTypeFilter] = useState('');
  const [deliveryAvailable, setDeliveryAvailable] = useState(false);
  const [sellerType, setSellerType] = useState<'' | 'DEALER' | 'PRIVATE'>('');
  // Public marketplace defaults to Cars on both web and mobile.
  const [vehicleType, setVehicleType] = useState<'' | 'CAR' | 'HGV' | 'MOTORCYCLE'>('CAR');
  const makeOptions = React.useMemo(() => searchMakes(stockOptions, vehicleType), [stockOptions, vehicleType]);
  const [locationFilter, setLocationFilter] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [variantFilter, setVariantFilter] = useState('');
  const [colorFilter, setColorFilter] = useState('');
  const [minDoors, setMinDoors] = useState('');
  const [minSeats, setMinSeats] = useState('');
  // Saved DVLA snapshot + seller-declared history (backend: motValid,
  // taxedOnly, serviceHistories, maxOwners).
  const [motValid, setMotValid] = useState(false);
  const [taxedOnly, setTaxedOnly] = useState(false);
  const [serviceHistories, setServiceHistories] = useState<string[]>([]);
  const [maxOwners, setMaxOwners] = useState<number | null>(null);
  const [euroStandard, setEuroStandard] = useState('');
  const [selectedFeatures, setSelectedFeatures] = useState<string[]>([]);
  // Tri-state: '' = any, 'yes' = imported only, 'no' = explicitly hide
  // imported cars (was a plain boolean toggle with no way to exclude imports).
  const [isImported, setIsImported] = useState<'' | 'yes' | 'no'>('');
  const [maxDistanceMi, setMaxDistanceMi] = useState<number | null>(null);
  const [postcodeInput, setPostcodeInput] = useState('');
  const [postcodeSaving, setPostcodeSaving] = useState(false);
  const [distancePickerVisible, setDistancePickerVisible] = useState(false);
  // AI search state
  const [aiModalVisible, setAiModalVisible] = useState(false);
  const [aiQuery, setAiQuery] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiExplanation, setAiExplanation] = useState<string | null>(null);

  // ── Results state ──
  const [listings, setListings] = useState<CarListing[]>([]);
  const [featured,setFeatured]=useState<CarListing[]>([]);
  const resultList=useRef<FlatList<CarListing>>(null);
  useEffect(()=>{let active=true;getFeaturedListings().then(items=>{if(active)setFeatured(items);});return()=>{active=false;};},[]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [searchError, setSearchError] = useState<string | null>(null);
  // Ignore responses from earlier filter selections to prevent stale vehicle cards.
  const activeSearchRequest = useRef(0);
  const requestedPage = useRef(1);

  // Stable id-keyed press handler so HorizontalVehicleCard's React.memo isn't busted by a
  // fresh closure every render (mobile-audit.md P4) — looked up via ref so its identity
  // never changes, including across pagination.
  const listingsRef = useRef<CarListing[]>([]);
  useEffect(() => { listingsRef.current = [...featured,...listings]; }, [listings,featured]);
  const handleCardPress = useCallback((id: string) => {
    const item = listingsRef.current.find(l => l.id === id);
    if (!item) return;
    // Auction search cards must land in the live auction room, never the
    // retail offer/price screen. Keep the retail route unchanged.
    if (item.listingType === 'AUCTION' && item.auction?.id) {
      navigation.navigate('LiveAuctionDetailed', { listing: { ...item, auctionId: item.auction.id } });
    } else {
      navigation.navigate('VehicleDetail', { listing: item });
    }
  }, [navigation]);
  const renderListingItem = useCallback(
    ({ item }: { item: CarListing }) => <HorizontalVehicleCard listing={item} onPress={handleCardPress} onWarranty={item.status==='ACTIVE'&&item.listingType==='CLASSIFIED'?()=>navigation.navigate('Warranty',{listingId:item.id}):undefined}/>,
    [handleCardPress,navigation],
  );

  const debounceRef = useRef<any>(null);

  // When navigating to this screen from Home with params (e.g. pill chips), apply
  // new filters even if the tab was already mounted. The _t timestamp ensures this
  // fires on repeated taps of the same pill.
  useEffect(() => {
    const p = route.params as any;
    if (!p?._t) return;
    applySearchParams(p.aiFilters ?? p);
    setAiExplanation(p.aiExplanation ?? null);
  // Previously exempted hook dependency checks; no exemption needed
  }, [(route.params as any)?._t]);

  // ── Build API params ──

  function buildParams(p = 1) {
    const qf = QUICK_FILTERS.find(f => f.id === quickFilter);
    const parseMi = (value: string) => {
      if (!value || value === 'Any') return undefined;
      const number = Number(value.replace(/k$/i, '')) * (/k$/i.test(value) ? 1000 : 1);
      return Number.isFinite(number) && number >= 0 ? number : undefined;
    };
    return {
      search: query.trim() || undefined,
      make: selectedMakes.length === 1 ? selectedMakes[0] : undefined,
      makes: selectedMakes.length > 1 ? selectedMakes : undefined,
      model: modelFilter.trim() || undefined,
      variant: variantFilter.trim() || undefined,
      vehicleType: vehicleType || undefined,
      location: locationFilter.trim() || undefined,
      maxPrice: maxPrice ?? qf?.params.maxPrice,
      minPrice: minPrice > 0 ? minPrice : undefined,
      bodyType: selectedBody || qf?.params.bodyType,
      // Was selectedFuels[0] — selecting 2+ fuel chips silently ignored
      // everything past the first. fuelTypes sends the full selection; the
      // quick-filter fallback only applies when nothing was explicitly picked.
      // Translate display labels to backend enum values (F10) — selectedFuels
      // holds labels (e.g. 'Plug-in Hybrid') since that's what the chip UI and
      // any nav-param seed (route.params?.fuelType) both use.
      fuelTypes: selectedFuels.length ? selectedFuels.map(f => FUEL_MAP[f] ?? f) : undefined,
      fuelType: selectedFuels.length ? undefined : qf?.params.fuelType,
      minYear: minYear !== 'Any' && /^\d{4}$/.test(minYear) ? parseInt(minYear) : qf?.params.minYear,
      maxYear: maxYear !== 'Any' && /^\d{4}$/.test(maxYear) ? parseInt(maxYear) : undefined,
      minMileage: parseMi(minMiles),
      maxMileage: parseMi(maxMiles),
      conditions: conditions.length ? conditions : undefined,
      maxDistanceMi: maxDistanceMi != null && userLat != null && userLng != null ? maxDistanceMi : undefined,
      originLatitude: maxDistanceMi != null && userLat != null && userLng != null ? userLat : undefined,
      originLongitude: maxDistanceMi != null && userLat != null && userLng != null ? userLng : undefined,
      exteriorGrades: exteriorGrades.length ? exteriorGrades : undefined,
      writeOffCategories: writeOffCategories.length ? writeOffCategories : undefined,
      transmissions: transmissions.length ? transmissions : qf?.params.transmission ? [qf.params.transmission] : undefined,
      ulezCompliant: ulezCompliant === 'yes' ? true : ulezCompliant === 'no' ? false : undefined,
      minBhp: minBhp ? parseInt(minBhp) : undefined,
      maxBhp: maxBhp ? parseInt(maxBhp) : undefined,
      minEngine: minEngine ? parseInt(minEngine) : undefined,
      maxEngine: maxEngine ? parseInt(maxEngine) : undefined,
      maxCo2: maxCo2 ? parseInt(maxCo2) : undefined,
      minCombinedMpg: minCombinedMpg ? parseFloat(minCombinedMpg) : undefined,
      maxZeroTo60Mph: maxZeroTo60Mph ? parseFloat(maxZeroTo60Mph) : undefined,
      driveType: driveTypeFilter || undefined,
      deliveryAvailable: deliveryAvailable ? true : undefined,
      sellerType: sellerType || undefined,
      color: colorFilter.trim() || undefined,
      minDoors: minDoors ? parseInt(minDoors) : undefined,
      minSeats: minSeats ? parseInt(minSeats) : undefined,
      motValid: motValid || undefined,
      taxedOnly: taxedOnly || undefined,
      serviceHistories: serviceHistories.length ? serviceHistories : undefined,
      maxOwners: maxOwners ?? undefined,
      euroStandard: euroStandard || undefined,
      features: selectedFeatures.length ? selectedFeatures : undefined,
      isImported: isImported === 'yes' ? true : isImported === 'no' ? false : undefined,
      sortBy: sortId,
      page: p,
      limit: 10,
    };
  }

  const fetch = useCallback(async (reset = true, targetPage?:number) => {
    const requestId = ++activeSearchRequest.current;
    if (reset) setLoading(true);
    else setLoadingMore(true);
    const p = reset ? 1 : targetPage ?? page;
    requestedPage.current = p;
    try {
      setSearchError(null);
      if (maxDistanceMi != null && (userLat == null || userLng == null)) {
        if (reset) { setListings([]); setTotal(0); setHasMore(false); setSearchError('Enter a valid postcode to use the distance filter.'); }
        return;
      }
      const { listings: items, total: t } = await searchListings({ ...buildParams(p), strictErrors: true });
      if (requestId !== activeSearchRequest.current) return;
      setListings(items);setPage(p);setTotal(t);
      setHasMore(p * 10 < t);
      if(!reset)resultList.current?.scrollToOffset({offset:0,animated:true});
    } catch {
      if (requestId !== activeSearchRequest.current) return;
      // A network/API error must never masquerade as zero matching cars.
      setSearchError('Could not load retail listings. Check your connection and try again.');
      if (reset) { setListings([]); setTotal(0); setHasMore(false); }
    } finally {
      if (requestId === activeSearchRequest.current) {
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    }
  // Previously exempted hook dependency checks; no exemption needed
  }, [query, quickFilter, sortId, selectedMakes, minPrice, maxPrice, selectedBody, selectedFuels, minYear, maxYear, minMiles, maxMiles, transmissions, conditions, exteriorGrades, writeOffCategories, ulezCompliant, minBhp, maxBhp, minEngine, maxEngine, maxCo2, minCombinedMpg, maxZeroTo60Mph, driveTypeFilter, deliveryAvailable, sellerType, vehicleType, locationFilter, modelFilter, variantFilter, colorFilter, minDoors, minSeats, motValid, taxedOnly, serviceHistories, maxOwners, euroStandard, selectedFeatures, isImported, maxDistanceMi, userLat, userLng, page]);

  // The instant filter effect already loads the initial catalogue once.
  // Text query: debounce to avoid hitting the API on every keystroke.
  // All other filter/sort changes are instant (fired by the non-text useEffect below).
  const queryEffectMounted = useRef(false);
  useEffect(() => {
    if (!queryEffectMounted.current) {
      queryEffectMounted.current = true;
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => fetch(true), 350);
    return () => clearTimeout(debounceRef.current);
  // Previously exempted hook dependency checks; no exemption needed
  }, [query]);

  // Instant re-fetch when any filter/sort state changes (not debounced).
  useEffect(() => {
    fetch(true);
  // Previously exempted hook dependency checks; no exemption needed
  }, [quickFilter, sortId, selectedMakes, minPrice, maxPrice, selectedBody, selectedFuels, minYear, maxYear, minMiles, maxMiles, transmissions, conditions, exteriorGrades, writeOffCategories, ulezCompliant, minBhp, maxBhp, minEngine, maxEngine, maxCo2, minCombinedMpg, maxZeroTo60Mph, driveTypeFilter, deliveryAvailable, sellerType, vehicleType, locationFilter, modelFilter, variantFilter, colorFilter, minDoors, minSeats, motValid, taxedOnly, serviceHistories, maxOwners, euroStandard, selectedFeatures, isImported, maxDistanceMi, userLat, userLng]);

  const onRefresh = () => { setRefreshing(true); fetch(true); };

  // Active filter count
  const filterCount = [
    !!query.trim(),
    selectedMakes.length > 0,
    minPrice > 0 || maxPrice != null,
    !!selectedBody,
    selectedFuels.length > 0,
    minYear !== 'Any',
    maxYear !== 'Any',
    minMiles !== 'Any',
    maxMiles !== 'Any',
    transmissions.length > 0,
    conditions.length > 0,
    exteriorGrades.length > 0,
    writeOffCategories.length > 0,
    !!ulezCompliant,
    !!minBhp || !!maxBhp,
    !!minEngine || !!maxEngine,
    !!maxCo2,
    !!minCombinedMpg || !!maxZeroTo60Mph || !!driveTypeFilter,
    deliveryAvailable,
    !!sellerType,
    vehicleType !== 'CAR',
    !!locationFilter,
    !!modelFilter,
    !!variantFilter,
    !!colorFilter,
    !!minDoors,
    !!minSeats,
    motValid,
    taxedOnly,
    serviceHistories.length > 0,
    maxOwners != null,
    !!euroStandard,
    selectedFeatures.length > 0,
    !!isImported,
    maxDistanceMi != null,
  ].filter(Boolean).length;

  const advancedFilterCount = [
    conditions.length > 0, exteriorGrades.length > 0, writeOffCategories.length > 0, !!minBhp || !!maxBhp, !!minEngine || !!maxEngine,
    !!maxCo2, !!minCombinedMpg || !!maxZeroTo60Mph || !!driveTypeFilter,
    vehicleType !== 'CAR', !!colorFilter, !!minDoors, !!minSeats,
    motValid, taxedOnly, serviceHistories.length > 0, maxOwners != null,
    !!euroStandard, selectedFeatures.length > 0, !!locationFilter,
    maxDistanceMi != null, !!sellerType, !!ulezCompliant,
    deliveryAvailable, !!isImported,
  ].filter(Boolean).length;

  const resetFilters = () => {
    setQuery('');
    setQuickFilter('all');
    setSortId('newest');
    setAiExplanation(null);
    setMakeQuery('');
    setFeatureQuery('');
    setShowAllMakes(false);
    setSelectedMakes([]);
    setMinPrice(0);
    setMaxPrice(null);
    setSelectedBody('');
    setSelectedFuels([]);
    setMinYear('Any');
    setMaxYear('Any');
    setMinMiles('Any');
    setMaxMiles('Any');
    setTransmissions([]);
    setConditions([]);
    setExteriorGrades([]);
    setWriteOffCategories([]);
    setUlezCompliant('');
    setMinBhp('');
    setMaxBhp('');
    setMinEngine('');
    setMaxEngine('');
    setMaxCo2('');
    setMinCombinedMpg('');
    setMaxZeroTo60Mph('');
    setDriveTypeFilter('');
    setDeliveryAvailable(false);
    setSellerType('');
    setVehicleType('CAR');
    setLocationFilter('');
    setModelFilter('');
    setVariantFilter('');
    setColorFilter('');
    setMinDoors('');
    setMinSeats('');
    setMotValid(false);
    setTaxedOnly(false);
    setServiceHistories([]);
    setMaxOwners(null);
    setEuroStandard('');
    setSelectedFeatures([]);
    setIsImported('');
    setMaxDistanceMi(null);
  };

  const handleSavePostcode = async () => {
    if (!postcodeInput.trim() || postcodeSaving) return;
    setPostcodeSaving(true);
    try {
      await saveUserPostcode(postcodeInput.trim());
      setPostcodeInput('');
    } finally {
      setPostcodeSaving(false);
    }
  };

  const applyQuickFilter = (id: string) => {
    resetFilters();
    setQuickFilter(id);
  };

  function applySearchParams(f: Record<string, any>) {
    resetFilters();
    setQuickFilter('custom');
    if (f.search) setQuery(String(f.search));
    if (f.make) setSelectedMakes([String(f.make)]);
    if (f.makes) setSelectedMakes(String(f.makes).split(','));
    if (f.model) setModelFilter(String(f.model));
    if (f.variant) setVariantFilter(String(f.variant));
    const fuelLabel = (v: string) => Object.entries(FUEL_MAP).find(([, code]) => code === v)?.[0] ?? v;
    if (f.fuelType) setSelectedFuels([fuelLabel(String(f.fuelType))]);
    if (f.fuelTypes) setSelectedFuels(String(f.fuelTypes).split(',').map(fuelLabel));
    if (f.bodyType) setSelectedBody(String(f.bodyType));
    if (f.transmission) setTransmissions([String(f.transmission)]);
    if (f.transmissions) setTransmissions(String(f.transmissions).split(','));
    if (f.maxPrice != null) setMaxPrice(Number(f.maxPrice));
    if (f.minPrice != null) setMinPrice(Number(f.minPrice));
    if (f.minYear) setMinYear(String(f.minYear));
    if (f.maxYear) setMaxYear(String(f.maxYear));
    if (f.minMileage != null) setMinMiles(String(f.minMileage));
    if (f.maxMileage != null) setMaxMiles(String(f.maxMileage));
    if (f.color) setColorFilter(String(f.color));
    if (f.minDoors) setMinDoors(String(f.minDoors));
    if (f.minSeats) setMinSeats(String(f.minSeats));
    if (f.minEngine != null) setMinEngine(String(f.minEngine));
    if (f.maxEngine != null) setMaxEngine(String(f.maxEngine));
    if (f.maxCo2 != null) setMaxCo2(String(f.maxCo2));
    if (f.minBhp != null) setMinBhp(String(f.minBhp));
    if (f.maxBhp != null) setMaxBhp(String(f.maxBhp));
    if (f.minCombinedMpg != null) setMinCombinedMpg(String(f.minCombinedMpg));
    if (f.maxZeroTo60Mph != null) setMaxZeroTo60Mph(String(f.maxZeroTo60Mph));
    if (f.driveType) setDriveTypeFilter(String(f.driveType));
    if (f.location) setLocationFilter(String(f.location));
    if (f.vehicleType) setVehicleType(f.vehicleType);
    if (f.sellerType) setSellerType(f.sellerType);
    if (f.sortBy) setSortId(String(f.sortBy));
    const yesNo = (v: any): '' | 'yes' | 'no' => v === true || v === 'true' || v === 'yes' ? 'yes' : v === false || v === 'false' || v === 'no' ? 'no' : '';
    setUlezCompliant(yesNo(f.ulezCompliant));
    setIsImported(yesNo(f.isImported));
    setDeliveryAvailable(yesNo(f.deliveryAvailable) === 'yes');
    setMotValid(yesNo(f.motValid) === 'yes');
    setTaxedOnly(yesNo(f.taxedOnly) === 'yes');
    if (f.euroStandard) setEuroStandard(String(f.euroStandard));
    if (f.maxOwners != null) setMaxOwners(Number(f.maxOwners));
    if (f.conditions) setConditions(String(f.conditions).split(','));
    if (f.exteriorGrades) setExteriorGrades(String(f.exteriorGrades).split(',').map(Number));
    if (f.writeOffCategories) setWriteOffCategories(String(f.writeOffCategories).split(','));
    if (f.serviceHistories) setServiceHistories(String(f.serviceHistories).split(','));
    if (f.features) setSelectedFeatures(String(f.features).split(','));
  }

  const sortLabel = SORT_OPTIONS.find(s => s.id === sortId)?.label ?? 'Sort';

  const searchAiConsentKey = () => {
    const userId = useAuthStore.getState().user?.id;
    return userId ? `mazium_ai_consent_v1:${userId}` : 'mazium_ai_consent_v1:anonymous';
  };

  const ensureAiSearchConsent = async (): Promise<boolean> => {
    const key = searchAiConsentKey();
    try {
      if (await AsyncStorage.getItem(key) === 'accepted') return true;
    } catch {
      // Continue to the explicit consent prompt.
    }

    return new Promise<boolean>((resolve) => {
      Alert.alert(
        'AI data sharing',
        'Your AI search text will be sent to OpenAI to generate search guidance. AI can make mistakes. Do not include passwords, payment credentials or unnecessary sensitive personal information. Do you consent?',
        [
          { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
          {
            text: 'Privacy',
            onPress: () => {
              try { navigation.navigate('PrivacyPolicy'); } catch {}
              resolve(false);
            },
          },
          {
            text: 'I consent',
            onPress: () => {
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

  const handleAiSearch = async () => {
    if (!aiQuery.trim() || aiLoading) return;
    if (!(await ensureAiSearchConsent())) return;
    setAiLoading(true);
    try {
      const result = await naturalLanguageSearch(aiQuery.trim());
      const f = result.filterCard?.params ?? {};
      if (!Object.keys(f).length) {
        setAiExplanation(result.text ?? 'Please describe the cars you want to search for.');
        setAiModalVisible(false);
        return;
      }
      applySearchParams(f);
      setAiExplanation(result.text ?? null);
      setAiModalVisible(false);
      setAiQuery('');
    } catch (err: any) {
      Alert.alert('AI Search failed', err?.message ?? 'Please try again.');
    } finally {
      setAiLoading(false);
    }
  };

  // Everything above the results scrolls away with the list. Kept as an
  // element (not a component) so the search TextInput keeps focus.
  const sections=retailResultSections(listings,featured,{page,filterCount,query,sortId,quickFilter,loading,error:!!searchError});
  const listHeader = (
    <>
      <View style={[s.header,{paddingTop:48,paddingBottom:20}]}><Text style={[s.headerTitle,{fontSize:FontSize['4xl'],lineHeight:40}]}>Find Your Perfect Car</Text></View>
      {/* ── Search bar ── */}
      <View style={s.searchWrap}>
        <View style={s.searchBar}>
          <Ionicons name="search-outline" size={18} color={Colors.iconMuted} />
          <TextInput
            style={s.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Search make, model, or keywords..."
            placeholderTextColor={Colors.inputPlaceholder}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={()=>void fetch(true)}
          />
          {query.length > 0 && (
            <IconButton icon={<Ionicons name="close" size={16} color={Colors.iconMuted} />} onPress={() => setQuery('')} accessibilityLabel="Clear search" />
          )}
        </View>
      </View>

      <View style={s.searchButtonShell}><Button label="Search" onPress={()=>void fetch(true)}/></View>
      {/* ── AI Explanation banner ── */}
      {aiExplanation && (
        <View style={s.aiExplanationBanner}>
          <Ionicons name="sparkles" size={12} color={Colors.warning} />
          <Text style={s.aiExplanationText} numberOfLines={2}>{aiExplanation}</Text>
          <IconButton icon={<Ionicons name="close" size={14} color={Colors.warning} />} onPress={() => setAiExplanation(null)} accessibilityLabel="Dismiss AI search explanation" />
        </View>
      )}

      {/* ── Sort + Filter row ── */}
      <View style={s.sortRow}>
        <Text style={s.resultsCount}>
          {loading ? 'Loading vehicles…' : `Showing ${total?((page-1)*10+1):0}–${Math.min(page*10,total)} of ${total.toLocaleString('en-GB')} vehicles`}
        </Text>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          {/* Sort */}
          <TouchableOpacity style={s.sortBtn} onPress={() => setShowSortMenu(true)} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel={`Sort cars, currently ${sortLabel}`}>
            <Ionicons name="swap-vertical-outline" size={16} color={Colors.textSecondary} />
            <Text style={s.sortBtnText}>{sortLabel}</Text>
          </TouchableOpacity>
          {/* Filter */}
          <TouchableOpacity
            style={[s.filterBtn, filterCount > 0 && s.filterBtnActive]}
            onPress={() => setFilterOpen(true)}
            activeOpacity={0.7}
          >
            <Ionicons name="options-outline" size={14} color={filterCount > 0 ? Colors.onAccent : Colors.textSecondary} />
            <Text style={[s.filterBtnText, filterCount > 0 && { color: Colors.onAccent }]}>
              Filters{filterCount > 0 ? ` (${filterCount})` : ''}
            </Text>
          </TouchableOpacity>

        </View>

      </View>
      {filterCount > 0 && (
        <TouchableOpacity style={s.clearBelowRow} onPress={resetFilters} activeOpacity={0.7} accessibilityRole="button" accessibilityLabel="Clear all search filters">
          <Ionicons name="close-circle-outline" size={15} color={Colors.accent} />
          <Text style={s.clearBelowText}>Clear {filterCount} {filterCount === 1 ? 'filter' : 'filters'}</Text>
        </TouchableOpacity>
      )}
      {!!sections.featured.length&&<View style={{paddingHorizontal: 20,gap:16,paddingBottom:24}}><Text style={{color:Colors.warning,fontFamily:FontFamily.bold,fontSize:FontSize.base - 1}}>FEATURED LISTINGS</Text>{sections.featured.map(item=><HorizontalVehicleCard key={item.id} listing={{...item,isFeatured:true}} onPress={handleCardPress} onWarranty={item.status==='ACTIVE'&&item.listingType==='CLASSIFIED'?()=>navigation.navigate('Warranty',{listingId:item.id}):undefined}/>)}<Text style={{color:Colors.textMuted}}>All listings below</Text></View>}
    </>
  );
  const showResults = !(loading && listings.length === 0) && !(searchError && listings.length === 0) && listings.length > 0;
  const listEmpty = (loading && listings.length === 0 ? (
        <View style={s.skeletonList}>
          {Array.from({ length: 4 }).map((_, i) => (
            <View key={`sk-${i}`} style={s.skeletonCard}>
              <Skeleton w={92} h={72} r={10} />
              <View style={s.skeletonInfo}>
                <Skeleton w={160} h={14} r={6} />
                <Skeleton w={100} h={12} r={5} />
                <Skeleton w={80} h={18} r={6} />
              </View>
            </View>
          ))}
        </View>
      ) : searchError && listings.length === 0 ? (
        <EmptyState
          icon="alert-circle-outline"
          eyebrow="Connection error"
          title="Unable to load vehicles"
          subtitle={searchError}
          ctaLabel="Try again"
          onCtaPress={() => fetch(true)}
        />
      ) : listings.length === 0 ? (
        // No-results is the most-hit dead end in the app and had no way out —
        // the user had to work out for themselves that a filter was the cause.
        // Deliberately NOT the accent treatment: this is informational, not an
        // invitation, so the CTA stays quiet.
        <EmptyState
          icon="search-outline"
          eyebrow="No results"
          title="Nothing matched that search"
          subtitle="Try a different make or model, or clear your filters to see everything."
          ctaLabel="Clear filters"
          onCtaPress={resetFilters}
        />
      ) : null);

  return (
    <View style={s.container}>
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />
      <LinearGradient
        colors={[Colors.accentAlpha04, Colors.groundClear, Colors.bgPrimary]}
        start={{ x: 0, y: 0 }} end={{ x: 1, y: 0.4 }}
        style={StyleSheet.absoluteFillObject}
      />

      <WebsiteTopBar />
      {/* ── Results ── header scrolls with the list (like the website page)
           instead of a fixed block eating half the screen. */}
        <FlatList
          ref={resultList}
          data={showResults ? sections.regular : []}
          ListHeaderComponent={listHeader}
          // Header sections carry their own 20pt gutters.
          ListHeaderComponentStyle={s.listHeaderBleed}
          ListEmptyComponent={<View style={s.listHeaderBleed}>{listEmpty}</View>}
          keyboardShouldPersistTaps="handled"
          keyExtractor={item => item.id}
          contentContainerStyle={[s.listContent, { paddingBottom: insets.bottom + 110 }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={Colors.accent} colors={[Colors.accent]} />
          }
          renderItem={renderListingItem}
          ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
          ListFooterComponent={loading?null:<View style={{paddingVertical:24,gap:12}}>
            {!!searchError&&listings.length>0&&<Button label="Loading failed — retry" variant="outline" onPress={()=>void fetch(false,requestedPage.current)}/>}
            {total>10&&<View style={{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',alignItems:'center',gap:12}}><Button label="Previous" variant="outline" disabled={page===1||loadingMore} onPress={()=>void fetch(false,page-1)}/><Text style={{color:Colors.textPrimary}}>Page {page} of {Math.max(1,Math.ceil(total/10))}</Text><Button label="Next" variant="outline" disabled={!hasMore||loadingMore} onPress={()=>void fetch(false,page+1)}/></View>}
            {loadingMore&&<ActivityIndicator color={Colors.accent}/>}
          </View>}
        />

      {/* Sort choices live in a native sheet instead of a narrow overlay. */}
      <BottomSheet visible={showSortMenu} onClose={() => setShowSortMenu(false)} title="Sort cars" maxHeightPercent={65}>
        <View style={{ padding: 12, gap: 4 }}>
          {SORT_OPTIONS.map(o => (
            <TouchableOpacity
              key={o.id}
              style={[s.sortOption, o.id === sortId && s.sortOptionActive]}
              onPress={() => { setSortId(o.id); setShowSortMenu(false); }}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityState={{ selected: o.id === sortId }}
            >
              <Text style={[s.sortOptionText, o.id === sortId && { color: Colors.accent }]}>{o.label}</Text>
              {o.id === sortId && <Ionicons name="checkmark" size={18} color={Colors.accent} />}
            </TouchableOpacity>
          ))}
        </View>
      </BottomSheet>

      {/* ── AI Search Modal ── */}
      <BottomSheet
        visible={aiModalVisible}
        onClose={() => setAiModalVisible(false)}
        title="AI Car Search"
        avoidKeyboard
        maxHeightPercent={60}
      >
        {/* gap replicates the old aiModalSheet wrapper's spacing, which BottomSheet's
            own sheet style doesn't provide */}
        <View style={{ gap: 12 }}>
          <Text style={s.aiModalSubtitle}>Describe what you're looking for in plain English</Text>
          <Text style={s.aiPrivacyHint}>
            AI Search sends your search text to OpenAI. Do not include sensitive information; you will be asked for consent before the first search.
          </Text>
          <TextInput
            style={s.aiModalInput}
            value={aiQuery}
            onChangeText={setAiQuery}
            placeholder="Describe the car you're looking for…"
            placeholderTextColor={Colors.inputPlaceholder}
            multiline
            numberOfLines={3}
            onSubmitEditing={handleAiSearch}
            blurOnSubmit
            autoFocus
          />
          <TouchableOpacity
            style={[s.aiModalBtn, (aiLoading || !aiQuery.trim()) && { opacity: 0.5 }]}
            onPress={handleAiSearch}
            disabled={aiLoading || !aiQuery.trim()}
            activeOpacity={0.85}
          >
            {aiLoading ? (
              <ActivityIndicator color={Colors.onAccent} size="small" />
            ) : (
              <>
                <Ionicons name="sparkles" size={14} color={Colors.onAccent} />
                <Text style={s.aiModalBtnText}>Search with AI</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </BottomSheet>

      <ListPickerSheet
        visible={picker === 'make'}
        title="Select makes"
        multi
        allowCustom
        options={makeOptions}
        counts={makeCounts}
        selected={selectedMakes}
        allLabel="All makes"
        searchPlaceholder="Search makes"
        onChange={(next) => { setSelectedMakes(next); setModelFilter(''); setVariantFilter(''); }}
        onClose={() => setPicker(null)}
      />
      <ListPickerSheet
        visible={picker === 'model'}
        title={selectedMakes[0] ? `${selectedMakes[0]} models` : 'Models'}
        allowCustom
        options={selectedMakes.length === 1 ? searchModels(stockOptions, selectedMakes[0], vehicleType) : []}
        selected={modelFilter ? [modelFilter] : []}
        allLabel="All models"
        searchPlaceholder="Search models"
        onChange={(next) => { setModelFilter(next[0] ?? ''); setVariantFilter(''); }}
        onClose={() => setPicker(null)}
      />
      <ListPickerSheet
        visible={picker === 'variant'}
        title={modelFilter ? `${modelFilter} variants` : 'Variants'}
        allowCustom
        options={selectedMakes.length === 1 && modelFilter ? searchVariants(stockOptions, selectedMakes[0], modelFilter, vehicleType) : []}
        selected={variantFilter ? [variantFilter] : []}
        allLabel="All variants"
        searchPlaceholder="Search variants"
        onChange={(next) => setVariantFilter(next[0] ?? '')}
        onClose={() => setPicker(null)}
      />

      {/* ── Advanced Filters Modal ── */}
      <BottomSheet visible={filterOpen} onClose={() => setFilterOpen(false)} maxHeightPercent={92} avoidKeyboard>
        {/* Custom header (with Reset) kept as content — BottomSheet's own title
            row doesn't support a second right-side action. */}
        <View style={s.modalHeader}>
          <IconButton style={s.modalClose} icon={<Ionicons name="close" size={18} color={Colors.white} />} onPress={() => setFilterOpen(false)} accessibilityLabel="Close" />
          <Text style={s.modalTitle}>Filter cars</Text>
          <TouchableOpacity onPress={resetFilters} activeOpacity={0.7}>
            <Text style={s.modalReset}>Reset</Text>
          </TouchableOpacity>
        </View>

        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={s.modalBody}>
          <Text style={s.filterIntro}>Choose the details that matter. More options are available below.</Text>

              {/* Make / Model / Variant: full searchable A–Z pickers with live
                  counts, instead of chip grids capped at 35 models. */}
              <Text style={s.filterLabel}>MAKE, MODEL & VARIANT</Text>
              <TouchableOpacity style={s.pickerRow} onPress={() => setPicker('make')} accessibilityRole="button" accessibilityLabel="Choose make">
                <Text style={s.pickerRowLabel}>Make</Text>
                <Text style={s.pickerRowValue} numberOfLines={1}>{selectedMakes.length ? selectedMakes.join(', ') : 'All'}</Text>
                <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.pickerRow, selectedMakes.length !== 1 && s.pickerRowDisabled]}
                disabled={selectedMakes.length !== 1}
                onPress={() => setPicker('model')}
                accessibilityRole="button"
                accessibilityLabel="Choose model"
                accessibilityHint={selectedMakes.length !== 1 ? 'Choose exactly one make first' : undefined}
              >
                <Text style={s.pickerRowLabel}>Model</Text>
                <Text style={s.pickerRowValue} numberOfLines={1}>{modelFilter || (selectedMakes.length > 1 ? 'Choose one make' : 'All')}</Text>
                <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[s.pickerRow, (!modelFilter || selectedMakes.length !== 1) && s.pickerRowDisabled]}
                disabled={!modelFilter || selectedMakes.length !== 1}
                onPress={() => setPicker('variant')}
                accessibilityRole="button"
                accessibilityLabel="Choose model variant"
              >
                <Text style={s.pickerRowLabel}>Model variant</Text>
                <Text style={s.pickerRowValue} numberOfLines={1}>{variantFilter || 'All'}</Text>
                <Ionicons name="chevron-forward" size={16} color={Colors.textMuted} />
              </TouchableOpacity>
              {/* Free text still allowed for imports / trims not in the list. */}
              {!!modelFilter && selectedMakes.length <= 1 && (
                <View style={[s.inputBox, { marginTop: 10 }]}>
                  <Text style={s.inputBoxLabel}>OR TYPE A VARIANT / TRIM</Text>
                  <TextInput style={s.inputBoxValue} value={variantFilter}
                    onChangeText={setVariantFilter} placeholder="e.g. M Sport, GT Line"
                    placeholderTextColor={Colors.inputPlaceholder} autoCapitalize="words" />
                </View>
              )}

              <View style={s.divider} />

              {/* Price */}
              <Text style={s.filterLabel}>PRICE RANGE</Text>
              <View style={s.twoCol}>
                <View style={s.inputBox}>
                  <Text style={s.inputBoxLabel}>MIN</Text>
                  <TextInput
                    style={s.inputBoxValue}
                    value={minPrice > 0 ? `£${minPrice.toLocaleString()}` : ''}
                    onChangeText={t => setMinPrice(parseInt(t.replace(/[^0-9]/g, '') || '0'))}
                    placeholder="£ 0"
                    placeholderTextColor={Colors.inputPlaceholder}
                    keyboardType="number-pad"
                  />
                </View>
                <View style={s.inputBox}>
                  <Text style={s.inputBoxLabel}>MAX</Text>
                  <TextInput
                    style={s.inputBoxValue}
                    value={maxPrice != null ? `£${maxPrice.toLocaleString()}` : ''}
                    onChangeText={t => { const digits = t.replace(/[^0-9]/g, ''); setMaxPrice(digits ? Number(digits) : null); }}
                    placeholder="£ Any"
                    placeholderTextColor={Colors.inputPlaceholder}
                    keyboardType="number-pad"
                  />
                </View>
              </View>

              <View style={s.divider} />

              {/* Body type */}
              <Text style={s.filterLabel}>BODY TYPE</Text>
              <View style={s.chipGrid}>
                {BODY_TYPES.filter(bt => ['CARAVAN', 'CAMPERVAN'].includes(selectedBody) ? ['CARAVAN', 'CAMPERVAN'].includes(bt.id) : !['CARAVAN', 'CAMPERVAN'].includes(bt.id)).map(bt => (
                  <TouchableOpacity
                    key={bt.id}
                    style={[s.bodyChip, selectedBody === bt.id && s.bodyChipActive]}
                    onPress={() => setSelectedBody(prev => prev === bt.id ? '' : bt.id)}
                    activeOpacity={0.7}
                  >
                    <Ionicons name={bt.icon as any} size={16} color={selectedBody === bt.id ? Colors.onAccent : Colors.textSecondary} />
                    <Text style={[s.filterChipText, selectedBody === bt.id && s.filterChipTextActive]}>
                      {bt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={s.divider} />

              {/* Fuel */}
              <Text style={s.filterLabel}>FUEL TYPE</Text>
              <View style={s.chipGrid}>
                {FUELS.map(f => (
                  <TouchableOpacity
                    key={f}
                    style={[s.filterChip, selectedFuels.includes(f) && s.filterChipActive]}
                    onPress={() => setSelectedFuels(prev => prev.includes(f) ? prev.filter(x => x !== f) : [...prev, f])}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.filterChipText, selectedFuels.includes(f) && s.filterChipTextActive]}>{f}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={s.divider} />

              {/* Year range: custom entry supports classic cars; quick choices include this year. */}
              <Text style={s.filterLabel}>YEAR RANGE</Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={[s.inputBox, { flex: 1 }]}>
                  <Text style={s.inputBoxLabel}>FROM YEAR</Text>
                  <TextInput style={s.inputBoxValue} value={minYear === 'Any' ? '' : minYear}
                    onChangeText={v => setMinYear(v ? v.replace(/[^0-9]/g, '').slice(0, 4) : 'Any')}
                    placeholder="Any" placeholderTextColor={Colors.inputPlaceholder}
                    keyboardType="number-pad" maxLength={4} />
                </View>
                <View style={[s.inputBox, { flex: 1 }]}>
                  <Text style={s.inputBoxLabel}>TO YEAR</Text>
                  <TextInput style={s.inputBoxValue} value={maxYear === 'Any' ? '' : maxYear}
                    onChangeText={v => setMaxYear(v ? v.replace(/[^0-9]/g, '').slice(0, 4) : 'Any')}
                    placeholder={String(CURRENT_YEAR)} placeholderTextColor={Colors.inputPlaceholder}
                    keyboardType="number-pad" maxLength={4} />
                </View>
              </View>
              <Text style={[s.inputBoxLabel, { marginTop: 12 }]}>QUICK YEAR CHOICES (FROM)</Text>
              <ScrollView horizontal
        style={Layout.hScroll} showsHorizontalScrollIndicator={false}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {YEAR_OPTS.map(y => <TouchableOpacity key={y}
                    style={[s.miniChip, minYear === y && s.filterChipActive]} onPress={() => setMinYear(y)}>
                    <Text style={[s.miniChipText, minYear === y && { color: Colors.onAccent }]}>{y}</Text>
                  </TouchableOpacity>)}
                </View>
              </ScrollView>
              <Text style={[s.inputBoxLabel, { marginTop: 12 }]}>QUICK YEAR CHOICES (TO)</Text>
              <ScrollView horizontal
        style={Layout.hScroll} showsHorizontalScrollIndicator={false}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {YEAR_OPTS_MAX.map(y => <TouchableOpacity key={y}
                    style={[s.miniChip, maxYear === y && s.filterChipActive]} onPress={() => setMaxYear(y)}>
                    <Text style={[s.miniChipText, maxYear === y && { color: Colors.onAccent }]}>{y}</Text>
                  </TouchableOpacity>)}
                </View>
              </ScrollView>
              <View style={s.divider} />

              {/* Mileage Range */}
              <Text style={s.filterLabel}>MILEAGE RANGE</Text>
              <View style={s.inputBox}>
                <Text style={s.inputBoxLabel}>MIN MILES</Text>
                  <TextInput accessibilityLabel="Min Miles" style={s.inputBoxValue}
                    value={minMiles === 'Any' ? '' : minMiles}
                    onChangeText={v => setMinMiles(v.replace(/[^0-9]/g, '') || 'Any')}
                    placeholder="Any mileage" placeholderTextColor={Colors.inputPlaceholder} keyboardType="number-pad" />
                <ScrollView horizontal
        style={Layout.hScroll} showsHorizontalScrollIndicator={false}>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {MILES_OPTS_MIN.map(m => (
                      <TouchableOpacity key={m} style={[s.miniChip, minMiles === m && s.filterChipActive]} onPress={() => setMinMiles(m)} activeOpacity={0.7}>
                        <Text style={[s.miniChipText, minMiles === m && { color: Colors.onAccent }]}>{m}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              </View>
              <View style={{ marginTop: 10 }}>
                <View style={s.inputBox}>
                  <Text style={s.inputBoxLabel}>MAX MILES</Text>
                  <TextInput accessibilityLabel="Max Miles" style={s.inputBoxValue}
                    value={maxMiles === 'Any' ? '' : maxMiles}
                    onChangeText={v => setMaxMiles(v.replace(/[^0-9]/g, '') || 'Any')}
                    placeholder="Any mileage" placeholderTextColor={Colors.inputPlaceholder} keyboardType="number-pad" />
                  <ScrollView horizontal
        style={Layout.hScroll} showsHorizontalScrollIndicator={false}>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                      {MILES_OPTS.map(m => (
                        <TouchableOpacity key={m} style={[s.miniChip, maxMiles === m && s.filterChipActive]} onPress={() => setMaxMiles(m)} activeOpacity={0.7}>
                          <Text style={[s.miniChipText, maxMiles === m && { color: Colors.onAccent }]}>{m}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </ScrollView>
                </View>
              </View>

              <View style={s.divider} />

              {/* Transmission — multi-select, mirrors the fuel-types chip pattern */}
              <Text style={s.filterLabel}>TRANSMISSION</Text>
              <View style={s.chipGrid}>
                {TRANSMISSIONS.map(t => {
                  const selected = transmissions.includes(t.id);
                  return (
                    <TouchableOpacity
                      key={t.id}
                      style={[s.filterChip, selected && s.filterChipActive]}
                      onPress={() =>
                        setTransmissions(prev =>
                          prev.includes(t.id) ? prev.filter(x => x !== t.id) : [...prev, t.id],
                        )
                      }
                      activeOpacity={0.7}
                    >
                      <Text style={[s.filterChipText, selected && s.filterChipTextActive]}>
                        {t.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={s.divider} />

              <TouchableOpacity
                style={s.moreFiltersToggle}
                onPress={() => setShowAdvancedFilters(v => !v)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityState={{ expanded: showAdvancedFilters }}
                accessibilityLabel={`More filters, ${advancedFilterCount} active`}
              >
                <View style={{ flex: 1 }}>
                  <Text style={s.moreFiltersTitle}>More filters {advancedFilterCount > 0 ? `(${advancedFilterCount} active)` : ''}</Text>
                  <Text style={s.moreFiltersSubtitle}>Exterior grade, condition, insurance history and specs</Text>
                </View>
                <Ionicons name={showAdvancedFilters ? 'chevron-up' : 'chevron-down'} size={20} color={Colors.textSecondary} />
              </TouchableOpacity>
              {showAdvancedFilters && (
                <>
              {/* Search the same Grade 1–5 computed from seller's damage map. */}
              <Text style={s.filterLabel}>EXTERIOR GRADE (1–5)</Text>
              <Text style={{ color: Colors.textSecondary, fontSize: FontSize.sm - 1, marginBottom: 8 }}>Calculated from reported defects. Grade 1 is best.</Text>
              <View style={s.chipGrid}>
                {EXTERIOR_GRADE_OPTIONS.map(g => (
                  <TouchableOpacity key={g.value} style={[s.filterChip, exteriorGrades.includes(g.value) && s.filterChipActive]}
                    onPress={() => setExteriorGrades(prev => prev.includes(g.value) ? prev.filter(x => x !== g.value) : [...prev, g.value])}
                    activeOpacity={0.7} accessibilityRole="button" accessibilityState={{ selected: exteriorGrades.includes(g.value) }}>
                    <Text style={[s.filterChipText, exteriorGrades.includes(g.value) && s.filterChipTextActive]}>Grade {g.value} — {g.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={s.divider} />

              <Text style={s.filterLabel}>SELLER-REPORTED CONDITION</Text>
              <View style={s.chipGrid}>
                {CONDITIONS.map(c => (
                  <TouchableOpacity
                    key={c.id}
                    style={[s.filterChip, conditions.includes(c.id) && s.filterChipActive]}
                    onPress={() => setConditions(prev => prev.includes(c.id) ? prev.filter(x => x !== c.id) : [...prev, c.id])}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.filterChipText, conditions.includes(c.id) && s.filterChipTextActive]}>{c.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={s.divider} />

              <Text style={s.filterLabel}>INSURANCE WRITE-OFF STATUS</Text>
              <Text style={{ color: Colors.textSecondary, fontSize: FontSize.sm - 1, marginBottom: 8 }}>Declared history may not be independently verified by a vehicle history report.</Text>
              <View style={s.chipGrid}>
                {WRITE_OFF_OPTIONS.map(c => (
                  <TouchableOpacity key={c.id} style={[s.filterChip, writeOffCategories.includes(c.id) && s.filterChipActive]}
                    onPress={() => setWriteOffCategories(prev => prev.includes(c.id) ? prev.filter(x => x !== c.id) : [...prev, c.id])}
                    activeOpacity={0.7} accessibilityRole="button" accessibilityState={{ selected: writeOffCategories.includes(c.id) }}>
                    <Text style={[s.filterChipText, writeOffCategories.includes(c.id) && s.filterChipTextActive]}>{c.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={s.divider} />

              {/* BHP Range */}
              <Text style={s.filterLabel}>POWER (BHP)</Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={[s.inputBox, { flex: 1 }]}>
                  <Text style={s.inputBoxLabel}>MIN BHP</Text>
                  <TextInput
                    style={s.inputBoxValue}
                    value={minBhp}
                    onChangeText={setMinBhp}
                    placeholder="0"
                    placeholderTextColor={Colors.inputPlaceholder}
                    keyboardType="number-pad"
                  />
                </View>
                <View style={[s.inputBox, { flex: 1 }]}>
                  <Text style={s.inputBoxLabel}>MAX BHP</Text>
                  <TextInput
                    style={s.inputBoxValue}
                    value={maxBhp}
                    onChangeText={setMaxBhp}
                    placeholder="Any"
                    placeholderTextColor={Colors.inputPlaceholder}
                    keyboardType="number-pad"
                  />
                </View>
              </View>

              <View style={s.divider} />

              {/* Engine Size */}
              <Text style={s.filterLabel}>ENGINE SIZE (CC)</Text>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={[s.inputBox, { flex: 1 }]}>
                  <Text style={s.inputBoxLabel}>MIN CC</Text>
                  <TextInput
                    style={s.inputBoxValue}
                    value={minEngine}
                    onChangeText={setMinEngine}
                    placeholder="0"
                    placeholderTextColor={Colors.inputPlaceholder}
                    keyboardType="number-pad"
                  />
                </View>
                <View style={[s.inputBox, { flex: 1 }]}>
                  <Text style={s.inputBoxLabel}>MAX CC</Text>
                  <TextInput
                    style={s.inputBoxValue}
                    value={maxEngine}
                    onChangeText={setMaxEngine}
                    placeholder="Any"
                    placeholderTextColor={Colors.inputPlaceholder}
                    keyboardType="number-pad"
                  />
                </View>
              </View>

              <View style={s.divider} />

              {/* CO2 Emissions */}
              <Text style={s.filterLabel}>CO₂ EMISSIONS (G/KM)</Text>
              <View style={[s.inputBox, { marginBottom: 10 }]}>
                <Text style={s.inputBoxLabel}>MAX G/KM</Text>
                <TextInput
                  style={s.inputBoxValue}
                  value={maxCo2}
                  onChangeText={setMaxCo2}
                  placeholder="Any"
                  placeholderTextColor={Colors.inputPlaceholder}
                  keyboardType="number-pad"
                />
              </View>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {['100', '120', '150', '200'].map(v => (
                  <TouchableOpacity
                    key={v}
                    style={[s.segmentBtn, maxCo2 === v && s.segmentBtnActive]}
                    onPress={() => setMaxCo2(prev => prev === v ? '' : v)}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.segmentBtnText, maxCo2 === v && s.segmentBtnTextActive]}>≤{v}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={s.divider} />

              {/* Existing stored vehicle fields; never guess MPG or performance. */}
              <Text style={s.filterLabel}>FUEL ECONOMY (COMBINED MPG)</Text>
              <View style={s.inputBox}>
                <Text style={s.inputBoxLabel}>MINIMUM MPG (REPORTED)</Text>
                <TextInput style={s.inputBoxValue} value={minCombinedMpg}
                  onChangeText={setMinCombinedMpg} placeholder="Any"
                  placeholderTextColor={Colors.inputPlaceholder} keyboardType="decimal-pad" />
              </View>
              <View style={s.divider} />
              <Text style={s.filterLabel}>ACCELERATION (0–60 MPH)</Text>
              <View style={s.inputBox}>
                <Text style={s.inputBoxLabel}>MAXIMUM SECONDS</Text>
                <TextInput style={s.inputBoxValue} value={maxZeroTo60Mph}
                  onChangeText={setMaxZeroTo60Mph} placeholder="Any"
                  placeholderTextColor={Colors.inputPlaceholder} keyboardType="decimal-pad" />
              </View>
              <View style={s.divider} />
              <Text style={s.filterLabel}>DRIVETRAIN</Text>
              <View style={s.chipGrid}>
                {['FWD', 'RWD', 'AWD', '4WD'].map(drive => <TouchableOpacity key={drive}
                  style={[s.filterChip, driveTypeFilter === drive && s.filterChipActive]}
                  onPress={() => setDriveTypeFilter(prev => prev === drive ? '' : drive)}>
                  <Text style={[s.filterChipText, driveTypeFilter === drive && s.filterChipTextActive]}>{drive}</Text>
                </TouchableOpacity>)}
              </View>
              <View style={s.divider} />

              {/* Vehicle Type */}
              <Text style={s.filterLabel}>VEHICLE TYPE</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {[
                  { id: '' as const,            label: 'All' },
                  { id: 'CAR' as const,         label: 'Car' },
                  { id: 'LEISURE' as const,     label: 'Caravan / Campervan' },
                  { id: 'HGV' as const,         label: 'HGV' },
                  { id: 'MOTORCYCLE' as const,  label: 'Motorcycle' },
                ].map(opt => (
                  <TouchableOpacity
                    key={opt.id}
                    style={[s.segmentBtn, { flex: 0, width: '48%' }, (opt.id === 'LEISURE' ? ['CARAVAN', 'CAMPERVAN'].includes(selectedBody) : vehicleType === opt.id && !['CARAVAN', 'CAMPERVAN'].includes(selectedBody)) && s.segmentBtnActive]}
                    onPress={() => { setVehicleType(opt.id === 'LEISURE' ? 'CAR' : opt.id); setSelectedBody(opt.id === 'LEISURE' ? 'CARAVAN' : ''); setSelectedMakes([]); setModelFilter(''); setVariantFilter(''); }}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.segmentBtnText, (opt.id === 'LEISURE' ? ['CARAVAN', 'CAMPERVAN'].includes(selectedBody) : vehicleType === opt.id && !['CARAVAN', 'CAMPERVAN'].includes(selectedBody)) && s.segmentBtnTextActive]}>{opt.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={s.divider} />

              <Text style={s.filterLabel}>COLOUR</Text>
              <View style={s.inputBox}>
                <Text style={s.inputBoxLabel}>e.g. White, Black, Blue</Text>
                <TextInput
                  style={s.inputBoxValue}
                  value={colorFilter}
                  onChangeText={setColorFilter}
                  placeholder="Any colour"
                  placeholderTextColor={Colors.inputPlaceholder}
                  autoCapitalize="words"
                />
              </View>

              <View style={s.divider} />

              {/* Doors / Seats — mirrors web's quick-select buttons */}
              <Text style={s.filterLabel}>DOORS</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {DOOR_OPTS.map(d => (
                  <TouchableOpacity
                    key={d}
                    style={[s.segmentBtn, minDoors === d && s.segmentBtnActive]}
                    onPress={() => setMinDoors(prev => prev === d ? '' : d)}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.segmentBtnText, minDoors === d && s.segmentBtnTextActive]}>{d}+</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={{ height: 16 }} />

              <Text style={s.filterLabel}>SEATS</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {SEAT_OPTS.map(sv => (
                  <TouchableOpacity
                    key={sv}
                    style={[s.segmentBtn, minSeats === sv && s.segmentBtnActive]}
                    onPress={() => setMinSeats(prev => prev === sv ? '' : sv)}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.segmentBtnText, minSeats === sv && s.segmentBtnTextActive]}>{sv}+</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={s.divider} />

              {/* History & status — saved DVLA snapshot and seller declarations */}
              <Text style={s.filterLabel}>MOT & TAX</Text>
              <View style={s.chipGrid}>
                {([['motValid', 'MOT valid', motValid, setMotValid], ['taxed', 'Taxed', taxedOnly, setTaxedOnly]] as const).map(([key, label, on, set]) => (
                  <TouchableOpacity
                    key={key}
                    style={[s.filterChip, on && s.filterChipActive]}
                    onPress={() => (set as (v: boolean) => void)(!on)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: on }}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.filterChipText, on && s.filterChipTextActive]}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={{ height: 16 }} />

              <Text style={s.filterLabel}>SERVICE HISTORY</Text>
              <View style={s.chipGrid}>
                {SERVICE_HISTORY_OPTS.map(o => {
                  const on = serviceHistories.includes(o.id);
                  return (
                    <TouchableOpacity
                      key={o.id}
                      style={[s.filterChip, on && s.filterChipActive]}
                      onPress={() => setServiceHistories(prev => on ? prev.filter(x => x !== o.id) : [...prev, o.id])}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      activeOpacity={0.7}
                    >
                      <Text style={[s.filterChipText, on && s.filterChipTextActive]}>{o.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={{ height: 16 }} />

              <Text style={s.filterLabel}>PREVIOUS OWNERS (UP TO)</Text>
              <View style={s.chipGrid}>
                {[1, 2, 3, 4].map(n => (
                  <TouchableOpacity
                    key={n}
                    style={[s.filterChip, maxOwners === n && s.filterChipActive]}
                    onPress={() => setMaxOwners(prev => prev === n ? null : n)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: maxOwners === n }}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.filterChipText, maxOwners === n && s.filterChipTextActive]}>{n === 1 ? '1 owner' : `Up to ${n}`}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={s.divider} />

              {/* Euro Standard */}
              <Text style={s.filterLabel}>EURO STANDARD</Text>
              <View style={s.chipGrid}>
                <TouchableOpacity
                  style={[s.filterChip, !euroStandard && s.filterChipActive]}
                  onPress={() => setEuroStandard('')}
                  activeOpacity={0.7}
                >
                  <Text style={[s.filterChipText, !euroStandard && s.filterChipTextActive]}>Any</Text>
                </TouchableOpacity>
                {EURO_OPTIONS.map(o => (
                  <TouchableOpacity
                    key={o.value}
                    style={[s.filterChip, euroStandard === o.value && s.filterChipActive]}
                    onPress={() => setEuroStandard(prev => prev === o.value ? '' : o.value)}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.filterChipText, euroStandard === o.value && s.filterChipTextActive]}>{o.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={s.divider} />

              {/* Equipment from shared web/native catalogue. */}
              <Text style={s.filterLabel}>FEATURES / OPTIONS</Text>
              <TextInput style={s.makeSearchInput} placeholder="Search vehicle equipment"
                placeholderTextColor={Colors.iconMuted} value={featureQuery}
                onChangeText={setFeatureQuery} autoCorrect={false} />
              {Object.entries(VEHICLE_FEATURE_GROUPS).map(([group, options]) => {
                const visible = options.filter(feat => feat.toLowerCase().includes(featureQuery.trim().toLowerCase()));
                if (!visible.length) return null;
                return <View key={group} style={{ marginTop: 12 }}>
                  <Text style={s.inputBoxLabel}>{group.toUpperCase()}</Text>
                  <View style={s.chipGrid}>
                    {visible.map(feat => {
                      const selected = selectedFeatures.includes(feat);
                      return <TouchableOpacity key={feat}
                        style={[s.filterChip, selected && s.filterChipActive]}
                        onPress={() => setSelectedFeatures(prev => prev.includes(feat) ? prev.filter(x => x !== feat) : [...prev, feat])}
                        activeOpacity={0.7}>
                        <Text style={[s.filterChipText, selected && s.filterChipTextActive]}>{feat}</Text>
                      </TouchableOpacity>;
                    })}
                  </View>
                </View>;
              })}

              <View style={s.divider} />

              <Text style={s.filterLabel}>LOCATION</Text>
              <View style={s.inputBox}>
                <Text style={s.inputBoxLabel}>CITY OR POSTCODE</Text>
                <TextInput
                  style={s.inputBoxValue}
                  value={locationFilter}
                  onChangeText={setLocationFilter}
                  placeholder="e.g. London"
                  placeholderTextColor={Colors.inputPlaceholder}
                  autoCapitalize="words"
                />
              </View>

              <View style={s.divider} />

              {/* Distance ("Near Me") — needs a postcode on record since the
                  app doesn't request device geolocation (deliberate choice,
                  see LocationContext.tsx); geocodes via postcodes.io same as
                  web's fallback path. */}
              <Text style={s.filterLabel}>DISTANCE</Text>
              {userLat != null ? (
                <>
                  <View style={s.postcodeRow}>
                    <Ionicons name="location" size={14} color={Colors.accent} />
                    <Text style={s.postcodeRowText}>Using {userPostcode}</Text>
                    <TouchableOpacity style={s.postcodeChangeBtn} onPress={() => setPostcodeInput(userPostcode ?? '')} activeOpacity={0.7}>
                      <Text style={s.postcodeChangeLink}>Change</Text>
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity
                    style={[s.inputBox, { marginTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }]}
                    onPress={() => setDistancePickerVisible(true)}
                    activeOpacity={0.7}
                  >
                    <Text style={s.inputBoxValue}>{maxDistanceMi != null ? `${maxDistanceMi} mi` : 'Any distance'}</Text>
                    <Ionicons name="chevron-down" size={16} color={Colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
                  </TouchableOpacity>
                </>
              ) : (
                <Text style={s.toggleHint}>Add your postcode to filter by distance.</Text>
              )}
              {(userLat == null || postcodeInput) && (
                <View style={[s.inputBox, { marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                  <TextInput
                    style={[s.inputBoxValue, { flex: 1 }]}
                    value={postcodeInput}
                    onChangeText={setPostcodeInput}
                    placeholder="e.g. SW1X 7LY"
                    placeholderTextColor={Colors.inputPlaceholder}
                    autoCapitalize="characters"
                    autoCorrect={false}
                  />
                  <TouchableOpacity style={s.postcodeChangeBtn} onPress={handleSavePostcode} disabled={postcodeSaving || !postcodeInput.trim()} activeOpacity={0.7}>
                    {postcodeSaving
                      ? <ActivityIndicator size="small" color={Colors.accent} />
                      : <Text style={[s.postcodeChangeLink, (!postcodeInput.trim()) && { opacity: 0.4 }]}>Save</Text>}
                  </TouchableOpacity>
                </View>
              )}

              <View style={s.divider} />

              {/* Seller Type */}
              <Text style={s.filterLabel}>SELLER TYPE</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[
                  { id: '' as const,        label: 'All' },
                  { id: 'DEALER' as const,  label: 'Dealer' },
                  { id: 'PRIVATE' as const, label: 'Private' },
                ].map(opt => (
                  <TouchableOpacity
                    key={opt.id}
                    style={[s.segmentBtn, sellerType === opt.id && s.segmentBtnActive]}
                    onPress={() => setSellerType(opt.id)}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.segmentBtnText, sellerType === opt.id && s.segmentBtnTextActive]}>{opt.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={s.divider} />

              {/* ULEZ — same tri-state choice as web */}
              <Text style={s.filterLabel}>ULEZ / CAZ</Text>
              <Text style={[s.toggleHint, { marginBottom: 10 }]}>
                Filter by Ultra Low Emission Zone compliance
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[
                  { id: '' as const, label: 'Any' },
                  { id: 'yes' as const, label: 'Compliant' },
                  { id: 'no' as const, label: 'Not compliant' },
                ].map(opt => (
                  <TouchableOpacity
                    key={opt.id}
                    style={[s.segmentBtn, ulezCompliant === opt.id && s.segmentBtnActive]}
                    onPress={() => setUlezCompliant(opt.id)}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.segmentBtnText, ulezCompliant === opt.id && s.segmentBtnTextActive]}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <View style={[s.toggleRow, { marginTop: 18 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={s.toggleLabel}>DELIVERY AVAILABLE ONLY</Text>
                  <Text style={s.toggleHint}>Only show listings where seller offers delivery</Text>
                </View>
                <Switch
                  value={deliveryAvailable}
                  onValueChange={setDeliveryAvailable}
                  trackColor={{ false: Colors.darkBlue_2a2a35, true: Colors.accent }}
                  thumbColor={Colors.onAccent}
                />
              </View>
              {/* Import status — was a plain "Imported only" toggle with no
                  way to explicitly exclude imports. Segmented control matches
                  the Vehicle Type / Listing Type pattern already used above. */}
              <Text style={[s.toggleLabel, { marginTop: 18, marginBottom: 10 }]}>IMPORT STATUS</Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[
                  { id: '' as const, label: 'Any' },
                  { id: 'yes' as const, label: 'Imported only' },
                  { id: 'no' as const, label: 'Hide imported' },
                ].map(opt => (
                  <TouchableOpacity
                    key={opt.id}
                    style={[s.segmentBtn, isImported === opt.id && s.segmentBtnActive]}
                    onPress={() => setIsImported(opt.id)}
                    activeOpacity={0.7}
                  >
                    <Text style={[s.segmentBtnText, isImported === opt.id && s.segmentBtnTextActive]}>{opt.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

                </>
              )}
              <View style={{ height: 20 }} />
            </ScrollView>

        {/* Sticky apply button */}
        <View style={s.modalFooter}>
          <PrimaryCTA
            label="VIEW RESULTS"
            onPress={() => { setFilterOpen(false); setQuickFilter('custom'); }}
            hasChamfer
          />
        </View>
      </BottomSheet>

      {/* ── Distance picker — was a row of 5 individual chips ("10 mi", "25 mi",
          ...) reading like a number line; a single dropdown trigger + sheet is
          more compact and matches how this app already presents single-choice
          pickers (BottomSheet, same as the sort menu). ── */}
      <BottomSheet visible={distancePickerVisible} onClose={() => setDistancePickerVisible(false)} title="Distance">
        <View style={{ padding: 8 }}>
          <TouchableOpacity
            style={[s.sortOption, maxDistanceMi == null && s.sortOptionActive]}
            onPress={() => { setMaxDistanceMi(null); setDistancePickerVisible(false); }}
            activeOpacity={0.7}
          >
            <Text style={[s.sortOptionText, maxDistanceMi == null && { color: Colors.accent }]}>Any distance</Text>
            {maxDistanceMi == null && <Ionicons name="checkmark" size={14} color={Colors.accent} />}
          </TouchableOpacity>
          {DISTANCE_CHIPS.map(mi => (
            <TouchableOpacity
              key={mi}
              style={[s.sortOption, maxDistanceMi === mi && s.sortOptionActive]}
              onPress={() => { setMaxDistanceMi(mi); setDistancePickerVisible(false); }}
              activeOpacity={0.7}
            >
              <Text style={[s.sortOptionText, maxDistanceMi === mi && { color: Colors.accent }]}>{mi} mi</Text>
              {maxDistanceMi === mi && <Ionicons name="checkmark" size={14} color={Colors.accent} />}
            </TouchableOpacity>
          ))}
        </View>
      </BottomSheet>
    </View>
  );
};

// ─── Styles ───────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bgPrimary },

  header: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 16 },
  headerSub: { fontFamily: FontFamily.bold, fontSize: FontSize.size10, color: Colors.accent, letterSpacing: 1.5, marginBottom: 4 },
  headerTitle: { fontFamily: FontFamily.extraBold, fontSize: FontSize.size22, color: Colors.textPrimary },
  headerResults: { color: Colors.textMuted, fontFamily: FontFamily.medium, fontSize: FontSize.sm - 1, marginTop: 7 },
  auctionBrowseBanner: { marginHorizontal: 20, marginBottom: 13, flexDirection: 'row',
    alignItems: 'center', gap: 11, padding: 12, minHeight: 60, backgroundColor: Colors.bgCard,
    borderWidth: 1, borderColor: Colors.border, borderRadius: Radius.card, ...Elevation.card },
  auctionBrowseTitle: { fontFamily: FontFamily.bold, color: Colors.textPrimary, fontSize: FontSize.sm },
  auctionBrowseDesc: { fontFamily: FontFamily.medium, color: Colors.textMuted, fontSize: FontSize.xs },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: Colors.whiteAlpha05, borderWidth: 1, borderColor: Colors.whiteAlpha08, alignItems: 'center', justifyContent: 'center' },

  searchWrap: { marginHorizontal: 20, paddingHorizontal: 12, paddingTop: 12, borderWidth: 1, borderBottomWidth: 0, borderColor: Colors.border, borderTopLeftRadius: 12, borderTopRightRadius: 12, backgroundColor: Colors.bgCard },
  searchButtonShell: { marginHorizontal: 20, paddingHorizontal: 12, paddingBottom: 12, marginBottom: 100, borderWidth: 1, borderTopWidth: 0, borderColor: Colors.border, borderBottomLeftRadius: 12, borderBottomRightRadius: 12, backgroundColor: Colors.bgCard },
  searchBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: Colors.inputBg, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.border, paddingHorizontal: 16, minHeight: 52, gap: 10 },
  searchInput: { flex: 1, fontFamily: FontFamily.regular, fontSize: FontSize.base, color: Colors.textPrimary },

  // A horizontal ScrollView's cross-axis size is NOT auto-grown by its
  // scrollable content the way a plain View would be — Yoga never measures
  // back from contentContainerStyle into the outer scroll viewport for the
  // cross axis, only the scroll (horizontal) axis reflows freely. Removing
  // the height entirely (tried previously) doesn't let it size to content —
  // confirmed on-device it collapses the viewport smaller than 48 ever was,
  // clipping the pills even harder. So this needs an explicit height, just a
  // generously large one: pill content is ~36-40px tall in the worst case
  // (18px padding + up to ~20px line height at a large accessibility font
  // scale + 2px border), so 64 leaves real headroom instead of the 48 that
  // was already marginal at default scale.
  // Inside the list header the row sizes to its chips (flexGrow: 0), so a
  // larger system font grows the row instead of clipping the labels.
  quickScroll: { flexGrow: 0, marginBottom: 4 },
  quickRow: { paddingHorizontal: 20, paddingVertical: 10, gap: 10, alignItems: 'center', flexDirection: 'row' },
  // Solid raised chips; the selected one is an accent fill with a bevel.
  quickChip: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: Radius.card, backgroundColor: Colors.bgCard, borderWidth: 1, borderBottomWidth: 2, borderColor: Colors.border, ...Elevation.card },
  quickChipActive: { backgroundColor: Colors.accent, borderColor: Colors.accent, borderBottomColor: Colors.accentDark, ...Elevation.neon },
  quickChipText: { fontFamily: FontFamily.bold, fontSize: FontSize.size12, color: Colors.textSecondary },
  quickChipTextActive: { color: Colors.onAccent },

  sortRow: { flexDirection: 'row', flexWrap:'wrap',gap:12, alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, marginBottom: 8, marginTop: 4, position: 'relative', zIndex: 10 },
  resultsCount: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.textSecondary },
  clearBelowRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginHorizontal: 20, paddingHorizontal: 12, paddingVertical: 5, alignSelf: 'flex-start', marginBottom: 7, minHeight: 34, borderRadius: Radius.inline, borderWidth: 1.5, borderBottomWidth: 3, borderColor: Colors.accent, backgroundColor: Colors.bgCard },
  clearBelowText: { fontFamily: FontFamily.semiBold, fontSize: FontSize.xs, color: Colors.accent },
  sortBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 8, minHeight: 38, backgroundColor: Colors.bgCard, borderRadius: Radius.inline, borderWidth: 1, borderBottomWidth: 3, borderColor: Colors.borderHi, ...Elevation.card },
  sortBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.textSecondary },
  filterBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 12, paddingVertical: 8, minHeight: 38, backgroundColor: Colors.bgCard, borderRadius: Radius.inline, borderWidth: 1, borderBottomWidth: 3, borderColor: Colors.borderHi, ...Elevation.card },
  filterBtnActive: { backgroundColor: Colors.accent, borderColor: Colors.accent, borderBottomColor: Colors.accentDark, ...Elevation.neon },
  filterBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.textSecondary },
  filterClearBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 7, backgroundColor: 'transparent', borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha10 },
  filterClearBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.textSecondary },
  sortDropdown: { position: 'absolute', top: 36, right: 0, backgroundColor: Colors.bgTertiary, borderRadius: 12, borderWidth: 1, borderColor: Colors.borderSubtle, padding: 4, zIndex: 99, minWidth: 160, shadowColor: Colors.black, shadowOpacity: 0.4, shadowRadius: 8, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  sortOption: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 8 },
  sortOptionActive: { backgroundColor: Colors.accentAlpha08 },
  sortOptionText: { fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.white },

  listContent: { paddingHorizontal: 20 },
  pickerRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52,
    borderBottomWidth: 1, borderBottomColor: Colors.borderSubtle,
  },
  pickerRowDisabled: { opacity: 0.45 },
  pickerRowLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.base, color: Colors.textPrimary },
  pickerRowValue: { flex: 1, textAlign: 'right', fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.textSecondary },
  listHeaderBleed: { marginHorizontal: -20 },
  loadMoreWrap: { alignItems: 'center', paddingVertical: 20 },
  endText: { textAlign: 'center', fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textMuted, paddingVertical: 20 },
  skeletonList: { paddingHorizontal: 20, gap: 14 },
  skeletonCard: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: Colors.bgCard, borderRadius: Radius.card, borderWidth: 1, borderColor: Colors.border, padding: 14, ...Elevation.card },
  skeletonInfo: { flex: 1, gap: 6 },

  // Filter modal
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 20, borderBottomWidth: 1, borderBottomColor: Colors.whiteAlpha06 },
  modalClose: { width: 34, height: 34, borderRadius: 17, backgroundColor: Colors.whiteAlpha06, alignItems: 'center', justifyContent: 'center' },
  modalTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.md, color: Colors.white },
  modalReset: { fontFamily: FontFamily.bold, fontSize: FontSize.sm, color: Colors.accent },
  modalBody: { paddingHorizontal: 22, paddingTop: 20 },
  filterIntro: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, color: Colors.textSecondary, lineHeight: 20, marginBottom: 20 },
  moreFiltersToggle: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14, backgroundColor: Colors.bgSecondary, borderWidth: 1, borderColor: Colors.borderHi, borderRadius: Radius.inline },
  moreFiltersTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.base, color: Colors.white },
  moreFiltersSubtitle: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.textSecondary, lineHeight: 17, marginTop: 4 },
  modalFooter: { paddingHorizontal: 22, paddingTop: 14, borderTopWidth: 1, borderTopColor: Colors.whiteAlpha06, backgroundColor: Colors.deepBlue_0f0f14 },

  filterLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size10, color: Colors.iconMuted, letterSpacing: 1.5, marginBottom: 14 },
  divider: { height: 1, backgroundColor: Colors.whiteAlpha05, marginVertical: 20 },
  makeSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.whiteAlpha04,
    borderWidth: 1,
    borderColor: Colors.inputBorder,
    borderRadius: Radius.inline,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 10,
  },
  makeSearchInput: {
    flex: 1,
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size14,
    color: Colors.white,
    padding: 0,
  },
  makeEmptyText: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size12,
    color: Colors.iconMuted,
    paddingVertical: 6,
  },
  chipGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  filterChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.inline, backgroundColor: Colors.bgCard, borderWidth: 1, borderBottomWidth: 2, borderColor: Colors.borderHi },
  filterChipActive: { backgroundColor: Colors.accent, borderColor: Colors.accent, borderBottomColor: Colors.accentDark },
  filterChipText: { fontFamily: FontFamily.medium, fontSize: FontSize.size12, color: Colors.textSecondary },
  filterChipTextActive: { color: Colors.onAccent, fontFamily: FontFamily.bold },
  bodyChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: Radius.inline, backgroundColor: Colors.bgCard, borderWidth: 1, borderBottomWidth: 2, borderColor: Colors.borderHi },
  bodyChipActive: { backgroundColor: Colors.accent, borderColor: Colors.accent, borderBottomColor: Colors.accentDark },
  twoCol: { flexDirection: 'row', gap: 10 },
  inputBox: { flex: 1, backgroundColor: Colors.whiteAlpha03, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha06, padding: 12 },
  inputBoxLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size8, color: Colors.iconMuted, letterSpacing: 1, marginBottom: 6 },
  inputBoxValue: { fontFamily: FontFamily.bold, fontSize: FontSize.base, color: Colors.white },
  miniChip: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: Radius.chip, backgroundColor: Colors.bgCard, borderWidth: 1, borderBottomWidth: 2, borderColor: Colors.borderHi },
  miniChipText: { fontFamily: FontFamily.medium, fontSize: FontSize.xs, color: Colors.textSecondary },
  postcodeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  postcodeRowText: { flex: 1, fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.white },
  postcodeChangeLink: { fontFamily: FontFamily.bold, fontSize: FontSize.xs, color: Colors.accent },
  // Raised outline chip so Change / Save read as buttons, not loose links.
  postcodeChangeBtn: { minHeight: 32, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center', borderRadius: Radius.inline, borderWidth: 1.5, borderBottomWidth: 3, borderColor: Colors.accent, backgroundColor: Colors.bgCard },

  // AI search button
  aiSearchWrap: { paddingHorizontal: 20, marginBottom: 6 },
  aiSearchBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', paddingHorizontal: 14, paddingVertical: 8, minHeight: 36, borderRadius: Radius.card, backgroundColor: Colors.bgCard, borderWidth: 1, borderBottomWidth: 3, borderColor: Colors.warning, ...Elevation.card },
  aiSearchBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.size12, color: Colors.warning },

  // AI explanation banner
  aiExplanationBanner: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginHorizontal: 20, marginBottom: 6, backgroundColor: Colors.warningAlpha08, borderWidth: 1, borderColor: Colors.warningAlpha20, borderRadius: Radius.inline, paddingHorizontal: 12, paddingVertical: 9 },
  aiExplanationText: { flex: 1, fontFamily: FontFamily.regular, fontSize: FontSize.size12, color: Colors.lightYellow, lineHeight: 18 },

  // AI modal
  aiModalSubtitle: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, color: Colors.iconMuted, lineHeight: 19 },
  aiPrivacyHint: { fontFamily: FontFamily.regular, fontSize: FontSize.size10, color: Colors.textMuted, lineHeight: 16 },
  aiModalInput: { backgroundColor: Colors.bgSecondary, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.borderSubtle, paddingHorizontal: 16, paddingVertical: 14, fontFamily: FontFamily.regular, fontSize: FontSize.base, color: Colors.white, minHeight: 80, textAlignVertical: 'top' },
  aiModalBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 50, borderRadius: Radius.inline, backgroundColor: Colors.warning },
  aiModalBtnText: { fontFamily: FontFamily.bold, fontSize: FontSize.base, color: Colors.onAccent },

  // Segmented controls (listing type / seller type)
  segmentBtn: { flex: 1, paddingVertical: 10, borderRadius: Radius.inline, backgroundColor: Colors.whiteAlpha03, borderWidth: 1, borderColor: Colors.whiteAlpha06, alignItems: 'center' },
  segmentBtnActive: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  segmentBtnText: { fontFamily: FontFamily.medium, fontSize: FontSize.sm, color: Colors.textSecondary },
  segmentBtnTextActive: { color: Colors.onAccent, fontFamily: FontFamily.bold },

  // Toggle rows
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  toggleLabel: { fontFamily: FontFamily.bold, fontSize: FontSize.size12, color: Colors.white, marginBottom: 3 },
  toggleHint: { fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.iconMuted, lineHeight: 15 },
});
