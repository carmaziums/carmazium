import { CompletionEvidencePanel, type CompletionInput } from '../../components/CompletionEvidencePanel';
import { DirectBookingPanel } from '../../components/DirectBookingPanel';
import { ServiceJobChanges } from '../../components/ServiceJobChanges';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Linking,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@/components/BrandIcon';
import { MainStackParamList } from '../../navigation/MainStackNavigator';
import { Colors, themeStatusBarStyle } from '../../constants/colors';
import { FontFamily, FontSize } from '../../constants/typography';
import { Elevation, Radius } from '../../constants/spacing';
import {
  SERVICE_LABELS,
  ServiceJob,
  ServiceMarketplaceSettings,
  completeProviderJob,
  formatPence,
  formatServiceAddress,
  parseServiceQuotePence,
  servicePaymentEvidence,
  servicePaymentStatusText,
  getProviderJob,
  getServiceSettings,
  startProviderJob,
  upsertProviderQuote,
  withdrawProviderQuote,
} from '../../lib/servicesApi';
import { getOrCreateServiceJobRoom } from '../../lib/chatApi';
import { IconButton } from '../../components/IconButton';
import { useAuthStore } from '../../store/authStore';

type Props = NativeStackScreenProps<MainStackParamList, 'ProviderJobDetail'>;

const ACTIVE_JOB_STATUSES = ['PAID', 'IN_PROGRESS', 'COMPLETED', 'RELEASED', 'DISPUTED'];

const routeText = (job: ServiceJob) => {
  if (job.serviceType === 'INSPECTION') return job.servicePostcode || 'Inspection location';
  return `${job.pickupPostcode || 'Pickup'} → ${job.deliveryPostcode || 'Delivery'}`;
};

const requestedText = (job: ServiceJob) => {
  if (!job.requestedFor) return 'ASAP / flexible';
  return new Date(job.requestedFor).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
};

const statusText = (status: ServiceJob['status']) => status.replace(/_/g, ' ');

export const ProviderJobDetailScreen: React.FC<Props> = (props) => {
  const userId = useAuthStore(state => state.user?.id);
  return userId ? <ProviderJobDetail key={JSON.stringify([userId, props.route.params.jobId])} {...props} /> : null;
};
const ProviderJobDetail: React.FC<Props> = ({ navigation, route }) => {
  const insets = useSafeAreaInsets();
  const { jobId } = route.params;

  const [job, setJob] = useState<ServiceJob | null>(null);
  const [settings, setSettings] = useState<ServiceMarketplaceSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  const [amount, setAmount] = useState('');
  const [quoteMessage, setQuoteMessage] = useState('');
  const [inspectionOutcome, setInspectionOutcome] = useState<'' | 'PASS' | 'FAULTS_FOUND'>('');
  const [inspectionSummary, setInspectionSummary] = useState('');
  const [completionInput, setCompletionInput] = useState<CompletionInput>({ completionCode: '', completionSummary: '', completionEvidenceIds: [] });

  const load = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    setError(null);
    try {
      const [nextJob, nextSettings] = await Promise.all([
        getProviderJob(jobId),
        getServiceSettings().catch(() => null),
      ]);
      if (request !== generation.current) return;
      setJob(nextJob);
      setSettings(nextSettings);

      const mine = nextJob.quotes?.[0];
      if (mine?.status === 'ACTIVE') {
        setAmount((mine.amountPence / 100).toFixed(2));
        setQuoteMessage(mine.message || '');
      } else {
        setAmount('');
        setQuoteMessage('');
      }
      setInspectionOutcome(nextJob.inspectionOutcome || '');
      setInspectionSummary(nextJob.inspectionSummary || '');
    } catch (err: any) {
      if (request === generation.current) { setJob(null); setError(err?.message || 'Could not load this job.'); }
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [jobId]);

  // After messaging a customer or returning from a payment update, re-check
  // authoritative job/quote status, not the previously visible action.
  useFocusEffect(useCallback(() => { void load(); return () => { generation.current++; }; }, [load]));
  useEffect(() => {
    // An Android evidence picker also backgrounds the app. Reload only unpaid
    // direct bookings here; reloading IN_PROGRESS would unmount its picker/upload.
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active' && job?.directBooking && job.status === 'ACCEPTED') void load();
    });
    return () => listener.remove();
  }, [load, job?.directBooking, job?.status]);

  const myQuote = job?.quotes?.[0];
  const releaseGuidance = job?.requiresCustomerConfirmation || job?.payment?.customerPricing !== undefined
    ? "The customer must confirm completion. Automatic release is disabled for this booking."
    : job?.directBooking && job.requiresCustomerConfirmation === undefined
      ? "Ask the customer to confirm completion. Automatic release has not been verified."
      : "The customer can confirm completion. Payment may be released after 48 hours if there is no dispute and payment checks pass.";
  const paymentEvidence = servicePaymentEvidence(job?.payment, job?.agreedAmountPence);
  const refundFailed = job?.payment?.stripeRefundStatus === 'failed';
  const isMine = job?.viewerRole === 'contractor';
  const canQuote = !job?.directBooking && job?.status === 'OPEN' && job.canQuote === true;
  const hasOpenQuote = myQuote?.status === 'ACTIVE';
  const canWithdrawQuote = !job?.directBooking && job?.status === 'OPEN' && job.canWithdrawQuote === true && hasOpenQuote;
  const nextStep = refundFailed
    ? servicePaymentStatusText(job?.payment?.status, job?.payment?.stripeRefundStatus)
    : job?.status === 'OPEN'
    ? 'Review the vehicle and location, then send a quote. You cannot start work until the customer accepts and pays.'
    : job?.status === 'ACCEPTED'
      ? 'Your quote was accepted. Wait for the customer’s service payment before beginning.'
      : job?.status === 'PAID'
        ? 'Payment has been confirmed. Start the job when you begin the work.'
        : job?.status === 'IN_PROGRESS'
          ? 'Record the inspection outcome or finish the transport, then mark the work complete for customer review.'
          : job?.status === 'COMPLETED'
            ? 'Review the completion record below.'
            : job?.status === 'DISPUTED'
              ? 'A dispute is open. Wait for CarMazium to review before taking further payout actions.'
              : job?.status === 'RELEASED'
                ? 'Check the recorded payment and any refund below.'
                : 'Check the service details and current status below.';
  const canMessageCustomer = Boolean(
    isMine && job && ACTIVE_JOB_STATUSES.includes(job.status),
  );

  const quotePence = useMemo(() => parseServiceQuotePence(amount), [amount]);
  const amountPence = quotePence ?? 0;

  const platformFeePence = useMemo(() => {
    if (quotePence === null || settings?.platformFeeRate == null) return null;
    return Math.round(amountPence * settings.platformFeeRate);
  }, [quotePence, amountPence, settings?.platformFeeRate]);
  const providerPence = platformFeePence === null ? null : amountPence - platformFeePence;

  const run = async (
    key: string,
    action: () => Promise<unknown>,
    success: string,
  ) => {
    if (busy) return;
    setBusy(key);
    setError(null);
    setFlash(null);
    try {
      await action();
      setFlash(success);
      await load();
    } catch (err: any) {
      setError(err?.message || 'Something went wrong.');
    } finally {
      setBusy(null);
    }
  };

  const sendQuote = async () => {
    if (!job || !canQuote || busy) {
      setError('This job is not available for a new quote from your account.');
      return;
    }
    if (quotePence === null) {
      setError('Enter a fixed whole-job price between £1 and £50,000 with up to two decimal places.');
      return;
    }
    await run(
      'quote',
      () => upsertProviderQuote(job.id, {
        amountPence,
        message: quoteMessage.trim() || undefined,
      }),
      hasOpenQuote
        ? 'Quote updated.'
        : 'Quote sent. The customer has been notified.',
    );
  };

  const withdraw = () => {
    if (!job || !canWithdrawQuote || busy) return;
    Alert.alert(
      'Withdraw quote?',
      'The customer will no longer be able to accept this quote.',
      [
        { text: 'Keep quote', style: 'cancel' },
        {
          text: 'Withdraw',
          style: 'destructive',
          onPress: () => void run(
            'withdraw',
            () => withdrawProviderQuote(job.id),
            'Quote withdrawn.',
          ),
        },
      ],
    );
  };

  const start = () => {
    if (!job) return;
    Alert.alert(
      'Start this job?',
      'This marks the work as in progress for the customer.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Start',
          onPress: () => void run(
            'start',
            () => startProviderJob(job.id),
            'Job marked as started.',
          ),
        },
      ],
    );
  };

  const complete = () => {
    if (!job) return;
    if (job.serviceType === 'INSPECTION' && !inspectionOutcome) {
      setError('Choose the inspection outcome before completing the job.');
      return;
    }
    if (
      job.serviceType === 'INSPECTION'
      && inspectionOutcome === 'FAULTS_FOUND'
      && !inspectionSummary.trim()
    ) {
      setError('Describe the faults found before completing the inspection.');
      return;
    }

    Alert.alert(
      'Mark job complete?',
      releaseGuidance,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Complete',
          onPress: () => void run(
            'complete',
            () => completeProviderJob(
              job.id,
              { ...(job.requiresCompletionProof ? completionInput : {}), ...(job.serviceType === 'INSPECTION'
                ? {
                    inspectionOutcome: inspectionOutcome || undefined,
                    inspectionSummary: inspectionSummary.trim() || undefined,
                  }
                : {}) },
            ),
            'Job marked complete.',
          ),
        },
      ],
    );
  };

  const openChat = async () => {
    if (!job) return;
    setBusy('chat');
    setError(null);
    try {
      const room = await getOrCreateServiceJobRoom(job.id);
      navigation.navigate('ChatScreen', { threadId: room.id });
    } catch (err: any) {
      setError(err?.message || 'Could not open the job conversation.');
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <View style={[styles.container, styles.center, { paddingTop: insets.top }]}>
        <ActivityIndicator color={Colors.accent} />
      </View>
    );
  }

  if (!job) {
    return (
      <View style={[styles.container, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <IconButton
            style={styles.headerButton}
            icon={<Ionicons name="chevron-back" size={19} color={Colors.white} />}
            onPress={() => navigation.goBack()}
            accessibilityLabel="Go back"
          />
          <Text style={styles.headerTitle}>Partner Job</Text>
          <View style={{ width: 38 }} />
        </View>
        <View style={styles.centerCard}>
          <Ionicons name="alert-circle-outline" size={34} color={Colors.accent} />
          <Text style={styles.cardTitle}>Job unavailable</Text>
          <Text style={styles.bodyText}>{error || 'This job could not be loaded.'}</Text>
          <TouchableOpacity style={styles.primaryButton} onPress={() => void load()}>
            <Text style={styles.primaryText}>TRY AGAIN</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <StatusBar barStyle={themeStatusBarStyle} translucent backgroundColor="transparent" />

      <View style={styles.header}>
        <IconButton
          style={styles.headerButton}
          icon={<Ionicons name="chevron-back" size={19} color={Colors.white} />}
          onPress={() => navigation.goBack()}
          accessibilityLabel="Go back"
        />
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>Partner Job</Text>
          <Text style={styles.headerSub}>{SERVICE_LABELS[job.serviceType]}</Text>
        </View>
        {(!job.directBooking || !['ACCEPTED', 'OPEN'].includes(job.status)) && <View style={styles.statusPill}>
          <Text style={styles.statusText}>{statusText(job.status)}</Text>
        </View>}
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {flash ? (
          <View style={styles.successCard}>
            <Ionicons name="checkmark-circle-outline" size={18} color={Colors.accentGreen} />
            <Text style={styles.successText}>{flash}</Text>
          </View>
        ) : null}

        {error ? (
          <View style={styles.errorCard}>
            <Ionicons name="alert-circle-outline" size={18} color={Colors.accent} />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}

        {isMine && job.directBooking && <DirectBookingPanel key={JSON.stringify([job.id, job.status, job.payment?.status])} jobId={job.id} onChange={load} />}
        {(!job.directBooking || ['PAID', 'IN_PROGRESS', 'COMPLETED', 'RELEASED', 'DISPUTED'].includes(job.status)) && <View style={styles.nextStepCard}>
          <Ionicons name="information-circle-outline" size={20} color={Colors.accent} />
          <View style={{ flex: 1 }}>
            <Text style={styles.nextStepLabel}>WHAT HAPPENS NEXT</Text>
            <Text style={styles.bodyText}>{nextStep}</Text>
          </View>
        </View>}

        <View style={styles.card}>
          <Text style={styles.eyebrow}>
            {job.serviceType === 'DELIVERY' && job.isRecovery ? 'RECOVERY' : SERVICE_LABELS[job.serviceType].toUpperCase()}
          </Text>
          <Text style={styles.title}>{job.title}</Text>

          <View style={styles.infoRow}>
            <Ionicons name="location-outline" size={16} color={Colors.accent} />
            <Text style={styles.infoText}>{routeText(job)}</Text>
          </View>
          <View style={styles.infoRow}>
            <Ionicons name="time-outline" size={16} color={Colors.warning} />
            <Text style={styles.infoText}>{requestedText(job)}</Text>
          </View>

          {job.description ? <Text style={styles.description}>{job.description}</Text> : null}
        </View>

        {isMine && (
          job.pickupAddress || job.deliveryAddress || job.serviceAddress
        ) ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Full job location</Text>
            {job.pickupAddress ? (
              <Info label="Pickup" value={formatServiceAddress(job.pickupAddress, job.pickupPostcode)} />
            ) : null}
            {job.deliveryAddress ? (
              <Info label="Delivery" value={formatServiceAddress(job.deliveryAddress, job.deliveryPostcode)} />
            ) : null}
            {job.serviceAddress ? (
              <Info label="Inspection" value={formatServiceAddress(job.serviceAddress, job.servicePostcode)} />
            ) : null}
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Vehicle{job.vehicles.length === 1 ? '' : 's'}</Text>
          {job.vehicles.length ? job.vehicles.map((vehicle, index) => (
            <View key={vehicle.id || `${vehicle.registration || 'vehicle'}-${index}`} style={styles.vehicleRow}>
              <Ionicons name="car-outline" size={18} color={Colors.textMuted} />
              <View style={{ flex: 1 }}>
                <Text style={styles.vehicleTitle}>
                  {[vehicle.registration, vehicle.make, vehicle.model].filter(Boolean).join(' · ') || `Vehicle ${index + 1}`}
                </Text>
                <Text style={styles.smallText}>
                  {[vehicle.year, vehicle.notes].filter(Boolean).join(' · ') || 'No extra vehicle notes'}
                </Text>
              </View>
            </View>
          )) : <Text style={styles.bodyText}>No vehicle details supplied.</Text>}
        </View>

        {canQuote ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {hasOpenQuote ? 'Your quote' : 'Quote this job'}
            </Text>

            <Text style={styles.label}>Customer price</Text>
            <View style={styles.moneyInput}>
              <Text style={styles.currency}>£</Text>
              <TextInput
                style={styles.moneyField}
                value={amount}
                onChangeText={setAmount}
                placeholder="0.00"
                placeholderTextColor={Colors.textMuted}
                keyboardType="decimal-pad"
                maxLength={8}
                accessibilityLabel="Fixed price for whole service job in GBP"
              />
            </View>
            <Text style={styles.smallText}>
              £1 to £50,000 for the entire job. Include VAT if your business charges it.
            </Text>

            {providerPence !== null && platformFeePence !== null ? (
              <Text style={styles.payoutHint}>
                Customer pays {formatPence(amountPence)}. CarMazium fee {formatPence(platformFeePence)}. Your business receives {formatPence(providerPence)}.
              </Text>
            ) : quotePence !== null ? (
              <Text style={styles.payoutHint}>
                The current platform fee and provider payout will be confirmed when your quote is accepted.
              </Text>
            ) : null}

            <Text style={styles.label}>Quote message</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              value={quoteMessage}
              onChangeText={setQuoteMessage}
              multiline
              maxLength={1000}
              placeholder="Collection window, vehicle type, anything that helps the customer choose you"
              placeholderTextColor={Colors.textMuted}
            />

            <TouchableOpacity
              style={[styles.primaryButton, (busy !== null || quotePence === null) && styles.disabled]}
              disabled={busy !== null || quotePence === null}
              onPress={() => void sendQuote()}
            >
              {busy === 'quote'
                ? <ActivityIndicator color={Colors.onAccent} />
                : <Text style={styles.primaryText}>
                    {hasOpenQuote ? 'UPDATE QUOTE' : 'SEND QUOTE'}
                  </Text>}
            </TouchableOpacity>

            {canWithdrawQuote ? (
              <TouchableOpacity
                style={styles.dangerButton}
                disabled={busy !== null}
                onPress={withdraw}
              >
                {busy === 'withdraw'
                  ? <ActivityIndicator color={Colors.accent} />
                  : <Text style={styles.dangerText}>WITHDRAW QUOTE</Text>}
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {!job.directBooking && job.status === 'OPEN' && !canQuote ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>New quotes unavailable</Text>
            <Text style={styles.bodyText}>
              Check service approval, insurance, payouts and team permissions in My services.
              Previously accepted work remains in My Work.
            </Text>
            {canWithdrawQuote ? (
              <TouchableOpacity style={styles.dangerButton} disabled={busy !== null}
                accessibilityRole="button" accessibilityLabel="Withdraw existing service quote"
                onPress={withdraw}>
                <Text style={styles.dangerText}>WITHDRAW YOUR EXISTING QUOTE</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity style={styles.secondaryButton}
              onPress={() => navigation.navigate('PartnerDashboard')}
              accessibilityRole="button" accessibilityLabel="Review provider verification">
              <Text style={styles.secondaryText}>MY SERVICES</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {isMine && job.refundReviewPending ? <Text accessibilityLiveRegion="polite" style={styles.bodyText}>CarMazium is checking a refund for this booking. The final amounts will appear once the payment records agree.</Text> : isMine && job.supplierStatement ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Sandbox supplier statement</Text>
            {job.supplierStatement.status === 'VERIFIED' ? <>
              <Text style={styles.bodyText}>Checked {new Date(job.supplierStatement.checkedAt).toLocaleString('en-GB')}. Bank delivery is unverified. Transfers reduce your balance. Verified reversals and recorded external receipts count towards money already returned. Check any shortfall or excess with support before paying. This statement cannot collect money.</Text>
              {job.supplierStatement.rows.map(({ label, pence }, index, rows) => {
                const value = (pence < 0 ? '\u2212' : '') + formatPence(Math.abs(pence));
                const last = index === rows.length - 1;
                return (
                  <View key={label} style={styles.statementRow} accessible
                    accessibilityLabel={label + ', ' + (pence < 0 ? 'minus ' : '') + formatPence(Math.abs(pence))}>
                    <Text style={[styles.statementLabel, last && styles.statementTotal]}>{label}</Text>
                    <Text style={[styles.statementAmount, last && styles.statementTotal]}>{value}</Text>
                  </View>
                );
              })}
            </> : <Text style={styles.bodyText}>The balance needs verification. Pending or conflicting payment records can delay this statement. Refresh later or contact support before making any payment.</Text>}
          </View>
        ) : null}

        {isMine && !job.refundReviewPending && (refundFailed || paymentEvidence || job.supplierStatement?.status !== "VERIFIED") && job.agreedAmountPence != null && (!job.directBooking || job.payment) ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{refundFailed ? "Recorded provider allocation" : "Your share before adjustments under the agreed terms"}</Text>
            {paymentEvidence ? (
              <>
                <Text style={styles.payoutAmount}>{formatPence(paymentEvidence.contractorPence)}</Text>
                {paymentEvidence.customerServiceChargePence !== undefined && <>
                    <Info label="Service price" value={formatPence(paymentEvidence.netServicePence)} />
                    <Info label="Customer service charge (3%)" value={formatPence(paymentEvidence.customerServiceChargePence)} />
                </>}
                <Info label="Customer total" value={formatPence(paymentEvidence.grossPence)} />
                {paymentEvidence.refundPence > 0 ? <>
                  <Info label={refundFailed ? "Refund amount requiring review" : "Recorded customer refund"} value={formatPence(paymentEvidence.refundPence)} />
                  <Info label={refundFailed ? "Recorded remaining service amount" : "Remaining service amount"} value={formatPence(paymentEvidence.netServicePence)} />
                </> : null}
                <Info label="CarMazium fee (9%)" value={formatPence(paymentEvidence.platformFeePence)} />
                <Info label="Share after commission (91%)" value={formatPence(paymentEvidence.contractorPence)} />
              </>
            ) : (
              <Text accessibilityRole="alert" style={styles.warningText}>
                Payment breakdown needs verification. Refresh or contact support before relying on this payout amount.
              </Text>
            )}
            <Text accessibilityRole={refundFailed ? "alert" : undefined} style={[styles.bodyText, refundFailed && { color: Colors.warning }]}>{servicePaymentStatusText(job.payment?.status, job.payment?.stripeRefundStatus)}</Text>
          </View>
        ) : null}

        {isMine && job.customer && ACTIVE_JOB_STATUSES.includes(job.status) ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Customer</Text>
            <Text style={styles.customerName}>
              {[job.customer.firstName, job.customer.lastName].filter(Boolean).join(' ') || 'Customer'}
            </Text>
            {job.customer.phone ? (
              <TouchableOpacity
                style={styles.contactRow}
                onPress={() => void Linking.openURL(`tel:${job.customer?.phone}`)}
              >
                <Ionicons name="call-outline" size={16} color={Colors.accent} />
                <Text style={styles.contactText}>{job.customer.phone}</Text>
              </TouchableOpacity>
            ) : null}
            {job.customer.email ? (
              <TouchableOpacity
                style={styles.contactRow}
                onPress={() => void Linking.openURL(`mailto:${job.customer?.email}`)}
              >
                <Ionicons name="mail-outline" size={16} color={Colors.accent} />
                <Text style={styles.contactText}>{job.customer.email}</Text>
              </TouchableOpacity>
            ) : null}
            {canMessageCustomer ? (
              <TouchableOpacity
                style={styles.secondaryButton}
                disabled={busy === 'chat'}
                onPress={() => void openChat()}
              >
                {busy === 'chat'
                  ? <ActivityIndicator color={Colors.white} />
                  : <>
                      <Ionicons name="chatbubble-ellipses-outline" size={17} color={Colors.white} />
                      <Text style={styles.secondaryText}>MESSAGE CUSTOMER</Text>
                    </>}
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        {isMine && (job.status === 'PAID' || job.status === 'IN_PROGRESS') ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Work status</Text>

            {job.status === 'PAID' ? (
              <>
                <Text style={styles.bodyText}>Customer payment is confirmed. Start the job when work begins.</Text>
                <TouchableOpacity
                  style={styles.primaryButton}
                  disabled={busy === 'start'}
                  onPress={start}
                >
                  {busy === 'start'
                    ? <ActivityIndicator color={Colors.onAccent} />
                    : <Text style={styles.primaryText}>START JOB</Text>}
                </TouchableOpacity>
              </>
            ) : (
              <>
                {job.serviceType === 'INSPECTION' ? (
                  <>
                    <Text style={styles.label}>Inspection outcome</Text>
                    <View style={styles.choiceRow}>
                      <TouchableOpacity
                        style={[styles.choice, inspectionOutcome === 'PASS' && styles.choiceActive]}
                        onPress={() => setInspectionOutcome('PASS')}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: inspectionOutcome === 'PASS' }}
                        accessibilityLabel="Inspection passed"
                      >
                        <Text style={[styles.choiceText, inspectionOutcome === 'PASS' && styles.choiceTextActive]}>
                          PASS
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.choice, inspectionOutcome === 'FAULTS_FOUND' && styles.choiceActiveWarning]}
                        onPress={() => setInspectionOutcome('FAULTS_FOUND')}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: inspectionOutcome === 'FAULTS_FOUND' }}
                        accessibilityLabel="Faults found at inspection"
                      >
                        <Text style={[styles.choiceText, inspectionOutcome === 'FAULTS_FOUND' && styles.choiceTextWarning]}>
                          FAULTS FOUND
                        </Text>
                      </TouchableOpacity>
                    </View>

                    <Text style={styles.label}>
                      Inspection summary {inspectionOutcome === 'FAULTS_FOUND' ? '· required' : '· optional'}
                    </Text>
                    <TextInput
                      style={[styles.input, styles.textArea]}
                      value={inspectionSummary}
                      onChangeText={setInspectionSummary}
                      multiline
                      maxLength={2000}
                      placeholder="Condition, checks completed and any faults found"
                      placeholderTextColor={Colors.textMuted}
                    />

                    {inspectionOutcome === 'FAULTS_FOUND' ? (
                      <View style={styles.warningCard}>
                        <Ionicons name="warning-outline" size={16} color={Colors.warning} />
                        <Text style={styles.warningText}>
                          A verified fault outcome can allow a linked auction buyer to refuse the vehicle before approved handover and receive the full buyer-fee refund.
                        </Text>
                      </View>
                    ) : null}
                  </>
                ) : null}

                <TouchableOpacity
                  style={[
                    styles.primaryButton,
                    (
                      busy === 'complete'
                      || (job.serviceType === 'INSPECTION' && !inspectionOutcome)
                      || (
                        job.serviceType === 'INSPECTION'
                        && inspectionOutcome === 'FAULTS_FOUND'
                        && !inspectionSummary.trim()
                      )
                    ) && styles.disabled,
                  ]}
                  disabled={
                    busy === 'complete'
                    || (job.serviceType === 'INSPECTION' && !inspectionOutcome)
                    || (
                      job.serviceType === 'INSPECTION'
                      && inspectionOutcome === 'FAULTS_FOUND'
                      && !inspectionSummary.trim()
                    )
                  }
                  onPress={complete}
                >
                  {busy === 'complete'
                    ? <ActivityIndicator color={Colors.onAccent} />
                    : <Text style={styles.primaryText}>MARK COMPLETE</Text>}
                </TouchableOpacity>
              </>
            )}
          </View>
        ) : null}

        {isMine && !job.directBooking && job.status === 'ACCEPTED' ? (
          <View style={styles.noticeCard}>
            <Text style={styles.bodyText}>
              Your quote was accepted. Waiting for customer payment{
                settings ? ` within ${settings.acceptedPaymentTimeoutMinutes} minutes` : ''
              }. If payment is not completed, the backend safely reopens the job.
            </Text>
          </View>
        ) : null}

        {isMine && job.status === 'COMPLETED' ? (
          <View style={styles.noticeCard}>
            <Text style={styles.bodyText}>
              {releaseGuidance}
            </Text>
          </View>
        ) : null}

        {!job.directBooking && !isMine && !canQuote ? (
          <View style={styles.noticeCard}>
            <Text style={styles.bodyText}>This job is no longer open for quoting.</Text>
          </View>
        ) : null}

        <View style={{ height: 36 }} />
        {isMine && <>{job.requiresCompletionProof && !(job.directBooking && ['ACCEPTED', 'EXPIRED', 'CANCELLED'].includes(job.status) && !job.startedAt && (!job.payment || (!job.payment.paidAt && ['PENDING', 'FAILED'].includes(job.payment.status)))) && <CompletionEvidencePanel key={job.id} jobId={job.id} status={job.status} role="provider" onInput={setCompletionInput} />}
        {!job.directBooking && <ServiceJobChanges job={job} role="provider" onChange={load} />}</>}
      </ScrollView>
    </View>
  );
};

const Info = ({ label, value }: { label: string; value: string }) => (
  <View style={styles.infoLine}>
    <Text style={styles.infoLabel}>{label}</Text>
    <Text style={styles.infoValue}>{value}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: Colors.bgPrimary },
  center: { alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 12,
  },
  headerButton: {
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
  headerTitle: { fontFamily: FontFamily.bold, fontSize: FontSize.lg, color: Colors.white },
  headerSub: { fontFamily: FontFamily.regular, fontSize: FontSize.size10, color: Colors.textMuted, marginTop: 2 },
  statusPill: { borderRadius: 999, backgroundColor: Colors.whiteAlpha06, borderWidth: 1, borderColor: Colors.whiteAlpha08, paddingHorizontal: 9, paddingVertical: 6 },
  statusText: { fontFamily: FontFamily.bold, fontSize: FontSize.size10, color: Colors.textSecondary },
  content: { padding: 18, gap: 12 },
  centerCard: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 28 },
  card: { borderRadius: Radius.card, borderWidth: 1, padding: 16, gap: 12, backgroundColor: Colors.bgCard, borderColor: Colors.border, ...Elevation.card },
  nextStepCard: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', borderWidth: 1, borderColor: Colors.borderHi, borderRadius: Radius.card, backgroundColor: Colors.bgCardSolid, padding: 15 },
  nextStepLabel: { color: Colors.accent, fontFamily: FontFamily.bold, fontSize: FontSize.xs, marginBottom: 5 },
  noticeCard: { borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha08, backgroundColor: Colors.whiteAlpha06, padding: 14 },
  successCard: { flexDirection: 'row', gap: 8, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha08, backgroundColor: Colors.whiteAlpha06, padding: 12 },
  successText: { flex: 1, fontFamily: FontFamily.medium, fontSize: FontSize.size12, color: Colors.accentGreen },
  errorCard: { flexDirection: 'row', gap: 8, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.accentAlpha25, backgroundColor: Colors.accentAlpha10, padding: 12 },
  errorText: { flex: 1, fontFamily: FontFamily.regular, fontSize: FontSize.size12, color: Colors.paleRed_fca5a5, lineHeight: 18 },
  warningCard: { flexDirection: 'row', gap: 8, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha08, backgroundColor: Colors.whiteAlpha06, padding: 12 },
  warningText: { flex: 1, fontFamily: FontFamily.regular, fontSize: FontSize.xs, color: Colors.warning, lineHeight: 18 },
  eyebrow: { fontFamily: FontFamily.bold, color: Colors.accent, fontSize: FontSize.size10, letterSpacing: 1.2 },
  title: { fontFamily: FontFamily.bold, color: Colors.white, fontSize: FontSize.xl },
  cardTitle: { fontFamily: FontFamily.bold, color: Colors.white, fontSize: FontSize.base },
  bodyText: { fontFamily: FontFamily.regular, color: Colors.textSecondary, fontSize: FontSize.size12, lineHeight: 19 },
  description: { fontFamily: FontFamily.regular, color: Colors.textSecondary, fontSize: FontSize.size12, lineHeight: 20, marginTop: 2 },
  statementRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 8, paddingVertical: 10, borderTopWidth: 1, borderTopColor: Colors.whiteAlpha10 },
  statementLabel: { flexGrow: 1, flexShrink: 1, flexBasis: 170, color: Colors.white, fontFamily: FontFamily.medium, fontSize: FontSize.sm },
  statementAmount: { marginLeft: 'auto', textAlign: 'right', color: Colors.white, fontFamily: FontFamily.medium, fontSize: FontSize.sm, fontVariant: ['tabular-nums'] },
  statementTotal: { fontFamily: FontFamily.bold, fontSize: FontSize.base },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  infoText: { flex: 1, fontFamily: FontFamily.medium, color: Colors.textSecondary, fontSize: FontSize.size12 },
  infoLine: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, borderBottomWidth: 1, borderBottomColor: Colors.whiteAlpha08, paddingBottom: 9 },
  infoLabel: { maxWidth: "55%", flexShrink: 1, fontFamily: FontFamily.medium, color: Colors.textMuted, fontSize: FontSize.xs },
  infoValue: { flex: 1, fontFamily: FontFamily.medium, color: Colors.white, fontSize: FontSize.xs, textAlign: 'right' },
  vehicleRow: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 3 },
  vehicleTitle: { fontFamily: FontFamily.bold, color: Colors.white, fontSize: FontSize.size12 },
  smallText: { fontFamily: FontFamily.regular, color: Colors.textMuted, fontSize: FontSize.size10, marginTop: 2 },
  label: { fontFamily: FontFamily.bold, color: Colors.textMuted, fontSize: FontSize.size10, letterSpacing: 0.8, textTransform: 'uppercase' },
  input: { borderWidth: 1, borderColor: Colors.whiteAlpha10, backgroundColor: Colors.bgTertiary, borderRadius: Radius.inline, paddingHorizontal: 13, paddingVertical: 11, color: Colors.white, fontFamily: FontFamily.regular, fontSize: FontSize.sm },
  textArea: { minHeight: 90, textAlignVertical: 'top' },
  moneyInput: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: Colors.whiteAlpha10, backgroundColor: Colors.bgTertiary, borderRadius: Radius.inline, paddingHorizontal: 13 },
  currency: { fontFamily: FontFamily.bold, color: Colors.textMuted, fontSize: FontSize.base },
  moneyField: { flex: 1, paddingVertical: 11, paddingHorizontal: 8, color: Colors.white, fontFamily: FontFamily.bold, fontSize: FontSize.base },
  payoutHint: { fontFamily: FontFamily.regular, color: Colors.textMuted, fontSize: FontSize.size10, lineHeight: 16 },
  payoutAmount: { fontFamily: FontFamily.bold, color: Colors.accentGreen, fontSize: FontSize.xl },
  customerName: { fontFamily: FontFamily.bold, color: Colors.white, fontSize: FontSize.sm },
  contactRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36, paddingHorizontal: 12, borderRadius: Radius.inline, borderWidth: 1, borderBottomWidth: 3, borderColor: Colors.borderHi, backgroundColor: Colors.bgCard, alignSelf: 'flex-start', ...Elevation.card },
  contactText: { fontFamily: FontFamily.medium, color: Colors.accent, fontSize: FontSize.size12 },
  primaryButton: { minHeight: 46, borderRadius: Radius.inline, backgroundColor: Colors.accent, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, borderBottomWidth: 3, borderBottomColor: Colors.accentDark, ...Elevation.neon },
  primaryText: { fontFamily: FontFamily.bold, color: Colors.onAccent, fontSize: FontSize.xs, letterSpacing: 0.7 },
  secondaryButton: { minHeight: 44, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.borderHi, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 16, backgroundColor: Colors.bgCard, borderBottomWidth: 3, ...Elevation.card },
  secondaryText: { fontFamily: FontFamily.bold, color: Colors.white, fontSize: FontSize.xs },
  dangerButton: { minHeight: 42, borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.accentAlpha25, alignItems: 'center', justifyContent: 'center', backgroundColor: Colors.bgCard, borderBottomWidth: 3, ...Elevation.card },
  dangerText: { fontFamily: FontFamily.bold, color: Colors.accent, fontSize: FontSize.xs },
  disabled: { opacity: 0.55 },
  choiceRow: { flexDirection: 'row', gap: 8 },
  choice: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: Radius.inline, borderWidth: 1, borderColor: Colors.whiteAlpha10, backgroundColor: Colors.whiteAlpha06 },
  choiceActive: { borderColor: Colors.accentGreen, backgroundColor: Colors.whiteAlpha06 },
  choiceActiveWarning: { borderColor: Colors.warning, backgroundColor: Colors.whiteAlpha06 },
  choiceText: { fontFamily: FontFamily.bold, color: Colors.textMuted, fontSize: FontSize.size10 },
  choiceTextActive: { color: Colors.accentGreen },
  choiceTextWarning: { color: Colors.warning },
});
