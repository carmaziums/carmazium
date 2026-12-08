// Actual admin page -> serviceOperationsApi -> apiClient -> fetchWithRetry.
// Fetch responses and token provision are controlled locally; this is not a live HTTP/authentication claim.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const read = path => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');
const flatten = value => typeof value === 'string' || typeof value === 'number' ? String(value)
  : Array.isArray(value) ? value.map(flatten).join(' ') : value ? flatten(value.children) : '';
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const reply = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { data } : { message: data }), {
  status, headers: { 'Content-Type': 'application/json' },
});
const errorText = 'Refund response was lost. Keep the existing settlement for reconciliation.';
function job(id = 'job-one', title = 'Synthetic admin case', held = false) {
  return { id, title, status: 'DISPUTED', serviceType: 'DELIVERY', createdAt: '2026-12-01T10:00:00Z',
    vehicles: [], quotes: [], caseEntries: [], paymentAuditEvents: [],
    payment: { grossPence: 5000, contractorPence: 4550, platformFeePence: 450, status: 'RELEASED' },
    settlementOperations: held ? [{ id: 'operation', outcome: 'PARTIAL_REFUND', status: 'REQUIRES_RECONCILIATION',
      createdAt: '2026-12-05T10:00:00Z', attemptCount: 1, externalReference: 'synthetic-reversal',
      error: errorText, note: 'Synthetic review' }] : [],
  };
}
async function harness(t, respond) {
  const auth = { user: { id: 'admin-one', email: 'admin@example.invalid' }, profile: null };
  const params = { id: 'job-one' }, calls = [], prompts = [], promptDefaults = [], confirmations = [];
  let promptAnswers = ['Synthetic review', '20.00'], mounted = true;
  const fetch = async (url, options = {}) => {
    assert.ok(String(url).startsWith('http://127.0.0.1:41237/admin/services/operations/jobs/'), 'No external URL');
    const call = { url: String(url), method: options.method || 'GET', options };
    calls.push(call);
    return respond(call, calls);
  };
  const globals = { React, Response, Request, Headers, FormData, AbortController, AbortSignal, DOMException,
    URL, URLSearchParams, setTimeout, clearTimeout, fetch,
    process: { env: { NEXT_PUBLIC_API_URL: 'http://127.0.0.1:41237' } },
    prompt: (label, value) => { prompts.push(label); promptDefaults.push(value); return promptAnswers.shift() ?? null; },
    confirm: label => { confirmations.push(label); return true; },
  };
  function compile(path, modules = {}) {
    const exports = {};
    runInNewContext(ts.transpileModule(read(path), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
    }).outputText, { ...globals, exports, require: name => {
      assert.ok(Object.hasOwn(modules, name), 'Unexpected dependency ' + name); return modules[name];
    } });
    return exports;
  }
  const retry = compile('src/lib/fetchWithRetry.ts');
  const api = compile('src/lib/apiClient.ts', {
    './dashboardWorkspace': { workspaceRequestHeader: () => ({}) },
    './workspaceCompatibility': { ensureWorkspaceSupport: async () => { throw Error('Unexpected workspace probe'); } },
    './supabase': { getAccessToken: async () => 'synthetic-admin-token', refreshAccessToken: async () => null, supabase: {} },
    './fetchWithRetry': retry,
  });
  const operations = compile('src/lib/serviceOperationsApi.ts', { './apiClient': api });
  const host = props => React.createElement('host', props, props.children);
  const page = compile('src/app/dashboard/admin/services/jobs/[id]/page.tsx', {
    react: React, 'next/link': { __esModule: true, default: host }, 'next/navigation': { useParams: () => params },
    'lucide-react': new Proxy({}, { get: () => host }),
    '@/components/dashboard/DashboardSidebar': { DashboardSidebar: () => null },
    '@/components/ui/Button': { Button: 'Button' }, '@/context/AuthContext': { useAuth: () => auth },
    '@/components/services/JobBits': { JobRoute: host, JobStatusBadge: host, JobTiming: host, JobVehicles: host },
    '@/lib/servicesApi': { SERVICE_LABELS: { DELIVERY: 'Delivery' }, formatPence: n => '£' + (n / 100).toFixed(2) },
    './PaymentAllocation': compile('src/app/dashboard/admin/services/jobs/[id]/PaymentAllocation.tsx', {
      react: React, '@/lib/apiClient': api, '@/lib/servicesApi': { formatPence: n => (n / 100).toFixed(2) },
    }),
    '@/lib/serviceOperationsApi': operations,
  });
  let tree;
  await act(async () => { tree = create(React.createElement(page.default)); });
  const unmount = async () => { if (mounted) { mounted = false; await act(async () => tree.unmount()); } };
  t.after(unmount);
  const button = label => tree.root.findAllByType('Button').find(node => flatten(node.props.children).trim() === label);
  return { tree, calls, prompts, promptDefaults, confirmations, button, text: () => flatten(tree.toJSON()), unmount,
    answers: values => { promptAnswers = values; },
    update: async transition => {
      if (transition === 'unmount') return unmount();
      if (transition === 'job') params.id = 'job-two';
      if (transition === 'account') auth.user = { id: 'admin-two', email: 'other@example.invalid' };
      if (transition === 'signout') auth.user = null;
      await act(async () => tree.update(React.createElement(page.default)));
    },
  };
}
const partialButton = 'Partial refund and settle remainder';
const settlementButtons = ['Release payment to provider', 'Refund customer in full', partialButton];

test('uncertain partial refund refreshes operation history and keeps the original error without retrying POST', async t => {
  const h = await harness(t, async (call, calls) => call.method === 'POST'
    ? Promise.reject(Error(errorText)) : reply(job('job-one', 'Synthetic admin case', calls.some(c => c.method === 'POST'))));
  await act(async () => h.button(partialButton).props.onClick());
  assert.deepEqual(h.calls.map(c => c.method), ['GET', 'POST', 'GET']);
  const mutation = h.calls[1];
  assert.equal(mutation.url, 'http://127.0.0.1:41237/admin/services/operations/jobs/job-one/resolve');
  assert.equal(mutation.options.headers.Authorization, 'Bearer synthetic-admin-token');
  assert.equal(mutation.options.credentials, 'include');
  assert.deepEqual(JSON.parse(mutation.options.body), { outcome: 'PARTIAL_REFUND', note: 'Synthetic review', refundAmountPence: 2000 });
  assert.match(h.text(), /REQUIRES RECONCILIATION/);
  assert.ok(h.text().includes(errorText));
  assert.match(h.text(), /synthetic-reversal/);
  assert.equal(h.tree.root.findAll(node => node.props.role === 'alert').length, 1);
});

test('failed follow-up read keeps both errors and blocks settlement until explicit successful refresh', async t => {
  let failed = true, posted = false;
  const h = await harness(t, async call => {
    if (call.method === 'POST') { posted = true; return reply(errorText, 409); }
    return posted && failed ? reply('Case read unavailable', 400) : reply(job('job-one', 'Synthetic admin case', posted));
  });
  await act(async () => h.button(partialButton).props.onClick());
  assert.ok(h.text().includes(errorText));
  assert.match(h.text(), /Case read unavailable.*displayed case details may be out of date/);
  for (const label of settlementButtons) assert.equal(h.button(label).props.disabled, true);
  await act(async () => h.button('Refund customer in full').props.onClick());
  assert.equal(h.calls.filter(c => c.method === 'POST').length, 1, 'Stale resolution handler must not submit');
  failed = false;
  await act(async () => h.button('Refresh case details').props.onClick());
  assert.ok(h.text().includes(errorText));
  assert.doesNotMatch(h.text(), /Case read unavailable|may be out of date/);
  assert.match(h.text(), /REQUIRES RECONCILIATION/);
  assert.equal(h.calls.filter(c => c.method === 'POST').length, 1, 'Refresh only reads');
});

test('successful POST with unavailable detail cannot silently show completion or offer another settlement', async t => {
  let posted = false, unavailable = true;
  const h = await harness(t, async call => {
    if (call.method === 'POST') { posted = true; return reply({ success: true, settlementOperationId: 'operation' }); }
    if (posted && unavailable) return reply('Canonical detail unavailable', 400);
    const current = job();
    if (posted) { current.status = 'CANCELLED'; current.payment.status = 'REFUNDED'; current.caseEntries = [{ id: 'resolution', kind: 'RESOLUTION', note: 'Synthetic resolved history', createdAt: current.createdAt }]; }
    return reply(current);
  });
  h.answers(['Synthetic full refund']);
  await act(async () => h.button('Refund customer in full').props.onClick());
  assert.match(h.text(), /Canonical detail unavailable|may be out of date/);
  for (const label of settlementButtons) assert.equal(h.button(label).props.disabled, true);
  assert.doesNotMatch(h.text(), /Synthetic resolved history/);
  unavailable = false;
  await act(async () => h.button('Refresh case details').props.onClick());
  assert.match(h.text(), /Synthetic resolved history/);
  assert.equal(h.button('Refund customer in full'), undefined);
  assert.equal(h.calls.filter(c => c.method === 'POST').length, 1);
});

test('two rapid settlement clicks produce one mutation while the first response is pending', async t => {
  const pending = gate();
  const h = await harness(t, async call => call.method === 'POST' ? pending.promise : reply(job()));
  const click = h.button(partialButton).props.onClick;
  let first;
  await act(async () => { first = click(); await click(); });
  assert.equal(h.calls.filter(c => c.method === 'POST').length, 1);
  await act(async () => { pending.resolve(reply(errorText, 409)); await first; });
  assert.equal(h.calls.filter(c => c.method === 'POST').length, 1);
});

for (const transition of ['job', 'account', 'signout', 'unmount']) {
  test('initial detail response after ' + transition + ' cannot expose the previous case', async t => {
    const pending = gate(); let reads = 0;
    const h = await harness(t, async () => ++reads === 1 ? pending.promise : reply(job('job-two', 'CURRENT CASE')));
    await h.update(transition);
    await act(async () => pending.resolve(reply(job('job-one', 'PREVIOUS PRIVATE CASE'))));
    assert.doesNotMatch(h.text(), /PREVIOUS PRIVATE CASE/);
    if (transition === 'job' || transition === 'account') assert.match(h.text(), /CURRENT CASE/);
    else assert.equal(h.tree.toJSON(), null);
  });
  test('settlement response after ' + transition + ' cannot refresh or alter the new view', async t => {
    const pending = gate(); let reads = 0;
    const h = await harness(t, async call => call.method === 'POST' ? pending.promise
      : reply(job(++reads === 1 ? 'job-one' : 'job-two', reads === 1 ? 'PREVIOUS CASE' : 'CURRENT CASE')));
    let submitting;
    await act(async () => { submitting = h.button(partialButton).props.onClick(); });
    await h.update(transition);
    const count = h.calls.length;
    await act(async () => { pending.resolve(reply(errorText, 409)); await submitting; });
    assert.equal(h.calls.length, count, 'No stale follow-up GET or retry');
    assert.doesNotMatch(h.text(), /PREVIOUS CASE|Refund response was lost/);
    if (transition === 'job' || transition === 'account') assert.match(h.text(), /CURRENT CASE/);
    else assert.equal(h.tree.toJSON(), null);
  });
}
for (const transition of ['job', 'account']) test('in-flight reconciliation read after ' + transition + ' cannot replace current history', async t => {
  const pending = gate(); let reads = 0;
  const h = await harness(t, async call => {
    if (call.method === 'POST') return reply(errorText, 409);
    reads++;
    return reads === 2 ? pending.promise : reply(job(reads === 1 ? 'job-one' : 'job-two', reads === 1 ? 'PREVIOUS CASE' : 'CURRENT CASE'));
  });
  let submitting;
  await act(async () => { submitting = h.button(partialButton).props.onClick(); });
  await h.update(transition);
  await act(async () => { pending.resolve(reply(job('job-one', 'STALE RECONCILIATION', true))); await submitting; });
  assert.match(h.text(), /CURRENT CASE/);
  assert.doesNotMatch(h.text(), /STALE RECONCILIATION|synthetic-reversal/);
  assert.equal(h.calls.filter(c => c.method === 'POST').length, 1);
});

for (const action of ['settlement', 'refresh']) test('retained ' + action + ' callback after unmount cannot dispatch requests', async t => {
  let posted = false;
  const h = await harness(t, async call => {
    if (call.method === 'POST') { posted = true; return reply(errorText, 409); }
    return posted ? reply('Case read unavailable', 400) : reply(job());
  });
  if (action === 'refresh') await act(async () => h.button(partialButton).props.onClick());
  const retained = h.button(action === 'refresh' ? 'Refresh case details' : partialButton).props.onClick;
  await h.unmount();
  const requests = h.calls.length, prompts = h.prompts.length;
  await act(async () => retained());
  assert.equal(h.calls.length, requests);
  assert.equal(h.prompts.length, prompts);
});

test('settlement history distinguishes full, partial and unknown outcomes without inferring a refund', async t => {
  const current = job();
  current.settlementOperations = ['RELEASE', 'REFUND', 'PARTIAL_REFUND', 'FUTURE_OUTCOME'].map((outcome, index) => ({
    id: 'operation-' + index, outcome, status: 'SUCCEEDED', createdAt: current.createdAt, attemptCount: 1,
  }));
  const h = await harness(t, async () => reply(current));
  for (const label of ['Release to provider', 'Full customer refund', 'Partial customer refund', 'Settlement outcome unavailable'])
    assert.ok(h.tree.root.findAllByType('p').some(node => flatten(node.props.children) === label), label);
  assert.equal(h.calls.length, 1);
});

for (const button of settlementButtons) test(button + ': rejects overlong decision before amount/confirmation/POST and retains the draft', async t => {
  const h = await harness(t, async () => reply(job()));
  const oversized = 'x'.repeat(1001);
  h.answers([oversized]);
  await act(async () => h.button(button).props.onClick());
  assert.deepEqual(h.calls.map(call => call.method), ['GET']);
  assert.equal(h.prompts.length, 1, 'Do not ask for partial-refund amount yet');
  assert.equal(h.confirmations.length, 0);
  assert.match(h.text(), /Settlement decision note must be 1,000 characters or fewer/);
  h.answers([null]);
  await act(async () => h.button(button).props.onClick());
  assert.equal(h.promptDefaults.at(-1), oversized, 'Rejected text remains available for correction');
  assert.deepEqual(h.calls.map(call => call.method), ['GET']);
});

for (const character of ['x', '🙂', '☑️']) test('a 1000-character settlement note is submitted intact (' + character + ')', async t => {
  const h = await harness(t, async call => call.method === 'POST' ? reply({ success: true }) : reply(job()));
  const note = character.repeat(1000);
  h.answers(['  ' + note + '  ', '20.00']);
  await act(async () => h.button(partialButton).props.onClick());
  const posts = h.calls.filter(call => call.method === 'POST');
  assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0].options.body), { outcome: 'PARTIAL_REFUND', note, refundAmountPence: 2000 });
  assert.equal(h.confirmations.length, 1);
});

test('the separate case-note field retains its 4000-character allowance and endpoint', async t => {
  const h = await harness(t, async call => call.method === 'POST' ? reply({ id: 'note' }) : reply(job()));
  const note = 'n'.repeat(4000), field = h.tree.root.findByType('textarea');
  assert.equal(field.props.maxLength, 4000);
  await act(async () => field.props.onChange({ target: { value: note } }));
  await act(async () => h.button('Add case note').props.onClick());
  const posts = h.calls.filter(call => call.method === 'POST');
  assert.equal(posts.length, 1);
  assert.ok(posts[0].url.endsWith('/case-entry'));
  assert.deepEqual(JSON.parse(posts[0].options.body), { kind: 'NOTE', note });
  assert.equal(h.prompts.length, 0);
});

test('allocation review uses an authenticated read and clears prior figures when the dispute reopens', async t => {
  let open = false;
  const h = await harness(t, async call => !call.url.endsWith('/payment-allocation') ? reply(job()) :
    open ? reply({status:'REVIEW_REQUIRED',reason:'DISPUTE_OPEN'}) : reply({
      status:'ALLOCATION_ONLY',currency:'gbp',grossPence:5000,refundedPence:0,lostPrincipalPence:5000,
      originalCommissionPence:450,reversedCommissionPence:450,remainingServicePence:0,commissionPence:0,commissionVatPence:0,processingFeePence:95,processingFeeReturnedPence:0,
      retainedProcessingFeePence:95,disputeFeePence:1500,supplierNetBeforeTransfersPence:-1595,
      transferredPence:4455,reversedPence:4455,differenceBeforeOtherRecoveriesPence:-1595,recoveredPence:0,remainingPence:-1595,reviewId:'synthetic-review',receipts:[],
    }));
  const check = () => h.tree.root.findAllByType('button').find(b => flatten(b.props.children) === 'Check supplier balance');
  await act(async () => check().props.onClick());
  assert.match(h.text(), /Commission reversed to date/);
  assert.match(h.text(), /-15.95/);
  assert.equal(h.calls.at(-1).options.headers.Authorization,'Bearer synthetic-admin-token');
  open = true;
  await act(async () => check().props.onClick());
  assert.match(h.text(), /still open/);
  assert.doesNotMatch(h.text(), /-15.95/);
  assert.ok(h.calls.every(c => c.method === 'GET'));
});

test('administrator records a cleared receipt in pence and can correct it with Stripe unavailable', async t => {
  const rows = [];
  const h = await harness(t, async call => {
    if (call.url.endsWith('/supplier-receipts')) {
      if (call.method === 'GET') return reply(rows);
      assert.equal(call.options.headers.Authorization, 'Bearer synthetic-admin-token');
      const body = JSON.parse(call.options.body);
      assert.deepEqual(body, rows.length ? { cancelsId:'original' } : { amountPence:123, reference:'BANK-123', reviewId:'review' });
      rows.push({ id:rows.length ? 'correction' : 'original', actorId:'admin', recordedAt:'2026-12-05T12:00:00Z',
        amountPence:rows.length ? -123 : 123, ...body });
      return reply({ id:rows.at(-1).id });
    }
    if (!call.url.endsWith('/payment-allocation')) return reply(job());
    if (rows.length) return reply({ status:'REVIEW_REQUIRED' });
    return reply({status:'ALLOCATION_ONLY',currency:'gbp',grossPence:5000,refundedPence:5000,lostPrincipalPence:0,
      originalCommissionPence:450,reversedCommissionPence:450,remainingServicePence:0,commissionPence:0,commissionVatPence:0,processingFeePence:150,processingFeeReturnedPence:0,
      retainedProcessingFeePence:150,disputeFeePence:0,supplierNetBeforeTransfersPence:-150,
      transferredPence:0,reversedPence:0,differenceBeforeOtherRecoveriesPence:-150,recoveredPence:0,remainingPence:-150,reviewId:'review',receipts:[]});
  });
  const button = label => h.tree.root.findAllByType('button').find(b => flatten(b.props.children) === label);
  const click = label => act(async () => button(label).props.onClick());
  await click('Check supplier balance');
  const [amount,ref] = h.tree.root.findByType('fieldset').findAllByType('input');
  await act(async () => { amount.props.onChange({target:{value:'1.51'}}); ref.props.onChange({target:{value:'BANK-123'}}); });
  assert.equal(button('Record cleared receipt').props.disabled,true);
  await act(async () => amount.props.onChange({target:{value:'1.23'}}));
  await click('Record cleared receipt');
  assert.equal(button('Record cleared receipt'),undefined);
  await click('View receipts only');
  assert.match(h.text(),/BANK-123/);
  await click('Correct mistaken receipt');
  await click('View receipts only');
  assert.match(h.text(),/Correction of BANK-123/);
  assert.equal(button('Correct mistaken receipt'),undefined);
  assert.equal(rows.length,2);
});

test('private commission previews use the reviewed balance, show linked credits and disappear outside sandbox', async t => {
  let sandbox = true;
  const company = { name:'Synthetic Ltd',companyNumber:'12345678',address:'Synthetic address' };
  const snapshot = { parties:{issuer:company,customer:company,jobId:'job-one',service:'DELIVERY',
    completedAt:'2026-12-04T10:00:00Z',confirmedAt:'2026-12-04T11:00:00Z'},
    description:'Commission',excludedCosts:{retainedProcessingFeePence:170,disputeFeePence:0} };
  const h = await harness(t, async call => {
    if (call.url.endsWith('/commission-previews')) {
      assert.equal(call.options.headers.Authorization,'Bearer synthetic-admin-token');
      if (call.method === 'POST') assert.deepEqual(JSON.parse(call.options.body),{reviewId:'review'});
      return reply([{number:'TEST-credit',originalNumber:'TEST-original',kind:'CREDIT',
        recordedAt:'2026-12-05T01:00:00Z',amountPence:-360,balancePence:540,snapshot}]);
    }
    if (!call.url.endsWith('/payment-allocation')) return reply(job());
    return reply({sandbox,status:'ALLOCATION_ONLY',currency:'gbp',grossPence:10000,refundedPence:4000,lostPrincipalPence:0,
      originalCommissionPence:900,reversedCommissionPence:360,remainingServicePence:6000,
      commissionPence:540,commissionVatPence:0,processingFeePence:170,processingFeeReturnedPence:0,
      retainedProcessingFeePence:170,disputeFeePence:0,supplierNetBeforeTransfersPence:5290,
      transferredPence:0,reversedPence:0,differenceBeforeOtherRecoveriesPence:5290,recoveredPence:0,remainingPence:5290,reviewId:'review',receipts:[]});
  });
  const button = label => h.tree.root.findAllByType('button').find(b => flatten(b.props.children) === label);
  const click = label => act(async () => button(label).props.onClick());
  await click('Check supplier balance');
  await click('Prepare test documents');
  assert.equal(h.calls.at(-1).method,'POST');
  assert.match(h.text(),/Nothing payable/);
  assert.match(h.text(),/TEST-original/);
  assert.match(h.text(),/-3.60/);
  await click('View saved previews');
  assert.equal(h.calls.at(-1).method,'GET');
  sandbox = false;
  await click('Check supplier balance');
  assert.equal(button('Prepare test documents'),undefined);
  assert.doesNotMatch(h.text(),/TEST-original/);
});

test('a changed payout reference discards stale evidence and reports a later failure without settlement', async t => {
  const pending=gate();
  const h=await harness(t,async call=>{
    if(call.method==='GET') return reply({...job(),payoutLookupAvailable:true});
    assert.ok(call.url.endsWith('/payout-match'));
    const {payoutId}=JSON.parse(call.options.body);
    return payoutId==='po_first' ? pending.promise : reply({payoutId,status:'failed',live:false,creditPence:4550,checkedAt:'2026-12-08T01:00:00Z'});
  });
  const change=value=>act(async()=>h.tree.root.findAllByType('input').find(n=>n.props.placeholder==='po_...').props.onChange({target:{value}}));
  await change('po_first');
  await act(async()=>{h.button('Check inclusion').props.onClick()});
  await change('po_second');
  await act(async()=>pending.resolve(reply({payoutId:'po_first',status:'paid',live:false,creditPence:4550,checkedAt:'2026-12-08T01:00:00Z'})));
  assert.doesNotMatch(h.text(),/Bank receipt remains unconfirmed/);
  await act(async()=>{h.button('Check inclusion').props.onClick()});
  assert.match(h.text(),/Do not repeat the booking transfer/);
  assert.match(h.text(),/Bank receipt remains unconfirmed/);
  assert.equal(h.calls.filter(c=>c.method==='POST').length,2);
});
