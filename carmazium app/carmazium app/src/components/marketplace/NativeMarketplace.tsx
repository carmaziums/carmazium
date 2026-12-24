import React, { useEffect, useRef, useState } from 'react';
import { useSavedProviders, type SavedProvidersController } from '../../lib/useSavedProviders';
import { NativeProviderSave, NativeSavedControls } from './NativeSavedProviders';
import { NativePriceBreakdown } from './NativePriceBreakdown';
import { NativeRoutingAttribution } from './NativeRoutingAttribution';
import { ScrollView, Share, Text, View, useWindowDimensions } from 'react-native';
import { PresentedProfileImage } from '../ProfileImagePresentation';
import { ProfileReviewForm } from '../profile/ProfileReviewForm';
import { apiClient } from '../../lib/apiClient';
import { discoveryLabel, discoveryParams, type DiscoveryFilters, findProviders, findSavedProviders, compareProviders, compareSavedProviders, comparisonJourney, coverageLabel, completedJobsLabel, money, serviceCategories, serviceLabels, vehicleTypes, vehicleConditions, type ProviderOffering, type ComparisonResult, type ComparisonItem, type ServiceCategory } from '../../lib/tradeMarketplace';
import { ProviderLocationFilters } from './ProviderLocationFilters';
import { NativeQuotation, type JourneyInput } from './NativeQuotation';
import { MarketButton, MarketChoice, MarketField, MarketError, marketStyles as s, useMarketRequest, liveUntil, safeId } from './MarketplaceFields';
const geographyEnabled = process.env.EXPO_PUBLIC_TRADEXCHANGE_DISCOVERY_GEOGRAPHY_ENABLED === 'true';
export type NativeMarketplaceEntry = JourneyInput & {
    category?: ServiceCategory;
    businessUserId?: string;
};
type Selection = {
    businessUserId: string;
    category: ServiceCategory;
    revisionId?: string;
    journey: JourneyInput;
};
type MarketplaceProps = {
    initial?: NativeMarketplaceEntry;
    signedIn: boolean;
    onSignIn: (entry: NativeMarketplaceEntry) => void;
    onClose: () => void;
    onBooked: (jobId: string) => void;
    allowedCategories?: readonly ServiceCategory[];
};
export function NativeMarketplace(props: MarketplaceProps) {
    const allowed = serviceCategories.filter(category => !props.signedIn || props.allowedCategories?.includes(category));
    const key = JSON.stringify([props.signedIn, allowed]);
    const scope = useRef({key, active: true});
    if (scope.current.key !== key) scope.current = {key, active: true};
    const generation = scope.current;
    useEffect(() => { generation.active = true; return () => { generation.active = false; }; }, [generation]);
    const isCurrent = () => scope.current === generation && generation.active;
    return <ScopedMarketplace key={key} {...props} allowed={allowed} isCurrent={isCurrent}/>;
}
function ScopedMarketplace({ initial = {}, signedIn, onSignIn, onClose, onBooked, allowed, isCurrent }: MarketplaceProps & { allowed: readonly ServiceCategory[]; isCurrent: () => boolean }) {
    const saved = useSavedProviders(signedIn);
    const [entry, setEntry] = useState(initial);
    const [selfCollection, setSelfCollection] = useState(false);
    const [geography, setGeography] = useState<DiscoveryFilters>({});
    const [selection, setSelection] = useState<Selection | null>(initial.businessUserId ? { businessUserId: initial.businessUserId, category: initial.category || 'delivery', journey: initial } : null);
    const permits = (category: ServiceCategory) => isCurrent() && allowed.includes(category);
    const signIn = (entry: NativeMarketplaceEntry) => { if (permits(entry.category || 'delivery')) onSignIn(entry); };
    const close = () => { if (isCurrent()) onClose(); };
    const booked = (jobId: string) => { if (isCurrent()) onBooked(jobId); };
    if (selfCollection) return <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}><Text style={s.title}>Collect the vehicle yourself</Text><Text style={s.body}>Arrange a collection time and location directly with the seller. No TradeXchange booking or transport payment is needed.</Text><Text style={s.body}>This choice does not mark the car collected. After you have paid the seller and received the car, open your purchase and tap "I've collected this car".</Text><MarketButton label="Find a transport provider" onPress={() => { if (isCurrent()) setSelfCollection(false); }}/><MarketButton label="Back" outline onPress={close}/></ScrollView>;
    const selfButton = entry.listingId && entry.category !== 'inspection' && <MarketButton label="I'm collecting this car myself" outline onPress={() => { if (isCurrent()) setSelfCollection(true); }}/>;
    if (!allowed.includes(selection?.category || entry.category || 'delivery')) return <ScrollView contentContainerStyle={s.content}><Text accessibilityRole="alert" style={s.body}>This service is temporarily unavailable or availability has not been confirmed. Existing service requests remain accessible from your account.</Text>{selfButton}<MarketButton label="Back to TradeXchange" outline onPress={close}/></ScrollView>;
    return selection ? <NativeBusiness key={selection.businessUserId + selection.category} selection={selection} signedIn={signedIn} saved={saved} allowed={allowed} isCurrent={isCurrent} onSignIn={category => signIn({ ...selection.journey, businessUserId: selection.businessUserId, category })} onBack={() => { if (isCurrent()) setSelection(null); }} onBooked={booked}/> :
        <View style={{ flex: 1 }}>{selfButton}<NativeDirectory saved={saved} geography={geography} setGeography={setGeography} initial={entry} signedIn={signedIn} allowed={allowed} isCurrent={isCurrent} onSignIn={signIn} onClose={close} onSelect={value => { if (!permits(value.category)) return; setEntry({ ...value.journey, category: value.category }); setSelection(value); }}/></View>;
}
/** Published rates are not calculated totals; match the web card without inventing a minimum. */
function publishedPriceLabel(provider: ProviderOffering): string {
    if (provider.customerServiceChargePercent) return 'Calculate total including the 3% customer service charge';
    const model = provider.pricing?.model;
    if (model?.kind === 'MILEAGE' && Number.isSafeInteger(model.pencePerMile) && model.pencePerMile >= 0) return money(model.pencePerMile) + ' per mile';
    if (model?.kind === 'FIXED' && Number.isSafeInteger(model.pricePence) && model.pricePence >= 0) return 'Service price ' + money(model.pricePence);
    const packages = Array.isArray(provider.inspectionPackages) ? provider.inspectionPackages : []
    const fixedPackages = packages.flatMap(p => p.pricing.model.kind === 'FIXED' && Number.isSafeInteger(p.pricing.model.pricePence) && p.pricing.model.pricePence >= 0 ? [p.pricing.model.pricePence] : []);
    if (fixedPackages.length) return (fixedPackages.length === packages.length ? 'Packages' : 'Fixed-price packages') + ' from ' + money(Math.min(...fixedPackages));
    return 'Calculate your price';
}
function ProviderSummary({ provider }: {
    provider: ProviderOffering;
}) {
    const rule = provider.pricing, rating = provider.rating, discovery = discoveryLabel(provider);
    const hasRating = !!rating && Number.isSafeInteger(rating.count) && rating.count > 0 && typeof rating.average === 'number' && Number.isFinite(rating.average) && rating.average >= 0 && rating.average <= 5;
    // Fixed dark identity surface follows the cinematic web card in both themes;
    // the surrounding pricing and details use the existing theme-aware marketplace surfaces.
    return <View style={{ gap: 14 }}>
        <View style={{ backgroundColor: '#020617', borderRadius: 14, padding: 16, gap: 12 }}>
            <Text style={[s.body, { color: '#FECACA', fontWeight: '700' }]}>{serviceLabels[provider.category]}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                {provider.logo && <PresentedProfileImage uri={provider.logo} fallbackFit="contain" style={{ width: 64, height: 64, backgroundColor: '#FFFFFF', borderRadius: 10 }}/>}
                <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 140, minWidth: 0, gap: 4 }}>
                    <Text accessibilityRole="header" style={[s.title, { color: '#FFFFFF' }]}>{provider.businessName}</Text>
                    <Text style={[s.body, { color: '#E2E8F0' }]}>Operating postcode area: {provider.operatingArea || 'Not supplied'}</Text>
                </View>
            </View>
            {provider.verified === true && <Text style={[s.body, { color: '#A7F3D0', fontWeight: '700' }]}>Verified {serviceLabels[provider.category].toLowerCase()} provider</Text>}
        </View>
        {!!discovery && <Text style={[s.body, { fontWeight: '700' }]}>{discovery}</Text>}
        <View style={[s.card, { gap: 6, padding: 12 }]}>
            <Text style={[s.body, { fontWeight: '700', fontSize: 14 }]}>Published pricing</Text>
            <Text style={[s.title, { fontSize: 22 }]}>{publishedPriceLabel(provider)}</Text>
            {!provider.customerServiceChargePercent && rule && <Text style={s.body}>Minimum {money(rule.minimumPence)} {'\u00b7'} Base charge {money(rule.basePence)} {'\u00b7'} {rule.tax.mode === 'NONE' ? 'No provider VAT' : rule.tax.mode === 'INCLUSIVE' ? 'VAT included' : 'VAT added at calculation'}</Text>}
        </View>
        {!!provider.description && <Text style={s.body}>{provider.description}</Text>}
        <View style={{ gap: 10 }}>
            <View style={{ gap: 2 }}><Text style={[s.body, { fontWeight: '700' }]}>{provider.category === 'inspection' ? 'Service coverage' : 'Collection coverage'}</Text><Text style={s.body}>{coverageLabel(provider.collectionCoverage)}</Text></View>
            {provider.category !== 'inspection' && <View style={{ gap: 2 }}><Text style={[s.body, { fontWeight: '700' }]}>Destination coverage</Text><Text style={s.body}>{coverageLabel(provider.destinationCoverage)}</Text></View>}
            {provider.coverageRequiresAddress && <Text style={[s.body, { fontWeight: '700' }]}>Radius coverage is provisional until the full service addresses are checked.</Text>}
        </View>
        <View style={{ gap: 4 }}>
            <Text style={[s.body, { fontWeight: '700' }]}>{hasRating ? 'Overall account rating ' + rating!.average!.toFixed(1) + '/5 (' + rating!.count + (rating!.count === 1 ? ' review)' : ' reviews)') : !rating || rating.count === 0 ? 'No account reviews yet' : 'Account rating unavailable'}</Text>
            <Text style={[s.body, { fontWeight: '700' }]}>{completedJobsLabel(provider.completedJobs)}</Text>
            <Text style={s.body}>Across all services. Excludes test, refunded and disputed jobs.</Text>
        </View>
        <Text style={s.body}>Choose a date to check working hours. Booking capacity is confirmed separately.</Text>
    </View>;
}
function NativeDirectory({ geography, setGeography, initial, signedIn, onSignIn, onClose, onSelect, saved, allowed, isCurrent }: {
    allowed: readonly ServiceCategory[];
    isCurrent: () => boolean;
    saved: SavedProvidersController;
    geography: DiscoveryFilters;
    setGeography: (value: DiscoveryFilters) => void;
    initial: NativeMarketplaceEntry;
    signedIn: boolean;
    onSignIn: (entry: NativeMarketplaceEntry) => void;
    onClose: () => void;
    onSelect: (value: Selection) => void;
}) {
    const [category, setCategory] = useState<ServiceCategory>(initial.category || 'delivery'), [name, setName] = useState('');
    const [details, setDetails] = useState<JourneyInput>({ ...initial, vehicleCondition: initial.vehicleCondition || 'RUNNING' });
    const [order,setOrder]=useState<'price'|'nearest'|'earliest'>('price');
    const [catalogueResult, setCatalogue] = useState<Awaited<ReturnType<typeof findProviders>> | null>(null), [comparisonResult, setComparison] = useState<ComparisonResult | null>(null);
    const [savedOnly, setSavedOnly] = useState(false), [loadedMode, setLoadedMode] = useState('');
    const mode = savedOnly ? 'saved:' + saved.actorId + ':' + saved.generation + ':' + saved.version : 'all';
    const latestMode = useRef(mode); latestMode.current = mode;
    const catalogue = loadedMode === mode ? catalogueResult : null, comparison = loadedMode === mode ? comparisonResult : null;
    const latestCategory = useRef(category); latestCategory.current = category;
    const current = () => isCurrent() && latestCategory.current === category && allowed.includes(category) && request.scope.current.active && latestMode.current === mode && (!savedOnly || !!saved.actorId && saved.ready && saved.isCurrent(saved.actorId));
    useEffect(() => { if (!saved.actorId) setSavedOnly(false); }, [saved.actorId]);
    const [list, setList] = useState(false), [now, setNow] = useState(Date.now()), request = useMarketRequest(), scroll = useRef<ScrollView>(null);
    const { width, fontScale } = useWindowDimensions();
    const valid = !!details.collectionPostcode?.trim() && vehicleTypes.includes(details.vehicleType as any) && (category === 'inspection' || !!details.destinationPostcode?.trim()) && (!details.preferredDate || /^\d{4}-\d{2}-\d{2}$/.test(details.preferredDate));
    const invalidate = () => { request.invalidate(); setCatalogue(null); setComparison(null); };
    const change = (key: keyof JourneyInput, value: string) => { invalidate(); setDetails(old => ({ ...old, [key]: value })); };
    function browse(page = 1) {
        if (!current() || request.scope.current.pending)
            return;
        setComparison(null);
        setCatalogue(null);
        if (category !== 'inspection' && !vehicleConditions.includes(details.vehicleCondition as typeof vehicleConditions[number])) {
            request.setError('Choose a valid vehicle condition before finding providers.');
            return;
        }
        const params = new URLSearchParams({ category, page: String(page) });
        if (name.trim())
            params.set('name', name.trim());
        for (const key of ['collectionPostcode', 'destinationPostcode', 'vehicleType'] as const)
            if (details[key] && (key !== 'destinationPostcode' || category !== 'inspection'))
                params.set(key, details[key]!);
        if (category !== 'inspection' && details.vehicleCondition)
            params.set('vehicleCondition', details.vehicleCondition);
        if (geographyEnabled) for (const [key, value] of Object.entries(discoveryParams(geography))) params.set(key, value);
        void request.run(async () => {
            const value = await (savedOnly ? findSavedProviders(params, saved.actorId!) : findProviders(params));
            if (value.items.some(provider => provider.category !== category || !allowed.includes(provider.category))) throw new Error('The provider results could not be verified. Search again.');
            return value;
        }, value => {
            if (current()) { setCatalogue(value); setLoadedMode(mode); }
        });
    }
    function compare(page = 1, comparisonVersion?: string) {
        if (!current() || !signedIn || !valid || request.scope.current.pending)
            return;
        setCatalogue(null);
        setComparison(null);
        const compareRequest = (body: Parameters<typeof compareProviders>[0]) => savedOnly ? compareSavedProviders(body, saved.actorId!) : compareProviders(body);
        void request.run(() => compareRequest({ comparisonVersion, ...(order === "price" ? {} : {comparisonOrder:order}), ...(geographyEnabled ? discoveryParams(geography) : {}), category, collectionPostcode: details.collectionPostcode!, vehicleType: details.vehicleType!,
            ...(category === 'inspection' ? {} : { destinationPostcode: details.destinationPostcode, vehicleCondition: details.vehicleCondition }),
            ...(details.preferredDate ? { preferredDate: details.preferredDate } : {}), ...(name.trim() ? { name: name.trim() } : {}), page: String(page) }).then(value=>{
            if ((value.comparisonOrder ?? 'price')!==order) throw new Error('This comparison order is unavailable.');
            if (value.items.some(item => item.provider.category !== category || !allowed.includes(item.provider.category))) throw new Error('The comparison results could not be verified. Compare again.');
            return value;
        }), value => { if (current()) { setComparison(value); setLoadedMode(mode); setNow(Date.now()); } });
    }
    useEffect(() => { invalidate(); browse(); }, [category, mode, savedOnly && saved.ready, savedOnly && saved.loading]);
    useEffect(() => {
        if (!comparison) return;
        const remaining = Date.parse(comparison.expiresAt) - Date.now();
        if (!Number.isFinite(remaining) || remaining <= 0) return;
        const timer = setTimeout(() => setNow(Date.now()), Math.min(remaining, 2_147_483_647));
        return () => clearTimeout(timer);
    }, [comparison, now]);
    const expired = !!comparison && (!liveUntil(comparison.expiresAt) || now >= Date.parse(comparison.expiresAt));
    const cards = (comparison ? (expired ? [] : comparison.items) : catalogue?.items.map(provider => ({ provider, package: null, price: null })) || []).filter(item => item.provider.category === category && allowed.includes(item.provider.category));
    const result = comparison || catalogue;
    const noun = comparison ? 'price' : 'provider';
    const resultCount = result ? result.total + ' matching ' + noun + (result.total === 1 ? '' : 's') : '';
    function select(provider: ProviderOffering, item?: ComparisonItem) {
        if (!current() || provider.category !== category || !allowed.includes(provider.category) || request.scope.current.pending || comparison && !liveUntil(comparison.expiresAt))
            return;
        const journey = item && comparison ? { ...details, ...Object.fromEntries(new URLSearchParams(comparisonJourney(comparison, item))) } : details;
        onSelect({ businessUserId: provider.businessUserId, category: provider.category, revisionId: provider.id, journey });
    }
    return <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" style={s.page} contentContainerStyle={s.content}>
    <MarketButton label="Back to TradeXchange" outline onPress={onClose}/><View style={{ backgroundColor: '#111c31', borderRadius: 16, borderLeftWidth: 4, borderLeftColor: '#e6323a', padding: 18, gap: 8 }}><Text style={{ color: '#fda4af', fontSize: 14, fontWeight: '700' }}>TRADEXCHANGE / JOURNEY CALCULATOR</Text><Text accessibilityRole="header" style={[s.title, { color: '#ffffff' }]}>Find. Compare. Calculate. Book.</Text><Text style={[s.body, { color: '#f1f5f9' }]}>One journey. Published provider prices. Your choice.</Text></View>
    <Text style={s.body}>Choose a provider's published prices. No competitive service bidding.</Text>
    <NativeSavedControls saved={saved} savedOnly={savedOnly} visibleProviders={cards.map(item => item.provider)}
        onSignIn={() => { if (current()) onSignIn({ ...details, category }); }}
        onToggle={() => { if (!saved.actorId || !saved.ready || !saved.isCurrent(saved.actorId) || latestMode.current !== mode) return; invalidate(); setSavedOnly(value => !value); }}/>
    {savedOnly && <Text style={s.body}>Showing providers saved for your account. Current eligibility and filters still apply.</Text>}
    <View style={s.card}><MarketChoice label="Service" value={category} options={allowed.map(value => ({ value, label: serviceLabels[value] }))} onChange={v => { if (current() && allowed.includes(v as ServiceCategory)) {
        invalidate();
        setCategory(v as ServiceCategory);
    } }}/>
      <MarketField label="Business name (optional)" value={name} onChange={v => { invalidate(); setName(v); }}/>
      <MarketField label={category === 'inspection' ? 'Vehicle location postcode' : 'Collection postcode'} value={details.collectionPostcode || ''} maxLength={12} onChange={v => change('collectionPostcode', v)}/>
      {category !== 'inspection' && <MarketField label="Destination postcode" value={details.destinationPostcode || ''} maxLength={12} onChange={v => change('destinationPostcode', v)}/>}
      <MarketChoice label="Vehicle type" value={details.vehicleType || ''} options={vehicleTypes.map(value => ({ value, label: value.toLowerCase().replaceAll('_', ' ') }))} onChange={v => change('vehicleType', v)}/>
      {category !== 'inspection' && <MarketChoice label="Vehicle condition" value={details.vehicleCondition || 'RUNNING'} options={[{ value: 'RUNNING', label: 'Running and driveable' }, { value: 'NON_RUNNING', label: 'Non-running' }, { value: 'DAMAGED', label: 'Damaged' }]} onChange={v => change('vehicleCondition', v)}/>}
      <MarketField label="Preferred date (YYYY-MM-DD, optional)" value={details.preferredDate || ''} maxLength={10} onChange={v => change('preferredDate', v)}/>
      {geographyEnabled && <ProviderLocationFilters value={geography} onChange={v => { invalidate(); setGeography(v); }} />}
      <MarketButton label="Find providers" disabled={request.busy} onPress={() => browse()}/>
      <MarketChoice label="Compare by" value={order} options={[{value:'price',label:'Lowest total first'},...(geographyEnabled?[{value:'nearest',label:'Nearest first'}]:[]),{value:'earliest',label:'Earliest availability first'}]} onChange={value=>{invalidate();setOrder(value as typeof order);}}/>
      {order==='earliest' && <Text style={s.body}>Choose a date to check that day, or leave it blank to search the next 30 days including today. Times are provisional.</Text>}
      {order==='nearest' && <Text style={s.body}>Nearest uses your chosen search location, or the vehicle postcode if none is selected. Straight-line distance is only for finding providers.</Text>}
      {signedIn ? <><MarketButton label="Compare journey prices" disabled={request.busy || !valid} onPress={() => compare()}/>{!valid && <Text style={s.body}>Enter the journey postcodes and vehicle type to compare calculated totals.</Text>}</> : <MarketButton label="Sign in to compare prices" onPress={() => { if (current()) onSignIn({ ...details, category }); }}/>}
    </View>
    {!!result?.discoveryAttribution && <Text style={s.body}>{result.discoveryAttribution}</Text>}
    {comparison && <Text style={s.body}>{comparison.comparisonOrder==='earliest' ? 'Earliest availability first' : comparison.comparisonOrder==='nearest' ? 'Nearest first' : 'Lowest total first'}</Text>}
    <MarketError message={request.error}/><Text accessibilityLiveRegion="polite" style={s.body}>{request.busy ? 'Checking current providers and prices…' : result ? `Page ${result.page}: ${resultCount}` : ''}</Text>
    <MarketButton label={list ? 'Show grid' : 'Show list'} outline onPress={() => setList(v => !v)}/>
    {comparison && <Text accessibilityLiveRegion="polite" style={s.body}>{expired ? 'Comparison expired. Compare again before selecting a price.' : comparison.message}</Text>}
    {comparison && !expired && <View style={[s.card, { padding: 12 }]}><Text style={[s.body, { fontWeight: '700' }]}>Comparison valid until {new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(comparison.expiresAt))} (UK time). Availability is provisional; this is not a booking.</Text></View>}
    {(comparison?.unavailablePriceCount || 0) > 0 && <Text style={[s.body, { fontWeight: '700' }]}>{comparison!.unavailablePriceCount} matching options could not be priced and are not included in these results.</Text>}
    {comparison && !expired && <NativeRoutingAttribution routeMiles={comparison.routeMiles} attribution={comparison.attribution}/>}
    {category === 'inspection' && comparison && <Text style={s.body}>Package scope varies. Review the included checks and duration before choosing.</Text>}
    {result && !request.busy && !cards.length && !expired && <Text style={s.body}>No eligible providers match these details.</Text>}
    <View style={s.row}>{cards.map((item, index) => <View key={item.provider.id + ':' + (item.package?.id || index)} style={[s.card, { width: !list && width >= 700 && fontScale <= 1.25 ? '48%' : '100%' }]}>
      <ProviderSummary provider={item.provider}/>
      {'window' in item && item.window && <Text style={[s.body,{fontWeight:'700'}]}>{windowLabel(item.window)}</Text>}
      {item.price && <View style={{ backgroundColor: '#111c31', borderRadius: 12, borderLeftWidth: 4, borderLeftColor: '#e6323a', gap: 6, padding: 16 }}><Text style={[s.body, { color: '#ffffff', fontWeight: '700' }]}>Estimated total</Text><Text style={[s.total, { color: '#ffffff' }]}>{money(item.price.grossPence)}</Text><Text style={[s.body, { color: '#f1f5f9' }]}>Review the full breakdown below. Confirm the full address and availability before booking.</Text></View>}
      {item.price && <NativePriceBreakdown price={item.price} serviceLabel={item.package ? 'Package price' : 'Mileage / service charge'} showTotal={false}/>}
      {item.package && <View style={{ gap: 8 }}><Text style={s.title}>{item.package.name}</Text><Text style={s.body}>{item.package.durationMinutes} minutes · {item.package.description}</Text>{item.package.includedChecks.map((check, i) => <Text key={i} style={s.body}>• {check}</Text>)}</View>}
      <MarketButton label="View provider and get quote" onPress={() => select(item.provider, item.price ? item as ComparisonItem : undefined)}/>
      <NativeProviderSave provider={item.provider} saved={saved} onSignIn={() => { if (current()) onSignIn({ ...details, businessUserId: item.provider.businessUserId, category: item.provider.category }); }}/>
    </View>)}</View>
    {result && !expired && <View style={s.row}><Text style={s.body}>Page {result.page} · {resultCount}</Text>
      <MarketButton label="Previous page" outline disabled={request.busy || result.page <= 1} onPress={() => comparison ? compare(result.page - 1, comparison.comparisonVersion) : browse(result.page - 1)}/>
      <MarketButton label="Next page" outline disabled={request.busy || result.page * result.pageSize >= result.total} onPress={() => comparison ? compare(result.page + 1, comparison.comparisonVersion) : browse(result.page + 1)}/></View>}
  </ScrollView>;
}
type Profile = {
    id: string;
    displayName: string;
    avatar: string | null;
    accountLabel: string;
    business: {
        id: string;
        companyName: string;
        description: string | null;
    } | null;
    rating: {
        average: number;
        count: number;
    };
    badges: {
        key: string;
        label: string;
        verified: boolean;
    }[];
};
function NativeBusiness({ selection, signedIn, onSignIn, onBack, onBooked, saved, allowed, isCurrent }: {
    allowed: readonly ServiceCategory[];
    isCurrent: () => boolean;
    saved: SavedProvidersController;
    selection: Selection;
    signedIn: boolean;
    onSignIn: (category: ServiceCategory) => void;
    onBack: () => void;
    onBooked: (id: string) => void;
}) {
    const [profile, setProfile] = useState<Profile | null>(null), [providers, setProviders] = useState<ProviderOffering[]>([]), [category, setCategory] = useState(selection.category), request = useMarketRequest();
    const latestCategory = useRef(category); latestCategory.current = category;
    const current = () => isCurrent() && request.scope.current.active && latestCategory.current === category && allowed.includes(category);
    const signIn = () => { if (current()) onSignIn(category); };
    function load() {
        if (!current() || request.scope.current.pending)
            return;
        setProfile(null);
        setProviders([]);
        void request.run(async () => {
            const [p, items] = await Promise.all([apiClient<{
                    data: Profile;
                }>('/profiles/' + encodeURIComponent(selection.businessUserId)), findProviders(new URLSearchParams({ businessUserId: selection.businessUserId }))]);
            if (p.data?.id !== selection.businessUserId || !p.data.business || items.items.some(i => i.businessUserId !== p.data.id || i.businessId !== p.data.business!.id))
                throw new Error('The shared business profile could not be verified.');
            return { profile: p.data, providers: items.items };
        }, value => { if (isCurrent()) { setProfile(value.profile); setProviders(value.providers.filter(p => allowed.includes(p.category))); } });
    }
    useEffect(() => { load(); }, [selection.businessUserId]);
    const provider = providers.find(p => p.category === category && allowed.includes(p.category));
    return <ScrollView keyboardShouldPersistTaps="handled" style={s.page} contentContainerStyle={s.content}>
    <MarketButton label="Back to providers" outline onPress={onBack}/>
    <MarketError message={request.error}/>{request.busy && <Text style={s.body}>Loading the shared business profile…</Text>}
    {!request.busy && !profile && <MarketButton label="Retry provider" onPress={load}/>}
    {profile && <><View style={s.card}><Text accessibilityRole="header" style={s.title}>{profile.business?.companyName || profile.displayName}</Text>
      <Text style={s.body}>{profile.accountLabel} · one shared business profile</Text>
      {!!profile.business?.description && <Text style={s.body}>{profile.business.description}</Text>}
      <Text style={s.body}>{profile.rating.count ? 'Overall account rating ' + profile.rating.average.toFixed(1) + '/5 (' + profile.rating.count + ' reviews)' : 'No account reviews yet'}</Text>
      {profile.badges.filter(b => b.verified).map(b => <Text key={b.key} style={s.body}>{b.label}</Text>)}
      <MarketButton label="Share business profile" outline onPress={() => { if (!current()) return; void Share.share({ message: 'https://www.carmazium.com/profile/' + encodeURIComponent(profile.id) + '#service-' + category }).catch(() => request.setError('The profile could not be shared. Try again.')); }}/>
      <MarketChoice label="Business service" value={category} options={providers.map(p => ({ value: p.category, label: serviceLabels[p.category] }))} onChange={v => { if (current() && allowed.includes(v as ServiceCategory) && providers.some(p => p.category === v))
            setCategory(v as ServiceCategory); }}/>
    </View>
    {provider ? <><View style={s.card}><ProviderSummary provider={provider}/><NativeProviderSave provider={provider} saved={saved} showRefresh onSignIn={signIn}/>{selection.revisionId && provider.id !== selection.revisionId && <Text style={s.body}>The provider has updated its published service. Review the current details before calculating.</Text>}</View>
      {signedIn ? <NativeQuotation key={provider.id} provider={provider} initial={selection.journey} onBooked={id => { if (current()) onBooked(id); }}/> : <MarketButton label="Sign in to calculate and book" onPress={signIn}/>}
    </> : <Text style={s.body}>This service is not currently published or eligible. Choose another service or return to the provider list.</Text>}
    <View style={s.card}><ProfileReviewForm profileUserId={profile.id} onSaved={load} onSignIn={signIn}/></View>
    </>}
  </ScrollView>;
}

function windowLabel(window: { startsAt: string; endsAt: string }) {
    const format = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    return 'Provisional window from ' + format.format(new Date(window.startsAt)) + ' to ' + format.format(new Date(window.endsAt)) + ' (UK time)'
}
