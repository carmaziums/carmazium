import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import ts from 'typescript';
const src=new URL('../carmazium app/carmazium app/src/',import.meta.url);
const read=p=>readFileSync(new URL(p,src),'utf8');
const loadedModules=new Map();
function load(file){const url=new URL(file,src);if(loadedModules.has(url.href))return loadedModules.get(url.href);const m={exports:{}};loadedModules.set(url.href,m.exports);const code=ts.transpileModule(read(url),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;new Function('require','module','exports',code)(name=>{assert.ok(name.startsWith('.'),'Only actual local pure helpers are allowed');const base=new URL(name,url);for(const extension of ['.ts','.tsx']){const candidate=new URL(base.href+extension);if(existsSync(candidate))return load(candidate);}throw Error('Missing dependency: '+name);},m,m.exports);return m.exports;}
const filters=load('components/filters/auctionFilters.ts');
const {formatPrice}=load('data/listings.ts');
test('decimal-string auction prices preserve thousands separators',()=>{assert.equal(formatPrice('38000'),'£38,000');assert.equal(formatPrice(28000),'£28,000');assert.equal(formatPrice(''),'Price unavailable');});
const zones=load('components/damage/damageZones.ts');
const records=load('lib/nativeDamageRecords.ts');
const markers=load('lib/damageMarkers.ts');
test('auction sorts compare current or starting bid without treating an unbid lot as free',()=>{const lots=[{id:'van',currentBid:0,startingBid:28000},{id:'car',currentBid:3500,startingBid:3000},{id:'small',currentBid:0,startingBid:1500}];assert.deepEqual([...lots].sort(filters.compareAuctions('bid_low')).map(x=>x.id),['small','car','van']);assert.deepEqual([...lots].sort(filters.compareAuctions('bid_high')).map(x=>x.id),['van','car','small']);assert.equal(filters.INITIAL_AUCTION_FILTERS.sortBy,'ending_soon');assert.equal(filters.AUCTION_SORT_OPTIONS.length,4);});
test('sort choices are exposed as a selectable menu, not only static text',()=>{const s=read('screens/main/LiveScreen.tsx');assert.match(s,/accessibilityLabel="Sort live auctions"/);assert.match(s,/AUCTION_SORT_OPTIONS.map/);assert.match(s,/sortBy: option.value/);});
test('two damage reports on one panel retain distinct IDs, photos and exact points',()=>{const base={zone:'Front Bumper',type:'SCRATCH',description:'Scuff',id:'a',imageUrl:'https://example.test/a.jpg',surfacePoint:{fx:.3,fy:.2,fz:.95}};const other={...base,id:'b',imageUrl:'https://example.test/b.jpg',surfacePoint:{fx:.7,fy:.2,fz:.94}};const saved=[base,other].map(records.damageEntryToRecord);assert.deepEqual(saved.map(r=>r.id),['a','b']);assert.deepEqual(saved.map(r=>r.imageUrl),[base.imageUrl,other.imageUrl]);assert.deepEqual(saved.map(r=>r.coords.surfacePoint),[base.surfacePoint,other.surfacePoint]);assert.deepEqual(saved.map(records.damageRecordToEntry).map(records.damageEntryToRecord),saved);assert.deepEqual(markers.buildBuyerDamagePins(saved).map(p=>p.point),[base.surfacePoint,other.surfacePoint]);});
test('no saved defects means no markers; manually selected areas are approximate',()=>{assert.deepEqual(markers.buildBuyerDamagePins([]),[]);const m=markers.buildBuyerDamagePins([{id:'a',part:'front-bumper'}]);assert.equal(m[0].approximate,true);});
test('read-only viewer retains verified pins/evidence during refresh and distinguishes unknown from no damage',()=>{const s=read('components/damage/BuyerDamageViewer.tsx');assert.match(s,/presentation.canRenderModel/);assert.match(s,/pins=\{presentation.pins\}/);assert.match(s,/presentation.reason/);assert.match(s,/presentation.canSayNoDamage/);assert.match(s,/status: 'error', value: retained/);assert.doesNotMatch(s,/hasError \|\| isLoading \? \[\] : records/);});
test('surface selection ignores dragging, multiple fingers, misses and read-only interactions',()=>{const h=read('assets/3d/viewer.html');assert.match(h,/start.moved \|\| touchPointers.size/);assert.match(h,/if\(!hit\) return/);assert.match(h,/if\(!_editable/);assert.match(h,/type:"surfaceTap",point/);});
test('native editor has durable photo and draft persistence and stops failed edit from overwriting records',()=>{
  const w=read('screens/sell/SellCarFlowScreen.tsx');
  assert.match(w,/prepareNativeDamageSave\(state.records, state, canonical.state\)/);
  assert.match(w,/restoreNativeDamageDraft\(store\)/);
  assert.match(w,/uploadImage\(uri,"damage"/);
  assert.match(w,/if \(!damageReady \|\| damageLoadFailed \|\| editLoading\)/);
  assert.match(w,/if \(damageEditorPending \|\| uploadingPhoto\)/);
  const original={id:'0192aed7-2634-7dc3-87af-a0f5b0afe981',part:'Unknown historic panel',type:'Stone chips  ',size:'LARGE',
    imageUrl:'https://example.test/original.jpg',coords:{x:25,y:40,view:'SIDE',referenceBodyType:'SUV',surfacePoint:{fx:.3,fy:.4,fz:.9},unknown:{retained:true}}};
  const state=records.restoreNativeDamageDraft({damageRecords:[original]});
  const resumed=records.restoreNativeDamageDraft(JSON.parse(JSON.stringify(records.nativeDamageDraftFields(state))));
  assert.deepEqual(records.prepareNativeDamageSave(resumed.records,resumed,resumed),{detections:[original]});
  assert.throws(()=>records.prepareNativeDamageSave(resumed.records,{...resumed,readOnlyReason:'Saved report failed to load'},resumed));
});

const models=load('lib/damageModel.ts');
test('native selects the same reference-model families as website',()=>{for(const [type,model] of Object.entries({SEDAN:'sedan',SPORTS_CAR:'sedan',HATCHBACK:'hatchback',ESTATE:'hatchback',STATION_WAGON:'hatchback',SUV:'suv',CROSSOVER:'suv',MPV:'suv',VAN:'suv',PICKUP_TRUCK:'suv'}))assert.equal(models.selectDamageModel(type),model);});
test('each family ships as a valid, independently decodable GLB asset',()=>{for(const name of ['sedan','hatchback','suv']){const b=readFileSync(new URL('assets/3d/'+name+'.glb',src));assert.equal(b.subarray(0,4).toString(),'glTF');assert.equal(b.readUInt32LE(8),b.length);assert.ok(b.length<16*1024*1024);const json=JSON.parse(b.subarray(20,20+b.readUInt32LE(12)).toString());assert.ok(json.extensionsRequired.includes('EXT_meshopt_compression'));}assert.match(read('assets/3d/viewer.html'),/setMeshoptDecoder/);});
test('auction details request damage via the specific auction context on native and website',()=>{assert.match(read('screens/vehicle/AuctionDetailScreen.tsx'),/loadReport: getAuctionDamageReport/);assert.match(read('screens/vehicle/AuctionDetailScreen.tsx'),/enabled: Boolean\(auctionId && auction\?\.id === auctionId\)/);const web=readFileSync(new URL('../src/app/auctions/live/[id]/page.tsx',import.meta.url),'utf8');assert.match(web,/getAuctionDamageReport\(auctionId\)/);assert.match(web,/currentDamageAuctionRef\.current === auctionId/);});

test('changing model family makes old exact positions approximate without destroying evidence',()=>{const record={id:'same-id',part:'front-bumper',imageUrl:'https://example.test/a.jpg',coords:{surfacePoint:{fx:.3,fy:.4,fz:.9},referenceBodyType:'SUV'}};assert.equal(markers.buildBuyerDamagePins([record],'HATCHBACK')[0].approximate,true);assert.equal(markers.buildBuyerDamagePins([record],'MPV')[0].approximate,false);assert.deepEqual(record.coords.surfacePoint,{fx:.3,fy:.4,fz:.9});const restored=records.damageRecordToEntry(record);assert.equal(records.damageEntryToRecord(restored).coords.referenceBodyType,'SUV');});
test('damage save failure stops native publication and retains retry identity',()=>{const w=read('screens/sell/SellCarFlowScreen.tsx');const editor=read('components/damage/SellerDamageEditor.tsx');const part=w.slice(w.indexOf('const damageSaved = await saveDamageRecords(newListingId)'),w.indexOf('// Publish auction listing'));assert.match(part,/if \(!damageSaved\) \{[\s\S]*?return;/);assert.match(w,/writeSnapshot = buildNativeSellerSavedDraft\(writeSnapshot, newListingId, writeState/);assert.match(w,/updateDraft\(writeSnapshot\)/);assert.match(w,/store.savedListingId/);assert.match(editor,/if \(photoFailed\) \{[\s\S]*?return;/);assert.match(w,/launchImageLibraryAsync/);assert.doesNotMatch(w,/requestCameraPermissionsAsync/);});
