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
  assert.ok(tabs.includes("initialRouteName={dealerMode ? 'DealerHome' : isAuthenticated ? 'Profile' : 'Home'}"));
  assert.ok(!tabs.includes("DealerMore"));
  // Website parity: dealer More = dashboard sidebar; elsewhere = header main menu.
  assert.ok(drawer.includes('dealerMode ? dealerDashboard : userDashboard'));
  const siteMenu = readFileSync(new URL('../carmazium app/carmazium app/src/components/SiteMenu.tsx', import.meta.url), 'utf8');
  for (const label of ['Buy Cars','Sell Cars','Get Valuation','TradeXchange','Compare','Pricing','About','Vehicle Warranty','Vehicle Transport','Vehicle Inspections']) {
    assert.ok(siteMenu.includes("label: '" + label + "'"), label);
  }
});

test('workspace switching and permissions retain secured routes and consumer deep links', () => {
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
  assert.ok(tabs.includes("key={dealerMode ? 'dealer-workspace' : 'marketplace-workspace'}"));
  const application = read('carmazium app/carmazium app/App.tsx');
  assert.ok(application.includes('const workspaceGeneration = useWorkspaceStore(state => state.generation)'));
  assert.match(application, /DrawerProvider key=\{[^}]*workspaceGeneration/);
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
  assert.ok(bar.includes("hasMultipleWorkspaces && <TouchableOpacity"));
  assert.ok(bar.includes('Personal and Work workspaces'));
  assert.ok(bar.includes("const workspace = useWorkspaceStore(s => s.profileVerified ? s.selected : null)"));
  assert.ok(bar.includes("const hasMultipleWorkspaces = useWorkspaceStore(s => s.profileVerified && s.choices.length > 1)"));
  assert.ok(bar.includes("const role = useAuthStore(s => s.accountRole)"));
  assert.ok(bar.includes("workspace?.kind === 'dealer' ? 'DealerHome' : 'Profile'"));
  const workspaceSelector = app('components/WorkspaceSelector.tsx');
  const workspaceStore = app('store/workspaceStore.ts');
  assert.ok(workspaceSelector.includes('Choose Personal or Work workspace'));
  assert.ok(workspaceSelector.includes('current.userId !== userId || current.generation !== generation || !current.selectWorkspace(id)'));
  assert.ok(workspaceStore.includes('const selected = state.choices.find(choice => choice.id === id)'));
  assert.ok(workspaceStore.includes('if (!state.profileVerified || !state.userId || !selected) return false'));
  assert.ok(app('lib/nativeWorkspace.ts').includes("id: 'personal'"));
  assert.doesNotMatch(workspaceSelector, /setAccountRole|\/users\/elevate/);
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
