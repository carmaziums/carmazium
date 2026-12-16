#!/usr/bin/env node
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const read = p => readFileSync(resolve(root,p),'utf8');
const app = p => read('carmazium app/carmazium app/src/'+p);
const web = read('src/components/dashboard/DashboardSidebar.tsx');
const dealerRoutes = read('src/config/dealerRouteConfig.ts');
const tabs = app('navigation/TabNavigator.tsx');
const drawer = (app('components/GlobalDrawer.tsx') + '\n' + app('lib/dashboardNavigation.ts'));
const bar = app('components/WebsiteTopBar.tsx');

test('web dealer bottom navigation and native route labels have the same information architecture', () => {
  for (const segment of [
    '/dashboard/dealer',
    '/dashboard/dealer/inventory',
    '/dashboard/dealer/crm',
    '/dashboard/dealer/auctions',
  ]) assert.ok((web + dealerRoutes).includes(segment), segment);
  for (const [route,label] of [
    ['DealerHome','Dashboard'],
    ['DealerStock','Stock'],
    ['DealerCustomers','Customers'],
    ['DealerBuyBid','Auctions'],
  ]) {
    assert.ok(tabs.includes("name: '"+route+"'"),route);
    assert.ok(tabs.includes("label: '"+label+"'"),label);
    assert.ok(tabs.includes('<Tab.Screen name="'+route+'"'),route);
    assert.ok(drawer.includes("tabName: '"+route+"'") || route ===  route);
  }
  assert.ok(dealerRoutes.includes('label: "Live Auctions"'));
  assert.ok(dealerRoutes.includes('label: "Saved"'));
  assert.ok(dealerRoutes.includes('label: "Bids & Offers"'));
  assert.ok(dealerRoutes.includes('label: "Purchases"'));
  assert.ok(tabs.includes("initialRouteName={dealerMode ? 'DealerHome' : 'Home'}"));
  assert.ok(!tabs.includes("DealerMore"));
  // Website parity: dealer More = dashboard sidebar; elsewhere = header main menu.
  assert.ok(drawer.includes('dealerMode ? dealerDashboard : userDashboard'));
  const siteMenu = readFileSync(new URL('../carmazium app/carmazium app/src/components/SiteMenu.tsx', import.meta.url), 'utf8');
  for (const label of ['Buy Cars','Sell Cars','Get Valuation','TradeXchange','Compare','Pricing','About','Vehicle Warranty','Vehicle Transport','Vehicle Inspections']) {
    assert.ok(siteMenu.includes("label: '" + label + "'"), label);
  }
});

test('role switching and permissions retain secured routes and consumer deep links', () => {
  const dealerModes = [...tabs.matchAll(/const dealerMode = ([^;]+);/g)];
  assert.equal(dealerModes.length, 2, 'Check both navigator and rendered tab bar');
  for (const [, expression] of dealerModes) {
    const mode = new Function('role', 'accountRole', 'isDealerStaff', 'return (' + expression + ')');
    for (const [role, accountRole, staff, expected] of [
      ['dealer', 'dealer', false, true], ['dealer', 'buyer', true, true],
      ['dealer', 'contractor', true, true], ['dealer', 'buyer', false, false],
      ['buyer', 'dealer', false, false], ['buyer', 'buyer', true, false],
      ['seller', 'dealer', true, false], ['buyer', 'buyer', false, false],
    ]) assert.equal(mode(role, accountRole, staff), expected,
      'Work presentation: ' + [role, accountRole, staff].join('/'));
  }
  assert.ok(tabs.includes("key={dealerMode ? 'dealer-workspace' : 'marketplace-workspace'}"));
  for (const gate of ["hasPermission('VIEW_INVENTORY')","hasPermission('MANAGE_CRM')","hasPermission('VIEW_TRADE')"]) assert.ok(tabs.includes(gate),gate);
  for (const route of ['Home','Search','Live','Saved','Profile']) {
    assert.ok(tabs.includes('<Tab.Screen name="'+route+'"'));
  }
  assert.ok(drawer.includes('visibleDealerItems'));
  assert.ok(drawer.includes('hasDealerPermission(item.requiredPermission)'));
});

test('native shared header follows actual website logo, notification, account and More hierarchy', () => {
  const head = read('src/components/layout/Header.tsx');
  assert.ok(head.includes('isMobileMenuOpen'));
  assert.ok(bar.includes('<Logo size="sm" width={logoWidth} />'));
  assert.ok(bar.includes("navigation.navigate('Notifications')"));
  assert.ok(bar.includes("navigation.navigate('Settings')"));
  assert.ok(bar.includes('<HamburgerButton websiteStyle />'));
  // Themed: bgElevated is #1E293B in the dark palette, white in light.
  assert.ok(bar.includes('backgroundColor: Colors.bgElevated'));
  assert.ok(bar.includes('<NativeWorkspaceSelector scroll={false}'));
  assert.ok(app('components/NativeWorkspaceSelector.tsx').includes('const choose = useAuthStore(s => s.chooseWorkspace)') && app('components/NativeWorkspaceSelector.tsx').includes('choose(choice.id)'));
  assert.ok(bar.includes("const role = useAuthStore(s => s.accountRole)"));
  assert.ok(app('lib/nativeWorkspace.ts').includes("id: 'personal'"));
  assert.ok(!bar.includes('setRole('));
  assert.ok(!bar.includes("setAccountRole"));
  for (const screen of [
    'DealerProfileScreen.tsx',
    'DealerInventoryScreen.tsx',
    'DealerLeadsScreen.tsx',
  ]) assert.ok(app('screens/main/'+screen).includes('<WebsiteTopBar />'),screen);
  assert.ok(app('screens/main/LiveScreen.tsx').includes('{dealerMode && !embeddedDealerHub && <WebsiteTopBar />}'));
});

test('website and native match dark navy body + red brand, with a full width bottom bar', () => {
  const css = read('src/app/globals.css');
  const colors = app('constants/colors.ts');
  assert.ok(css.includes('--bg-body: #1b2538'));
  assert.ok(css.includes('--bg-dropdown: #243047'));
  assert.ok(colors.includes("const bgBody = '#1B2538';"));
  assert.ok(colors.includes("const accent = '#ED1C24';"));
  // Tab bar uses the website --bg-dropdown token, which is #243047 in dark and
  // white in light (light/dark switch, 2026-11).
  assert.ok(colors.includes("bgDropdown: '#243047'"));
  assert.ok(tabs.includes('backgroundColor: Colors.bgDropdown'));
  assert.ok(tabs.includes("left: 0,"));
  assert.ok(tabs.includes("right: 0,"));
  assert.ok(tabs.includes("paddingBottom: insets.bottom"));
  assert.ok(!tabs.includes('...Elevation.float'));
});

test('buyer home uses the current website sale-first proposition and brand header', () => {
  const home = app('screens/main/HomeScreen.tsx');
  const hero = app('components/WebsiteHomeHero.tsx');
  const webHero = read('src/app/HomeHero.tsx');
  assert.match(webHero, /Sell by auction FREE/i);
  assert.match(webHero, /Auction <span[^>]*>FREE<\/span>/);
  assert.ok(home.includes('<WebsiteTopBar />'));
  assert.ok(home.includes('<WebsiteHomeHero'));
  assert.ok(hero.includes('Your car.') && hero.includes('Your choice.'));
  assert.ok(hero.includes('Auction FREE. Retail for £1.'));
  assert.ok(hero.includes('List my car for £1') && hero.includes('Sell by auction FREE'));
  assert.ok(home.includes("navigation.navigate('Search' as any, { _t: Date.now() })"));
  assert.ok(hero.includes("navigation.navigate('SellLanding')"));
  assert.ok(!home.includes('<Text style={s.greetingLine}>Find your next</Text>'));
});
