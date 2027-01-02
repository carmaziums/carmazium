import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const app = 'carmazium app/carmazium app/src';
const source = (file) => readFileSync(resolve(root, app, file), 'utf8');

test('native sell valuation offers distinct auction and retail prices with explicit route choice', () => {
  const landing = source('screens/sell/SellLandingScreen.tsx');
  const wizard = source('screens/sell/SellCarFlowScreen.tsx');
  assert.match(landing, /valuation\.auction\.marketValue/);
  assert.match(landing, /valuation\.retail\.suggestedAsking/);
  assert.match(landing, /startListing\('AUCTION'\)/);
  assert.match(landing, /startListing\('CLASSIFIED'\)/);
  assert.match(landing, /Number\.isFinite\(answer\.retail\.suggestedAsking\)/);
  assert.match(wizard, /listingType === 'AUCTION'\s*\? valuation\.auction\.marketValue : valuation\.retail\.suggestedAsking/);
});

test('DVLA and MOT records survive landing-to-wizard and wizard-to-listing', () => {
  const landing = source('screens/sell/SellLandingScreen.tsx');
  const wizard = source('screens/sell/SellCarFlowScreen.tsx');
  const navigator = source('navigation/MainStackNavigator.tsx');
  for (const field of ['firstUsedDate', 'dateOfLastV5CIssued', 'motHistory', 'taxDueDate', 'motExpiryDate', 'wheelplan', 'typeApproval']) {
    assert.ok(landing.includes(field), 'landing missing ' + field);
    assert.ok(wizard.includes(field), 'wizard missing ' + field);
    assert.ok(navigator.includes(field), 'navigation prefill missing ' + field);
  }
  assert.match(wizard, /motHistory:\s*motHistory\.length\s*\?\s*motHistory\s*:\s*undefined/);
  assert.match(wizard, /setFirstRegistered\(''\);\s*setFirstUsedDate\(''\);\s*setLastV5C\(''\)/);
  assert.match(wizard, /setMotHistory\(\[\]\)/);
  assert.match(wizard, /mileage:\s*isCaravan\s*\?\s*undefined\s*:\s*\(mileage\s*\?\s*parseInt/);
  assert.match(wizard, /vrm:\s*isCaravan\s*\?\s*''\s*:/);
});

test('public 3D only shows saved seller damage and projects late arriving records', () => {
  const viewer = source('components/damage/ThreeDVehicleViewer.tsx');
  const buyer = source('components/damage/BuyerDamageViewer.tsx');
  const html = source('assets/3d/viewer.html');
  assert.match(viewer, /projectedZoneKey = JSON.stringify\(pins.map/);
  assert.match(viewer, /webViewRef\.current\.injectJavaScript\(/);
  assert.match(viewer, /\[viewerHtml, projectedZoneKey, editable\]/);
  for (const model of ['sedan', 'hatchback', 'suv']) assert.ok(viewer.includes(model + '.glb'));
  assert.match(buyer, /presentation.canRenderModel/);
  assert.match(buyer, /pins=\{presentation.pins\}/);
  assert.match(buyer, /damageSchemaVersion=\{presentation.viewerProvenance.damageSchemaVersion\}/);
  assert.match(buyer, /damageModelId=\{presentation.viewerProvenance.damageModelId\}/);
  assert.match(buyer, /presentation.canSayNoDamage/);
  assert.doesNotMatch(buyer, /onSurfaceTap=/);
  assert.match(html, /if\(!_editable/);
  assert.match(buyer, /not an independent inspection/);
});

test('both retail and auction buyer pages expose complete saved government MOT facts', () => {
  const retail = source('screens/vehicle/VehicleDetailScreen.tsx');
  const auction = source('screens/vehicle/AuctionDetailScreen.tsx');
  const facts = source('components/BuyerVehicleFacts.tsx');
  const listings = source('lib/listingsApi.ts');
  assert.match(retail, /getRawListingById\(listing\.id\)/);
  assert.match(retail, /record\?\.id === listing.id \? record : null/);
  assert.match(retail, /setVehicleFactsState\(verified \? 'loaded' : 'failed'\)/);
  assert.match(retail, /Retry full vehicle details/);
  assert.match(retail, /setVehicleFactsAttempt\(value => value \+ 1\)/);
  assert.match(retail, /vehicleFactsState !== 'loaded' \|\| fullVehicleFacts\?\.id !== listing.id/);
  assert.match(retail, /<BuyerVehicleFacts record=\{fullVehicleFacts\}/);
  assert.match(auction, /<BuyerVehicleFacts record=\{auction\?\.listing \?\? listing\}/);
  for (const field of ['motHistory', 'firstUsedDate', 'dateOfLastV5CIssued', 'markedForExport', 'numberOfKeys', 'driveType']) {
    assert.ok(listings.includes(field), 'API mapping missing ' + field);
    assert.ok(facts.includes(field), 'buyer facts missing ' + field);
  }
  assert.match(facts, /Show all/);
  assert.match(facts, /odometerUnit/);
  assert.match(facts, /not a live DVLA update or an independent vehicle history report/);
});

test('seller pricing and minimum-photo safeguards remain intact', () => {
  const wizard = source('screens/sell/SellCarFlowScreen.tsx');
  assert.match(wizard, /const MIN_PHOTOS = 10;/);
  assert.match(wizard, /id: 'FREE' as const, label: 'Auction', price: 'Free'/);
  assert.match(wizard, /id: 'BASIC' as const, label: 'Basic', price: '£1'/);
});

test('native retail payment must be verified by the backend before claiming submission', () => {
  const wizard = source('screens/sell/SellCarFlowScreen.tsx');
  const listings = source('screens/seller/SellerListingsScreen.tsx');

  // A successful Stripe UI return does not prove /publish reached PENDING_REVIEW.
  assert.match(wizard, /if \(!second\?\.data\?\.pendingReview && !second\?\.data\?\.activated\)/);
  assert.match(wizard, /if \(first\?\.data\?\.paymentConfirmationPending\)/);
  assert.match(wizard, /Payment confirmation pending/);
  // Returning to a draft must not open another PaymentSheet when prior payment is uncertain.
  assert.match(listings, /if \(first\?\.data\?\.paymentConfirmationPending\)/);
  assert.match(listings, /do not pay again/);
});

test('native free auction is only announced after authoritative review submission', () => {
  const wizard = source('screens/sell/SellCarFlowScreen.tsx');
  assert.match(wizard, /if \(!response\?\.success \|\| \(!response\?\.data\?\.pendingReview && !response\?\.data\?\.activated\)\)/);
  assert.match(wizard, /Auction saved, not yet submitted/);
  assert.match(wizard, /The server-side draft remains available/);
});

test('valuation quote is handed from the registration screen directly to both native listing choices', () => {
  const landing = source('screens/sell/SellLandingScreen.tsx');
  const navigator = source('navigation/MainStackNavigator.tsx');
  const wizard = source('screens/sell/SellCarFlowScreen.tsx');
  assert.match(landing, /valuation:\s*valuation \|\| undefined/);
  assert.match(navigator, /valuation\?: VehicleValuation/);
  assert.match(wizard, /initialServerQuote = validServerQuote\(landingPrefill\?\.valuation\)/);
  assert.match(wizard, /valuationBaseKeyRef = useRef<string \| null>\(initialServerQuote/);
  assert.match(wizard, /valuationBaseKeyRef\.current !== currentKey/);
  assert.match(wizard, /const canReplace = !priceAsking\.trim\(\)/);
  assert.match(wizard, /setPriceAsking\(suggestedPrice\)/);
  assert.match(wizard, /landingListingType === 'AUCTION' \? 'FREE' : !editListingId/);
  assert.match(wizard, /setBadgeTier\(method === 'AUCTION' \? 'FREE' : 'BASIC'\)/);
});

test('retail fullscreen uses the shared native viewer and preserves guarded photo gestures on both platforms', () => {
  const detail = source('screens/vehicle/VehicleDetailScreen.tsx');
  const viewer = source('components/ImageLightbox.native.tsx');
  const photo = source('components/ZoomableVehiclePhoto.tsx');
  for (const platform of ['ios', 'android']) {
    assert.match(source(`components/ImageLightbox.${platform}.tsx`), /export \{ ImageLightbox \} from '\.\/ImageLightbox\.native'/);
  }
  assert.match(detail, /<ImageLightbox[\s\S]*?visible=\{fullscreenVisible\} images=\{images\} initialIndex=\{fullscreenIndex\}/);
  assert.match(detail, /onIndexChange=\{setFullscreenIndex\}/);
  assert.match(detail, /setActiveImage\(fullscreenIndex\)/);
  assert.match(viewer, /fullscreenPhotoCounter\(selected, images\.length\)/);
  assert.match(viewer, /onPress=\{\(\) => moveTo\(selected - 1\)\}/);
  assert.match(viewer, /onPress=\{\(\) => moveTo\(selected \+ 1\)\}/);
  assert.match(viewer, /onSwipe=\{\(translationX, velocityX\) => moveTo\(getNextFullscreenPhotoIndex\(/);
  for (const required of [
    'Gesture.Simultaneous(pinch, pan, doubleTap)',
    '.maxPointers(1)',
    'if (e.numberOfTouches > 1) multiTouch.value = true',
    'if (pinching.value || !panZoomed.value) return',
    '!pinching.value && !multiTouch.value && !panZoomed.value && scale.value <= 1.05',
    'Math.abs(e.translationX) > Math.abs(e.translationY) * 1.4',
    'runOnJS(onSwipe)(e.translationX, e.velocityX)',
    'boundPhotoPan(panX.value + e.translationX, width, scale.value)',
    'boundPhotoPan(panY.value + e.translationY, height, scale.value)',
    'pointerEvents="none"',
  ]) assert.ok(photo.includes(required), 'missing shared photo gesture safeguard: ' + required);
  // One native gesture completion owns photo movement. Retaining the legacy
  // parallel touch-end fallback here would advance twice for the same swipe.
  assert.doesNotMatch(detail, /onTouchEnd=\{finishFullscreenTouch\}/);
});
