import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Linking, StyleSheet, Text, View } from 'react-native';
import { Button } from './Button';
import { Colors } from '../constants/colors';
import { apiClient } from '../lib/apiClient';
import { classifyServiceCheckoutTarget, formatPence } from '../lib/servicesApi';

export type DirectBooking = {
  jobId: string; status: string; grossPence: number; supplierPricePence?: number; customerServiceChargePence?: number; providerPence: number; platformFeePence: number;
  viewer: 'customer' | 'provider'; canConfirm: boolean; canCancel: boolean;
  paymentAvailable?: boolean; testMode?: boolean; message: string; deadline: string;
};
const labels: Record<string, string> = {
  AWAITING_PROVIDER: 'Waiting for provider confirmation',
  AWAITING_PAYMENT: 'Provider confirmed — awaiting payment',
  CANCELLED: 'Booking cancelled', EXPIRED: 'Booking expired',
};

/** Existing obligations remain visible even when new-booking flags are disabled.
 * No redirect or browser return is accepted as payment evidence.
 */
export function DirectBookingPanel({ jobId, onChange }: { jobId: string; onChange: () => unknown }) {
  const [booking, setBooking] = useState<DirectBooking | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now());
  const epoch = useRef(0), reads = useRef(0), pending = useRef(false), confirming = useRef(false);
  const changed = useRef(onChange); changed.current = onChange;
  const endpoint = '/services/marketplace/bookings/' + encodeURIComponent(jobId);
  const valid = (value: DirectBooking) => {
    if (!value || typeof value.status !== 'string' || typeof value.message !== 'string' || value.jobId !== jobId || !['customer', 'provider'].includes(value.viewer) ||
      !Number.isSafeInteger(value.grossPence) || value.grossPence < 0 ||
      !Number.isSafeInteger(value.providerPence) || !Number.isSafeInteger(value.platformFeePence) ||
      value.providerPence < 0 || value.platformFeePence < 0 ||
      (value.customerServiceChargePence === undefined && value.supplierPricePence === undefined
        ? value.providerPence + value.platformFeePence !== value.grossPence
        : value.supplierPricePence !== value.providerPence + value.platformFeePence ||
          value.grossPence > 2147483647 || value.supplierPricePence > value.grossPence ||
          value.platformFeePence !== Math.floor((value.supplierPricePence * 9 + 50) / 100) ||
          value.customerServiceChargePence !== Math.floor((value.supplierPricePence * 3 + 50) / 100) ||
          value.supplierPricePence + value.customerServiceChargePence !== value.grossPence || value.paymentAvailable === true) ||
      !Number.isFinite(Date.parse(value.deadline))) throw new Error('Booking details could not be verified. Refresh before continuing.');
    return value;
  };
  const load = useCallback(async (preserveError = false) => {
    if (pending.current) return;
    const identity = epoch.current, ticket = ++reads.current;
    confirming.current = false;
    setBusy(true); setBooking(null); if (!preserveError) setError('');
    try {
      const response = await apiClient<{ data: DirectBooking }>(endpoint);
      if (identity === epoch.current && ticket === reads.current) setBooking(valid(response.data));
    } catch (e) {
      if (identity === epoch.current && ticket === reads.current) setError(current => preserveError && current ? current : e instanceof Error ? e.message : 'Booking status is unavailable.');
    } finally { if (identity === epoch.current && ticket === reads.current) setBusy(false); }
  }, [endpoint, jobId]);
  useEffect(() => {
    epoch.current++; pending.current = false; confirming.current = false;
    setBooking(null); setNotice(''); void load();
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => { epoch.current++; reads.current++; clearInterval(timer); listener.remove(); };
  }, [load]);
  const expired = !!booking && now >= Date.parse(booking.deadline);
  const awaitingProvider = booking?.status === 'AWAITING_PROVIDER';
  const awaitingPayment = booking?.status === 'AWAITING_PAYMENT';
  const actionable = !!booking && !busy && !pending.current;
  const viewEpoch = epoch.current, viewRevision = reads.current;
  async function act(action: 'CONFIRM' | 'DECLINE' | 'CANCEL', identity: number, revision: number, deadline: string) {
    if (identity !== epoch.current || revision !== reads.current || pending.current || (action === 'CONFIRM' && Date.now() >= Date.parse(deadline))) return;
    pending.current = true; reads.current++; setBusy(true); setError(''); setNotice('');
    try {
      const response = await apiClient<{ data: DirectBooking }>(endpoint + '/action', { method: 'POST', body: JSON.stringify({ action }) });
      if (identity !== epoch.current) return;
      setBooking(valid(response.data));
      changed.current();
    } catch (e) {
      if (identity === epoch.current) { setBooking(null); setError(e instanceof Error ? e.message : 'The booking could not be updated. Refresh its status.'); }
    } finally {
      if (identity === epoch.current) { pending.current = false; confirming.current = false; setBusy(false); }
    }
  }
  function confirmAction(action: 'CONFIRM' | 'DECLINE' | 'CANCEL') {
    if (!actionable || !booking || confirming.current || pending.current || viewEpoch !== epoch.current || viewRevision !== reads.current) return;
    if (action === 'CONFIRM' ? booking.viewer !== 'provider' || !awaitingProvider || booking.canConfirm !== true || Date.now() >= Date.parse(booking.deadline) : booking.canCancel !== true || (!awaitingProvider && !awaitingPayment)) return;
    if (action === 'DECLINE' && booking.viewer !== 'provider' || action === 'CANCEL' && booking.viewer !== 'customer') return;
    confirming.current = true;
    const identity = epoch.current, revision = reads.current;
    const label = action === 'CONFIRM' ? 'Confirm booking' : action === 'DECLINE' ? 'Decline booking' : 'Cancel booking';
    Alert.alert(label, action === 'CONFIRM'
      ? 'Confirm this booking at the agreed price of ' + formatPence(booking.grossPence) + '. Do not start work until payment is confirmed.'
      : 'End this unpaid booking and release its capacity? The server checks payment again before cancellation.', [
      { text: 'Go back', style: 'cancel', onPress: () => { if (identity === epoch.current) confirming.current = false; } },
      { text: label, style: action === 'CONFIRM' ? 'default' : 'destructive', onPress: () => void act(action, identity, revision, booking.deadline) },
    ], { cancelable: true, onDismiss: () => { if (identity === epoch.current) confirming.current = false; } });
  }
  async function checkout() {
    if (!actionable || pending.current || viewEpoch !== epoch.current || viewRevision !== reads.current || confirming.current || booking?.paymentAvailable !== true || !awaitingPayment || booking.testMode !== true || booking.viewer !== 'customer' || Date.now() >= Date.parse(booking.deadline)) return;
    const identity = epoch.current;
    pending.current = true; reads.current++; setBusy(true); setError(''); setNotice('');
    try {
      const response = await apiClient<{ data: { checkoutUrl: string; testMode: boolean } }>(endpoint + '/checkout', { method: 'POST' });
      if (identity !== epoch.current) return;
      if (response.data.testMode !== true) throw new Error('Sandbox checkout could not be verified.');
      const destination = classifyServiceCheckoutTarget(response.data.checkoutUrl, jobId);
      if (destination === 'JOB_RETURN') {
        setNotice('Refreshing the server-confirmed payment status.');
        changed.current();
      } else {
        if (destination !== 'STRIPE_CHECKOUT') throw new Error('Secure checkout returned an unexpected destination.');
        const supported = await Linking.canOpenURL(response.data.checkoutUrl);
        if (identity !== epoch.current) return;
        if (!supported) throw new Error('Could not open secure checkout.');
        await Linking.openURL(response.data.checkoutUrl);
        if (identity !== epoch.current) return;
        setNotice('Sandbox checkout opened. Payment is confirmed only when the server updates this booking. Return here to check status.');
      }
    } catch (e) {
      if (identity === epoch.current) setError(e instanceof Error ? e.message : 'Checkout is unavailable. Refresh before retrying.');
    } finally {
      if (identity === epoch.current) { pending.current = false; setBusy(false); void load(true); }
    }
  }
  return <View style={styles.card} accessibilityLabel="Direct service booking">
    <View style={styles.summary}>
      <Text style={styles.heading}>Direct service booking</Text>
      {booking ? <>
        <Text accessibilityRole="header" style={styles.title}>{labels[booking.status] || booking.status.replaceAll('_', ' ')}</Text>
        <Text style={styles.heading}>{['CANCELLED', 'EXPIRED'].includes(booking.status) ? 'Historical booking total' : 'Agreed booking total'}</Text>
        <Text style={styles.total}>{['CANCELLED', 'EXPIRED'].includes(booking.status) ? 'Original price ' : ''}{formatPence(booking.grossPence)}</Text>
      </> : <Text style={styles.summaryBody}>Check the current booking status before taking action.</Text>}
    </View>
    {booking ? <>
      <Text style={styles.body}>{booking.message}</Text>
      {booking.testMode && <Text style={styles.notice}>Sandbox testing only. No real payment or service is authorised.</Text>}
      {booking.customerServiceChargePence != null && booking.supplierPricePence != null &&
        <View style={styles.breakdown}>
          <Text style={styles.body}>Price breakdown</Text>
          <View style={styles.priceRow}><Text style={styles.body}>Service price</Text><Text style={styles.amount}>{formatPence(booking.supplierPricePence)}</Text></View>
          <View style={styles.priceRow}><Text style={styles.body}>3% customer service charge</Text><Text style={styles.amount}>{formatPence(booking.customerServiceChargePence)}</Text></View>
          <Text style={styles.body}>Refunds include the same proportion of the charge.</Text>
        </View>}
      {booking.viewer === 'provider' && <Text style={styles.body}>{['CANCELLED', 'EXPIRED'].includes(booking.status) ? 'Original allocation (for reference only)' : 'Provider allocation'}: {formatPence(booking.providerPence)} · CarMazium commission: {formatPence(booking.platformFeePence)}. Bank settlement is separate.</Text>}
      {['AWAITING_PROVIDER', 'AWAITING_PAYMENT'].includes(booking.status) && <Text style={styles.body}>{expired ? 'The response/payment deadline has passed. Refresh for the current status.' : 'Response/payment deadline: ' + new Date(booking.deadline).toLocaleString('en-GB', { timeZone: 'Europe/London' }) + ' (UK time).'}</Text>}
      {booking.viewer === 'customer' && awaitingPayment && booking.paymentAvailable === true && booking.testMode === true &&
        <Button label="Continue to sandbox checkout" onPress={() => void checkout()} disabled={!actionable || expired} style={styles.action} textStyle={styles.buttonText} />}
      {booking.viewer === 'provider' && awaitingProvider && booking.canConfirm === true &&
        <Button label="Confirm booking" onPress={() => confirmAction('CONFIRM')} disabled={!actionable || expired} style={styles.action} textStyle={styles.buttonText} />}
      {booking.canCancel === true && (awaitingProvider || awaitingPayment) && <Button label={booking.viewer === 'provider' ? 'Decline booking' : 'Cancel booking'} variant="outline"
        onPress={() => confirmAction(booking.viewer === 'provider' ? 'DECLINE' : 'CANCEL')} disabled={!actionable} style={styles.outline} textStyle={styles.buttonText} />}
    </> : <Text style={styles.body}>{busy ? 'Loading direct booking…' : 'Booking actions are unavailable until the current status is verified.'}</Text>}
    <Button label={busy ? 'Checking booking…' : 'Refresh booking status'} variant="outline" onPress={() => { void load(); changed.current(); }} disabled={busy} style={styles.outline} textStyle={styles.buttonText} />
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.body}>{notice}</Text>}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
  </View>;
}
const styles = StyleSheet.create({
  card: { backgroundColor: Colors.bgCard, borderColor: Colors.borderHi, borderWidth: 1, borderRadius: 16, padding: 16, gap: 12 },
  summary: { backgroundColor: '#111c31', borderLeftWidth: 4, borderLeftColor: '#e6323a', borderRadius: 12, padding: 16, gap: 8 },
  heading: { color: '#f1f5f9', fontSize: 16, fontWeight: '700' },
  summaryBody: { color: '#f1f5f9', fontSize: 16, lineHeight: 24 },
  breakdown: { borderWidth: 1, borderColor: Colors.borderHi, borderRadius: 12, padding: 12, gap: 8 },
  priceRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 },
  amount: { color: Colors.textPrimary, fontSize: 16, fontWeight: '700' },
  title: { color: '#ffffff', fontSize: 21, fontWeight: '700' },
  body: { color: Colors.textPrimary, fontSize: 16, lineHeight: 24 },
  total: { color: '#ffffff', fontSize: 28, fontWeight: '700' },
  notice: { color: Colors.textPrimary, backgroundColor: Colors.bgSurface, padding: 12, borderRadius: 10, fontSize: 16, lineHeight: 24 },
  action: { opacity: 1, backgroundColor: Colors.accentDeep, minHeight: 48 },
  outline: { opacity: 1, minHeight: 48 },
  buttonText: { fontSize: 16, lineHeight: 24 },
  error: { color: Colors.textPrimary, fontSize: 16, lineHeight: 24, borderWidth: 1, borderColor: Colors.accentDeep, borderRadius: 10, padding: 12 },
});
