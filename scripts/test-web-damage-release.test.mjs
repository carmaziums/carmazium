import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const viewer = read('src/components/listing/ThreeDVehicleViewer.tsx');
const mapper = read('src/components/listing/VehicleDamageMapper.tsx');
const wizard = read('src/components/listing/ListingWizard.tsx');
const buyer = read('src/app/buy-cars/[slug]/VehicleDetailsPageClient.tsx');
const backend = read('backend/src/damage/damage.service.ts');
const controller = read('backend/src/damage/damage.controller.ts');

test('website taps actual mesh surface, not only hotspot dots', () => {
  assert.match(viewer, /onSurfaceTap\?: \(tap: \{ zoneId: string; point: SurfacePoint \}\) => void/);
  assert.match(viewer, /onClick=\{onSurfaceTap \? handleMeshTap : undefined\}/);
  assert.match(viewer, /if \(event\.delta > 8\) return/);
  for (const key of ['fx','fy','fz']) assert.match(viewer, new RegExp(key + ': clampUnit'));
});
test('website edit form opens immediately below 3D model and supports camera, gallery, description and manual alternative', () => {
  assert.ok(mapper.indexOf('<ThreeDVehicleViewer\n') < mapper.indexOf('{/* Pending zone panel */}'));
  assert.ok(mapper.indexOf('{/* Pending zone panel */}') < mapper.indexOf('Choose area manually {manualOpen'));
  for (const match of [/capture="environment"/, /Take Photo/, />Gallery/, /Damage type/, /Description \(optional\)/, /Save & Add Another/, /aria-expanded=\{manualOpen\}/]) assert.match(mapper,match);
});
test('each damage report preserves independent UUID, accurate 3D point, type and durable photo', () => {
  for (const match of [/id: edited\?\.id \?\? crypto\.randomUUID\(\)/, /surfacePoint\?: SurfacePoint/, /photoUrl: pendingPhoto/, /type: pendingType/, /records\.map\(item => item\.id === edited\.id \? rec : item\)/]) assert.match(mapper,match);
  assert.match(mapper, /const preparedFile = await prepareImageForUpload\(file\)/);
  assert.match(mapper, /await uploadImage\(preparedFile, "listings", "damage"\)/);
  assert.match(mapper, /if \(!url\.startsWith\("https:\/\/"\)\) throw/);
  assert.match(mapper, /Continue without photo/);
  assert.doesNotMatch(mapper, /readAsDataURL|FileReader\(/);
});
test('wizard blocks navigation while seller has unfinished evidence and preserves manual corrections', () => {
  assert.match(mapper, /onPendingChange\?\.\(Boolean\(pendingZoneId\) \|\| uploading\)/);
  assert.match(mapper, /function blockUnfinishedEditor\(\): boolean/);
  assert.match(wizard, /onPendingChange=\{setDamageEntryPending\}/);
  assert.match(wizard, /const confirmDamageNavigation = \(\)/);
  assert.match(mapper, /aria-label=\{`Select damaged area:/);
  assert.match(mapper, /aria-label=\{`Remove damage/);
});
test('all listing modes serialize 3D damage reports and fail closed on damage-save failure', () => {
  assert.match(wizard, /const buildDamageDetections = \(\) => damageRecords\.map\(record => \(\{/);
  for (const match of [/id: record\.id,/, /part: record\.zone,/, /surfacePoint: record\.surfacePoint/, /imageUrl: record\.photoUrl\?\.startsWith\("https:\/\/"\)/]) assert.match(wizard,match);
  assert.equal((wizard.match(/const detections = buildDamageDetections\(\)/g)||[]).length,4);
  assert.match(wizard, /Damage evidence was not saved/);
  assert.match(wizard, /Damage details were not saved/);
});
test('public viewers render exact and approximate damage pins, not blanket plus buttons', () => {
  const vehicle = read('src/app/vehicle/[id]/VehicleDetailPageClient.tsx');
  const liveAuction = read('src/app/auctions/live/[id]/page.tsx');
  const helper = read('src/lib/damageMarkers.ts');
  assert.ok(!viewer.includes('function Hotspot('));
  assert.ok(!viewer.includes('!onSurfaceTap && ALL_ZONES.map'));
  assert.ok(viewer.includes('damagePins.map((pin, pinIndex) =>'));
  assert.ok(viewer.includes('{pin.number}'));
  assert.ok(viewer.includes('pin.approximate'));
  assert.ok(helper.includes('surfacePoint'));
  assert.ok(helper.includes('panelPoints'));
  assert.ok(buyer.includes('damagePins={buyerDamagePins}'));
  assert.ok(buyer.includes('buildBuyerDamagePins(damageRecords, listing?.bodyType)'));
  assert.ok(vehicle.includes('const positionedDamage = buildBuyerDamagePins(damageRecords, listing.bodyType)'));
  assert.ok(vehicle.includes('damagePins={positionedDamage}'));
  assert.ok(liveAuction.includes('damagePins={buyerDamagePins}'));
  assert.ok(liveAuction.includes('selectedDamageId={selectedDamageId}'));
  assert.ok(liveAuction.includes('onDamagePinPress={id =>'));
  assert.ok(mapper.includes('onSurfaceTap={handleSurfaceTap}'));
});

test('buyer can inspect individual seller-reported damage without editing it', () => {
  assert.match(buyer,/const \[selectedDamageId, setSelectedDamageId\]/);
  assert.match(buyer,/damagePins=\{buyerDamagePins\}/);
  assert.ok(buyer.includes('buildBuyerDamagePins(damageRecords, listing?.bodyType)'));
  assert.ok(read('src/lib/damageMarkers.ts').includes('record.coords?.surfacePoint'));
  assert.match(buyer,/No damage reported by the seller/);
});
test('server authenticates owner or authorized dealer role inside transaction; evidence photo URLs validated', () => {
  assert.match(controller,/SessionAuthGuard/);
  assert.match(backend,/sellerId/);
  assert.match(backend,/dealerStaff/);
  assert.match(backend,/\$transaction/);
  assert.match(backend,/validOwnerPrefix/);
  assert.match(backend,/validExistingUrl/);
  assert.match(backend,/BadRequestException\('Damage photo must belong to this listing\.'/);
});

test('failed existing damage load blocks website submission instead of replacing records with empty data',()=>{assert.match(wizard,/setDamageEditLoaded\(false\)/);assert.match(wizard,/if \(!Array.isArray\(damageData\)\) throw/);assert.match(wizard,/setDamageRecords\(mapped\)\s+setDamageEditLoaded\(true\)/);assert.match(wizard,/if \(editId && !damageEditLoaded\) return/);assert.match(wizard,/referenceBodyType: record.bodyType/);});

test('existing damage read is authenticated-ready, independent and retryable without resetting the form', () => {
  assert.match(wizard, /if \(!editId \|\| authLoading \|\| !user\?\.id\) return/);
  assert.match(wizard, /if \(!l \|\| l\.id !== editId\) throw/);
  assert.match(wizard, /getDamageRecords\(damageEditTarget\.editId\)/);
  assert.match(wizard, /\[damageEditTarget, damageRetryCount, editId, authLoading, user\?\.id\]/);
  assert.match(wizard, /onClick=\{\(\) => setDamageRetryCount\(count => count \+ 1\)\}/);
  assert.match(wizard, /\(!editId \|\| damageEditLoaded\) && \(/);
  assert.match(wizard, /No damage recorded\. If there is no damage to declare/);
});

test('damage API accepts an explicit empty result but rejects failures or malformed responses', async () => {
  const api = read('src/lib/listingApi.ts');
  const match = api.match(/export async function getDamageRecords\(listingId: string\): Promise<any\[\]> \{([\s\S]*?)\n\}/);
  assert.ok(match);
  const body = match[1].replace(/apiClient<\{ success: boolean; data: any\[\] \}>/, 'apiClient');
  const load = (response) => new Function('apiClient', 'listingId', 'return (async () => {' + body + '})()')(
    async (url, options) => {
      assert.equal(url, '/damage/listing-1');
      assert.equal(options.cache, 'no-store');
      if (response instanceof Error) throw response;
      return response;
    }, 'listing-1');
  assert.deepEqual(await load({ success: true, data: [] }), []);
  assert.deepEqual(await load({ success: true, data: [{ id: 'existing-damage' }] }), [{ id: 'existing-damage' }]);
  for (const invalid of [null, {}, { success: false, data: [] }, { success: true, data: null }, new Error('network failure')]) {
    await assert.rejects(load(invalid));
  }
});
