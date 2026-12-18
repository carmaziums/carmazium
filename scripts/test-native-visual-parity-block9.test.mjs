#!/usr/bin/env node
// Issue #477 Block 9: source security/a11y checks, not device visual sign-off.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const read=p=>readFileSync(resolve(root,p),'utf8');
const app=p=>read('carmazium app/carmazium app/src/'+p);
const tabs=app('navigation/TabNavigator.tsx');
const stack=app('navigation/MainStackNavigator.tsx');
const gate=app('components/DealerGate.tsx');
const drawer=(app('components/GlobalDrawer.tsx') + '\n' + app('lib/dashboardNavigation.ts'));
const profile=app('screens/main/SettingsScreen.tsx');
const message=app('screens/main/MessagesScreen.tsx');
const crm=app('screens/main/DealerLeadsScreen.tsx');
const auction=app('screens/main/DealerBuyBidScreen.tsx');
const top=app('components/WebsiteTopBar.tsx');
const layout=app('lib/nativeLayoutParity.ts');
const evidence=read('docs/native/website-native-visual-parity-block9-20261010.md');

test('all three sensitive dealer bottom tabs have actual KYC + permission screen gates',()=>{
  const firstTabComponent = tabs.indexOf('const ProfileTabScreen:');
  assert.ok(firstTabComponent > 0, 'Profile tab wrapper must remain declared at module scope');
  const moduleScope = tabs.slice(0, firstTabComponent);
  assert.equal((moduleScope.match(/^const GatedDealer(?:Stock|Customers|BuyBid)Tab = withDealerGate\(/gm) || []).length, 3,
    'gate component identities must be created once at module scope');
  assert.doesNotMatch(tabs, /component=\{withDealerGate\(/);
  for(const [name,component,screen,permission] of [
    ['DealerStock','GatedDealerStockTab','DealerInventoryScreen','VIEW_INVENTORY'],
    ['DealerCustomers','GatedDealerCustomersTab','DealerLeadsScreen','MANAGE_CRM'],
    ['DealerBuyBid','GatedDealerBuyBidTab','DealerBuyBidScreen','VIEW_TRADE']
  ]){
    assert.ok(tabs.includes(`const ${component} = withDealerGate(${screen}, '${permission}')`),name+' gate');
    assert.ok(tabs.includes(`<Tab.Screen name="${name}" component={${component}} />`),name+' registered gate');
    assert.ok(!tabs.includes(`<Tab.Screen name="${name}" component={${screen}} />`),name+' raw screen forbidden');
    assert.ok(tabs.includes(`hasPermission('${permission}')`),'keep visual filtering');
  }
  assert.ok(stack.includes("withDealerGate(DealerInventoryScreen, 'VIEW_INVENTORY')"));
  assert.ok(stack.includes("withDealerGate(DealerLeadsScreen, 'MANAGE_CRM')"));
  assert.ok(gate.includes('access?.isVerified === true'));
  assert.ok(gate.includes("!hasPermission(requiredPermission)"));
  assert.ok(gate.includes('permissionError'));
});

test('selected workplace staff cannot reach owner controls while owners keep their own business settings',()=>{
  assert.ok(profile.includes('const workspace = useWorkspaceStore(state => state.selected);'));
  assert.ok(profile.includes("const employeeWorkspace = workspace?.kind === 'dealer' && workspace.isOwner === false;"));
  assert.ok(profile.includes('const canManageBusiness = isDealerAccount && !employeeWorkspace;'));
  // Exercise the actual gate expressions: global staff status must neither
  // unlock an employer's settings nor hide a separate business the user owns.
  const gateStatements = ['isDealerAccount', 'employeeWorkspace', 'canManageBusiness'].map(name => {
    const statement = profile.match(new RegExp('  const ' + name + ' = [^;]+;'))?.[0];
    assert.ok(statement, 'Missing business access expression: ' + name);
    return statement;
  });
  const canManage = new Function('accountRole', 'workspace', gateStatements.join('\n') + '\nreturn canManageBusiness;');
  for (const [role, workspace, expected] of [
    ['buyer', { kind: 'personal' }, false],
    ['buyer', { kind: 'dealer', isOwner: false }, false],
    ['dealer', { kind: 'dealer', isOwner: false }, false],
    ['dealer', { kind: 'dealer', isOwner: true }, true],
    ['dealer', { kind: 'personal' }, true],
  ]) assert.equal(canManage(role, workspace), expected, JSON.stringify({ role, workspace }));
  assert.ok(profile.includes("section !== 'business' || canManageBusiness"));
  assert.ok(profile.includes("!canManageBusiness && activeCategory === 'business'"));
  assert.ok(profile.includes("...(canManageBusiness ? [{ id: 'business'"));
  assert.ok(profile.includes("{canManageBusiness && ("));
  assert.ok(profile.includes('Business ownership, legal type and verification changes must be made by the dealership owner.'));
  assert.ok(profile.includes("isDealerStaff ? 'Dealer team member'"));
  assert.ok(profile.includes(') : !employeeWorkspace ? ('));
  assert.ok(profile.includes("section !== 'payouts' || !employeeWorkspace"));
  const workspaceRoutes = app('lib/workspaceRoutes.ts');
  assert.ok(workspaceRoutes.includes("if (selected?.kind === 'dealer' && !selected.isOwner) return 'owner'"));
  assert.ok(profile.includes("navigation.navigate('DealerKYC'"));
  assert.ok(profile.includes('handleSaveProfile'));
  assert.ok(profile.includes('handleSavePreferences'));
  assert.ok(profile.includes('handleSaveBank'));
  assert.ok(profile.includes('handleDeleteAccount'));
});

test('large-type tabs wrap rather than reducing to illegible 60 percent and dealer More height stays aligned',()=>{
  assert.ok(tabs.includes('getBottomTabItemHeight(fontScale)'));
  assert.ok(tabs.includes('numberOfLines={2}'));
  assert.ok(tabs.includes('maxFontSizeMultiplier={2}'));
  assert.ok(!tabs.includes('minimumFontScale={0.6}'));
  assert.ok(!tabs.includes('adjustsFontSizeToFit'));
  assert.ok(drawer.includes('getBottomTabBarHeight(fontScale, insets.bottom)'));
  assert.ok(layout.includes('getBottomTabItemHeight(fontScale) + 16 + Math.max(0, bottomInset)'));
  assert.ok(layout.includes('fontScale >= 1.6 ? 76 : fontScale >= 1.3 ? 64 : 48'));
  assert.ok(drawer.includes('dealerMode'));
  for(const route of ['Home','Search','Live','Saved','Profile','DealerHome']){
    assert.ok(tabs.includes(`<Tab.Screen name="${route}"`),route);
  }
});

test('mobile CRM, Buy & Bid and settings do not clip controls at large fonts',()=>{
  assert.ok(crm.includes("crmStagesList: { flexDirection: 'row', flexWrap: 'wrap'"));
  assert.ok(!crm.includes('maxHeight: getScrollableStageHeight(fontScale)'));
  assert.ok(crm.includes("width: 44, height: 44, borderRadius: 10"));
  assert.ok(auction.includes('bidsSwitchItem: { minHeight: 44'));
  assert.ok(auction.includes('accessibilityRole="tablist"'));
  assert.ok(!auction.includes('<ScrollView horizontal'));

  assert.ok(layout.includes('fontScale >= 1.6 ? 82 : fontScale >= 1.3 ? 68 : 54'));
  assert.ok(profile.includes('useSingleColumnSettings(viewportWidth, fontScale)'));
  assert.ok(profile.includes('singleColumnSettings && styles.fullWidthCategory'));
  assert.ok(profile.includes('const stackAccountTools = singleColumnSettings || viewportWidth < 420'));
  assert.ok(profile.includes('stackAccountTools && styles.fullWidthTool'));
  assert.ok(profile.includes("fullWidthTool: { width: '100%', flexBasis: '100%' }"));
  assert.ok(layout.includes('width < 360 || fontScale >= 1.5'));
});

test('shared header has 44dp targets and messages no longer doubles top safe-area',()=>{
  assert.ok(top.includes('width: 44, height: 44'));
  assert.ok(top.includes('minWidth: 65, height: 44'));
  assert.ok(profile.includes('settingsBackLink'));
  assert.ok(profile.includes('minHeight: 44, alignSelf'));
  assert.ok(message.includes('<WebsiteTopBar />'));
  assert.ok(message.includes("paddingTop: 16, paddingBottom: insets.bottom + 24"));
  assert.ok(!message.includes('paddingTop: insets.top + 16'));
  assert.ok(message.includes('keyboardDismissMode="on-drag"'));
  assert.ok(message.includes('keyboardShouldPersistTaps="handled"'));
  assert.ok(profile.includes('keyboardDismissMode="on-drag"'));
});

test('contractor/finance/admin role routing stays explicit and no unsafe acceptance claim',()=>{
  for(const source of [
    "accountRole === 'contractor' && workspace?.kind === 'provider'",
    "accountRole === 'finance_partner' || accountRole === 'insurance_partner'",
    "accountRole === 'admin'",
    "if (workspace?.kind === 'dealer') return <DealerProfileScreen",
  ]) assert.ok(tabs.includes(source),source);
  for(const x of ['P0','buyer','contractor','finance','dealer','staff',
    '360×800','390×844','TalkBack','VoiceOver','VISUAL SIGN-OFF: PENDING',
    'synthetic','STOP at 90%','Revert only Block 9 PR','PR #485']){
    assert.ok(evidence.toLowerCase().includes(x.toLowerCase()),x);
  }
});
