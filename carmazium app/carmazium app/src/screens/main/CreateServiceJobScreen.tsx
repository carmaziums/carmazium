import { marketplaceExperienceEnabled } from '../../lib/tradeMarketplace';
import { nativeContentTarget } from '../../lib/nativeContentLinks';
import React, { useEffect, useRef, useState } from 'react';
import { ScreenBackBar } from '../../components/ScreenBackBar';
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { MainStackParamList } from '../../navigation/MainStackNavigator';
import { Colors } from '../../constants/colors';
import { Elevation } from '../../constants/spacing';
import { apiClient } from '../../lib/apiClient';
import AsyncStorage from '@react-native-async-storage/async-storage';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { formatUkServiceDateTime, parseUkServiceDateTime } from '../../lib/ukServiceDateTime';
import { useAuthStore } from '../../store/authStore';

type Props = NativeStackScreenProps<MainStackParamList, 'CreateServiceJob'>;
type ServiceType = 'DELIVERY' | 'INSPECTION';
type TransportKind = 'delivery' | 'collection' | 'recovery' | 'self';
const inspectionKinds = {prepurchase:'Pre-purchase inspection', mechanical:'Mechanical condition inspection', cosmetic:'Cosmetic and bodywork inspection', stock:'Multiple vehicle / dealer stock inspection'} as const;
type InspectionKind = keyof typeof inspectionKinds;
type VehicleDraft = { listingId?: string; registration: string; make: string; model: string; year: string; notes: string };
const MAX_VEHICLES = 12;
const emptyVehicle = (): VehicleDraft => ({ registration: '', make: '', model: '', year: '', notes: '' });
const validYear = (year: string) => !year || (/^\d{4}$/.test(year) && Number(year) >= 1900 && Number(year) <= 2100);
const safeText = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : '';
const postcodeValid = (value: string) => /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i.test(value.trim());

// Existing vehicle and purchase buttons use this route. The marketplace flag
// must select the same native journey as web links without mounting legacy drafts.
export const CreateServiceJobScreen: React.FC<Props> = props => marketplaceExperienceEnabled
  ? <MarketplaceJobEntry {...props} /> : <LegacyCreateServiceJobScreen {...props} />;

function MarketplaceJobEntry({ navigation, route }: Props) {
  useEffect(() => {
    const purchase = route.params.purchase;
    const params = new URLSearchParams();
    if (route.params.kind) params.set('kind', route.params.kind);
    if (purchase) for (const [key, value] of Object.entries({ listingId: purchase.listingId, sourceAuctionId: purchase.sourceAuctionId, sourceOfferId: purchase.sourceOfferId, registration: purchase.registration, vehicleTitle: purchase.title, make: purchase.make, model: purchase.model, year: purchase.year })) {
      if (value !== undefined) params.set(key, String(value));
    }
    const target = nativeContentTarget('/services/' + (route.params.serviceType === 'INSPECTION' ? 'inspection' : 'delivery') + '?' + params.toString());
    if (target?.name === 'Services') navigation.replace('Services', target.params);
  }, [navigation, route.params]);
  return <View style={{ flex: 1, justifyContent: 'center', backgroundColor: Colors.bgPrimary }}><ActivityIndicator accessibilityLabel="Opening service marketplace" color={Colors.accent} /></View>;
}

const LegacyCreateServiceJobScreen: React.FC<Props> = ({ navigation, route }) => {
  const serviceType: ServiceType = route.params.serviceType;
  const delivery = serviceType === 'DELIVERY';
  const purchase = route.params.purchase;
  const canSelfCollect = delivery && typeof purchase?.listingId === 'string' && purchase.listingId.trim().length > 0;
  const kind = route.params.kind;
  const explicitTransport = kind === 'collection' || kind === 'recovery' || kind === 'delivery' ? kind : undefined;
  const explicitInspection = kind && Object.prototype.hasOwnProperty.call(inspectionKinds, kind) ? kind as InspectionKind : undefined;
  const userId = useAuthStore(state => state.user?.id);
  const draftKey = userId ? `tradexchange:job-draft:${userId}:${serviceType}` + (purchase?.listingId ? ":listing:" + purchase.listingId : "") : null;
  const [draftOwner, setDraftOwner] = useState<string | null>(null);
  const draftReady = Boolean(draftKey && draftOwner === draftKey);
  const pendingWrites = useRef<Promise<unknown>>(Promise.resolve());
  const posted = useRef(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [vehicles, setVehicles] = useState<VehicleDraft[]>([{
    ...emptyVehicle(),
    listingId: purchase?.listingId,
    registration: purchase?.registration || '',
    make: purchase?.make || '',
    model: purchase?.model || '', year: purchase?.year ? String(purchase.year) : '',
  }]);
  const [pickup, setPickup] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [destination, setDestination] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [address, setAddress] = useState('');
  const [inspectionKind, setInspectionKind] = useState<InspectionKind>('prepurchase');
  const [transportKind, setTransportKind] = useState<TransportKind>('delivery');
  const recovery = transportKind === 'recovery';
  const selfCollection = canSelfCollect && transportKind === 'self';
  const [saving, setSaving] = useState(false);
  const [asap, setAsap] = useState(true);
  const [requestedFor, setRequestedFor] = useState<Date | null>(null);
  const [pickerMode, setPickerMode] = useState<'date' | 'time'>('date');
  const [pickerVisible, setPickerVisible] = useState(false);
  const updateVehicle = (index: number, patch: Partial<VehicleDraft>) =>
    setVehicles(current => current.map((vehicle, i) => i === index ? { ...vehicle, ...patch } : vehicle));
  const addVehicle = () => setVehicles(current => current.length < MAX_VEHICLES ? [...current, emptyVehicle()] : current);
  const removeVehicle = (index: number) =>
    setVehicles(current => current.length > 1 ? current.filter((_, i) => i !== index) : current);
  // Drafts are local and user-scoped; old account drafts cannot appear on another login.
  useEffect(() => {
    let cancelled = false;
    setDraftOwner(null);
    // Do not retain a previous account's or service's values while restoring.
    setTitle('');
    setDescription('');
    setVehicles([{ ...emptyVehicle(), listingId: purchase?.listingId, registration: purchase?.registration || '',
      make: purchase?.make || '', model: purchase?.model || '', year: purchase?.year ? String(purchase.year) : '' }]);
    setPickup(''); setPickupAddress(''); setDestination('');
    setDeliveryAddress(''); setAddress(''); setTransportKind(explicitTransport ?? 'delivery'); setInspectionKind(explicitInspection ?? 'prepurchase');
    setAsap(true); setRequestedFor(null);
    if (!draftKey) return;
    void AsyncStorage.getItem(draftKey).then(raw => {
      if (cancelled) return;
      if (raw) {
        try {
          const saved = JSON.parse(raw) as Record<string, unknown>;
          if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
            setTitle(safeText(saved.title, 120) || (''));
            setDescription(safeText(saved.description, 2000));
            setPickup(safeText(saved.pickup, 10));
            setPickupAddress(safeText(saved.pickupAddress, 300));
            setDestination(safeText(saved.destination, 10));
            setDeliveryAddress(safeText(saved.deliveryAddress, 300));
            setAddress(safeText(saved.address, 300));
            setInspectionKind(explicitInspection ?? (typeof saved.inspectionKind === 'string' && Object.prototype.hasOwnProperty.call(inspectionKinds,saved.inspectionKind) ? saved.inspectionKind as InspectionKind : 'prepurchase'));
            setTransportKind(explicitTransport ?? ((canSelfCollect && saved.transportKind === 'self') || saved.transportKind === 'collection' || saved.transportKind === 'recovery' || saved.transportKind === 'delivery' ? saved.transportKind : saved.recovery === true ? 'recovery' : 'delivery'));
            setAsap(saved.asap !== false);
            const date = typeof saved.requestedFor === 'string' ? new Date(saved.requestedFor) : null;
            setRequestedFor(date && Number.isFinite(date.getTime()) ? date : null);
            if (Array.isArray(saved.vehicles)) {
              const restored = saved.vehicles.slice(0, MAX_VEHICLES).map((item: unknown) => {
                const v = item && typeof item === 'object' ? item as Record<string, unknown> : {};
                return { listingId: typeof v.listingId === 'string' && v.listingId === purchase?.listingId ? v.listingId : undefined, registration: safeText(v.registration, 10), make: safeText(v.make, 60),
                  model: safeText(v.model, 60), year: safeText(v.year, 4), notes: safeText(v.notes, 300) };
              });
              if (restored.length) setVehicles(restored);
            }
          }
        } catch { /* Ignore a corrupt local draft. */ }
      }
      setDraftOwner(draftKey);
    }).catch(() => { if (!cancelled) setDraftOwner(draftKey); });
    return () => { cancelled = true; };
  }, [draftKey, delivery, purchase, explicitTransport, explicitInspection, canSelfCollect]);

  useEffect(() => {
    if (!draftReady || !draftKey || posted.current) return;
    const snapshot = JSON.stringify({ title, description, vehicles, pickup, pickupAddress, destination,
      deliveryAddress, address, recovery, transportKind, inspectionKind, asap, requestedFor: requestedFor?.toISOString() ?? null });
    const timer = setTimeout(() => {
      if (posted.current) return;
      pendingWrites.current = pendingWrites.current.catch(() => {}).then(() => AsyncStorage.setItem(draftKey, snapshot));
    }, 350);
    return () => clearTimeout(timer);
  }, [draftReady, draftKey, title, description, vehicles, pickup, pickupAddress,
    destination, deliveryAddress, address, recovery, transportKind, inspectionKind, asap, requestedFor]);

  const openDatePicker = () => { setPickerMode('date'); setPickerVisible(true); };
  const onDateChange = (event: DateTimePickerEvent, selected?: Date) => {
    if (event.type === 'dismissed') { setPickerVisible(false); return; }
    if (selected) {
      let next = new Date(selected);
      if (Platform.OS === 'android' && pickerMode === 'date' && requestedFor) {
        const formatter = new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
        const parts = (date:Date) => Object.fromEntries(formatter.formatToParts(date).map(p=>[p.type,p.value]));
        const day = parts(next), time = parts(requestedFor);
        const preserved = parseUkServiceDateTime(day.year+'-'+day.month+'-'+day.day+'T'+time.hour+':'+time.minute,0);
        if (preserved) next = new Date(preserved);
      }
      setRequestedFor(next);
      setAsap(false);
    }
    if (Platform.OS === 'android' && pickerMode === 'date') {
      setPickerMode('time');
      setPickerVisible(true);
    } else if (Platform.OS !== 'ios') setPickerVisible(false);
    // iOS spinner remains open until Done so date AND time can be selected.
  };

  const field = (label: string, value: string, setValue: (value: string) => void, hint?: string, multiline = false, maxLength = 300) => (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput style={[styles.input, multiline && { height: 96, textAlignVertical: 'top' }]} value={value} onChangeText={setValue}
        placeholder={hint} placeholderTextColor={Colors.textMuted} multiline={multiline} maxLength={maxLength} autoCapitalize="sentences" />
    </View>
  );
  const submit = async () => {
    // Self-collection is a plan, never a provider job or a completed handover.
    if (transportKind === 'self' || saving || !draftReady) return;
    const incomplete = vehicles.findIndex(vehicle =>
      !vehicle.registration.trim() && !(vehicle.make.trim() && vehicle.model.trim()));
    if (incomplete !== -1) {
      Alert.alert('Vehicle details needed', `Vehicle ${incomplete + 1} needs a registration or both make and model.`);
      return;
    }
    const invalidYear = vehicles.findIndex(v => !validYear(v.year));
    if (invalidYear !== -1) {
      Alert.alert('Check vehicle year', `Vehicle ${invalidYear + 1} needs a year between 1900 and 2100.`);
      return;
    }
    if (!vehicles.length || vehicles.length > MAX_VEHICLES) {
      Alert.alert('Check vehicles', 'Each request supports 1–12 vehicles at the same location or on the same route.');
      return;
    }
    if (!asap && (!requestedFor || !Number.isFinite(requestedFor.getTime()) || requestedFor.getTime() <= Date.now())) {
      Alert.alert('Check date and time', 'Choose a future date and time, or select As soon as possible.');
      return;
    }
    if (!postcodeValid(delivery ? pickup : destination) || (delivery && !postcodeValid(destination))) {
      Alert.alert('Check postcode', 'Enter valid UK postcodes for the job location.');
      return;
    }
    setSaving(true);
    try {
      const result = await apiClient<{ data: { id: string } }>('/services/jobs', {
        method: 'POST',
        body: JSON.stringify({
          serviceType,
          title: title.trim() || (!delivery ? (inspectionKinds[inspectionKind] + ": " + (vehicles.length === 1 ? ([vehicles[0].make,vehicles[0].model].filter(Boolean).join(" ") || vehicles[0].registration || "Vehicle") : vehicles.length + " vehicles")).slice(0,120) : (transportKind.charAt(0).toUpperCase() + transportKind.slice(1) + ': ' + (vehicles.length === 1 ? ([vehicles[0].make, vehicles[0].model].filter(Boolean).join(' ') || vehicles[0].registration || 'Vehicle') : vehicles.length + ' vehicles') + ' — ' + pickup.trim().toUpperCase() + ' to ' + destination.trim().toUpperCase()).slice(0,120)),
          description: (!delivery ? 'Inspection requested: ' + inspectionKinds[inspectionKind] + '.\n' + description.trim() : delivery && transportKind === 'collection' ? 'Transport requested: Collection.\n' + description.trim() : description.trim()).trim().slice(0,2000) || undefined,
          requestedFor: asap ? undefined : requestedFor!.toISOString(),
          ...(delivery
            ? {
                pickupPostcode: pickup.trim().toUpperCase(),
                pickupAddress: pickupAddress.trim() || undefined,
                deliveryPostcode: destination.trim().toUpperCase(),
                deliveryAddress: deliveryAddress.trim() || undefined,
                isRecovery: recovery,
              }
            : { servicePostcode: destination.trim().toUpperCase(), serviceAddress: address.trim() || undefined }),
          vehicles: vehicles.map(vehicle => ({
            ...(vehicle.listingId && vehicle.listingId === purchase?.listingId ? { listingId: vehicle.listingId } : {}),
            registration: vehicle.registration.replace(/\s+/g, '').toUpperCase() || undefined,
            make: vehicle.make.trim() || undefined,
            model: vehicle.model.trim() || undefined,
            year: vehicle.year ? Number(vehicle.year) : undefined,
            notes: vehicle.notes.trim() || undefined,
          })),
        }),
        timeoutMs: 30000,
      });
      // The website takes customers straight to the new job. Do the same in
      // the existing Android app rather than forcing a detour via My Jobs.
      posted.current = true;
      if (draftKey) {
        // Clear after any in-flight autosave; a successful job must not reappear.
        pendingWrites.current = pendingWrites.current.catch(() => {}).then(() => AsyncStorage.removeItem(draftKey));
        await pendingWrites.current.catch(() => {});
      }
      if (result?.data?.id) navigation.replace('CustomerServiceJobDetail', { jobId: result.data.id });
      else navigation.replace('CustomerServiceJobs');
    } catch (error: any) {
      Alert.alert('Could not post job', error?.message || 'Please try again.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <View style={styles.container}>
    <ScreenBackBar title="TradeXchange" forceSafeArea />
    <ScrollView style={styles.container} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>{delivery ? 'Request vehicle transport' : 'Request vehicle inspection'}</Text>
      <Text style={styles.subtitle}>Approved providers can quote for your request. Posting does not book a provider or take payment.</Text>
      {delivery && <View style={styles.whenCard}><Text style={styles.label}>Choose transport type</Text>{(['delivery','collection','recovery',...(canSelfCollect ? ['self'] : [])] as TransportKind[]).map(kind => <TouchableOpacity key={kind} style={[styles.addVehicle, transportKind === kind && {borderColor: Colors.accent}]} accessibilityRole="radio" accessibilityState={{checked: transportKind === kind}} onPress={() => setTransportKind(kind)}><Text style={styles.addVehicleText}>{kind === 'self' ? "I'm collecting this car myself" : kind.charAt(0).toUpperCase() + kind.slice(1)}{transportKind === kind ? ' — selected' : ''}</Text></TouchableOpacity>)}</View>}
      {selfCollection ? (
        <View style={styles.whenCard}>
          <Text style={styles.label}>Collect the vehicle yourself</Text>
          <Text style={styles.subtitle}>
            Arrange a collection time and location directly with the seller. No TradeXchange booking or transport payment is needed.
          </Text>
          <Text style={styles.subtitle}>
            This choice does not mark the car collected. After you have paid the seller and received the car, open your purchase and tap "I've collected this car".
          </Text>
          <TouchableOpacity accessibilityRole="button" style={styles.addVehicle} onPress={() => navigation.goBack()}>
            <Text style={styles.addVehicleText}>{purchase ? 'Back to vehicle' : 'Back'}</Text>
          </TouchableOpacity>
        </View>
      ) : <>
      {!delivery && <View style={styles.whenCard}><Text style={styles.label}>Inspection type</Text>{(Object.keys(inspectionKinds) as InspectionKind[]).map(kind => <TouchableOpacity key={kind} style={[styles.addVehicle, inspectionKind === kind && {borderColor: Colors.accent}]} accessibilityRole="radio" accessibilityState={{checked:inspectionKind === kind}} onPress={()=>setInspectionKind(kind)}><Text style={styles.addVehicleText}>{inspectionKinds[kind]}{inspectionKind === kind ? ' — selected' : ''}</Text></TouchableOpacity>)}</View>}
      {field('Request title (optional)', title, setTitle, 'Leave blank for automatic title', false, 120)}
      {!delivery && <Text style={styles.subtitle}>Vehicles ({vehicles.length}/12). Same location, one quote and completion outcome. Use separate requests for individual outcomes.</Text>}
      {delivery && <Text style={styles.subtitle}>Vehicles ({vehicles.length}/12). All vehicles must travel on the same route.</Text>}
      {vehicles.map((vehicle, index) => (
        <View key={index} style={styles.vehicleCard}>
          <View style={styles.vehicleHeader}>
            <Text style={styles.vehicleHeading}>Vehicle {index + 1}</Text>
            {vehicles.length > 1 && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={`Remove vehicle ${index + 1}`}
                onPress={() => removeVehicle(index)} disabled={saving}>
                <Text style={styles.removeVehicle}>Remove</Text>
              </TouchableOpacity>
            )}
          </View>
          {field('Registration (or make and model)', vehicle.registration, value => updateVehicle(index, { registration: value }), 'AB12 CDE', false, 10)}
          {field('Make', vehicle.make, value => updateVehicle(index, { make: value }), 'Vehicle make', false, 60)}
          {field('Model', vehicle.model, value => updateVehicle(index, { model: value }), 'Vehicle model', false, 60)}
          {field('Year', vehicle.year, value => updateVehicle(index, { year: value.replace(/[^0-9]/g, '').slice(0, 4) }), '2021', false, 4)}
          {field('Vehicle notes', vehicle.notes, value => updateVehicle(index, { notes: value }), 'Condition, access or equipment', false, 300)}
        </View>
      ))}
      {vehicles.length < MAX_VEHICLES && (
        <TouchableOpacity accessibilityRole="button" disabled={saving} onPress={addVehicle} style={styles.addVehicle}>
          <Text style={styles.addVehicleText}>+ Add another vehicle</Text>
        </TouchableOpacity>
      )}
      {delivery ? (
        <>
          {field('Collection postcode *', pickup, setPickup, 'B19 1ES', false, 10)}
          {field('Collection address (optional)', pickupAddress, setPickupAddress, 'Shared with the chosen provider')}
          {field('Delivery postcode *', destination, setDestination, 'SW1A 1AA', false, 10)}
          {field('Delivery address (optional)', deliveryAddress, setDeliveryAddress, 'Shared with the chosen provider')}
          {recovery && <Text style={styles.subtitle}>Describe non-running vehicles, keys, tyres and access restrictions in the vehicle notes.</Text>}
        </>
      ) : (
        <>
          {field('Inspection postcode *', destination, setDestination, 'B19 1ES', false, 10)}
          {field('Inspection address', address, setAddress, 'Optional location details')}
        </>
      )}
      <View style={styles.whenCard}>
        <Text style={styles.label}>When is the work needed?</Text>
        <View style={styles.toggle}><Text style={styles.label}>As soon as possible</Text>
          <Switch value={asap} onValueChange={(value) => { setAsap(value); if (value) setPickerVisible(false); }} accessibilityLabel="As soon as possible" /></View>
        {!asap && (
          <TouchableOpacity accessibilityRole="button" onPress={openDatePicker} style={styles.addVehicle}
            accessibilityLabel="Choose preferred date and time">
            <Text style={styles.addVehicleText}>{requestedFor ? formatUkServiceDateTime(requestedFor.toISOString()) : 'Choose future date and time'}</Text>
          </TouchableOpacity>
        )}
        {!asap && pickerVisible && (
          <>
            <DateTimePicker value={requestedFor ?? new Date(Date.now() + 24 * 60 * 60 * 1000)}
              mode={Platform.OS === 'ios' ? 'datetime' : pickerMode} timeZoneName="Europe/London" minimumDate={new Date()}
              onChange={onDateChange} display={Platform.OS === 'ios' ? 'spinner' : 'default'} />
            {Platform.OS === 'ios' && (
              <TouchableOpacity style={styles.datePickerDone}
                accessibilityRole="button" accessibilityLabel="Done choosing date and time"
                onPress={() => setPickerVisible(false)}>
                <Text style={styles.datePickerDoneText}>Done</Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </View>
      {field(delivery ? 'Additional details' : 'Requested scope and report requirements', description, setDescription, 'Condition, availability and special instructions', true, 2000)}
      <TouchableOpacity accessibilityRole="button" disabled={saving || !draftReady} onPress={() => void submit()} style={[styles.submit, (saving || !draftReady) && { opacity: 0.6 }]}>
        {saving ? <ActivityIndicator color={Colors.onAccent} /> : <Text style={styles.submitText}>{'Request quotes'}</Text>}
      </TouchableOpacity>
      </>}
    </ScrollView>
    </View>
  );
};
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bgPrimary },
  content: { padding: 20, gap: 18, paddingBottom: 50 },
  title: { fontSize: 23, fontWeight: '700', color: Colors.white },
  subtitle: { fontSize: 14, color: Colors.textSecondary, lineHeight: 21 },
  field: { gap: 7 },
  label: { color: Colors.white, fontSize: 14, fontWeight: '600' },
  input: { borderColor: Colors.borderSubtle, borderWidth: 1, borderRadius: 12, color: Colors.white, backgroundColor: Colors.bgCardSolid, padding: 14, minHeight: 50 },
  toggle: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  whenCard: { gap: 12, borderColor: Colors.borderSubtle, borderWidth: 1, borderRadius: 12, padding: 14 },
  datePickerDone: { minHeight: 48, backgroundColor: Colors.accent, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  datePickerDoneText: { color: Colors.onAccent, fontWeight: '700', fontSize: 14 },
  vehicleCard: { borderColor: Colors.borderSubtle, borderWidth: 1, borderRadius: 12, padding: 12, gap: 12, backgroundColor: Colors.bgCardSolid },
  vehicleHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  vehicleHeading: { fontSize: 16, fontWeight: '700', color: Colors.white },
  removeVehicle: { color: Colors.warning, fontWeight: '700' },
  addVehicle: { borderColor: Colors.accent, borderWidth: 1, borderRadius: 12, padding: 14, alignItems: 'center' },
  addVehicleText: { color: Colors.accent, fontWeight: '700' },
  submit: { borderRadius: 12, backgroundColor: Colors.accent, padding: 17, alignItems: 'center', borderBottomWidth: 3, borderBottomColor: Colors.accentDark, ...Elevation.neon },
  submitText: { color: Colors.onAccent, fontWeight: '700' },
});
