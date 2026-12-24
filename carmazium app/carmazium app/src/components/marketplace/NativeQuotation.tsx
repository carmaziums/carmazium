import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { NativePriceBreakdown } from './NativePriceBreakdown';
import { NativeRoutingAttribution } from './NativeRoutingAttribution';
import { apiClient } from '../../lib/apiClient';
import { addressWithPostcode, money, type ProviderOffering, type Quotation } from '../../lib/tradeMarketplace';
import { MarketButton, MarketChoice, MarketField, MarketError, marketStyles as s, useMarketRequest, liveUntil, safeId, verifiedQuote } from './MarketplaceFields';
export type JourneyInput = {
    sourceAuctionId?: string;
    sourceOfferId?: string;
    listingId?: string;
    vehicleRegistration?: string;
    vehicleDetails?: string;
    collectionPostcode?: string;
    destinationPostcode?: string;
    vehicleType?: string;
    vehicleCondition?: string;
    preferredDate?: string;
    packageId?: string;
};
const conditions = [{ value: 'RUNNING', label: 'Running and driveable' }, { value: 'NON_RUNNING', label: 'Non-running' }, { value: 'DAMAGED', label: 'Damaged' }];
const title = (value: string) => value.toLowerCase().replaceAll('_', ' ');
export function NativeQuotation({ provider, initial = {}, onBooked }: {
    provider: ProviderOffering;
    initial?: JourneyInput;
    onBooked: (jobId: string) => void;
}) {
    const [details, setDetails] = useState<JourneyInput>(initial), [base, setBase] = useState<Quotation | null>(null), [addressQuote, setAddressQuote] = useState<Quotation | null>(null);
    const [collectionAddress, setCollectionAddress] = useState(''), [destinationAddress, setDestinationAddress] = useState('');
    const [now, setNow] = useState(Date.now()), request = useMarketRequest();
    useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
    const inspection = provider.category === 'inspection', pack = provider.inspectionPackages.find(p => p.id === details.packageId);
    const valid = !!details.collectionPostcode?.trim() && provider.vehicleTypes.includes(details.vehicleType || '') &&
        (inspection ? !!pack?.vehicleTypes.includes(details.vehicleType || '') : !!details.destinationPostcode?.trim() && conditions.some(c => c.value === details.vehicleCondition)) &&
        (!details.preferredDate || /^\d{4}-\d{2}-\d{2}$/.test(details.preferredDate));
    const needsFullAddress = provider.coverageRequiresAddress === true || provider.collectionCoverage?.kind === 'BASE_RADIUS' ||
        (!inspection && (provider.destinationCoverage?.kind === 'BASE_RADIUS' ||
            !!provider.pricing?.billableLegs?.some(leg => leg !== 'COLLECTION_TO_DESTINATION')));
    const addressRequested = needsFullAddress || !!collectionAddress.trim() || (!inspection && !!destinationAddress.trim());
    const validAddresses = !!collectionAddress.trim() && (inspection || !!destinationAddress.trim());
    const change = (key: keyof JourneyInput, value: string) => { request.invalidate(); setBase(null); setAddressQuote(null); setDetails(old => ({ ...old, [key]: value, ...(key === 'vehicleType' ? { packageId: undefined } : {}) })); };
    const changeAddress = (kind: 'collection' | 'destination', value: string) => { request.invalidate(); setAddressQuote(null); (kind === 'collection' ? setCollectionAddress : setDestinationAddress)(value); };
    function calculate(addresses = addressRequested) {
        if (!valid || request.scope.current.pending || !request.scope.current.active)
            return;
        if (addresses && !validAddresses)
            return;
        setAddressQuote(null);
        if (!addresses)
            setBase(null);
        const body = { collectionPostcode: details.collectionPostcode!.trim(), vehicleType: details.vehicleType,
            ...(inspection ? { packageId: details.packageId } : { destinationPostcode: details.destinationPostcode!.trim(), vehicleCondition: details.vehicleCondition }),
            ...(details.preferredDate ? { preferredDate: details.preferredDate } : {}),
            ...(addresses ? { collectionAddress: addressWithPostcode(collectionAddress, details.collectionPostcode!), ...(!inspection ? { destinationAddress: addressWithPostcode(destinationAddress, details.destinationPostcode!) } : {}) } : {}) };
        void request.run(async () => verifiedQuote((await apiClient<{
            data: Quotation;
        }>('/services/marketplace/revisions/' + encodeURIComponent(provider.id) + '/quotations', { method: 'POST', body: JSON.stringify(body), timeoutMs: 30_000 })).data, addresses ? 'ADDRESS_ESTIMATE' : 'POSTCODE_ESTIMATE'), value => { (addresses ? setAddressQuote : setBase)(value); setNow(Date.now()); });
    }
    const quote = addressQuote || base, expired = !!quote && (!liveUntil(quote.expiresAt) || now >= Date.parse(quote.expiresAt));
    return <View style={s.card}><Text accessibilityRole="header" style={s.title}>Calculate your {provider.category} price</Text>
    <MarketField label={inspection ? 'Vehicle location postcode' : 'Collection postcode'} value={details.collectionPostcode || ''} maxLength={12} onChange={v => change('collectionPostcode', v)}/>
    {!inspection && <MarketField label="Destination postcode" value={details.destinationPostcode || ''} maxLength={12} onChange={v => change('destinationPostcode', v)}/>}
    <MarketChoice label="Vehicle type" value={details.vehicleType || ''} options={provider.vehicleTypes.map(v => ({ value: v, label: title(v) }))} onChange={v => change('vehicleType', v)}/>
    {inspection ? <MarketChoice label="Inspection package" value={details.packageId || ''} options={provider.inspectionPackages.filter(p => !details.vehicleType || p.vehicleTypes.includes(details.vehicleType)).map((p, i) => ({ value: p.id, label: p.name + ' · ' + p.durationMinutes + ' minutes · option ' + (i + 1) }))} onChange={v => change('packageId', v)}/>
            : <MarketChoice label="Vehicle condition" value={details.vehicleCondition || ''} options={conditions} onChange={v => change('vehicleCondition', v)}/>}
    {pack && <View style={{ gap: 8 }}><Text style={s.body}>{pack.description}</Text>{pack.includedChecks.map((check, i) => <Text key={i} style={s.body}>• {check}</Text>)}</View>}
    <MarketField label="Preferred date (YYYY-MM-DD, optional for a price)" value={details.preferredDate || ''} maxLength={10} onChange={v => change('preferredDate', v)}/>
    <Text style={s.body}>{needsFullAddress
        ? (inspection ? 'A full vehicle location address is required to calculate this service.' : 'Full collection and destination addresses are required to calculate this service.')
        : (inspection ? 'A full location address is optional for a postcode estimate. Add it for an address-specific price.' : 'Full addresses are optional for a postcode estimate. Enter both for an address-specific price.')}</Text>
    <MarketField label={inspection ? 'Full vehicle location address' : 'Full collection address'} value={collectionAddress} maxLength={300} onChange={v => changeAddress('collection', v)}/>
    {!!details.collectionPostcode && <Text style={s.body}>Postcode already included: {details.collectionPostcode}</Text>}
    {!inspection && <><MarketField label="Full destination address" value={destinationAddress} maxLength={300} onChange={v => changeAddress('destination', v)}/>
      {!!details.destinationPostcode && <Text style={s.body}>Postcode already included: {details.destinationPostcode}</Text>}</>}
    {!valid && <Text style={s.body}>Enter the postcodes and choose the vehicle {inspection ? 'and package' : 'condition'}. A date is optional for a price.</Text>}
    <MarketButton label={request.busy ? 'Calculating…' : 'Calculate price'} disabled={!valid || (addressRequested && !validAddresses) || request.busy} onPress={() => calculate()}/>
    <MarketError message={request.error}/>
    {quote && <View style={{ gap: 12 }}><View style={{ backgroundColor: '#111c31', borderLeftWidth: 4, borderLeftColor: '#e6323a', borderRadius: 12, padding: 16, gap: 8 }}><Text accessibilityRole="header" style={[s.total, { color: '#ffffff' }]}>{expired ? 'Estimate expired — calculate again' : (addressQuote ? 'Address-specific total ' : 'Estimated total ') + money(quote.price.grossPence)}</Text><Text style={[s.body, { color: '#f1f5f9' }]}>{expired ? 'Previous price breakdown for reference only.' : 'Review the itemised price before checking availability.'}</Text></View>
      <NativeRoutingAttribution routeMiles={quote.routeMiles} attribution={quote.attribution}/>
      <NativePriceBreakdown price={quote.price} serviceLabel={inspection ? 'Package price' : 'Mileage / service charge'}/>
      <Text style={s.body}>{quote.message}</Text><Text style={s.body}>Valid until {new Date(quote.expiresAt).toLocaleString('en-GB', { timeZone: 'Europe/London' })} (UK time). No payment has been requested.</Text>
      <Text style={s.body}>A price is not a booking. Full addresses and current capacity must be confirmed.</Text>
      {!expired && <><MarketButton label="Recalculate for these addresses" disabled={request.busy || !validAddresses} onPress={() => calculate(true)}/>
        {addressQuote && base && <Text style={s.body}>{addressQuote.price.grossPence === base.price.grossPence ? 'The total is unchanged.' : 'The address total has ' + (addressQuote.price.grossPence > base.price.grossPence ? 'increased' : 'decreased') + ' by ' + money(Math.abs(addressQuote.price.grossPence - base.price.grossPence)) + '.'} Review the itemised total before continuing.</Text>}
      </>}
      {addressQuote && addressQuote.reservationAvailable === true && !request.busy && <NativeCapacity key={addressQuote.id} quote={addressQuote} initialDate={details.preferredDate} vehicle={details} onBooked={onBooked}/>}
    </View>}
  </View>;
}
type Window = {
    startMinute: number;
    endMinute: number;
    remaining: number;
};
type Hold = {
    id: string;
    quotationId: string;
    date: string;
    startMinute: number;
    endMinute: number;
    expiresAt: string;
    status: string;
    bookingAvailable?: boolean;
    message: string;
};
const time = (minute: number) => String(Math.floor(minute / 60)).padStart(2, '0') + ':' + String(minute % 60).padStart(2, '0');
export function NativeCapacity({ quote, initialDate = '', vehicle = {}, onBooked }: {
    quote: Quotation;
    initialDate?: string;
    vehicle?: Pick<JourneyInput, 'sourceAuctionId' | 'sourceOfferId' | 'listingId' | 'vehicleRegistration' | 'vehicleDetails'>;
    onBooked: (jobId: string) => void;
}) {
    const [date, setDate] = useState(initialDate), [windows, setWindows] = useState<Window[] | null>(null), [selected, setSelected] = useState(''), [accepted, setAccepted] = useState(false);
    const [hold, setHold] = useState<Hold | null>(null), [released, setReleased] = useState(false), [registration, setRegistration] = useState(vehicle.vehicleRegistration || ''), [description, setDescription] = useState(vehicle.vehicleDetails || '');
    const [now, setNow] = useState(Date.now()), [attempted, setAttempted] = useState(false), [bookingAttempted, setBookingAttempted] = useState(false), [bookedJobId, setBookedJobId] = useState<string | null>(null), request = useMarketRequest();
    const holdInput = useRef<{
        date: string;
        startMinute: number;
        endMinute: number;
        acceptedGrossPence: number;
    } | null>(null);
    const bookingInput = useRef<{
        sourceAuctionId?: string;
        sourceOfferId?: string;
        listingId?: string;
        vehicleRegistration: string;
        vehicleDetails: string;
        acceptedGrossPence: number;
    } | null>(null), finished = useRef(false);
    useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
    const eligible = quote.precision === 'ADDRESS_ESTIMATE' && quote.reservationAvailable === true && safeId(quote.id) && Number.isSafeInteger(quote.price.grossPence);
    const viewVersion = request.scope.current.version;
    const ready = () => eligible && !released && !finished.current && liveUntil(quote.expiresAt) && (!hold || liveUntil(hold.expiresAt));
    const expired = !liveUntil(quote.expiresAt) || now >= Date.parse(quote.expiresAt) || (hold !== null && (!liveUntil(hold.expiresAt) || now >= Date.parse(hold.expiresAt)));
    function check() {
        if (viewVersion !== request.scope.current.version || !ready() || holdInput.current || !/^\d{4}-\d{2}-\d{2}$/.test(date) || request.scope.current.pending)
            return;
        setWindows(null);
        setSelected('');
        setAccepted(false);
        void request.run(async () => {
            const { data } = await apiClient<{
                data: {
                    date: string;
                    timeZone: string;
                    windows: Window[];
                };
            }>('/services/marketplace/quotations/' + quote.id + '/availability?date=' + encodeURIComponent(date));
            if (data.date !== date || data.timeZone !== 'Europe/London' || !Array.isArray(data.windows) || data.windows.some(w => !Number.isInteger(w.startMinute) || !Number.isInteger(w.endMinute) || !Number.isInteger(w.remaining) || w.startMinute < 0 || w.endMinute > 1440 || w.startMinute >= w.endMinute || w.remaining < 0))
                throw new Error('Availability could not be verified. Check again.');
            return data.windows;
        }, values => { if (ready())
            setWindows(values); });
    }
    function reserve() {
        const window = windows?.find(w => String(w.startMinute) === selected && w.remaining > 0);
        if (viewVersion !== request.scope.current.version || !ready() || hold || !window || !accepted || request.scope.current.pending)
            return;
        holdInput.current ??= { date, startMinute: window.startMinute, endMinute: window.endMinute, acceptedGrossPence: quote.price.grossPence };
        setAttempted(true);
        void request.run(async () => {
            const value = (await apiClient<{
                data: Hold;
            }>('/services/marketplace/quotations/' + quote.id + '/holds', { method: 'POST', body: JSON.stringify(holdInput.current) })).data;
            if (!value || !safeId(value.id) || value.quotationId !== quote.id || value.date !== holdInput.current!.date || value.startMinute !== holdInput.current!.startMinute || value.endMinute !== holdInput.current!.endMinute || value.status !== 'HELD' || !Number.isFinite(Date.parse(value.expiresAt)) || Date.parse(value.expiresAt) > Date.parse(quote.expiresAt))
                throw new Error('Hold could not be verified. Retry the same request.');
            return value;
        }, setHold);
    }
    function book() {
        if (viewVersion !== request.scope.current.version || !hold || hold.bookingAvailable !== true || finished.current || released || request.scope.current.pending || (!bookingInput.current && !ready()))
            return;
        const plate = registration.trim().toUpperCase(), details = description.trim();
        if (!bookingInput.current && ((!plate && details.length < 5) || (plate && !/^[A-Z0-9 -]{2,15}$/.test(plate)) || details.length > 300)) {
            request.setError('Enter a valid registration or at least five characters of identifying details.');
            return;
        }
        bookingInput.current ??= { ...(vehicle.listingId ? { listingId: vehicle.listingId, ...(vehicle.sourceAuctionId ? { sourceAuctionId: vehicle.sourceAuctionId } : {}), ...(vehicle.sourceOfferId ? { sourceOfferId: vehicle.sourceOfferId } : {}) } : {}), vehicleRegistration: plate, vehicleDetails: details, acceptedGrossPence: quote.price.grossPence };
        setBookingAttempted(true);
        void request.run(async () => {
            const value = (await apiClient<{
                data: {
                    jobId: string;
                    href: string;
                    viewer: string;
                    grossPence: number;
                };
            }>('/services/marketplace/holds/' + hold.id + '/booking', { method: 'POST', body: JSON.stringify(bookingInput.current) })).data;
            if (!value || !safeId(value.jobId) || value.href !== '/services/jobs/' + value.jobId || value.viewer !== 'customer' || value.grossPence !== quote.price.grossPence)
                throw new Error('Booking destination could not be verified. Retry to recover the same booking.');
            return value.jobId;
        }, id => { finished.current = true; setBookedJobId(id); onBooked(id); });
    }
    function release() {
        if (viewVersion !== request.scope.current.version || !hold || finished.current || released)
            return;
        void request.run(async () => {
            const result = (await apiClient<{
                data: {
                    id: string;
                    status: string;
                };
            }>('/services/marketplace/holds/' + hold.id + '/cancel', { method: 'POST' })).data;
            if (result?.id !== hold.id || result.status !== 'CANCELLED')
                throw new Error('Hold release could not be verified. Retry.');
            return result;
        }, () => { finished.current = true; setReleased(true); });
    }
    function viewBooking() {
        if (!request.scope.current.active || viewVersion !== request.scope.current.version || request.scope.current.pending || !finished.current || !bookedJobId)
            return;
        onBooked(bookedJobId);
    }
    return <View style={{ gap: 12 }}><View style={{ backgroundColor: '#111c31', borderLeftWidth: 4, borderLeftColor: '#e6323a', borderRadius: 12, padding: 16, gap: 8 }}><Text style={[s.body, { color: '#f1f5f9', fontWeight: '700' }]}>Service scheduling</Text><Text accessibilityRole="header" style={[s.title, { color: '#ffffff' }]}>{bookedJobId ? 'Booking created' : released ? 'Hold released' : hold ? expired ? 'Hold expired' : 'Capacity held' : expired ? 'Quotation expired' : 'Check availability'}</Text><Text style={[s.body, { color: '#f1f5f9' }]}>Choose a service window, hold capacity, then create your booking. Holding capacity does not take payment.</Text></View>
    {bookedJobId ? <View style={{ gap: 12 }}>
      <Text style={s.body}>Your direct booking has been created. View the booking for its current status.</Text>
      <MarketButton label="View booking" disabled={request.busy} onPress={viewBooking}/>
    </View> : !eligible ? <Text style={s.body}>Address confirmation and server availability are required.</Text> : released ? <Text style={s.body}>Your hold has been released. Recalculate to continue.</Text> : hold ? <View style={{ gap: 12 }}>
      <Text style={s.body}>{expired ? 'The quotation or hold expired. Only an existing booking can be recovered.' : 'Capacity held until ' + new Date(hold.expiresAt).toLocaleString('en-GB', { timeZone: 'Europe/London' }) + ' (UK time).'}</Text>
      <View style={[s.card, { gap: 4 }]}><Text style={s.body}>{expired ? 'Previous service window (reference only)' : 'Held service window'}</Text><Text style={s.title}>{hold.date} / {time(hold.startMinute)} - {time(hold.endMinute)} (UK time)</Text></View><Text style={s.body}>{hold.message} Changing the quotation will not extend this hold.</Text><MarketButton label="Release hold" outline disabled={request.busy} onPress={release}/>
      {hold.bookingAvailable === true && (!expired || bookingAttempted) && <>
        {vehicle.listingId && <Text style={s.body}>Selected CarMazium vehicle. Listing access and registration are checked when booking.</Text>}
        <MarketField label="Vehicle registration" value={registration} maxLength={15} disabled={request.busy || bookingAttempted} onChange={setRegistration}/>
        <MarketField label="Vehicle details (required without registration)" value={description} maxLength={300} disabled={request.busy || bookingAttempted} multiline onChange={setDescription}/>
        <Text style={s.body}>Create a direct booking for {money(quote.price.grossPence)} at the confirmed addresses and service time. Provider confirmation may be required. This does not take payment.</Text>
        {bookingAttempted && <Text style={s.body}>Retrying recovers the same booking and vehicle details.</Text>}
        <MarketButton label={bookingAttempted ? 'Recover direct booking' : 'Create direct booking'} disabled={request.busy || (!registration.trim() && !description.trim())} onPress={book}/>
      </>}
    </View> : expired ? <Text style={s.body}>This quotation expired. Recalculate to continue.</Text> : <>
      <MarketField label="Service date (YYYY-MM-DD)" value={date} maxLength={10} disabled={request.busy || attempted} onChange={v => { if (holdInput.current)
            return; request.invalidate(); setDate(v); setWindows(null); setSelected(''); setAccepted(false); }}/>
      <MarketButton label="Check availability" disabled={request.busy || attempted || !/^\d{4}-\d{2}-\d{2}$/.test(date)} onPress={check}/>
      {windows !== null && (windows.some(w => w.remaining > 0) ? <>
        <MarketChoice label="Service window (UK time)" value={selected} disabled={request.busy || attempted} options={windows.filter(w => w.remaining > 0).map(w => ({ value: String(w.startMinute), label: time(w.startMinute) + '–' + time(w.endMinute) }))} onChange={v => { if (!holdInput.current) {
                setSelected(v);
                setAccepted(false);
            } }}/>
        <Text style={s.body}>I accept {money(quote.price.grossPence)} for the confirmed addresses and selected window. Holding capacity is not a confirmed booking.</Text>
        <MarketButton label={accepted ? 'Price accepted — change' : 'Accept quoted price'} outline disabled={request.busy || attempted || !selected} onPress={() => { if (!holdInput.current)
                setAccepted(v => !v); }}/>
        {attempted && <Text style={s.body}>Retry the same hold to recover an interrupted response. Unused holds expire automatically.</Text>}
        <MarketButton label={attempted ? 'Recover capacity hold' : 'Hold capacity temporarily'} disabled={request.busy || !selected || !accepted} onPress={reserve}/>
      </> : <Text style={s.body}>No capacity is available. Choose another date.</Text>)}
    </>}
    <MarketError message={request.error}/>
  </View>;
}
