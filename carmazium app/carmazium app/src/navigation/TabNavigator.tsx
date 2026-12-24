import React, { useEffect, useMemo } from 'react';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { View, Text, StyleSheet, TouchableOpacity, useWindowDimensions } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSequence,
  withSpring,
} from 'react-native-reanimated';
import { Ionicons, MaterialCommunityIcons } from '@/components/BrandIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Elevation, Radius } from '../constants/spacing';
import { Colors } from '../constants/colors';
import { getBottomTabItemHeight } from '../lib/nativeLayoutParity';
import { TextPresets } from '../constants/typography';
import { useReduceMotionPreference } from '../hooks/useReduceMotionPreference';

// Main screens
import { HomeScreen } from '../screens/main/HomeScreen';
import { SearchScreen } from '../screens/main/SearchScreen';
import { LiveScreen } from '../screens/main/LiveScreen';
import { SavedScreen } from '../screens/main/SavedScreen';
import { DealerProfileScreen } from '../screens/main/DealerProfileScreen';
import { DealerInventoryScreen } from '../screens/main/DealerInventoryScreen';
import { DealerLeadsScreen } from '../screens/main/DealerLeadsScreen';
import { useDealerAccess } from '../hooks/useDealerAccess';
import { PersonalDashboardBottomNav } from '../components/PersonalDashboardBottomNav';
import { withDealerGate } from '../components/DealerGate';
import { UnifiedDashboardScreen } from '../screens/account/UnifiedDashboardScreen';
import { BuyerDashboardScreen } from '../screens/buyer/BuyerDashboardScreen';
import { AdminDashboardScreen } from '../screens/admin/AdminDashboardScreen';
import { LegacyPartnerDashboardScreen } from '../screens/account/LegacyPartnerDashboardScreen';
import { DealerBuyBidScreen } from '../screens/main/DealerBuyBidScreen';
import { ProviderOverviewScreen } from '../screens/main/ProviderOverviewScreen';
import { useAuthStore } from '../store/authStore';
import { captureWorkspace, useWorkspaceStore, workspaceIsCurrent } from '../store/workspaceStore';
import { WorkspaceBoundary } from '../components/WorkspaceBoundary';
import { GUEST_TABS, SignInRequired } from '../components/SignInRequired';

// Stable wrapper so the Profile tab's component prop never changes reference,
// preventing React Navigation from unmounting + remounting the tab when role loads.
// Do not rely only on visually hiding unavailable tab buttons: navigation,
// saved state and future deep links can mount a route directly. Use the same
// KYC + per-role gate already enforced by MainStackNavigator.
const GatedDealerStockTab = withDealerGate(DealerInventoryScreen, 'VIEW_INVENTORY');
const GatedDealerCustomersTab = withDealerGate(DealerLeadsScreen, 'MANAGE_CRM');
const GatedDealerBuyBidTab = withDealerGate(DealerBuyBidScreen, 'VIEW_TRADE');

const ProfileTabScreen: React.FC<any> = React.memo((props) => {
  const role = useAuthStore((s) => s.role);
  const accountRole = useAuthStore((s) => s.accountRole);
  const actorId = useAuthStore(s => s.user?.id);
  const scopeVerified = useWorkspaceStore(s => s.profileVerified && s.userId === actorId);
  const workspace = useWorkspaceStore(s => s.profileVerified && s.userId === actorId ? s.selected : null);
  if (!scopeVerified) return null;
  if (workspace?.kind === 'personal' && !['admin', 'finance_partner', 'insurance_partner'].includes(accountRole)) return <BuyerDashboardScreen {...props} />;
  // Buyers and sellers share the website's personal dashboard, including
  // seller tasks for accounts originally registered as BUYER. Operational
  // business roles retain their own permission-protected workspaces.
  if (accountRole === 'contractor' && workspace?.kind === 'provider') {
    return <ProviderOverviewScreen {...props} />;
  }
  if (accountRole === 'finance_partner' || accountRole === 'insurance_partner') {
    return <LegacyPartnerDashboardScreen {...props} />;
  }
  if (accountRole === 'admin') {
    return <AdminDashboardScreen />;
  }

  // DEALER can deliberately preview the personal buyer experience via the
  // existing "View my profile" control, so the preview role still wins for
  // buyer/dealer presentation while accountRole remains authoritative for
  // permissions.
  if (workspace?.kind === 'dealer') return <DealerProfileScreen {...props} />;
  if (role === 'buyer') return <BuyerDashboardScreen {...props} />;
  return <UnifiedDashboardScreen {...props} />;
});

export type TabParamList = {
  Home: undefined;
  Search: undefined;
  Live: undefined;
  Saved: undefined;
  Profile: undefined;
  // Dealer-only mobile shortcuts, mirroring web DashboardSidebar mobile tabs.
  // Core routes above are retained for deep links and buyer-preview switching.
  DealerHome: undefined;
  DealerStock: { status?: import('../screens/main/DealerInventoryScreen').FilterTab } | undefined;
  DealerCustomers: undefined;
  DealerBuyBid: { initialSection?: 'live' | 'bids' } | undefined;
};

const Tab = createBottomTabNavigator<TabParamList>();

// Saved and Dashboard need an account; Home, Buy Cars and Auctions stay open
// to signed-out visitors like the website. Module scope keeps it stable.
const GuestTabGate: React.FC<{ routeName: string; children: React.ReactNode }> = ({ routeName, children }) => {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  if (isAuthenticated || GUEST_TABS.has(routeName)) return <>{children}</>;
  return (
    <SignInRequired
      routeName="Tabs"
      routeParams={{ screen: routeName }}
      showBack={false}
      title={routeName === 'Saved' ? 'Sign in to see your saved cars' : 'Sign in to your dashboard'}
    />
  );
};
const GuestAwareTabLayout = ({ children, route }: { children: React.ReactNode; route: { name: string } }) => (
  <GuestTabGate routeName={route.name}><WorkspaceBoundary routeName={route.name}>{children}</WorkspaceBoundary></GuestTabGate>
);

const TAB_CONFIG: {
  name: keyof TabParamList;
  icon: string;
  iconActive: string;
  label: string;
  iconType: 'ionicons' | 'material-community';
}[] = [
  { name: 'Home', icon: 'home-outline', iconActive: 'home', label: 'Home', iconType: 'ionicons' },
  { name: 'Search', icon: 'car-outline', iconActive: 'car', label: 'Buy Cars', iconType: 'ionicons' },
  { name: 'Live', icon: 'gavel', iconActive: 'gavel', label: 'Auctions', iconType: 'material-community' },
  { name: 'Saved', icon: 'heart-outline', iconActive: 'heart', label: 'Saved', iconType: 'ionicons' },
  { name: 'Profile', icon: 'grid-outline', iconActive: 'grid', label: 'Dashboard', iconType: 'ionicons' },
  { name: 'DealerHome', icon: 'grid-outline', iconActive: 'grid', label: 'Dashboard', iconType: 'ionicons' },
  { name: 'DealerStock', icon: 'car-outline', iconActive: 'car', label: 'Stock', iconType: 'ionicons' },
  { name: 'DealerCustomers', icon: 'people-outline', iconActive: 'people', label: 'Customers', iconType: 'ionicons' },
  { name: 'DealerBuyBid', icon: 'gavel', iconActive: 'gavel', label: 'Auctions', iconType: 'material-community' },
];

// ─── Animated tab icon: spring-scales (1.0 → 1.2 → 1.0) on focus ─────────────
interface AnimatedTabIconProps {
  focused: boolean;
  iconName: string;
  iconType: 'ionicons' | 'material-community';
  color: string;
  size: number;
}

const AnimatedTabIcon: React.FC<AnimatedTabIconProps> = React.memo(function AnimatedTabIcon({
  focused,
  iconName,
  iconType,
  color,
  size,
}) {
  const scale = useSharedValue(1);
  const reduceMotion = useReduceMotionPreference();

  useEffect(() => {
    if (focused && !reduceMotion) {
      scale.value = withSequence(
        withSpring(1.2, { damping: 12, stiffness: 200 }),
        withSpring(1.0, { damping: 12, stiffness: 200 }),
      );
    } else {
      scale.value = 1;
    }
  }, [focused, reduceMotion]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <Animated.View style={animatedStyle}>
      {iconType === 'material-community' ? (
        <MaterialCommunityIcons
          name={iconName as any}
          size={size}
          color={color}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      ) : (
        <Ionicons
          name={iconName as any}
          size={size}
          color={color}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
      )}
    </Animated.View>
  );
});

const CustomTabBar = ({ state, descriptors, navigation }: any) => {
  const insets = useSafeAreaInsets();
  const { fontScale } = useWindowDimensions();
  const accountRole = useAuthStore((s) => s.accountRole);
  const actorId = useAuthStore(s => s.user?.id);
  const dealerMode = useWorkspaceStore(s => s.profileVerified && s.userId === actorId && s.selected?.kind === 'dealer');
  const personalMode = useWorkspaceStore(s => s.profileVerified && s.userId === actorId && s.selected?.kind === 'personal');
  const generation = useWorkspaceStore(s => s.generation);
  const authenticated = useAuthStore(s => s.isAuthenticated);
  const renderedScope = useMemo(() => captureWorkspace(), [generation]);
  const scopeCurrent = () => {
    const auth = useAuthStore.getState();
    return workspaceIsCurrent(renderedScope) && auth.user?.id === actorId && auth.isAuthenticated === authenticated
      && (!authenticated || renderedScope.profileVerified);
  };
  const { loading: dealerAccessLoading, hasPermission } = useDealerAccess(dealerMode);
  const visibleRoutes = state.routes.filter((route: { name: string }) => {
    if (!dealerMode) return !route.name.startsWith('Dealer');
    if (!route.name.startsWith('Dealer')) return false;
    // Website mobile sidebar filters destinations by team permissions.
    // Never put unavailable Stock, CRM or bidding routes in the tab bar.
    if (route.name === 'DealerStock') return !dealerAccessLoading && hasPermission('VIEW_INVENTORY');
    if (route.name === 'DealerCustomers') return !dealerAccessLoading && hasPermission('MANAGE_CRM');
    if (route.name === 'DealerBuyBid') return !dealerAccessLoading && hasPermission('VIEW_TRADE');
    return true; // Dashboard always remains reachable.
  });

  // Stable press handlers keyed by route key — prevents closure recreation on every render
  const pressHandlers = useMemo(() => {
    const handlers: Record<string, () => void> = {};
    state.routes.forEach((route: any, index: number) => {
      if (!visibleRoutes.some((visible: { key: string }) => visible.key === route.key)) return;
      handlers[route.key] = () => {
        if (!scopeCurrent()) return;
        const isFocused = state.index === index;
        const event = navigation.emit({
          type: 'tabPress',
          target: route.key,
          canPreventDefault: true,
        });
        if (scopeCurrent() && !isFocused && !event.defaultPrevented) {
          navigation.navigate(route.name);
        }
      };
    });
    return handlers;
  }, [state.routes, state.index, navigation, visibleRoutes, renderedScope, actorId, authenticated]);

  // On the signed-in personal dashboard the website has four role-specific
  // shortcuts, not the five public marketplace tabs. Do not change public
  // Home/Search/Live/Saved navigation; this only applies on Profile.
  if (personalMode && !['admin', 'finance_partner', 'insurance_partner'].includes(accountRole) && state.routes[state.index]?.name === 'Profile') {
    return <PersonalDashboardBottomNav role={accountRole === 'seller' ? 'seller' : 'buyer'} activeRoute="Profile" />;
  }

  return (
    // Match website DashboardSidebar's edge-to-edge five-item bar, including
    // its safe-area clearance. The earlier floating capsule read like a
    // different product, and covered the lowest rows on compact devices.
    <View
      style={[
        styles.tabBarOuter,
        { paddingBottom: insets.bottom },
      ]}
    >
      <View style={[StyleSheet.absoluteFillObject, styles.tabBarGlass]} />
      <View style={styles.tabBarInner}>
        {visibleRoutes.map((route: any) => {
          const config = { ...TAB_CONFIG.find((c) => c.name === route.name)! };
          if (route.name === 'Profile' && accountRole === 'contractor' && !personalMode && renderedScope.profileVerified) config.label = 'Provider Dashboard';
          const isFocused = state.routes[state.index]?.name === route.name;
          const onPress = pressHandlers[route.key];

          return (
            <TouchableOpacity
              key={route.key}
              style={[styles.tabItem, { minHeight: getBottomTabItemHeight(fontScale) }]}
              onPress={onPress}
              activeOpacity={0.75}
              accessibilityRole="tab"
              accessibilityLabel={config.label === 'DASHBOARD' ? 'Dashboard' : config.label}
              accessibilityState={{ selected: isFocused }}
              accessibilityHint={isFocused ? undefined : `Switches to the ${config.label.toLowerCase()} tab`}
            >
              {/* Active dot above focused tabs */}
              {isFocused && (
                <View style={styles.activeDot} />
              )}
              <View style={[styles.iconWrapper, isFocused && styles.iconWrapperActive]}>
                <AnimatedTabIcon
                  focused={isFocused}
                  iconName={isFocused ? config.iconActive : config.icon}
                  iconType={config.iconType}
                  color={isFocused ? Colors.accentText : Colors.tabInactive}
                  size={config.iconType === 'material-community' ? 22 : 20}
                />
              </View>
              <Text
                style={[
                  styles.tabLabel,
                  isFocused ? styles.tabLabelActive : styles.tabLabelInactive,
                ]}
                numberOfLines={2}
                maxFontSizeMultiplier={2}
                ellipsizeMode="tail"
              >
                {config.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

export const TabNavigator: React.FC = () => {
  const isAuthenticated = useAuthStore(s => s.isAuthenticated);
  const actorId = useAuthStore(s => s.user?.id);
  const dealerMode = useWorkspaceStore(s => s.profileVerified && s.userId === actorId && s.selected?.kind === 'dealer');
  return (
    <Tab.Navigator
      key={dealerMode ? 'dealer-workspace' : 'marketplace-workspace'}
      initialRouteName={dealerMode ? 'DealerHome' : isAuthenticated ? 'Profile' : 'Home'}
      tabBar={(props) => <CustomTabBar {...props} />}
      screenOptions={{
        headerShown: false,
        lazy: true,
      }}
      screenLayout={GuestAwareTabLayout}
    >
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Search" component={SearchScreen} />
      <Tab.Screen name="Live" component={LiveScreen} />
      <Tab.Screen name="Saved" component={SavedScreen} />
      <Tab.Screen name="Profile" component={ProfileTabScreen} />
      <Tab.Screen name="DealerHome" component={DealerProfileScreen} />
      <Tab.Screen name="DealerStock" component={GatedDealerStockTab} />
      <Tab.Screen name="DealerCustomers" component={GatedDealerCustomersTab} />
      <Tab.Screen name="DealerBuyBid" component={GatedDealerBuyBidTab} />
    </Tab.Navigator>
  );
};

const styles = StyleSheet.create({
  tabBarOuter: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    // Lifted off the page with a soft shadow (website bar stays full width;
    // the heavier Elevation.float is intentionally not used here).
    ...Elevation.card,
    borderTopWidth: 1,
    borderTopColor: Colors.tabBarBorder,
    backgroundColor: Colors.bgDropdown,
  },
  tabBarGlass: {
    backgroundColor: Colors.bgDropdown,
  },
  tabBarInner: {
    flexDirection: 'row',
    paddingTop: 9,
    paddingBottom: 7,
    paddingHorizontal: 4,
  },
  tabItem: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  iconWrapper: {
    width: 38,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Raised pill behind the active tab icon.
  iconWrapperActive: {
    width: 52,
    borderRadius: Radius.pill,
    backgroundColor: Colors.accentAlpha14,
    borderWidth: 1,
    borderColor: Colors.borderAccent,
  },
  activeDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: Colors.tabActive,
    position: 'absolute',
    top: -4,
    alignSelf: 'center',
  },
  tabLabel: {
    ...TextPresets.tabLabel,
    // Android can retain the old measured text width when system text grows.
    // Give the label the whole tab even while the new metrics propagate.
    width: '100%',
    // Title Case like the website's mobile bottom bar, not all caps.
    textTransform: 'none',
    letterSpacing: 0.2,
    textAlign: 'center',
    flexShrink: 1,
  },
  tabLabelActive: {
    color: Colors.accentText,
  },
  tabLabelInactive: {
    color: Colors.tabInactive,
  },
});
