#!/usr/bin/env node
/**
 * Block 10 native redesign regression gate.
 *
 * Source-level contracts only: these tests do not certify installed Android/iOS
 * builds, real-payment flows, screenshots, accessibility or store readiness.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const NATIVE = 'carmazium app/carmazium app/';
const read = (name) => readFileSync(resolve(ROOT, name), 'utf8');
const native = (name) => read(NATIVE + name);

test('every hardcoded drawer and bottom-tab destination resolves to a registered screen', () => {
  const main = native('src/navigation/MainStackNavigator.tsx');
  const tabs = native('src/navigation/TabNavigator.tsx');
  const drawer = (native('src/components/GlobalDrawer.tsx') + '\n' + native('src/lib/dashboardNavigation.ts'));
  const definedRoutes = new Set(
    [...main.matchAll(/^  ([A-Za-z][A-Za-z0-9_]+):/gm)].map((match) => match[1]),
  );
  const mountedRoutes = new Set(
    [...main.matchAll(/<Stack\.Screen\b[\s\S]*?\bname="([A-Za-z][A-Za-z0-9_]+)"/g)]
      .map((match) => match[1]),
  );
  const mountedTabs = new Set(
    [...tabs.matchAll(/<Tab\.Screen\s+name="([A-Za-z][A-Za-z0-9_]+)"/g)]
      .map((match) => match[1]),
  );

  assert.ok(mountedRoutes.size >= 50, 'Stack unexpectedly lost screens');
  // Consumer deep links must remain intact while dealer mode adds a second,
  // separately permission-gated five-item navigation scheme.
  const consumerTabs = ['Home', 'Live', 'Profile', 'Saved', 'Search'];
  const dealerTabs = ['DealerHome', 'DealerStock', 'DealerCustomers', 'DealerBuyBid'];
  assert.deepEqual(
    [...mountedTabs].sort(),
    [...consumerTabs, ...dealerTabs].sort(),
    'Only the five established consumer routes and five web-matching dealer routes may be mounted',
  );
  // Exercise both the navigator and the rendered tab bar against the selected scope.
  const dealerModes = [...tabs.matchAll(/const dealerMode = useWorkspaceStore\(([^;]+)\);/g)];
  assert.equal(dealerModes.length, 2, 'Check both navigator and rendered tab bar');
  for (const [, expression] of dealerModes) {
    const select = new Function('actorId', 'return (' + expression + ')');
    for (const [verified, userId, kind, actorId, expected] of [
      [true, 'owner', 'dealer', 'owner', true],
      [true, 'employee', 'dealer', 'employee', true],
      [false, 'owner', 'dealer', 'owner', false],
      [true, 'old', 'dealer', 'new', false],
      [true, 'owner', 'personal', 'owner', false],
      [true, 'provider', 'provider', 'provider', false],
      [false, null, null, null, false],
    ]) assert.equal(!!select(actorId)({ profileVerified: verified, userId, selected: kind ? { kind } : null }), expected);
  }
  assert.doesNotMatch(tabs, /role === 'dealer' && accountRole === 'dealer'/);
  assert.match(tabs, /hasPermission\('VIEW_INVENTORY'\)/);
  assert.match(tabs, /hasPermission\('MANAGE_CRM'\)/);
  assert.match(tabs, /hasPermission\('VIEW_TRADE'\)/);
  for (const match of drawer.matchAll(/stackScreen:\s*'([^']+)'/g)) {
    assert.ok(definedRoutes.has(match[1]), `Drawer destination ${match[1]} has no route type`);
    assert.ok(mountedRoutes.has(match[1]), `Drawer destination ${match[1]} is not registered`);
  }
  for (const match of drawer.matchAll(/tabName:\s*'([^']+)'/g)) {
    assert.ok(mountedTabs.has(match[1]), `Drawer tab ${match[1]} is not registered`);
  }
});

test('service forms use native routes and preserve existing job-detail links', () => {
  const services = native('src/screens/main/ServicesScreen.tsx');
  const app = JSON.parse(native('app.json')).expo;
  const linking = native('src/navigation/linking.ts');
  assert.doesNotMatch(services, /WebBrowser\.openBrowserAsync\(/);
  assert.match(services, /navigation\.navigate\(path === '\/services\/finance' \? 'Finance' : 'Warranty'\)/);
  assert.doesNotMatch(services, /Linking\.openURL\(/);
  for (const path of [
    '/services/finance',
    '/services/warranty',
  ]) assert.ok(services.includes(path), `Missing website service route: ${path}`);
  assert.match(services, /navigate\('CreateServiceJob'/);
  assert.match(linking, /services\/jobs\/:jobId/);
  assert.ok(
    app.android.intentFilters.some((filter) =>
      filter.data?.some((item) => item.pathPrefix === '/services/jobs')),
    'Expected to preserve the installed-app job-detail link, not disable it',
  );
});

test('preview and production native updates use EAS-selected channels, never fixed production headers', () => {
  const app = JSON.parse(native('app.json')).expo;
  const eas = JSON.parse(native('eas.json'));
  const colors = native('src/constants/colors.ts');
  assert.equal(eas.build.preview.channel, 'preview');
  assert.equal(eas.build.production.channel, 'production');
  assert.equal(eas.build.production.android.buildType, 'app-bundle');
  assert.equal(app.updates?.requestHeaders?.['expo-channel-name'], undefined);
  assert.equal(app.runtimeVersion?.policy, 'appVersion');
  assert.equal(app.backgroundColor, '#1B2538');
  assert.equal(app.splash.backgroundColor, '#1B2538');
  assert.equal(app.android.adaptiveIcon.backgroundColor, '#1B2538');
  assert.equal(app.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-notifications')?.[1]?.color, '#ED1C24');
  assert.match(colors, /const bgBody = '#1B2538'/);
});

test('buyer/seller/contractor screens keep auction and service safety requirements', () => {
  const buyerBids = native('src/screens/buyer/BuyerBidsScreen.tsx');
  const seller = native('src/screens/seller/SellerAuctionsScreen.tsx');
  const buyerService = native('src/screens/main/CustomerServiceJobDetailScreen.tsx');
  const provider = native('src/screens/main/ProviderJobDetailScreen.tsx');
  const mazium = native('src/components/GlobalAIChatBot.tsx');
  assert.match(buyerBids, /auctionId: bid\.auctionId \?\? undefined/);
  assert.match(seller, /sellerFundsConfirmedAt/);
  assert.match(seller, /submitHandoverProof/);
  assert.match(seller, /handoverRejectedAt/);
  assert.match(buyerService, /confirmCustomerServiceJob/);
  assert.match(buyerService, /Confirm and release payment/);
  assert.match(buyerService, /refuseAuctionAfterInspection/);
  assert.match(buyerService, /AuctionDeepLink/);
  assert.match(provider, /completeProviderJob/);
  assert.match(provider, /FAULTS_FOUND/);
  assert.match(mazium, /mazium_ai_consent_v1/);
  assert.match(mazium, /Report AI response/);
});

test('store release remains evidence-gated rather than declared ready by TypeScript alone', () => {
  const yml = read('.github/workflows/release-certification.yml');
  const gate = read('scripts/check-release-candidate-evidence.mjs');
  assert.match(yml, /strict-external-release-gate:/);
  assert.match(yml, /Live production smoke/);
  assert.match(gate, /CARMAZIUM_DEVICE_QA_CONFIRMED/);
  assert.match(gate, /CARMAZIUM_PAYMENT_QA_CONFIRMED/);
  assert.match(gate, /CARMAZIUM_TESTFLIGHT_UPLOAD_CONFIRMED/);
  assert.match(gate, /CARMAZIUM_PLAY_INTERNAL_UPLOAD_CONFIRMED/);
});
