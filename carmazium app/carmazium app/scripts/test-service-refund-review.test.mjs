import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function helpers(native) {
  const source = read(native ? '../src/lib/servicesApi.ts' : '../../../src/lib/servicesApi.ts');
  const start = source.indexOf('export function classifyServiceCheckoutTarget(');
  const end = source.indexOf('export const formatPence', start);
  const exports = {};
  runInNewContext(ts.transpileModule(source.slice(start, end), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, URL, Math, Date, Number });
  return exports;
}
const flatten = node => typeof node === 'string' || typeof node === 'number'
  ? String(node) : Array.isArray(node) ? node.map(flatten).join(' ') : node ? flatten(node.children) : '';
const modes = [
  { label: 'full refund', status: 'CANCELLED', paymentStatus: 'REFUNDED', refund: 5000 },
  { label: 'partial refund', status: 'RELEASED', paymentStatus: 'RELEASED', refund: 2000 },
  { label: 'expired job', status: 'EXPIRED', paymentStatus: 'REFUNDED', refund: 5000 },
  { label: 'independent dispute', status: 'DISPUTED', paymentStatus: 'RELEASED', refund: 2000 },
];
function fixture(role, mode, refundStatus = 'failed') {
  const net = 5000 - mode.refund, fee = Math.round(net * 0.09);
  return Object.freeze({
    id: 'synthetic-job', title: 'Synthetic refund review', serviceType: 'DELIVERY',
    status: mode.status, viewerRole: role === 'provider' ? 'contractor' : 'customer',
    agreedAmountPence: 5000, directBooking: true, quotes: [], vehicles: [],
    createdAt: '2026-12-01T10:00:00Z', requestedFor: '2026-12-02T10:00:00Z',
    payment: Object.freeze({
      status: mode.paymentStatus, grossPence: 5000, refundAmountPence: mode.refund,
      platformFeePence: fee, contractorPence: net - fee, stripeRefundStatus: refundStatus,
      refundedAt: '2026-12-03T10:00:00Z', releasedAt: mode.refund < 5000 ? '2026-12-03T10:00:00Z' : null,
    }),
  });
}
async function render(t, native, role, job, checkoutReturn = null) {
  const notices = {};
  runInNewContext(ts.transpileModule(read('../../../src/lib/tradeXchangeCheckoutNotice.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports: notices });
  const rules = helpers(native), auth = { user: { id: role, email: role + '@example.invalid' }, profile: null };
  const router = { push() {}, replace() {}, navigate() {}, goBack() {} };
  const api = {
    ...rules, getJob: async () => job, getCustomerServiceJob: async () => job,
    getProviderJob: async () => job, getServiceSettings: async () => null,
    formatPence: pence => '£' + (pence / 100).toFixed(2),
    formatServiceAddress: () => 'Synthetic location', parseServiceQuotePence: () => null,
    comparableServiceQuotes: quotes => quotes || [], SERVICE_LABELS: { DELIVERY: 'Delivery' },
  };
  const host = props => React.createElement('host', props, props.children);
  const empty = () => null;
  const journey = { customerServiceNextStep: () => 'Work status is recorded.', inspectionRefusalNotice: () => '' };
  const modules = {
    react: React,
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) }, StyleSheet: { create: v => v },
      Alert: { alert() {} }, Linking: { openURL: async () => {} },
      ...Object.fromEntries(['ActivityIndicator', 'ScrollView', 'StatusBar', 'Text', 'TextInput', 'TouchableOpacity', 'View'].map(v => [v, v])) },
    '@react-navigation/native': { useFocusEffect: cb => React.useEffect(cb, [cb]) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) },
    'next/navigation': { useParams: () => ({ id: job.id }), useRouter: () => router, useSearchParams: () => new URLSearchParams(checkoutReturn ? { paid: checkoutReturn } : {}) },
    'next/link': { __esModule: true, default: host },
    'lucide-react': new Proxy({}, { get: () => host }), '@/components/BrandIcon': { Ionicons: host },
    '../../constants/colors': { Colors: {}, themeStatusBarStyle: () => '' },
    '../../constants/typography': { FontFamily: {}, FontSize: {} },
    '../../constants/spacing': { Elevation: {}, Radius: {} },
    '../../store/authStore': { useAuthStore: selector => selector(auth) }, '@/context/AuthContext': { useAuth: () => auth },
    '../../lib/servicesApi': api, '@/lib/servicesApi': api,
    '../../lib/chatApi': {}, '@/lib/chatApi': {}, '../../lib/auctionApi': {}, '@/lib/auctionApi': {},
    '../../lib/serviceJobJourney': journey, '@/lib/serviceJobJourney': journey,
    '../../lib/ukServiceDateTime': { formatUkServiceDateTime: () => '2 December 2026' },
    '@/lib/ukServiceDateTime': { formatUkServiceDateTime: () => '2 December 2026' },
    '@/lib/tradeXchangeCheckoutNotice': notices,
    '@/lib/tradeMarketplace': { addressWithPostcode: () => 'Synthetic location' },
    '../../components/IconButton': { IconButton: host }, '@/components/ui/Button': { Button: host },
    '@/components/ui/buttonVariants': { buttonVariants: () => '' }, '@/components/auth/RequireAuth': { RequireAuth: host },
    '../../components/DirectBookingPanel': { DirectBookingPanel: empty },
    '@/components/tradexchange/marketplace/DirectBookingPanel': { DirectBookingPanel: empty },
    '../../components/ServiceJobChanges': { ServiceJobChanges: empty },
    '@/components/services/ServiceJobChanges': { ServiceJobChanges: empty },
    '../../components/CompletionEvidencePanel': { CompletionEvidencePanel: () => "Completion record visible" },
    '@/components/tradexchange/marketplace/CompletionEvidencePanel': { CompletionEvidencePanel: () => "Completion record visible" },
    '@/components/dashboard/DashboardSidebar': { DashboardSidebar: empty },
    '@/components/services/JobBits': { JobStatusBadge: host, RecoveryBadge: host, JobRoute: host, JobTiming: host, JobVehicles: host },
  };
  const path = native
    ? '../src/screens/main/' + (role === 'provider' ? 'ProviderJobDetailScreen' : 'CustomerServiceJobDetailScreen') + '.tsx'
    : '../../../src/app/' + (role === 'provider' ? 'dashboard/service/jobs/[id]/page.tsx' : 'services/jobs/[id]/page.tsx');
  const exports = {};
  runInNewContext(ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, React, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval,
    require: name => { assert.ok(Object.hasOwn(modules, name), 'Unexpected dependency ' + name); return modules[name]; } });
  const Component = native ? exports[role === 'provider' ? 'ProviderJobDetailScreen' : 'CustomerServiceJobDetailScreen'] : exports.default;
  let tree;
  await act(async () => { tree = create(React.createElement(Component, { navigation: router, route: { params: { jobId: job.id } } })); });
  t.after(async () => act(async () => tree.unmount()));
  return { text: flatten(tree.toJSON()), tree };
}
for (const native of [false, true]) {
  const platform = native ? 'native' : 'web';
  test(platform + ' supplier statement separates transfers from bank delivery and hides unverified balances', async t => {
    const job = fixture('provider', modes[1], 'succeeded');
    const supplierStatement = { status:'VERIFIED', checkedAt:'2026-12-05T12:00:00Z',
      rows:[{label:'Net supplier share',pence:4405},{label:'Transferred to Stripe balance',pence:-4405},{label:'Remaining balance',pence:0}] };
    const shown = await render(t,native,'provider',{...job,supplierStatement});
    assert.match(shown.text,/Sandbox supplier statement/);
    assert.match(shown.text,/Bank delivery is unverified/);
    assert.match(shown.text,/Transferred to Stripe balance\s*−\s*£44\.05/);
    assert.match(shown.text,/Remaining balance\s*£0\.00/);
    const pending = await render(t,native,'provider',{...job,supplierStatement:{status:'REVIEW'}});
    assert.match(pending.text,/balance needs verification/);
    assert.doesNotMatch(pending.text,/Remaining balance/);
    const customer = await render(t,native,'customer',{...fixture('customer',modes[1],'succeeded'),supplierStatement});
    assert.doesNotMatch(customer.text,/Sandbox supplier statement/);
  });
  test(platform + ': failed refund overrides every historical payment label; ordinary status text remains unchanged', () => {
    const { servicePaymentStatusText: text } = helpers(native);
    for (const status of ['PENDING', 'PAID', 'RELEASED', 'REFUNDED', 'FAILED', null, undefined]) {
      assert.match(text(status, 'failed'), /Refund failed.*must review.*do not confirm receipt/);
      assert.doesNotMatch(text(status, 'failed'), /recorded as refunded|payout as released/);
      for (const ordinary of [undefined, null, 'succeeded']) assert.equal(text(status, ordinary), text(status));
    }
  });
  for (const role of ['customer', 'provider']) {
    for (const mode of modes) test(platform + ' ' + role + ': ' + mode.label + ' shows review without rewriting financial history', async t => {
      const job = fixture(role, mode), before = JSON.stringify(job);
      const { text, tree } = await render(t, native, role, job);
      assert.match(text, /Refund failed.*CarMazium must review/);
      assert.match(text, /Refund amount requiring review/);
      assert.match(text, /Recorded remaining service amount/);
      assert.ok(text.includes('£' + (mode.refund / 100).toFixed(2)), 'Recorded refund amount remains visible');
      assert.ok(tree.root.findAll(node => native ? node.props.accessibilityRole === 'alert' : node.props.role === 'alert')
        .some(node => flatten(node.toJSON ? node.toJSON() : { children: node.children.filter(c => typeof c === 'string') }).includes('Refund failed')), 'Review warning is accessible');
      assert.doesNotMatch(text, /recorded as refunded|Check your original payment method|The service payout has been released/);
      assert.equal(JSON.stringify(job), before, 'Presentation must not change saved values or lifecycle');
      if (role === 'provider') assert.match(text, /Recorded provider allocation/);
    });
    test(platform + ' ' + role + ': successful refund keeps its existing wording', async t => {
      const { text } = await render(t, native, role, fixture(role, modes[0], 'succeeded'));
      assert.match(text, /recorded as refunded/);
      assert.match(text, /Recorded customer refund/);
      assert.doesNotMatch(text, /Refund failed|requiring review/);
    });
  }
}

for (const mode of modes.slice(0, 2)) test('web customer: saved paid return cannot present a failed ' + mode.label + ' as confirmed', async t => {
  const { text } = await render(t, false, 'customer', fixture('customer', mode), '1');
  assert.doesNotMatch(text, /This service payment has been refunded|Payment confirmed\./);
  assert.equal(text.match(/Refund failed\./g)?.length, 2, 'Both return notice and payment detail require review');
});

for (const native of [false,true]) for (const role of ['customer','provider']) {
  test((native?'native ':'web ')+role+' hides unused completion controls and preserves funded history',async t=>{
    const job={...fixture(role,modes[0]),requiresCompletionProof:true};
    for(const status of ['ACCEPTED','CANCELLED','EXPIRED']){
      const unpaid=await render(t,native,role,{...job,status,payment:null});
      assert.doesNotMatch(unpaid.text,/Completion record visible/);
    }
    const historical=await render(t,native,role,job);
    assert.match(historical.text,/Completion record visible/);
  });
}

for (const native of [false, true]) for (const role of ['customer', 'provider']) {
  test((native ? 'native ' : 'web ') + role + ' uses the booking release rule even without a price breakdown', async t => {
    const job = {
      ...fixture(role, modes[0]), status: 'COMPLETED',
      startedAt: '2026-12-01T10:00:00Z', completedAt: '2026-12-02T10:00:00Z',
      payment: { status: 'PAID', grossPence: 5000, platformFeePence: 450, contractorPence: 4550 },
    };
    for (const patch of [{ requiresCustomerConfirmation: true }, { payment: { ...job.payment, customerPricing: null } }]) {
      const shown = await render(t, native, role, { ...job, ...patch });
      assert.match(shown.text, /Automatic release is disabled/);
      assert.doesNotMatch(shown.text, /48.hours?|Auto-releases|auto-releases/);
    }
    const unknown = await render(t, native, role, job);
    assert.match(unknown.text, /Automatic release has not been verified/);
    const legacy = await render(t, native, role, { ...job, requiresCustomerConfirmation: false });
    assert.match(legacy.text, /48.hour|Automatic confirmation becomes eligible/);
  });
}
