/**
 * Canonical MaziuM public-platform knowledge, reviewed against current web/backend code.
 * This is a maintained retrieval catalogue, NOT model fine-tuning and NOT access to
 * live customer account, inventory or payment information.
 *
 * Every entry names the owning source(s). When an underlying flow changes,
 * update its knowledge entry and regression tests in the same PR.
 * Avoid speculative product claims, unsupported direct URLs and guarantees.
 */

export type PlatformKnowledgeTopic = {
    id: string;
    /** Phrases used to retrieve relevant guidance for a free-text question. */
    triggers: RegExp;
    facts: string;
    sources: readonly string[];
};

export const PLATFORM_KNOWLEDGE: readonly PlatformKnowledgeTopic[] = [
    {
        id: 'dashboard-customisation',
        triggers: /\b(?:dashboard|workspaces?|personal\s*(?:\/|and)\s*work|customis[ez]|customiz[ez]|hide card|show card|reorder|more tools|more button|dashboard blocks)\b/i,
        facts: [
            'Dealer and buyer/seller dashboards expose their permitted tools as colourful cards. The updated website also has an All tools button in the mobile bottom bar, so hiding a card does not hide its navigation. All tools remains permission-filtered. Older installed apps may still rely on their dashboard cards.',
            'The updated website has one Dashboard menu entry and a Personal/Work selector for accounts with business or employee access. Personal buying and selling does not require becoming a dealer. Work selects an existing owned business or active employer without changing the registered account role; employee permissions and business verification still apply. A selected employer takes precedence over an unrelated incomplete owned dealer profile. Personal deep links remain personal.',
            'In supported updated Android and iPhone builds, the Workspace chooser is available on the dashboard, in its drawer and in Account Settings. For accounts with more than one workspace, the account menu shortcut Personal and Work workspaces opens the current dashboard. Choose Personal or an offered Work business/provider context; choices come from the signed-in account and its active employer memberships. Choosing Work does not change the registered account role or grant verification, bidding rights or other permissions. Older installed apps may not show this chooser until an updated build is distributed.',
            'Save unfinished changes before switching workspace: the current screens close and the app opens the selected context. Employee Work does not permit changing the employer business setup, verification or payout details; those controls belong to the owner. Choose an owned business workspace for its owner controls. Personal remains available for their own account and, where offered, explicit setup of their own Partner Account. An employment membership does not make the person the business owner.',
            'Personal uses one buying and selling dashboard. My Offers retains links to legacy auction bids and seller-arranged delivery requests; these are no longer duplicate home cards. My Service Requests opens customer service jobs. Purchases contains retail/auction and stage filters, so older Retail Purchases and Purchase History URLs redirect to those filters. Cancellation requests remains separate for requests awaiting action.',
            'Dealer and personal dashboard home pages show the navigation cards without the old Overview, period filters, statistic tiles or repeated shortcut panels below them. Open the relevant card for stock, purchases, earnings, saved cars or performance details.',
            'In the updated Android personal dashboard, sellers see Home, My cars, Offers Received and Messages shortcuts; buyer mode shows Home, My Offers, Purchases and Messages. The wider marketplace tabs remain available outside the account dashboard.',
            'On the updated website, Personal has compact colourful cards and Customise dashboard with colour, size, Earlier/Later, hide/remove, a card library, Reset to default, Save layout and Cancel. Personal saves are local to that browser and account; Cancel discards the draft. Older native builds can still use Customise and Done. Hiding a card never deletes a feature or account data. The grouped All tools menu remains available. Dealer finance display preferences are in Account Settings; the legacy finance URL remains valid and is not a loan calculator.',
            'The existing layout editor remembers preferences for each signed-in account and dashboard type in that browser or app device. The new business dashboard is behind a disabled-by-default rollout flag. Only where that new editor is enabled, Customise dashboard offers card colours, sizes, metric choices, add/remove, show/hide, Earlier/Later, Reset to default, and explicit Save layout or Cancel. Saved layouts are scoped to the signed-in user and shared business and synchronise through the account across supported updated clients. A conflicting save requires cancel and refresh; do not claim a save succeeded without its confirmation. Important verification, payment and dispute alerts stay outside customizable cards. Released service transfers are not confirmed bank payouts. Never promise this gated editor is available on a particular installed app or live account without checking.',
            'Joining or leaving an employer does not change the person\'s account type or remove their independent business. After registering, accept a valid staff invitation through its email link or the app invite-code screen, then open Dashboard and choose the employer under Work. Registration alone does not consume the invitation. Personal buying and selling remains available. Expired invitations require a new invitation.',
            'Dealer staff see only tools their permissions allow. Restoring a hidden card cannot grant missing access. An older installed app may still show its previous navigation until the new app build is installed.',
            'MaziuM can explain these controls but cannot change a customer layout or confirm it was saved. If a save error is shown, use Retry save.'
        ].join(' '),
        sources: ['src/lib/auctionWorkspacePermissions.ts','src/app/auctions/live/[id]/page.tsx','src/lib/dashboardWorkspace.ts','src/lib/workspaceCompatibility.ts','src/components/dashboard/WorkspaceBoundary.tsx','src/components/auctions/AuctionManagementActions.tsx','backend/src/auctions/auction-management-policy.ts','backend/src/dealers/dealer-workspace-context.ts','src/components/dashboard/BusinessDashboardCards.tsx','backend/src/dashboard/business-dashboard.service.ts','carmazium app/carmazium app/src/components/BusinessDashboardCards.tsx','src/components/dashboard/DashboardCards.tsx','src/components/dashboard/DashboardSidebar.tsx','src/data/dashboardCards.json','src/app/dashboard/user/page.tsx','src/app/dashboard/dealer/page.tsx','carmazium app/carmazium app/src/screens/main/DealerProfileScreen.tsx','carmazium app/carmazium app/src/screens/main/DealerWebParityOverview.tsx','carmazium app/carmazium app/src/screens/account/UnifiedDashboardScreen.tsx','carmazium app/carmazium app/src/components/DashboardCards.tsx','carmazium app/carmazium app/src/navigation/TabNavigator.tsx','carmazium app/carmazium app/src/screens/buyer/BuyerDashboardScreen.tsx',
            'carmazium app/carmazium app/App.tsx','carmazium app/carmazium app/src/components/WorkspaceSelector.tsx','carmazium app/carmazium app/src/components/WebsiteTopBar.tsx','carmazium app/carmazium app/src/components/GlobalDrawer.tsx','carmazium app/carmazium app/src/components/DealerGate.tsx','carmazium app/carmazium app/src/lib/nativeWorkspace.ts','carmazium app/carmazium app/src/lib/workspaceRoutes.ts','carmazium app/carmazium app/src/store/workspaceStore.ts','carmazium app/carmazium app/src/screens/main/SettingsScreen.tsx']
    },
    {
        id: 'accounts-and-roles',
        triggers: /\b(?:sign ?up|register|accounts?|login|log in|password|seller|buyer|trader|dealer|role|partner account|business account)\b/i,
        facts: [
            'CarMazium supports individual buyer/seller accounts and verified motor-trade Partner/Dealer accounts.',
            'The same login can access its role-appropriate dashboard; never promise a customer has a particular permission or approval.',
            'Dealers need business verification before bidding at dealer-only auctions. Business owners also need to accept the current, separately presented Master Business Partner Agreement before new trade bidding, listing publication, paid-service applications or quotes. Partner accounts manage eligible service capabilities. Personal buyers and sellers are governed by their separate platform terms.',
            'The Master Business Partner Agreement is shown and electronically signed by an authorised owner in /business-partner-agreement, where the full exact version can be read and downloaded. The business representative enters their legal entity, full signing name, capacity and two affirmative declarations. Existing Partner Accounts are prompted when entering business tools. Dealer staff inherit their owner\'s accepted agreement and cannot sign as the owner. An acceptance is recorded with version, SHA-256 fingerprint and server time; there is no emailed PDF or handwritten signature requirement for this standard online business agreement.',
            'Within an approved dealership, the owner, dealer Admin and Sales Agent roles have bidding permission. A Finance Manager can view trade stock and pay auction/listing fees but cannot place bids. Sales Agents cannot pay auction/listing fees; the owner, Admin or Finance Manager handles those. Active staff use the dealership owner verification, not a separate staff dealership profile. These permissions do not override auction status.',
            'A platform administrator (account role ADMIN) is distinct from a dealership staff Admin. Platform administrators can view and manage auction records through Admin Control Panel -> Auctions at /dashboard/admin/auctions without dealer verification; this administrative access does not grant dealer bidding permission. A false dealer-trading permission must not be described as no administrative auction access. MaziuM personal-record tools remain owner-scoped even for platform administrators and cannot perform admin mutations or search all customers.',
            'Platform administrators can filter Account Management at /dashboard/admin/users by account type (including all service providers), dealer KYC, service category (collection/delivery/recovery, inspection, finance or warranty), service verification, account status and email verification. Filters combine with name, email or business search across all accounts. Dealer KYC, current service approval and email verification are separate; an active account is not necessarily verified. This admin page does not give MaziuM permission to search other users or change their accounts.',
            'Account/profile settings: /profile. It contains personal/business details, verification, notification choices, payouts, appearance and account/security controls.',
            'Only a successful authenticated account tool can establish recorded dealer approval and permissions. It cannot inspect passwords or private KYC documents.'
        ].join(' '),
        sources: ['src/app/profile/page.tsx','src/app/dashboard/partner/page.tsx','src/app/pricing/traders/page.tsx','backend/src/dealers/dealer-access.ts',
            'backend/src/dealers/dealer-invitations.ts',
            'backend/src/auth/auth.service.ts',
            'src/app/auth/accept-invite/page.tsx','backend/src/admin/admin.controller.ts','src/app/dashboard/admin/auctions/page.tsx','src/app/dashboard/admin/users/page.tsx','src/components/dashboard/AccountFilters.tsx','backend/src/admin/admin-user-filters.ts']
    },
    {
        id: 'create-new-listing',
        triggers: /\b(?:new listing|list a|sell my|upload a|upload my|advertise a|create a listing|add vehicle|post a car|start auction|sell a car)\b/i,
        facts: [
            'To CREATE a new private seller listing, start at /sell, then choose free Auction or paid Retail. CarMazium can look up a motor vehicle registration and estimate values, with a manual flow where supported.',
            'To add new dealer stock on the website use /dashboard/dealer/add-listing (reachable from Stock/Inventory). In the updated Android app, Add Vehicle opens a native Auction or Retail choice first; editing an existing stock vehicle still goes directly to its editing form. Opening the choice screen does not submit or pay for a listing.',
            'Provide truthful registration, mileage and vehicle details, photos, service history, keys, damage and mechanical/electrical faults; required inputs are validated by the wizard.',
            'Auction seller listing fee is £0; Basic Retail is £1 one-off until sold. Never imply every listing is guaranteed approval or publication.',
            'Do not tell an existing owner to create a duplicate listing to edit or relist an existing one.'
        ].join(' '),
        sources: ['src/app/sell/page.tsx','src/app/dashboard/dealer/inventory/page.tsx','src/components/listing/ListingWizard.tsx','src/lib/pricingConfig.ts']
    },
    {
        id: 'edit-existing-listing',
        triggers: /\b(?:edit|update|change|modify|correct|revise|amend|replace|manage)\b.{0,90}\b(?:listing|advert|ad|car|vehicle|stock|photo|price|description)\b|\b(?:listing|advert|vehicle)\b.{0,90}\b(?:edit|update|change|modify|correct|revise)\b/i,
        facts: [
            'To EDIT an existing listing, DO NOT send anyone to /sell (that creates a new listing).',
            'Private seller: /dashboard/user?tab=cars -> find vehicle -> Edit -> existing listing editor.',
            'Dealer: /dashboard/dealer/inventory -> find stock vehicle -> Edit -> existing listing editor.',
            'Only the actual owner with sufficient privileges may edit; status and review rules can restrict changes.',
            'If role unknown, provide both private seller and dealer routes and ask which account type they use.'
        ].join(' '),
        sources: ['src/app/dashboard/user/page.tsx','src/app/dashboard/dealer/inventory/page.tsx']
    },
    {
        id: 'sell-caravan-campervan',
        triggers: /\b(?:caravan|campervan|motorhome|towable)\b/i,
        facts: [
            'The listing wizard has a combined Caravan / Campervan selection, with separate Caravan (towable) and Campervan (motorised) body types; supported listings can be filtered by the appropriate type.',
            'A towable touring caravan can be listed manually without a registration number, VIN/CRiS or motor-vehicle specifications. It needs at least one photo and honest seller declarations. A motorised campervan is treated as a motor vehicle for required registration, mileage, fuel, transmission and normal 10-photo rules.',
            'The seller chooses price or auction reserve as applicable; do not promise an automatic valuation for a caravan.',
            'Begin from /sell; choose the caravan/campervan option when entering the listing.'
        ].join(' '),
        sources: ['src/app/sell/page.tsx','backend/src/listings/caravan-listings.spec.ts','backend/prisma/schema.prisma']
    },
    {
        id: 'retail-listing-packages',
        triggers: /\b(?:retail|classified|basic|standard|premium|package|advertising cost|listing cost|listing fee|£1|£10|£25|boost|featured|advert price|hpi|history report)\b/i,
        facts: [
            'Retail listings advertise to public buyers. Current advertised one-off packages: Basic £1 until sold; Standard £10 including a vehicle history report; Premium £25 including Standard benefits and a 28-day Featured Boost.',
            'An optional vehicle history check is separately priced at £9.99; a separate Featured Boost is £25 for 28 days where eligible.',
            'A retail buyer pays £0 in CarMazium buyer fees. This is distinct from paying the seller for the vehicle.',
            'See package details at /pricing; never claim the customer already paid, or that a failed payment succeeded.'
        ].join(' '),
        sources: ['src/lib/pricingConfig.ts','src/app/pricing/page.tsx']
    },
    {
        id: 'dealer-auctions',
        triggers: /\b(?:auction|bid|bidding|reserve|winning|winner|anti-snipe|provisional|dealer fee|buyer fee)\b/i,
        facts: [
            'CarMazium seller auctions are free to list and normally run for 24 hours, with verified motor traders eligible to bid.',
            'Dealer trading access and ALL live auction bidding is restricted to approved verified motor-trade dealers. Platform ADMIN auction oversight is separate and available through /dashboard/admin/auctions; it does not confer dealer bidding permission. Private buyers and private sellers cannot bid or buy directly through these auctions; retail cars for the general public are at /search. Selling a car via a free auction is not the same as being eligible to bid.',
            'Winning dealer auction fee is £125 one-off (subject to authorised grants), payable within the prescribed 72-hour period; a losing bidder does not pay that fee.',
            'After fee clearance (payment or an approved waiver), seller contact and deal details can unlock; the winning dealer pays the actual vehicle purchase price directly to the seller.',
            'A qualifying late bid in the final 3 minutes adds 3 minutes to the closing time. Buy It Now requires seller acceptance before the earlier of the 24-hour response period or the auction close. A below-reserve provisional offer requires explicit seller acceptance. Do not claim that a bid, a reserve offer, a sale or a fee refund is automatically final without checking its status in the relevant dashboard.',
            'Private seller auction management: /dashboard/seller/auctions. Dealer auction management: /dashboard/dealer/auctions. The updated website exposes Edit vehicle for permitted scheduled or unsold ended auctions, Edit auction for scheduled auctions, and Relist vehicle for eligible unsold stock. Live auction terms are locked. Pending provisional offers, sales and handover commitments restrict actions. Retired auction copies cannot be relisted; use the remaining original vehicle listing. Archive from list is a reversible personal view preference for completed history, not deletion of auction, bid or sale records. Open Archived to restore. A later relist returns to the working list. Outstanding sales and provisional offers cannot be archived.',
        ].join(' '),
        sources: ['src/components/auctions/HowAuctionsWork.tsx','src/app/pricing/traders/page.tsx','src/app/pricing/page.tsx','src/app/auctions/won/[id]/page.tsx','src/lib/auctionApi.ts','backend/src/auth/guards/verified-dealer.guard.ts']
    },
    {
        id: 'sale-handover-reward',
        triggers: /\b(?:handover|collection|collect|paid seller|seller bonus|£100|reward|incentive|bonus|proof|seller payout)\b/i,
        facts: [
            'Vehicle purchase proceeds are paid by the buyer directly to the seller; CarMazium is not an escrow for the vehicle price.',
            'For qualifying completed auction sales, the seller confirms payment and uploads approved handover evidence/photo; a £100 seller reward may then be released.',
            'A payout is not automatic merely because an auction ended. The buyer fee must be recorded paid, the sale completed, seller funds confirmed where required, handover approved and payout/account checks completed. Approval and actual payout are separate states.',
            'Sellers can review auction progress in /dashboard/seller/auctions; bank/payout setup is available in /profile?section=payouts.',
            'Only a successful authenticated tool can establish recorded payout status. Handover approval (sellerBonusReleased) is not payment. A Stripe transfer record is not proof of arrival in the seller bank; never promise a payout date.'
        ].join(' '),
        sources: ['src/app/pricing/page.tsx','src/app/how-it-works/page.tsx','src/app/dashboard/seller/auctions/page.tsx','src/app/profile/page.tsx']
    },
    {
        id: 'retail-buyer-offers',
        triggers: /\b(?:offer|negotiate|counteroffer|accept offer|retail buyer|buy a car|purchase a car|watchlist|save cars|contact seller|message seller)\b/i,
        facts: [
            'Retail buyers can browse cars at /search and /used-cars, including make and advertised-location collections, inspect listings and make offers where enabled.',
            'On active retail listings, visitors can call the seller without an account when a phone number is available. Guest Enquire opens a form; the buyer confirms a six-digit email code before the message and consented contact details reach the seller. No buyer account is created. Signed-in enquiries continue through listing chat. Auction contact restrictions are unchanged.',
            'Sellers read email-confirmed guest enquiries at /dashboard/enquiries and can reply directly by email or phone. Dealer CRM also records guest leads. Guest enquiries do not create a signed-in chat conversation.',
            'A Services for this vehicle panel links warranty, available finance, delivery and inspection with the selected vehicle. Service requests and vehicle purchase payments remain separate.',
            'Before registering, dealers and sole traders can read /become-a-partner for business verification and service setup requirements. Finance, warranty and insurance partnerships are arranged directly with the team.',
            'Private sellers view Offers Received at /dashboard/user?tab=offers and choose the vehicle/offer to accept, reject, counter or message. Outgoing buyer offers are at /dashboard/user?tab=bids. Sellers can accept, reject or counter offers within the available workflow. A visible offer is not proof of payment or collection.',
            'Retail buyers do not owe a CarMazium platform buyer fee. The vehicle price is paid directly to the seller.',
            'The assistant must not send a message, change an offer, reserve a car or declare a purchase completed on behalf of the user.'
        ].join(' '),
        sources: ['src/app/pricing/traders/page.tsx','src/app/dashboard/seller/offers/page.tsx','src/app/dashboard/buyer/offers/page.tsx','src/app/become-a-partner/page.tsx','src/components/services/VehicleServicesPanel.tsx','backend/src/listings/guest-enquiry.service.ts','backend/src/core/listing-contact-visibility.ts','backend/src/listings/retail-collections.controller.ts']
    },
    {
        id: 'buyer-and-dealer-purchases',
        triggers: /\b(?:my purchases|purchase history|auction wins|won auction|receipt|invoice|order|collection status|buyer history)\b/i,
        facts: [
            'Dealers should use their dashboard auction wins/purchases tools for accepted or won auction stock; buyers can use their purchase/offer activity and messages.',
            'Vehicle records and purchase history show the status actually recorded on the account. Do not treat a paid fee as proof that a vehicle was collected.',
            'Where available, use the relevant purchase detail for the recorded listing and its documents; never invent a PDF or receipt number.',
            'If a customer reports a missing win or transaction, ask for the reference and route it to authorised support staff rather than asserting an unseen status.'
        ].join(' '),
        sources: ['src/components/dealer/DealerPurchasesView.tsx','src/lib/purchaseDestinations.ts','src/app/dashboard/buyer/history/page.tsx']
    },
    {
        id: 'verification-and-kyc',
        triggers: /\b(?:kyc|verify|verification|identity|business details|sole trader|company|bidding approved|trade insurance|£1 verification|account review)\b/i,
        facts: [
            'Dealer identity/business verification is required for trade auction access; there is a one-time £1 dealer account verification charge in the normal onboarding workflow.',
            'Partner service preferences do not automatically approve service-provider capability. Approval can require business verification, a signed Master Business Partner Agreement and payout setup.',
            'Collection, delivery and recovery service approval requires current Motor Trade Insurance and Public Liability Insurance. Vehicle inspection requires current Public Liability Insurance only, plus the business declaration. Providers can apply for both independently on one account.',
            'Dealers manage initial dealer KYC at /profile?section=verification; TradeXchange provider services, approval status, insurance documents and preferences use the single /dashboard/partner hub. The original £1 dealer account verification is not repeated when opting into services.',
            'Limited companies can explicitly declare Not VAT registered during dealer verification. No VAT number or VAT certificate is then required, but director photo ID, Companies House evidence, the normal verification fee and admin approval remain required. Changes to VAT registration status reopen verification; existing applications that have not declared a status retain their existing evidence requirements.',
            'Never claim verification has passed, failed or been charged without authenticated account records.'
        ].join(' '),
        sources: ['backend/src/dealers/dealers.service.ts','src/components/dealer/DealerServicePreferences.tsx','src/app/profile/page.tsx','src/app/dashboard/partner/page.tsx']
    },
    {
        id: 'warranty',
        triggers: /\b(?:warranty|warranties|warrantywise|repair limit|labour rate|covered|claim|car warranty)\b/i,
        facts: [
            'Warranty quotation is available from /services/warranty when enabled. Customers enter eligible vehicle information, select cover and see the actual priced quote before paying.',
            'The platform arranges 12-month Warrantywise cover through Pulse Cars Limited as broker; CarMazium does not issue the warranty itself. Admin arranges issuance after payment.',
            'The backend current VAT-inclusive standard 12-month tariff is £360 for a car or £445 for an SUV at £2,000 per-repair limit and £75/hr labour, before extras.',
            'The currently implemented repair limits are £1,000 and £2,000, and labour choices £75, £100, £150 and £200 per hour. Any different requested cover must be confirmed with the team. Airbags, Driver Assistance and Emissions each add £20; Multimedia adds £80.',
            'Other coverage/labour/extras affect the exact price; refer to the live quote form rather than inventing prices or cover. Purchases are not the same as an issued policy.',
            'When authorised, read_my_warranty_orders can check 10 recent orders linked to the signed-in customer ID. It cannot find guest orders by email, verify live insurer records, or infer issuance from payment alone.',
            'Customers review personal orders at /dashboard/warranties. Platform ADMIN accounts use Admin Control Panel -> Warranty Orders at /dashboard/admin/warranty-orders; the personal dashboard route redirects administrators. An EXPIRED order is not evidence of payment, refund or bank receipt. Admin console access does not expand the assistant personal-order lookup scope.',
            'Warranty claims and exclusions are governed by the actual policy terms; the assistant must not approve a claim.'
        ].join(' '),
        sources: ['backend/src/ai/mazium-assistant-tools.ts','backend/src/services/warranty-retail-tariff.ts','src/app/services/warranty/page.tsx','src/app/dashboard/admin/warranty-orders/page.tsx']
    },
    {
        id: 'vehicle-finance',
        triggers: /\b(?:finance|financing|monthly payments|finance calculator|jigsaw|lender|credit|loan|apr|eligibility|finance provider)\b/i,
        facts: [
            'Where a participating listing offers finance, buyers select Apply for Finance on that listing; the first referral form collects their name, email and phone, then continues to the provider selected by CarMazium admin.',
            'The listing finance calculator/badge is seller-configurable where supported. Current customer route for general explanation: /services/finance.',
            'CarMazium does not lend money, approve credit or guarantee eligibility or rates. The appointed finance partner handles the formal application and disclosures; finance remains subject to status and lender approval. Do not assume that a referral or broking partner is itself the lender or makes the final lending decision.',
            'Finance providers seeking integration/partnership contact the CarMazium team directly, not an ordinary dealership self-service provider registration.'
        ].join(' '),
        sources: ['src/app/services/finance/page.tsx','src/components/finance/FinanceReferralForm.tsx','backend/src/ai/ai.service.ts']
    },
    {
        id: 'tradexchange-jobs',
        triggers: /\b(?:tradexchange|trade exchange|collection service|transport|delivery|recovery|inspection|provider|quote for job|post a job|service job)\b/i,
        facts: [
            'Each account has one overall customer rating across selling, buying, dealership and service capabilities. Genuine completed-interaction reviews feed the shared account average; service job reviews must not be counted twice. Operational response statistics do not create a second star rating. Never invent reviews or infer service-specific approval from the overall rating.',
            'TradeXchange is the CarMazium marketplace for delivery, recovery and independent inspection jobs.',
            'The fixed-price marketplace replacement is feature-gated. In its authorised staging preview, customers can calculate an immutable price, hold capacity and create a direct booking in the existing service job pages. A provider may confirm or decline; a direct booking never reopens for bidding. Existing direct-booking records and safe unpaid cancellation remain available to their participants when new booking creation is paused. Pending checkout must be confirmed closed before cancellation releases capacity; received or uncertain payment requires its payment process, not a promise of cancellation or refund. Live marketplace payments remain disabled. An additional disabled-by-default sandbox checkout flag allows authorised staging tests only with a test Stripe key and independently confirmed API test mode; it never enables live payments. A sandbox payment is not a real service purchase. If the checkout response is lost, refresh the same booking and check payment status before retrying. Do not advise a second booking or infer payment failure. Staff need current owner payment permission even to reopen checkout. Do not tell customers this preview is commercially available or that a capacity hold proves a booking or payment.',
            'Any signed-in customer can request transport at /services/delivery/new or inspection at /services/inspection/new, subject to availability. See My Service Requests at /services/jobs.',
            'The website account menu has one Dashboard entry at /dashboard. It opens the account-appropriate home. With the unified business dashboard enabled, dealers visiting /dashboard/service return to /dashboard/dealer. Contractors keep their operational overview at /dashboard/service, reached from Dashboard on the website and Profile in the original native app. Approved and eligible providers find matching jobs at /dashboard/service/jobs and can quote. Service Setup at /dashboard/partner manages business details, service applications, insurance evidence, payout verification and job preferences; old capability links still redirect to setup.',
            'In supported updated native builds, choose the relevant Work business or service-provider workspace before opening provider tools. Where the unified business dashboard is enabled, its permitted cards replace the legacy overview. Employee Work cannot open employer Service Setup as the owner. Opening a Work or Provider Dashboard does not approve a service or grant permission to quote.',
            'Customer job detail shows the current next action before request details: compare quotes, continue the chosen quote to secure checkout, or review completion. A checkout return alone does not prove payment. Changes, support and progress opens the existing cancellation, rescheduling, case-note, evidence and work-history controls; disputes open this section automatically. Verified service reviews are available on website and native after release, when the server permits a review.',
            'New direct bookings in the authorised staging preview require private completion evidence, a provider summary and a customer-generated eight-digit completion code. The code expires after 15 minutes and a replacement invalidates it. Share it only after reviewing the evidence and the work. Transport requires a handover photo; inspection requires its report and outcome. Only the booking customer can request a code for paid work still in progress; completed or confirmed work cannot issue another code. The code records provider completion; it does not itself confirm customer satisfaction or release payment. Check the booking for the applicable confirmation and dispute rules. Older bookings retain their accepted completion process. Never invent or request a customer completion code in assistant chat.',
            'Where marketplace comparison is enabled, lowest total is the default. Nearest measures straight-line distance to the provider base from the chosen search location or, when none is selected, the vehicle postcode. With calendar access, earliest availability checks the chosen date or the next 30 days including today in UK time. Suggested windows do not reserve capacity. The date carries into the provider quotation and availability must be confirmed again. Existing agreed TradeXchange service jobs retain their recorded 9% platform and 91% provider split, rounded in pence. The latest fixed-price proposal approved by the director adds a 3% customer service charge with no minimum to the service price after discounts and applicable supplier VAT. It applies equally across payment methods. The supplier keeps the service price less 9% commission on an ordinary completed booking. Do not deduct ordinary processing fees again. A £100 service gives a £103 customer total, £91 supplier share and £12 platform receipts before costs. This is available only in controlled tests. Refund the customer service charge in proportion to the service amount refunded. A full refund returns the entire charge. Calculate successive credits cumulatively against the original charge. Never deduct processor fees from the customer refund. The following provider-paid processing rules describe earlier agreements only. The provider also bears any original processing fee retained by Stripe after a customer refund; it is separate from the customer refund amount. The director confirmed the supplier bears chargeback loss, including unrecovered principal and applicable dispute fees. CarMazium reverses commission on the unrecovered principal of a finally lost chargeback, as for refunds. The private administrator review accounts for verified transfers, reversals and recorded external bank receipts. Administrators can correct mistaken receipts while retaining the history. This review cannot move money. After a verified full dispute loss, the private customer-charge sandbox supplier statement can credit one recorded transfer reversal against the shortfall when the Stripe transfer and available balance credit match. For new quotations the supplier must accept updated terms. On a final win under those terms the supplier keeps service earnings and bears the verified dispute fee after credits. The private sandbox statement counts one verified transfer reversal up to the retained fee, flags excess recovery for review and shows any shortfall without collecting it. For a verified final dispute, sandbox administrators can record synthetic cleared external receipts against the remaining shortfall and correct mistaken entries. The same receipt controls cover verified full sandbox refunds after processing credits. New quotations require fresh v3 acceptance. Even on a partial refund the supplier bears the whole retained processing cost once per payment after credits. Count prior receipts once. Earlier partial refund agreements still need individual review. In the isolated sandbox an administrator can calculate and explicitly approve another refund after a verified partial refund. Enter only the extra service amount. The calculation counts previous refunds and reversals. An additional refund cannot send a new supplier transfer. After a v3 partial refund, a single verified bank win or loss of the entire outstanding amount can be reconciled against the existing refunds and receipts. No further refund can be requested on that disputed payment. Open, overlapping or ambiguous losses require review. Incomplete or conflicting evidence requires review. These figures do not authorise a debit or reduce a customer refund. Never enter a Stripe reversal as an external receipt. Suppliers see the net amount only. Excess recovery needs review. Earlier terms still require review of retained fees on wins. Missing or conflicting evidence requires review. The isolated sandbox can record one matching reversal after a dispute or transfer event and retry pending credits hourly. The statement does not initiate a collection, reversal or payout. The administrator can calculate a full or partial refund for an eligible customer-charge booking using the service amount before the customer charge. This includes the proportional customer charge refund. The calculation cannot issue money. A separately enabled local sandbox action lets an administrator confirm a full or partial refund for an internally disputed, already transferred booking. Before transfer, a full refund leaves nothing to release. For a partial refund the administrator must explicitly approve the exact revised supplier payment when resolving the dispute. The sandbox transfers that share only after verifying the customer refund and supplier readiness. A calculation alone never authorises a transfer. Administrators can find unfinished sandbox refunds under Disputes. Reconcile existing payments checks Stripe and can close a matching case without sending money. Resume sandbox resolution can issue missing payments under the original approval during the allowed window. Never advise creating a duplicate refund. This is unavailable for live payments. Private sandbox commission previews can show an original and linked incremental credits or additional charges for verified limited companies after confirmed completion. No document is issued or sent. Never present test documents as payable. An open dispute is not a final loss; recoveries and fee credits must prevent duplicate recovery. CarMazium reconfirmed on 5 December that it is not VAT registered. The versioned provider acknowledgement includes these terms and requires fresh consent; earlier acceptances are preserved. The quotation preparation flag binds current consent privately. Marked quotations remain blocked outside an explicitly enabled local test database using Stripe sandbox credentials. Turning the flag off cannot restore the historical split for a marked booking. Private accounting records now bind an uncharged payment to the original accepted quotation and can retain verified original processing-fee evidence idempotently. Isolated tests support checkout and customer-confirmed transfers under the customer charge model. Earlier agreements use verified processing costs where applicable. New-policy administrator settlement, refunds and automatic release remain blocked. Live marketplace payments remain disabled. Do not promise providers a final 91% net payout, invent a processing rate, or apply new deductions retrospectively. A provider earnings illustration before processing fees is not a final net amount. Service-job payment is separate from the vehicle sale price paid directly to the vehicle seller. Service funds follow job completion, confirmation, dispute and release rules; never promise immediate payout.',
            'Bookings with a customer charge or a provider fee policy require customer confirmation. Automatic release is disabled for these bookings. If the rule is unknown, do not promise a deadline. Only eligible legacy completed, unconfirmed service jobs qualify for automatic release after 48 hours from provider completion, subject to settlement checks. Leaving a job unconfirmed or merely sending a chat message does not freeze that process. If work was not completed correctly, open the job in /services/jobs and promptly use Something is wrong — raise a dispute before that window ends. If settlement is already in progress or released, ask staff to review; never promise a refund or that a chat message halted release.',
            'Only approved providers for the relevant service can quote; never guarantee an available provider, service price or immediate booking.',
            'When authorised, read_my_service_jobs checks 10 recent jobs booked by the signed-in customer, with saved payment and completion states. It does not read assigned provider jobs or other dealership members’ jobs. An empty result is not a full-history check.',
            'Platform administrators review jobs through Admin Control Panel -> Trade Services -> Jobs at /dashboard/admin/services?tab=jobs. Where enabled, administrators can check whether an original supplier transfer credit appears in an automatic Stripe payout. This read-only check cannot confirm bank receipt, allocate the entire payout to a booking or send money. The admin earnings planner models identical bookings for one supplier over a month, including payout grouping, refunds before or after bank payout and separately recovered amounts. Its editable UK prices are estimates and cannot change settlements or verify actual Stripe costs. This administrative console is separate from the assistant owner-scoped customer job tools.',
            'In the gated native marketplace preview, vehicle and purchase buttons retain the selected listing through provider comparison and sign-in. Direct booking checks listing access on the server and uses its stored vehicle metadata. Transport links require a vehicle connected to the customer; inspection may also link an active public listing. Selecting self-collection creates no service job and does not mark a vehicle collected.',
            'Purchase-linked services in the gated marketplace preview validate the auction or accepted retail offer on the server. Auction inspection requires the winning purchasing account, paid buyer fee, matching sale and no approved handover. Direct bookings retain the source for existing cancellation and inspection checks; an eligible existing request is reopened. Delegated staff purchase booking is not yet available in this preview. These checks do not activate live bookings or payments. The native accepted-offer screen also offers independent transport before a sale record exists. Existing delivery/inspection emergency switches block new purchase entry and capacity reservations, including conversion to a new booking, while existing eligible job recovery, confirmation and cancellation remain available. Provider confirmation and any newly issued or reopened checkout link recheck a purchase-linked job against its stored vehicle and current purchase eligibility. A cancelled or refused purchase blocks those actions; booking lookup, safe cancellation and reconciliation of money already received remain available. A previously issued external checkout is not retroactively cancelled by a read; it must use the existing cancellation or payment reconciliation process.',
            'The gated preview includes owner-only Staff service purchases controls in the existing team screen. Booking management and payment permissions default off, require separate explicit owner grants and do not follow staff roles or provider-team rights. Payment permission requires booking permission. Removing or reactivating a membership clears both grants; stale saves are rejected and changes retain audit history. These controls still prepare access for users: ordinary staff booking/payment journeys are not activated. A separate default-off backend execution preview can use explicit work-account scope and owner grants for standalone quotations, capacity, direct booking, unpaid cancellation and sandbox checkout. Staff cannot retrieve vehicle-purchase context or create a new purchase-linked or listing-linked booking because existing vehicle purchases have no verified business assignment; the owner must arrange those services. Existing immutable business-scoped bookings retain authorised staff access. It retains the canonical business customer and actual staff actor, rechecks grants in transactions and around external checkout calls, and does not convert customer grants into provider rights. The native preview now offers explicit Personal/Work business selection, validates selected workspace support, binds requests and permission caches to that account, and resets navigation and contextual state on changes. Roles do not grant service purchase authority. Native account recovery permits account bootstrap without a selected business, but blocks scoped requests until the authenticated profile is verified. The default-off execution preview now carries customer business scope through job history/detail, completion codes, disputes, private case evidence and verified reviews. Staff access additionally requires the business selected when the immutable quotation was created; Personal purchases, old unclassified quotations and legacy jobs remain owner-only. Owners keep historical access. Staff payout confirmation requires the separate payment grant; an authorised settlement claim remains recoverable if a later external response is uncertain. Full real-account staff continuity remains unverified. Production activation is not implied.',
            'Some service types can be temporarily switched off; refer to /auctions for actual availability. Unavailable categories cannot open new marketplace browsing from the service cards and are omitted from the directory structured data. Existing booking recovery remains available. Inspection availability and capacity conversion both recheck that the selected package duration fits the current service window.',
            'Sandbox refund recovery is bound to the original administrator approval, job, payment, amount and attempt history. Changed or ambiguous approvals require review; a late failure cannot replace a newer or completed operation. A connected payout membership check verifies the original gross credit, currency, fee and net arithmetic and requires a positive unchanged whole-penny payout amount across canonical reads. Contradictory amounts require review; the latest payout status is reported, not a bank receipt. Historical dispute-fee examples and sandbox accounting are not authority to pass Stripe dispute fees to connected accounts. The UK pricing page includes a dispute-fee pass-through restriction in its Issuing section; its application to this Payments/Connect arrangement is not established. Live legacy adjustment review with a positive net dispute fee now requires manual review without a new recovery allocation or review ID. Keep disputed fee recovery uncollected pending applicable contractual authority. The supplier principal liability and commission reversal remain distinct. No live activation is authorised.'
        ].join(' '),
        sources: ['backend/src/payments/connect-payout-match.ts','backend/src/payments/followup-refund-operation.ts','backend/src/services/marketplace-reservation-calendar.ts','src/lib/tradeContribution.ts','src/app/dashboard/admin/services/ContributionPlanner.tsx','backend/src/payments/service-adjustment-review.ts','backend/src/payments/service-payment-fee-accounting.ts','backend/src/payments/service-commission-preview.ts','backend/src/services/provider-fee-policy.document.ts','backend/src/services/marketplace-fee-policy-snapshot.ts','backend/src/services/marketplace-provider-fees.ts','docs/trade-exchange-v2/PROVIDER_PROCESSING_FEE_DECISION_2026-12-05.md','src/components/tradexchange/marketplace/TradeServicesHome.tsx','src/components/tradexchange/marketplace/ServiceEarningsPreview.tsx','src/app/auctions/page.tsx','src/app/services/jobs/[id]/page.tsx','src/app/dashboard/service/page.tsx','src/components/layout/Header.tsx','carmazium app/carmazium app/src/screens/main/ProviderOverviewScreen.tsx','carmazium app/carmazium app/src/screens/main/CustomerServiceJobDetailScreen.tsx','src/lib/featureFlags.ts','backend/src/services/services.service.ts','backend/src/services/marketplace-bookings.service.ts','carmazium app/carmazium app/src/lib/nativeWorkspace.ts','carmazium app/carmazium app/src/lib/apiClient.ts','carmazium app/carmazium app/src/components/NativeWorkspaceSelector.tsx','carmazium app/carmazium app/src/lib/dealerAccessApi.ts','backend/src/services/service-customer-permissions.service.ts','backend/src/services/service-customer-permissions.controller.ts','backend/prisma/migrations/20261204210000_service_customer_permissions/migration.sql','backend/prisma/migrations/20261204215000_service_customer_action_events/migration.sql','backend/src/services/marketplace-reservations.service.ts','src/components/dealer/CustomerPurchasePermissions.tsx','src/lib/useServiceCustomerPermissions.ts','carmazium app/carmazium app/src/components/dealer/CustomerPurchasePermissions.tsx','carmazium app/carmazium app/src/lib/useServiceCustomerPermissions.ts','backend/src/services/service-job-vehicles.ts','backend/src/services/marketplace-checkout-recovery.ts','backend/src/services/marketplace-completion.ts','src/components/tradexchange/marketplace/CompletionEvidencePanel.tsx','carmazium app/carmazium app/src/components/CompletionEvidencePanel.tsx','src/app/dashboard/admin/services/page.tsx']
    },
    {
        id: 'dealer-services-and-partners',
        triggers: /\b(?:dealer services|service preferences|finance badge|warranty badge|partner|provider setup|opt in|trade services|third.party integration)\b/i,
        facts: [
            'Dealer accounts have opt-in service preferences for Finance badge, Warranty badge, Delivery/Recovery and Inspection. New accounts default the choices on, and a dealer can turn off unwanted services.',
            'Badges on a dealer listing describe that dealer’s services; they do not enrol the dealer as CarMazium’s central warranty or finance provider.',
            'Delivery/collection/recovery require approved current Motor Trade and Public Liability Insurance. Inspection requires approved current Public Liability Insurance only. The same account can apply for both services independently; turning a preference on does not confer approval.',
            'Manage own-listing Finance and Warranty badges in Account Settings /profile?section=business. Manage Delivery/Recovery and Inspection service applications, approved evidence, payout setup and job-area preferences together from the TradeXchange hub /dashboard/partner, not a separate capability settings page. Use the single Dashboard account-menu entry at /dashboard. Dealer navigation opens Service work directly at /dashboard/service/jobs; Find Jobs and My Work remain there, and contractors retain their operational overview at /dashboard/service. Existing providers keep their accounts and existing jobs.',
            'Finance, warranty and insurance companies wanting central platform partnerships must contact the CarMazium team.'
        ].join(' '),
        sources: ['src/components/dealer/DealerServicePreferences.tsx','src/app/auctions/page.tsx','src/app/dashboard/partner/page.tsx','backend/src/ai/mazium-site-navigation.ts','carmazium app/carmazium app/src/screens/main/PartnerDashboardScreen.tsx']
    },
    {
        id: 'search-buying',
        triggers: /\b(?:search|find a car|find cars|filter|body type|automatic|diesel|petrol|ev|electric|ulez|postcode|near me|budget|price range|saved cars|favourites|hpi|mot)\b/i,
        facts: [
            'Search and filter public retail cars at /search; approved dealers with trade access use /auctions. Filters include eligible body, fuel, transmission, price, age, mileage and other supported attributes.',
            'MaziuM may return a structured filter card only for filters explicitly requested in the CURRENT message; never carry unrequested filters forward.',
            'Information such as DVLA/MOT history, vehicle provenance/HPI and ULEZ suitability can depend on the listing or a provider check; do not state a specific car is safe, HPI clear, compliant or finance-approved without verified records.',
            'A seller’s description and photos are declarations, not independent guarantees. If data is missing, say it is not shown.'
        ].join(' '),
        sources: ['src/app/search/page.tsx','src/lib/retailLocation.ts','backend/src/ai/search-filter-contract.ts','src/lib/pricingConfig.ts']
    },
    {
        id: 'account-security-privacy',
        triggers: /\b(?:apple|hide my email|verification email|verify my email|privacy|gdpr|delete my account|close account|data|notification|settings|password|reset|2fa|security|payouts?|payout bank|bank payout|payout details|stripe connect|bank details)\b/i,
        facts: [
            'To reset a forgotten password, use /auth/forgot-password, follow the email link, and request a new link if it expires. Never share passwords or reset tokens in chat.',
            'Apple Hide My Email is supported. Customers who registered with Apple or Google should use the same sign-in button; email confirmation and dealer identity/KYC approval are separate. Do not ask them to disclose a personal email to bypass Apple privacy.',
            'For missing or expired email verification links, use /auth/verify-email, check spam and available mailbox storage, and use the newest link. That page requests a link; it does not change the account email or guarantee delivery. If the registered email is wrong or inaccessible, contact human support for account recovery.',
            'Unused email/password signups that have never verified or signed in are automatically removed after 30 days. The 30 days are measured from signup creation, including existing pending signups. Completed application profiles, business/activity records, files, social sign-ins and invitations are protected. Customers may register again after an unused signup expires; requesting another link does not restart the 30-day signup period.',
            'Personal account settings are at /profile. Sections include personal details, notifications, payouts, appearance, security and account controls.',
            'For reward/service payouts, the owner may need to complete the authorised bank or Stripe Connect setup in the Payouts section; never request bank information inside the AI chat.',
            'For support, MaziuM can help with generic instructions but cannot personally access/change bank details, account identity, passwords or credentials.',
            'AI interaction and data-sharing details are in /privacy-policy; customers can stop AI sharing through the AI control where present.',
            'The updated platform Terms can be reviewed and explicitly accepted once at /terms-review. Acceptance is recorded per account and version; no signature is needed for every photo. Existing accounts have at least 30 days from their notice to object at info@carmazium.com. A notice, silence or login never grants new photograph rights, GDPR consent or partner listing eligibility.',
            'For legal data deletion requests, follow the profile/account controls or human support, subject to lawful retention obligations.'
        ].join(' '),
        sources: ['src/app/auth/login/page.tsx','src/app/auth/verify-email/page.tsx','src/app/auth/forgot-password/page.tsx','src/app/profile/page.tsx','src/app/privacy-policy/page.tsx','docs/privacy/ACCOUNT_DELETION_RETENTION.md','backend/src/tasks/unverified-account-cleanup.service.ts','backend/prisma/manual-migrations/20261129_unverified_signup_retention.sql']
    },
    {
        id: 'cancellations-disputes',
        triggers: /\b(?:cancel(?: my| an| the)? (?:auction )?(?:sale|purchase)|cancellation|refund|chargeback|dispute|complaint|scam|fraud|after.sales|not as described|damage|faulty|return)\b/i,
        facts: [
            'Sale cancellation, fee refunds and disputes depend on recorded transaction status, evidence and applicable terms. Do not approve, promise or calculate a particular refund or legal outcome.',
            'The relevant purchase/transaction detail may offer a cancellation request; CarMazium staff review and handle the decision.',
            'A seller or buyer should keep relevant listing, collection and payment evidence and communicate via the relevant transaction or support chat.',
            'Account-specific complaints, sensitive disputes, fraud and financial requests must be handed to authorised support staff, not answered as if the AI has examined the account.'
        ].join(' '),
        sources: ['backend/src/sale-cancellations/sale-cancellations.service.ts','src/app/terms/page.tsx','src/app/auctions/won/[id]/page.tsx']
    },
    {
        id: 'vehicle-valuation-and-dvla',
        triggers: /\b(?:valuation|value my car|car worth|estimated value|trade value|market value|dvla|mot history|registration lookup|number plate|vrm|make model year|valuation error)\b/i,
        facts: [
            'The car valuation journey is part of /sell, not a separate invented /valuation page. Start with the vehicle registration; a supported manual make/model/year valuation route is available when a registration lookup cannot be completed.',
            'The implemented alignment uses the market-evidence low as auction market value, and rounds auction value times 1.20 for retail suggested asking. For an auction guide of £5,000 this gives £6,000 retail; this is not the same calculation as taking 20% off retail. It is guidance, not a guaranteed sale.',
            'CarMazium estimates auction and retail price guidance from available vehicle and market information; suggestions are not a binding offer or guaranteed sale price.',
            'DVLA and MOT records do not prove actual service history, number of keys, mechanical condition, electrical faults or HPI clearance. The seller supplies truthful declarations.',
            'A touring caravan is listed manually and does not receive the normal registration-based valuation.',
            'If the lookup fails, advise checking the registration and entering correct make/model/year via the available manual option; do not invent a valuation or promise that external data is available.'
        ].join(' '),
        sources: ['src/app/sell/page.tsx','src/lib/valuationApi.ts','backend/src/listings/listings.service.ts']
    },
    {
        id: 'listing-validation-review',
        triggers: /\b(?:missing field|mandatory|required|doors|seats|service history|keys|photos?|pictures?|images?|upload failed|fault declaration|damage|review|approval|rejected|draft|publish|not live|listing pending)\b/i,
        facts: [
            'The Listing Wizard requires accurate vehicle details, service history, keys, separately declared mechanical and electrical faults, and images. Missing required answers are highlighted during submission.',
            'Normal car listings require at least 10 photos to publish; touring caravans have a one-photo minimum. Up to 100 uploaded images are supported; the 10-photo rule is not reimposed merely when editing a previously saved listing.',
            'Listing status progresses through Draft, Pending Review, and approved Active publication; rejection may have a reason. Saving a draft or paying for retail advertising is not proof that a listing is publicly live.',
            'Check the status and any review feedback in the seller My Cars or dealer Inventory dashboard; only authorised staff can confirm why a particular listing was rejected or why an approval failed.',
            'Listing photos accept JPG/JPEG, PNG, WebP, HEIC/HEIF source files up to 50MB each. The browser converts and compresses them before upload; do not invent a 10MB source-file limit. For HEIC conversion errors, export as JPEG and retry. Keep the saved draft before reloading or clearing browser data.',
            'When editing a listing on the updated website, wait for existing damage information to load. If it fails, use Retry loading damage on the photos step. A successful empty result needs no fictitious damage entry; a failed read is not a damage-free declaration. Do not claim a specific customer listing has been fixed without verification.',
            'If photos fail to upload, ask for the device and exact error, then give the relevant upload troubleshooting steps without pretending to inspect their files.'
        ].join(' '),
        sources: ['src/components/listing/ListingWizard.tsx','src/lib/vehiclePhotoCompression.ts','backend/src/listings/listings.service.ts','src/app/dashboard/dealer/inventory/page.tsx']
    },
    {
        id: 'seller-reported-damage',
        triggers: /\b(?:damage|3d|surface point|condition report|inspection|blue dots|hotspots|ended auction|sold auction|approximate marker)\b/i,
        facts: [
            'The 3D condition viewer displays current seller-reported damage, not an independent inspection or an immutable auction-time snapshot. A generic saloon, hatchback or SUV reference model is not a scan of the actual vehicle.',
            'The upgraded native declaration viewer lets sellers tap a surface point and save individual damage descriptions and photographs. Multiple records on the same panel have separate IDs and can be edited or removed; rotating the model should not declare damage.',
            'Saved exact points keep their reference-model body type; if the displayed body family changes, the point is shown only as an approximate panel marker, while the original coordinates and photo remain saved.',
            'Changing a vehicle to a caravan is blocked while saved vehicle damage remains. Review those declarations first; changing the type must never silently erase evidence.',
            'Buyer marker numbers correspond to saved damage records. Older panel-only records may use clearly labelled approximate positions; a marker without exact saved coordinates must not be described as an exact impact location.',
            'Auction damage is retrieved through the authorised auction route, including eligible ended unsold auctions whose listing has returned to Draft and published sold lots. The seller can view their own auction; other viewers need the relevant verified dealer Trade Exchange permission or authorised admin access. This does not open unrelated private drafts.',
            'Deleted or withdrawn stock and cancelled auctions are unavailable through this route. A failed damage request means the condition information could not be loaded; it is not evidence that the vehicle is damage-free. A generic model may still be visible.',
            'For an independent assessment, use the separate inspection service; do not call a seller declaration a certified inspection. Native changes only appear after the updated app is distributed.'
        ].join(' '),
        sources: ['backend/src/auctions/auctions.service.ts','backend/src/auctions/auction-damage-access.ts','backend/src/auctions/trade-access.ts','src/app/auctions/live/[id]/page.tsx','carmazium app/carmazium app/src/components/damage/ThreeDVehicleViewer.tsx','carmazium app/carmazium app/src/lib/nativeDamageRecords.ts','carmazium app/carmazium app/src/lib/damageMarkers.ts']
    },
    {
        id: 'listing-status-and-relisting',
        triggers: /\b(?:relist|re-list|list again|withdraw|remove listing|mark sold|mark as sold|sold elsewhere|expired|auction ended|reserve not met|draft to retail|convert to retail|switch to retail|also list retail|listing status)\b/i,
        facts: [
            'Owners can locate existing listings in private seller My Cars (/dashboard/user?tab=cars) or dealer Stock / Inventory (/dashboard/dealer/inventory). Statuses include Draft, Pending Review, Rejected, Active, Offer Accepted and Sold, with actions dependent on status.',
            'If a vehicle sold elsewhere, use the relevant Mark Sold workflow and identify the outside sale correctly rather than implying that a CarMazium buyer paid or collected it.',
            'An auction ending without meeting reserve is not automatically a completed sale. Depending on its recorded state, the seller dashboard can offer re-auction or moving the saved vehicle details to Retail.',
            'Existing listing edit and relist actions should start with the saved vehicle, not creating an unrelated new listing at /sell; live auction bidding can restrict changes.',
            'Only the owner or authorised team can determine eligibility for a particular status change; MaziuM must not claim it has marked, relisted or approved a vehicle.'
        ].join(' '),
        sources: ['src/app/dashboard/user/page.tsx','src/app/dashboard/dealer/inventory/page.tsx','src/app/dashboard/seller/auctions/page.tsx','backend/src/listings/listings.service.ts']
    },
    {
        id: 'bidding-reserve-and-provisional',
        triggers: /\b(?:bid|place a bid|reserve price|below reserve|reserve offer|provisional|accept bid|reject bid|counter offer|auction extension|anti.snipe|close auction|cancel auction|auction countdown)\b/i,
        facts: [
            'Only verified, authorised motor-trade dealers can place auction bids. Private buyers/sellers cannot bid; private customers should buy from Retail listings at /search. Check the actual auction status, dealer approval, and permission before attempting to bid.',
            'Dealers track their current auction bid positions in Bids & Offers at /dashboard/dealer/bids; the Retail Offers tab is /dashboard/dealer/bids?tab=retail. This is separate from Auction Wins and purchase history. Browse available trade auctions at /auctions/browse. Bids & Offers shows current positions, not a complete historical ledger of every bid.',
            'A seller may receive a provisional offer below reserve after the auction ends. From /dashboard/seller/auctions, open the ended auction results and choose Review & Accept on the provisional offer when available. Acceptance is a separate workflow, not an automatic sale; provisional offers expire after 72 hours and an expired offer cannot be accepted.',
            'Some late bids extend an active auction, so the visible end time can change. A seller can close or cancel an auction only when the corresponding status and permissions allow it.',
            'Sellers manage auction results and offers from their auction dashboard. Do not claim that a reserve offer is accepted, a winner is final or a vehicle is collected without checking recorded transactions.'
        ].join(' '),
        sources: ['src/app/dashboard/seller/auctions/page.tsx','src/components/auctions/AuctionResultsModal.tsx','src/app/auctions/live/[id]/page.tsx','backend/src/auctions/auctions.service.ts','backend/src/auctions/auction-write-lock.ts','backend/src/bids/bids.service.ts','src/app/dashboard/dealer/bids/page.tsx','src/components/dealer/BidsOffersSwitch.tsx']
    },
    {
        id: 'checkout-and-platform-payments',
        triggers: /\b(?:checkout|pay the fee|paying|payment|stripe|card payment|deposit|escrow|direct to seller|receipt for payment|charge|invoice|payment failed)\b/i,
        facts: [
            'CarMazium checkout processes its platform charges (such as the winning auction buyer fee, paid retail listing tier and eligible add-ons), not the car purchase price or a vehicle deposit.',
            'For an auction purchase, the winning dealer pays the £125 platform fee where applicable, then agrees and settles the vehicle purchase price directly with the seller.',
            'A successful payment screen or payment-processing message must not be mistaken for proof of vehicle collection, seller settlement, listing publication, warranty issuance or payout approval.',
            'Service payment confirmation requires a paid Stripe receipt matched to the stored booking, checkout, customer, exact amount, currency and live or test environment. A receipt mismatch remains pending for reconciliation; do not tell the customer to pay again or promise that the booking is paid.',
            'When checkout fails or is charged twice, do not create a second payment blindly or promise a refund; direct the customer to the relevant payment details and support with evidence.'
        ].join(' '),
        sources: ['src/app/checkout/page.tsx','backend/src/payments/payments.service.ts','src/app/pricing/page.tsx']
    },
    {
        id: 'dealer-purchase-destinations',
        triggers: /\b(?:auction wins|retail purchases|all purchases|purchase history|where is my purchase|missing win|missing purchase|sales receipt|purchase receipt|purchase record|purchased car)\b/i,
        facts: [
            'The dealer menu has one Purchases entry (/dashboard/dealer/purchases), with In progress, Completed and Cancelled stages and retail/auction filters.',
            'Older Auction Wins, Retail Purchases and Purchase History links remain valid destinations or filtered redirects. Do not describe them as four separate menu entries. Purchase History opens Completed with All channels; Retail Purchases opens In progress with Retail selected.',
            'A purchase record, buyer-fee checkout and collection confirmation represent different stages. A missing purchase or receipt requires an authenticated lookup by support, not a fabricated document or status.',
            'Only authorised dealership users with purchase permissions can access those views; dashboards and mobile UI labels can differ.'
        ].join(' '),
        sources: ['src/lib/purchaseDestinations.ts','src/components/dealer/DealerPurchasesView.tsx','src/app/dashboard/dealer/auctions/won/page.tsx']
    },
    {
        id: 'messaging-notifications',
        triggers: /\b(?:message|inbox|chat|seller chat|chat with|notifications?|alerts?|email notification|unread|talk to staff|support chat|reply to seller)\b/i,
        facts: [
            'Use the listing chat or conversation tools to contact the relevant buyer or seller; support questions go to the official CarMazium support conversation, which is separate from private buyer/seller messaging.',
            'The account notification centre is /notifications, where messages can be marked read; notification preferences including email can be managed from the relevant account settings.',
            'A notification can link to a listing, auction or transaction depending on its type; do not promise all notifications are emails or that a device received a push alert.',
            'MaziuM can explain how chat works, but it cannot view private conversations in the public assistant or impersonate another customer. A request to speak to a human is handed to staff through the official support chat.'
        ].join(' '),
        sources: ['src/app/notifications/page.tsx','src/components/chat/ChatWindow.tsx','backend/src/chat/chat.service.ts']
    },
    {
        id: 'mobile-app-and-installation',
        triggers: /\b(?:mobile app|android|iphone|ios|apple app|play store|apk|download app|install app|app login|mobile menu|phone app|browser app)\b/i,
        facts: [
            'Use /download-app for CarMazium mobile-app download and current installation choices. An installed native app can differ from the latest mobile website until a new app release is distributed.',
            'The website Android buttons open the Android section at /download-app. Customers can choose the verified Google Play listing or the separately approved signed APK when those download options are available.',
            'Current Android update actions open the official CarMazium Google Play listing, including in builds installed from the website APK. The app updater does not download or install another APK, and Android does not fall back to an in-app compatible update. Opening Google Play is not proof that an update was installed. Older installed builds may differ. A store button must not be described as live before its public listing has been verified and enabled.',
            'Where the updated app offers an update prompt, checks run on launch, on returning to the foreground and periodically while the app is open; this is not a background installation service. Customers can choose Later. Android opens Google Play. An enabled iPhone prompt fetches a compatible in-app update and restarts after the customer taps Update now. This does not prove that a new App Store build is available.',
            'Account information and listing status come from CarMazium account services; a screenshot from an older app build is not proof that an updated website feature is present in that app.',
            'For device-specific issues, ask whether the customer is using Android, iPhone, or a browser, and request the precise screen/error. Never invent a Play Store or App Store release date.'
        ].join(' '),
        sources: ['src/app/download-app/page.tsx','carmazium app/carmazium app/src/screens/main/ChatScreen.tsx','src/components/features/MaziumWidget.tsx',
            'carmazium app/carmazium app/src/lib/appUpdater.ts','carmazium app/carmazium app/src/lib/appUpdater.play.ts','carmazium app/carmazium app/src/components/AppUpdatePrompt.tsx','carmazium app/carmazium app/src/components/AndroidUpdateSettings.tsx']
    },
    {
        id: 'customer-support',
        triggers: /\b(?:help|support|talk to person|human|contact|customer service|agent|report ai|bug|not working|technical problem|failed to load)\b/i,
        facts: [
            'For normal assistance, MaziuM answers general questions; customers can request a human in their official support chat by typing the request naturally.',
            'Official human handoffs are acknowledged and placed in the existing support conversation. The AI should not promise a response time or say an agent is online.',
            'For inaccurate MaziuM answers, the floating assistant offers Report AI response; reports are reviewed by staff.',
            'Never claim a payment, listing edit, message delivery or account problem has been resolved unless verified by an authorised transaction.',
            'AI may use permission-scoped read-only account tools. It cannot modify a listing, bid, payment or account.'
        ].join(' '),
        sources: ['backend/src/chat/support-automatic-responses.ts','backend/src/ai/ai.controller.ts','src/components/features/MaziumWidget.tsx']
    },
];

/**
 * Include broad, stable platform context plus the most relevant workflow
 * entries. This is retrieval from an audited first-party catalogue, not a
 * generative guess and not live access to private account state.
 */
export function platformKnowledgeFor(query: string, maxTopics = 5): string {
    const text = query.trim().slice(0, 600);
    // Specific user journeys must outrank broad words such as "seller",
    // "dealer", "account" and "support". Otherwise the first five generic
    // catalogue entries can displace the topic the customer actually asked.
    const priority: Readonly<Record<string, number>> = {
        'dashboard-customisation': 115,
        'edit-existing-listing': 110,
        'listing-status-and-relisting': 105,
        'listing-validation-review': 100,
        'seller-reported-damage': 102,
        'dealer-purchase-destinations': 100,
        'bidding-reserve-and-provisional': 95,
        'sale-handover-reward': 95,
        'checkout-and-platform-payments': 90,
        'vehicle-valuation-and-dvla': 90,
        'verification-and-kyc': 88,
        'retail-listing-packages': 86,
        'warranty': 86,
        'vehicle-finance': 85,
        'tradexchange-jobs': 85,
        'dealer-services-and-partners': 82,
        'retail-buyer-offers': 80,
        'buyer-and-dealer-purchases': 80,
        'dealer-auctions': 78,
        'sell-caravan-campervan': 78,
        'create-new-listing': 75,
        'messaging-notifications': 75,
        'mobile-app-and-installation': 75,
        'search-buying': 68,
        'account-security-privacy': 67,
        'cancellations-disputes': 89,
        'customer-support': 15,
        'accounts-and-roles': 10,
    };
    const matched = PLATFORM_KNOWLEDGE
        .map((topic, index) => ({ topic, index }))
        .filter(({ topic }) => topic.triggers.test(text))
        .sort((a, b) => (priority[b.topic.id] ?? 50) - (priority[a.topic.id] ?? 50) || a.index - b.index)
        .slice(0, Math.max(1, Math.min(8, maxTopics)))
        .map(({ topic }) => topic);
    const topics = matched.length ? matched : [
        PLATFORM_KNOWLEDGE.find(t => t.id === 'accounts-and-roles')!,
        PLATFORM_KNOWLEDGE.find(t => t.id === 'customer-support')!,
    ];
    return [
        'CARMAZIUM VERIFIED PLATFORM KNOWLEDGE (source-checked, not live account data):',
        ...topics.map(t => `[${t.id}] ${t.facts}`),
        'These facts are public platform guidance only; where a task requires knowing customer permissions, payment, status, current stock or availability, do not guess or imply you checked an account.',
        'Never give an invented CarMazium URL or a made-up button. Prefer the route and UI label from the verified facts; if absent, say you cannot confirm the exact route.',
    ].join('\n');
}
