import { GuestEnquiriesScreen } from '../screens/main/GuestEnquiriesScreen';
import { WarrantyScreen, WarrantyOrderScreen, WarrantyOrdersScreen } from '../screens/main/WarrantyScreens';
import { BlogScreen, BlogArticleScreen, BusinessSpotlightScreen, CarBodyGuideScreen, PartnerGuideScreen, WarrantyTermsScreen, CookiePolicyScreen } from '../screens/main/NativeInformationScreens';
import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { NavigatorScreenParams } from '@react-navigation/native';
import { TabNavigator, TabParamList } from './TabNavigator';
import { VehicleDetailScreen } from '../screens/vehicle/VehicleDetailScreen';
import { AuctionDetailScreen } from '../screens/vehicle/AuctionDetailScreen';
import { VehicleDeepLinkScreen } from '../screens/vehicle/VehicleDeepLinkScreen';
import { AuctionDeepLinkScreen } from '../screens/vehicle/AuctionDeepLinkScreen';
import { MessagesScreen } from '../screens/main/MessagesScreen';
import { ChatScreen } from '../screens/main/ChatScreen';
import { CompareScreen } from '../screens/main/CompareScreen';
import { SettingsScreen } from '../screens/main/SettingsScreen';
import { DealerAnalyticsScreen } from '../screens/main/DealerAnalyticsScreen';
import { DealerInventoryScreen } from '../screens/main/DealerInventoryScreen';
import { DealerLeadsScreen } from '../screens/main/DealerLeadsScreen';
import { DealerKYCScreen } from '../screens/main/DealerKYCScreen';
// Gates the dealer feature screens behind KYC. Applied here rather than inside
// each screen so every entry path is covered — drawer, deep link and
// notification tap alike, not just the ones that go through a menu.
import { withDealerGate } from '../components/DealerGate';
import { WorkspaceBoundary } from '../components/WorkspaceBoundary';
import { DealerTeamScreen } from '../screens/main/DealerTeamScreen';
import { DealerOnboardingScreen } from '../screens/main/DealerOnboardingScreen';
import { DealerOffersScreen } from '../screens/main/DealerOffersScreen';
import { DealerSavedScreen } from '../screens/main/DealerSavedScreen';
import { DealerMyOffersScreen } from '../screens/main/DealerMyOffersScreen';
import { DealerPurchasesScreen } from '../screens/main/DealerPurchasesScreen';
import { DealerPurchaseDetailScreen } from '../screens/main/DealerPurchaseDetailScreen';
import { DealerEarningsScreen } from '../screens/main/DealerEarningsScreen';
import { DealerFinanceScreen } from '../screens/main/DealerFinanceScreen';
import { ServicesScreen } from '../screens/main/ServicesScreen';
import { CreateServiceJobScreen } from '../screens/main/CreateServiceJobScreen';
import { CustomerServiceJobsScreen } from '../screens/main/CustomerServiceJobsScreen';
import { CustomerServiceJobDetailScreen } from '../screens/main/CustomerServiceJobDetailScreen';
import { PartnerDashboardScreen } from '../screens/main/PartnerDashboardScreen';
import { LegacyProviderRouteRedirectScreen } from '../screens/main/LegacyProviderRouteRedirectScreen';
import { PartnerAgreementScreen } from '../screens/main/PartnerAgreementScreen';
import { ProviderOverviewScreen } from '../screens/main/ProviderOverviewScreen';
import { ProviderPricingScreen } from '../screens/main/ProviderPricingScreen';
import { ProviderJobsScreen } from '../screens/main/ProviderJobsScreen';
import { ProviderJobDetailScreen } from '../screens/main/ProviderJobDetailScreen';
import { ProviderLeadsScreen } from '../screens/main/ProviderLeadsScreen';
import { ProviderLeadDetailScreen } from '../screens/main/ProviderLeadDetailScreen';
import { ProviderMessagesScreen } from '../screens/main/ProviderMessagesScreen';
import { TermsScreen } from '../screens/main/TermsScreen';
import { PrivacyPolicyScreen } from '../screens/main/PrivacyPolicyScreen';
import { HowItWorksScreen, AuctionGuideScreen } from '../screens/main/HowItWorksScreen';
import { AboutScreen } from '../screens/main/AboutScreen';
import { ContactScreen } from '../screens/main/ContactScreen';
import { PricingScreen, TraderPricingScreen } from '../screens/main/PricingScreen';
import { ReviewsScreen } from '../screens/main/ReviewsScreen';
import { FinanceScreen } from '../screens/main/FinanceScreen';
import { AuctionCompleteScreen } from '../screens/main/AuctionCompleteScreen';
import { NotificationSettingsScreen } from '../screens/main/NotificationSettingsScreen';
import { NotificationsScreen } from '../screens/main/NotificationsScreen';
import { MyListingDashboardScreen } from '../screens/sell/MyListingDashboardScreen';
import { PurchaseFlowScreen } from '../screens/main/PurchaseFlowScreen';
import { SellCarFlowScreen } from '../screens/sell/SellCarFlowScreen';
import { SellLandingScreen } from '../screens/sell/SellLandingScreen';
import { DealerListingMethodScreen } from '../screens/sell/DealerListingMethodScreen';
import { BuyerDashboardScreen } from '../screens/buyer/BuyerDashboardScreen';
import { SellerDashboardScreen } from '../screens/seller/SellerDashboardScreen';
import { UnifiedDashboardScreen } from '../screens/account/UnifiedDashboardScreen';
import { MyCarsScreen } from '../screens/account/MyCarsScreen';
import { SellerOffersScreen } from '../screens/seller/SellerOffersScreen';
import { BuyerOffersScreen } from '../screens/buyer/BuyerOffersScreen';
import { BuyerBidsScreen } from '../screens/buyer/BuyerBidsScreen';
import { BuyerPurchaseHistoryScreen } from '../screens/buyer/BuyerPurchaseHistoryScreen';
import { BuyerDeliveryRequestsScreen } from '../screens/buyer/BuyerDeliveryRequestsScreen';
import { EarningsScreen } from '../screens/seller/EarningsScreen';
import { SellerProfileScreen } from '../screens/seller/SellerProfileScreen';
import { SellerAllListingsScreen } from '../screens/seller/SellerAllListingsScreen';
import { SellerPerformanceScreen } from '../screens/seller/SellerPerformanceScreen';
import { PaymentHistoryScreen } from '../screens/account/PaymentHistoryScreen';
import { SaleCancellationsScreen } from '../screens/account/SaleCancellationsScreen';
import { SellerListingsScreen } from '../screens/seller/SellerListingsScreen';
import { SellerAuctionsScreen } from '../screens/seller/SellerAuctionsScreen';
import { AcceptInviteScreen } from '../screens/main/AcceptInviteScreen';
import { AdminDashboardScreen } from '../screens/admin/AdminDashboardScreen';
import { AdminCommercialScreen } from '../screens/admin/AdminCommercialScreen';
import { AdminAuctionsScreen } from '../screens/admin/AdminAuctionsScreen';
import { AdminTransactionsScreen } from '../screens/admin/AdminTransactionsScreen';
import { AdminListingsReviewScreen } from '../screens/admin/AdminListingsReviewScreen';
import { AdminDealerKycScreen } from '../screens/admin/AdminDealerKycScreen';
import { AdminHandoversScreen } from '../screens/admin/AdminHandoversScreen';
import { AdminAppInsightsScreen } from '../screens/admin/AdminAppInsightsScreen';
import { ReportProblemScreen } from '../screens/main/ReportProblemScreen';
import { AdminAccountsScreen } from '../screens/admin/AdminAccountsScreen';
import { AdminAccountDetailScreen } from '../screens/admin/AdminAccountDetailScreen';
import { withAdminGate } from '../screens/admin/adminShared';
import { CarListing } from '../data/listings';
import type { VehicleValuation } from '../lib/valuationApi';
import { Colors } from '../constants/colors';
import { useAuthStore } from '../store/authStore';
import { GUEST_ROUTES, SignInRequired } from '../components/SignInRequired';


// Hoisted to module scope on purpose. Calling withDealerGate(...) inline in the
// JSX below would produce a NEW component type on every render of this
// navigator, and React Navigation treats a changed `component` identity as a
// different screen — remounting it and discarding its state on every parent
// render.

const GatedDealerAnalyticsScreen = withDealerGate(DealerAnalyticsScreen, 'VIEW_ANALYTICS');
const GatedDealerInventoryScreen = withDealerGate(DealerInventoryScreen, 'VIEW_INVENTORY');
const GatedDealerListingMethodScreen = withDealerGate(DealerListingMethodScreen, 'MANAGE_INVENTORY');
const GatedDealerLeadsScreen = withDealerGate(DealerLeadsScreen, 'MANAGE_CRM');
const GatedDealerKYCScreen = withDealerGate(DealerKYCScreen, 'MANAGE_KYC', true);
const GatedDealerTeamScreen = withDealerGate(DealerTeamScreen, 'MANAGE_TEAM');
const GatedDealerOffersScreen = withDealerGate(DealerOffersScreen, 'MANAGE_OFFERS');
const GatedDealerMyOffersScreen = withDealerGate(DealerMyOffersScreen, 'MANAGE_OFFERS');
const GatedDealerPurchasesScreen = withDealerGate(DealerPurchasesScreen, 'VIEW_PURCHASES');
const GatedDealerPurchaseDetailScreen = withDealerGate(DealerPurchaseDetailScreen, 'VIEW_PURCHASES');
const GatedDealerEarningsScreen = withDealerGate(DealerEarningsScreen, 'VIEW_ANALYTICS');
const GatedDealerFinanceScreen = withDealerGate(DealerFinanceScreen);

// Native admin phase 1. Gated on accountRole === 'admin' (the backend enforces
// ADMIN on every /admin route too). Not in GUEST_ROUTES, so signed-out
// visitors get the sign-in prompt first.
const GatedAdminDashboardScreen = withAdminGate(AdminDashboardScreen);
const GatedAdminCommercialScreen = withAdminGate(AdminCommercialScreen);
const GatedAdminAuctionsScreen = withAdminGate(AdminAuctionsScreen);
const GatedAdminTransactionsScreen = withAdminGate(AdminTransactionsScreen);
const GatedAdminListingsReviewScreen = withAdminGate(AdminListingsReviewScreen);
const GatedAdminDealerKycScreen = withAdminGate(AdminDealerKycScreen);
const GatedAdminHandoversScreen = withAdminGate(AdminHandoversScreen);
const GatedAdminAppInsightsScreen = withAdminGate(AdminAppInsightsScreen);
const GatedAdminAccountsScreen = withAdminGate(AdminAccountsScreen);
const GatedAdminAccountDetailScreen = withAdminGate(AdminAccountDetailScreen);

export type MainStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList> | undefined;
  VehicleDetail: { listing: CarListing; makeOffer?: boolean };
  VehicleDeepLink: { slug: string };
  AuctionDeepLink: { auctionId: string };
  // `auctionId` is what `AuctionDetailScreen` actually reads to find its auction
  // (`AuctionDetailScreen.tsx:261`), but the param was typed as a bare
  // CarListing, so every caller reached it through an `as any` cast
  // (`auctionToListingParam` returns `CarListing & { auctionId }` and casts).
  // Typed honestly now that search also routes here (BUY-017).
  LiveAuctionDetailed: { listing: CarListing & { auctionId?: string } };
  Search: undefined;
  Messages: undefined;
  ChatScreen: { threadId: string };
  Compare: { initialListing?: CarListing } | undefined;
  Settings: { section?: 'personal' | 'business' | 'verification' | 'notifications' | 'payouts' | 'appearance' | 'security' | 'reviews' | 'account' } | undefined;
  DealerAnalytics: undefined;
  DealerInventory: { status?: import('../screens/main/DealerInventoryScreen').FilterTab } | undefined;
  DealerLeads: undefined;
  DealerKYC: {
    businessType?: 'PRIVATE_LIMITED' | 'SOLE_PROPRIETORSHIP';
    reverify?: boolean;
  } | undefined;
  DealerTeam: undefined;
  DealerOnboarding: undefined;
  DealerOffers: undefined;
  // An explicit first-party route avoids navigating a hidden marketplace tab
  // from the dealer's four-tab workspace (and never opens Chrome).
  DealerSaved: undefined;
  /** fromBidsOffers: opened from the Buy & Bid hub's "Bids & offers" switch. */
  DealerMyOffers: { fromBidsOffers?: boolean } | undefined;
  /** view: All Purchases (default), Retail Purchases or Purchase History. */
  DealerPurchases: { view?: 'all' | 'retail' | 'history'; stage?: 'progress' | 'completed' | 'cancelled'; channel?: 'all' | 'auction' | 'retail' } | undefined;
  DealerPurchaseDetail: { saleId: string; reconciled?: boolean };
  DealerEarnings: undefined;
  DealerFinance: undefined;
  FinancePreferences: undefined;
  Services: { marketplace?: import('../components/marketplace/NativeMarketplace').NativeMarketplaceEntry } | undefined;
  CreateServiceJob: { serviceType: 'DELIVERY' | 'INSPECTION'; kind?: 'delivery' | 'collection' | 'recovery' | 'prepurchase' | 'mechanical' | 'cosmetic' | 'stock'; purchase?: {
    sourceAuctionId?: string; sourceOfferId?: string;
    listingId: string; title: string; registration?: string | null;
    make?: string | null; model?: string | null; year?: number | null;
  } };
  CustomerServiceJobs: undefined;
  CustomerServiceJobDetail: { jobId: string };
  PartnerDashboard: { openSection?: 'services' | 'business' | 'preferences'; capabilityId?: string } | undefined;
  PartnerAgreementInfo: undefined;
  ProviderCapabilities: undefined;
  ProviderVerification: { capabilityId: string };
  ProviderMatching: { capabilityId: string };
  ProviderOverview: undefined;
  ProviderPricing: undefined;
  ProviderJobs: { initialTab?: 'open' | 'assigned' } | undefined;
  ProviderJobDetail: { jobId: string };
  ProviderLeads: undefined;
  ProviderLeadDetail: { leadId: string };
  ProviderMessages: undefined;
  Terms: undefined;
  PrivacyPolicy: undefined;
  HowItWorks: undefined;
  AuctionGuide: undefined;
  About: undefined;
  Contact: { topic?: "finance-partnership" | "warranty-partnership" | "insurance-partnership" } | undefined;
  Pricing: undefined;
  TraderPricing: undefined;
  Reviews: undefined;
  Warranty: { listingId?: string } | undefined;
  WarrantyOrder: { id: string };
  GuestEnquiries: undefined;
  WarrantyOrders: undefined;
  Blog: undefined;
  BlogArticle: { slug: string };
  BusinessSpotlight: { slug?: string } | undefined;
  CarBodyGuide: undefined;
  PartnerGuide: undefined;
  WarrantyTerms: undefined;
  CookiePolicy: undefined;
  Finance: { listingId?: string } | undefined;
  AuctionComplete: {
    listingId: string;
    auctionId: string;
    hammerPrice: number;
    buyerFee?: number;
    bidCount?: number;
    lotNumber?: string;
    listingTitle: string;
    listingImage?: string;
    paymentDeadline?: string;
  } | undefined;
  Notifications: undefined;
  NotificationSettings: undefined;
  MyListingDashboard: undefined;
  PurchaseFlow: {
    listingId: string;
    salePrice: number;
    buyerFee?: number;
    listingTitle: string;
    listingImage?: string;
    sellerName?: string;
    paymentType?: 'COMMISSION';
    auctionId?: string;
  } | undefined;
  SellLanding: { listingType?: 'AUCTION' | 'CLASSIFIED'; badgeTier?: 'BASIC' | 'STANDARD' | 'PREMIUM' } | undefined;
  DealerListingMethod: undefined;
  SellCarFlow: { badgeTier?: 'BASIC' | 'STANDARD' | 'PREMIUM'; listingId?: string; listingType?: 'AUCTION' | 'CLASSIFIED'; prefill?: {
    valuation?: VehicleValuation;
    vrm?: string; make?: string; model?: string; year?: number; mileage?: number;
    transmission?: string; fuelType?: string; variant?: string; bodyType?: string; driveType?: string;
    doors?: number; seats?: number; bhp?: number; color?: string; engineSize?: number;
    euroStandard?: string; co2Emissions?: number; motStatus?: string; motExpiryDate?: string;
    taxStatus?: string; taxDueDate?: string; markedForExport?: boolean;
    monthOfFirstRegistration?: string; firstUsedDate?: string; dateOfLastV5CIssued?: string;
    wheelplan?: string; typeApproval?: string; motHistory?: import('../data/listings').NativeMotTest[];
    officialVehicleData?: import('../data/listings').OfficialVehicleData;
  } } | undefined;
  /** focusListingId: open that car's action menu once loaded (from My cars). */
  SellerListings: { focusListingId?: string; focusAction?: 'mark_sold' } | undefined;
  MyCars: undefined;
  SellerAuctions: { focusListingId?: string; preselectListingId?: string; initialTab?: 'WON'; openCreate?: boolean; alsoRetailListingId?: string; alsoRetailPrice?: string; alsoRetailTier?: 'BASIC' | 'STANDARD' | 'PREMIUM' } | undefined;
  BuyerDashboard: undefined;
  SellerDashboard: undefined;
  UnifiedDashboard: undefined;
  SellerOffers: undefined;
  BuyerOffers: undefined;
  BuyerBids: undefined;
  BuyerPurchaseHistory: undefined;
  BuyerDeliveryRequests: undefined;
  Earnings: undefined;
  SellerProfile: { sellerId: string };
  SellerAllListings: { sellerId: string; sellerName?: string };
  SellerPerformance: undefined;
  PaymentHistory: undefined;
  SaleCancellations: undefined;
  // Was `undefined`, which is why the invite link could not be routed and the
  // screen asked the user to paste it instead (AUTH-030).
  AcceptInvite: { token?: string } | undefined;
  // Native admin phase 1 (ADMIN accounts only; other admin sections open the website).
  AdminDashboard: undefined;
  AdminCommercial: undefined;
  AdminAuctions: undefined;
  AdminTransactions: undefined;
  AdminListingsReview: undefined;
  AdminDealerKyc: undefined;
  AdminHandovers: undefined;
  AdminAppInsights: undefined;
  ReportProblem: { fromScreen?: string } | undefined;
  AdminAccounts: undefined;
  AdminAccountDetail: { userId: string };
};

const Stack = createNativeStackNavigator<MainStackParamList>();

/**
 * Signed-out visitors browse like on carmazium.com: public routes render
 * normally, account-only routes render a sign-in prompt instead of a screen
 * whose API calls could only fail. Module scope (not inline) so React
 * Navigation never remounts screens because the layout identity changed.
 */
// Keep the native stack screen layout stable across pushes and transitions.
// The original guest gate remains on every stack route; signed-out users must
// still sign in for account-only destinations. Avoid embedding role-dependent
// bottom navigation in the screenLayout: production build 122 crashes when a
// guest pushes VehicleDetail or Pricing. Dashboard tabs retain their own
// role-specific navigation; additional stack-page shortcuts need separate QA.
const GuestAwareLayout = ({ children, route }: { children: React.ReactNode; route: { name: string; params?: object } }) => (
  <GuestGate routeName={route.name} routeParams={route.params}><WorkspaceBoundary routeName={route.name}>{children}</WorkspaceBoundary></GuestGate>
);

const GuestGate: React.FC<{ routeName: string; routeParams?: object; children: React.ReactNode }> = ({ routeName, routeParams, children }) => {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  if (isAuthenticated || GUEST_ROUTES.has(routeName)) return <>{children}</>;
  return <SignInRequired routeName={routeName} routeParams={routeParams} />;
};

export const MainStackNavigator: React.FC = () => {
  return (
    <Stack.Navigator
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
        contentStyle: { backgroundColor: Colors.bgPrimary },
      }}
      screenLayout={GuestAwareLayout}
    >
      <Stack.Screen name="Tabs" component={TabNavigator} />
      <Stack.Screen
        name="VehicleDeepLink"
        component={VehicleDeepLinkScreen}
        options={{ animation: 'fade' }}
      />
      <Stack.Screen
        name="AuctionDeepLink"
        component={AuctionDeepLinkScreen}
        options={{ animation: 'fade' }}
      />
      <Stack.Screen
        name="VehicleDetail"
        component={VehicleDetailScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="LiveAuctionDetailed"
        component={AuctionDetailScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="Messages"
        component={MessagesScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="ChatScreen"
        component={ChatScreen}
        options={{ animation: 'slide_from_right' }}
      />
      <Stack.Screen
        name="Compare"
        component={CompareScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="Settings"
        component={SettingsScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="DealerAnalytics"
        component={GatedDealerAnalyticsScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="DealerInventory"
        component={GatedDealerInventoryScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="DealerLeads"
        component={GatedDealerLeadsScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="DealerKYC"
        component={GatedDealerKYCScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="DealerTeam"
        component={GatedDealerTeamScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="DealerOnboarding"
        component={DealerOnboardingScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="DealerOffers"
        component={GatedDealerOffersScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="DealerSaved"
        component={DealerSavedScreen}
        options={{ animation: 'slide_from_right' }}
      />
      <Stack.Screen
        name="DealerMyOffers"
        component={GatedDealerMyOffersScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="DealerPurchases"
        component={GatedDealerPurchasesScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="DealerPurchaseDetail"
        component={GatedDealerPurchaseDetailScreen}
        options={{ animation: 'slide_from_right' }}
      />
      <Stack.Screen
        name="DealerEarnings"
        component={GatedDealerEarningsScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="FinancePreferences"
        component={DealerFinanceScreen}
      />
      <Stack.Screen
        name="DealerFinance"
        component={GatedDealerFinanceScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen name="Services" component={ServicesScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="CreateServiceJob" component={CreateServiceJobScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="CustomerServiceJobs" component={CustomerServiceJobsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="CustomerServiceJobDetail" component={CustomerServiceJobDetailScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="PartnerDashboard" component={PartnerDashboardScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="PartnerAgreementInfo" component={PartnerAgreementScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="ProviderCapabilities" component={LegacyProviderRouteRedirectScreen} options={{ animation: 'none' }} />
      <Stack.Screen name="ProviderVerification" component={LegacyProviderRouteRedirectScreen} options={{ animation: 'none' }} />
      <Stack.Screen name="ProviderMatching" component={LegacyProviderRouteRedirectScreen} options={{ animation: 'none' }} />
      <Stack.Screen name="ProviderOverview" component={ProviderOverviewScreen} />
      <Stack.Screen name="ProviderPricing" component={ProviderPricingScreen} />
      <Stack.Screen name="ProviderJobs" component={ProviderJobsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="ProviderJobDetail" component={ProviderJobDetailScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="ProviderLeads" component={ProviderLeadsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="ProviderLeadDetail" component={ProviderLeadDetailScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="ProviderMessages" component={ProviderMessagesScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="Terms" component={TermsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="PrivacyPolicy" component={PrivacyPolicyScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AuctionGuide" component={AuctionGuideScreen} />
      <Stack.Screen name="HowItWorks" component={HowItWorksScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="About" component={AboutScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="Contact" component={ContactScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="TraderPricing" component={TraderPricingScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="Pricing" component={PricingScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="Reviews" component={ReviewsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="Blog" component={BlogScreen} />
      <Stack.Screen name="BlogArticle" component={BlogArticleScreen} />
      <Stack.Screen name="BusinessSpotlight" component={BusinessSpotlightScreen} />
      <Stack.Screen name="CarBodyGuide" component={CarBodyGuideScreen} />
      <Stack.Screen name="PartnerGuide" component={PartnerGuideScreen} />
      <Stack.Screen name="WarrantyTerms" component={WarrantyTermsScreen} />
      <Stack.Screen name="CookiePolicy" component={CookiePolicyScreen} />
      <Stack.Screen name="Warranty" component={WarrantyScreen} />
      <Stack.Screen name="WarrantyOrder" component={WarrantyOrderScreen} />
      <Stack.Screen name="GuestEnquiries" component={GuestEnquiriesScreen} />
      <Stack.Screen name="WarrantyOrders" component={WarrantyOrdersScreen} />
      <Stack.Screen name="Finance" component={FinanceScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen
        name="AuctionComplete"
        component={AuctionCompleteScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="Notifications"
        component={NotificationsScreen}
        options={{ animation: 'slide_from_right' }}
      />
      <Stack.Screen
        name="NotificationSettings"
        component={NotificationSettingsScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="MyListingDashboard"
        component={MyListingDashboardScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="PurchaseFlow"
        component={PurchaseFlowScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen name="DealerListingMethod" component={GatedDealerListingMethodScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="SellLanding" component={SellLandingScreen}
        options={{ animation: 'slide_from_bottom' }} />
      <Stack.Screen
        name="SellCarFlow"
        component={SellCarFlowScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen name="SellerListings" component={SellerListingsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="MyCars" component={MyCarsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="SellerAuctions" component={SellerAuctionsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen
        name="BuyerDashboard"
        component={BuyerDashboardScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="SellerDashboard"
        component={SellerDashboardScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="UnifiedDashboard"
        component={UnifiedDashboardScreen}
        options={{ animation: 'slide_from_bottom' }}
      />
      <Stack.Screen
        name="SellerOffers"
        component={SellerOffersScreen}
        options={{ animation: 'slide_from_right' }}
      />
      <Stack.Screen
        name="BuyerOffers"
        component={BuyerOffersScreen}
        options={{ animation: 'slide_from_right' }}
      />
      <Stack.Screen
        name="Earnings"
        component={EarningsScreen}
        options={{ animation: 'slide_from_right' }}
      />
      <Stack.Screen name="BuyerBids" component={BuyerBidsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="BuyerPurchaseHistory" component={BuyerPurchaseHistoryScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="BuyerDeliveryRequests" component={BuyerDeliveryRequestsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="SellerProfile" component={SellerProfileScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="SellerAllListings" component={SellerAllListingsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="SellerPerformance" component={SellerPerformanceScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="PaymentHistory" component={PaymentHistoryScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="SaleCancellations" component={SaleCancellationsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AcceptInvite" component={AcceptInviteScreen} options={{ animation: 'slide_from_bottom' }} />
      <Stack.Screen name="AdminDashboard" component={GatedAdminDashboardScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AdminCommercial" component={GatedAdminCommercialScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AdminAuctions" component={GatedAdminAuctionsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AdminTransactions" component={GatedAdminTransactionsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AdminListingsReview" component={GatedAdminListingsReviewScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AdminDealerKyc" component={GatedAdminDealerKycScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AdminHandovers" component={GatedAdminHandoversScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AdminAppInsights" component={GatedAdminAppInsightsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="ReportProblem" component={ReportProblemScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AdminAccounts" component={GatedAdminAccountsScreen} options={{ animation: 'slide_from_right' }} />
      <Stack.Screen name="AdminAccountDetail" component={GatedAdminAccountDetailScreen} options={{ animation: 'slide_from_right' }} />
    </Stack.Navigator>
  );
};

