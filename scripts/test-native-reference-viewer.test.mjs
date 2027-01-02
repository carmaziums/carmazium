import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import ts from 'typescript';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const native=resolve(root,'carmazium app/carmazium app/src');
const require=createRequire(import.meta.url);
const read=file=>readFileSync(resolve(native,file),'utf8');
const loaded=new Map();
function load(file){
  file=resolve(native,file);if(loaded.has(file))return loaded.get(file);
  const loadedModule={exports:{}};loaded.set(file,loadedModule.exports);
  const compiled=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  new Function('require','module','exports',compiled)(name=>{
    assert.ok(name.startsWith('.'),'Unexpected native or network dependency: '+name);
    const base=resolve(dirname(file),name);return load(base+(existsSync(base+'.ts')?'.ts':'.tsx'));
  },loadedModule,loadedModule.exports);return loadedModule.exports;
}
const bridge=load('lib/nativeDamageViewerBridge.ts');
const markerLayout=load('lib/damageMarkerLayout.ts');
const registry=load('lib/damageModelRegistry.ts');
const contract=load('lib/damageModelContract.ts');
const html=read('assets/3d/viewer-v2.html'),bundle=read('assets/3d/three-bundle.txt');
const context={window:{},console,TextDecoder,TextEncoder,URL,Blob,atob,btoa,ArrayBuffer,DataView,Uint8Array,Uint16Array,Uint32Array,Int8Array,Int16Array,Int32Array,Float32Array,Float64Array,setTimeout,clearTimeout,performance};
vm.createContext(context);vm.runInContext(bundle,context);
vm.runInContext(html.match(/<script id="reference-kernel">([\s\S]*?)<\/script>/)[1],context);
const {THREE,GLTFLoader}=context.window.__CARMAZIUM_THREE__;
const core=context.window.createCarMaziumReferenceKernel(THREE);
const definitions=Object.values(registry.DAMAGE_MODEL_DEFINITIONS);
const manifest=JSON.parse(readFileSync(resolve(root,'public/assets/3D/v2/manifest.json'),'utf8'));
const model=registry.getDamageModelById('motorcycle-v1');
const config=bridge.createNativeReferenceConfig(model,'test-motorcycle');
const tank=model.panels.find(panel=>panel.id==='tank');
const pin={id:'saved-damage-a',number:1,zone:'tank',point:{...tank.point},type:'DENT',hasPhoto:true,approximate:false,referenceSchemaVersion:2,referenceModelId:model.id};
const bytesFor=id=>readFileSync(resolve(native,'assets/3d/v2',id+'.glb'));
const arrayBuffer=bytes=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
const scenes=new Map();
function actualScene(id){if(!scenes.has(id))scenes.set(id,new Promise((resolve,reject)=>new GLTFLoader().parse(arrayBuffer(bytesFor(id)),'',resolve,reject)).then(gltf=>{gltf.scene.updateMatrixWorld(true);return gltf.scene;}));return scenes.get(id);}
const envelope=(type,values={})=>JSON.stringify({...config,type,threeRevision:'169',stateRevision:0,...values});

test('legacy HTML, Three169 bundle, decoder and three legacy GLBs remain byte-identical',()=>{
  const frozen={
    'viewer.html':'fae498244c10255a925ce2d0f5600f21ae7b3094eed2eff7feba4a8982159475',
    'three-bundle.txt':'4eab62d9f4a743443fd84cfe213cff3d18c2c755eb71f0b2544a85125369ed44',
    'meshopt-decoder.txt':'3c74ed01e70300aa676d4f1c272361f16427e2184625ad3a541877f38b42025a',
    'sedan.glb':'0c7da1ca42e5aec7e30850c4b8ebaf5b90c4e3fb68039161c9de99ea2b3d6065',
    'hatchback.glb':'8d2169f9b7e8a1307d253ca37a55fcb066bf6c78173ac8f5fa09b25fec0de538',
    'suv.glb':'75d116b88cfd40bc89e3c1f020fb84af6675459600f7ace4a0237271953b6801',
  };
  for(const [file,hash]of Object.entries(frozen))assert.equal(createHash('sha256').update(readFileSync(resolve(native,'assets/3d',file))).digest('hex'),hash,file);
  assert.equal(THREE.REVISION,'169');
  assert.equal(read('lib/damageMarkers.ts'),readFileSync(resolve(root,'src/lib/damageMarkers.ts'),'utf8'));
});

test('actual bundled Three169 decodes and validates all20 frozen native assets and semantic first hits',async()=>{
  assert.equal(definitions.length,20);
  for(const definition of definitions){
    const config=bridge.createNativeReferenceConfig(definition,'asset-'+definition.id);
    const bytes=bytesFor(definition.id);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),definition.sha256);
    assert.equal(core.validConfig(config),true);
    core.validateGlb(config,arrayBuffer(bytes));
    const scene=await actualScene(definition.id);core.validateScene(config,scene);
    const probes=manifest.models.find(item=>item.id===definition.id).rayProbes;
    for(const probe of probes){
      const ray=new THREE.Raycaster(new THREE.Vector3(...probe.origin),new THREE.Vector3(...probe.direction).normalize());
      const hit=ray.intersectObject(scene,true)[0];assert.ok(hit,definition.id+': '+probe.panelId);
      const tap=core.surfaceHit(config,hit.object,hit.point);assert.ok(tap);
      assert.equal(tap.zoneId,probe.panelId);assert.equal(tap.referenceSchemaVersion,2);assert.equal(tap.referenceModelId,definition.id);
      assert.equal(tap.view,definition.panels.find(panel=>panel.id===probe.panelId).view);
      assert.ok(core.pointToWorld(config,tap.point).distanceTo(hit.point)<1e-5);
    }
  }
});

test('all20 camera frames fit every projected corner on narrow, portrait and wide viewports',async()=>{
  for(const definition of definitions){
    const config=bridge.createNativeReferenceConfig(definition,'fit-'+definition.id);
    const bounds=core.validateScene(config,await actualScene(definition.id));
    for(const aspect of [320/280,320/500,390/360,1200/450])for(const direction of [[1,.65,1.1],[0,.24,1],[-1,.2,0],[1,.2,0],[0,.24,-1],[0,1,.001]]){
      const fitted=core.fitCamera(bounds,aspect,40,new THREE.Vector3(...direction));
      const camera=new THREE.PerspectiveCamera(40,aspect,.01,1000);camera.position.copy(fitted.position);camera.lookAt(fitted.target);camera.updateMatrixWorld(true);
      for(const x of [bounds.min.x,bounds.max.x])for(const y of [bounds.min.y,bounds.max.y])for(const z of [bounds.min.z,bounds.max.z]){
        const point=new THREE.Vector3(x,y,z).project(camera);
        assert.ok(Math.abs(point.x)<=1/1.18+1e-5&&Math.abs(point.y)<=1/1.18+1e-5,definition.id+' clips its bounds');
        assert.ok(point.z>-1&&point.z<1);
      }
    }
  }
});

test('real motorcycle/transporter gaps remain visible while intervening triangles hide rear points',async()=>{
  for(const id of ['motorcycle-v1','hgv-transporter-v1']){
    const definition=registry.getDamageModelById(id),scene=await actualScene(id);
    const [minX,minY,minZ]=definition.bounds.min,[width,height,length]=definition.bounds.size,maxX=definition.bounds.max[0];
    let gap=false,hidden=false;
    for(const slope of [0,.35,.7])for(let yi=1;yi<20&&!(gap&&hidden);yi++)for(let zi=1;zi<40&&!(gap&&hidden);zi++){
      const originX=maxX+width*3;
      const origin=new THREE.Vector3(originX,minY+height*yi/20+(originX-(minX+width/2))*slope,minZ+length*zi/40);
      const hits=new THREE.Raycaster(origin,new THREE.Vector3(-1,-slope,0).normalize()).intersectObject(scene,true);if(!hits.length)continue;
      const camera=new THREE.PerspectiveCamera(45,1,.01,1000);camera.position.copy(origin);camera.lookAt(hits[0].point);camera.updateMatrixWorld(true);
      if(hits[0].point.x<maxX-width*.35){assert.equal(core.pointVisible(scene,camera,hits[0].point),true,id+' hid an open-frame hit');gap=true;}
      const behind=hits.find(hit=>hit.distance>hits[0].distance+.05);
      if(behind){assert.equal(core.pointVisible(scene,camera,behind.point),false,id+' showed a point through a mesh');hidden=true;}
    }
    assert.ok(gap&&hidden,id+' must exercise both cases');
  }
});

test('runtime rejects wrong ancestry, revision, transforms, geometry and coordinate frames',async()=>{
  const scene=(await actualScene(model.id)).clone(true);let mesh;
  scene.traverse(item=>{if(item.isMesh&&core.zoneForMesh(config,item)?.id==='tank')mesh=item;});assert.ok(mesh);
  const owner=mesh.userData.damageZoneId?mesh:mesh.parent;
  owner.userData.assetRevision=9;assert.equal(core.surfaceHit(config,mesh,core.pointToWorld(config,pin.point)),null);
  assert.throws(()=>core.validateScene(config,scene),/semantic/);owner.userData.assetRevision=1;
  scene.scale.x=1.1;assert.throws(()=>core.validateScene(config,scene),/dimensions|orientation/);scene.scale.x=1;
  assert.equal(core.surfaceHit(config,mesh,new THREE.Vector3(100,0,0)),null);
  mesh.geometry=mesh.geometry.clone();mesh.geometry.getAttribute('normal').setX(0,NaN);
  assert.throws(()=>core.validateScene(config,scene),/geometry/);
});

test('geometry loading refuses external resources and malformed binary lengths',()=>{
  const bytes=bytesFor(model.id),data=arrayBuffer(bytes);
  const truncated=data.slice(0,-4);assert.throws(()=>core.validateGlb(config,truncated),/bytes/);
  const jsonLength=bytes.readUInt32LE(12),json=JSON.parse(bytes.subarray(20,20+jsonLength).toString());json.buffers[0].uri='https://invalid.example/model.bin';
  let jsonBytes=Buffer.from(JSON.stringify(json));jsonBytes=Buffer.concat([jsonBytes,Buffer.alloc((4-jsonBytes.length%4)%4,32)]);
  const tail=bytes.subarray(20+jsonLength),rewritten=Buffer.alloc(20+jsonBytes.length+tail.length);
  bytes.copy(rewritten,0,0,20);rewritten.writeUInt32LE(rewritten.length,8);rewritten.writeUInt32LE(jsonBytes.length,12);jsonBytes.copy(rewritten,20);tail.copy(rewritten,20+jsonBytes.length);
  assert.throws(()=>core.validateGlb({...config,byteSize:rewritten.length},arrayBuffer(rewritten)),/External/);
});

test('ordered64KB transfer reconstructs every exact native GLB and cannot finish twice',()=>{
  for(const definition of definitions){
    const config=bridge.createNativeReferenceConfig(definition,'transfer-'+definition.id),bytes=bytesFor(definition.id);
    let delivered=0,errors=0;
    const transfer=core.createTransfer(config,buffer=>{delivered++;assert.deepEqual(Buffer.from(buffer),bytes);},()=>errors++);
    const chunks=bridge.nativeReferenceChunks(bytes.toString('base64'),definition.byteSize);
    assert.ok(chunks.every(chunk=>chunk.length<=65536));
    assert.equal(transfer.beginModel(config.sessionId,chunks.length),true);
    chunks.forEach((chunk,index)=>assert.equal(transfer.appendModelChunk(config.sessionId,index,chunk),true));
    assert.equal(transfer.finishModel(config.sessionId),true);assert.equal(transfer.finishModel(config.sessionId),false);
    assert.equal(delivered,1);assert.equal(errors,0);
  }
});

test('stale sessions, missing/duplicate chunks and disposed transfers cannot install a model',()=>{
  const chunks=bridge.nativeReferenceChunks(bytesFor(model.id).toString('base64'),model.byteSize);
  for(const failure of ['missing','duplicate','disposed','stale']){
    let delivered=0,errors=0;const transfer=core.createTransfer(config,()=>delivered++,()=>errors++);
    transfer.beginModel(config.sessionId,chunks.length);
    if(failure==='disposed')transfer.dispose();
    const session=failure==='stale'?'old-session':config.sessionId;
    const count=failure==='missing'?chunks.length-1:chunks.length;
    for(let index=0;index<count;index++)transfer.appendModelChunk(session,index,chunks[index]);
    if(failure==='duplicate')transfer.appendModelChunk(session,0,chunks[0]);
    transfer.finishModel(session);assert.equal(delivered,0);
    assert.equal(errors,failure==='missing'||failure==='duplicate'?1:0);
  }
});

test('gesture state excludes return-to-start drags, multi-touch, cancellation, capture loss and secondary buttons',()=>{
  const gesture=new core.SurfaceGesture();assert.equal(gesture.consume(),false);
  gesture.begin(1,0,0);gesture.end(1,2,2);gesture.lostCapture(1);assert.equal(gesture.consume(),true);assert.equal(gesture.consume(),false);
  gesture.begin(1,0,0);gesture.move(1,20,0);gesture.end(1,0,0);assert.equal(gesture.consume(),false);
  gesture.begin(1,0,0);gesture.begin(2,0,0);gesture.end(2,0,0);gesture.end(1,0,0);assert.equal(gesture.consume(),false);
  gesture.begin(1,0,0);gesture.cancel();gesture.end(1,0,0);assert.equal(gesture.consume(),false);
  gesture.begin(1,0,0);gesture.lostCapture(1);gesture.end(1,0,0);assert.equal(gesture.consume(),false);
  gesture.begin(1,0,0,2);gesture.end(1,0,0);assert.equal(gesture.consume(),false);
});

test('native bridge validates session, runtime, model, revision, canonical view and exact point provenance',()=>{
  assert.equal(bridge.parseNativeReferenceMessage(envelope('viewerReady'),config,[pin]).type,'viewerReady');
  for(const patch of [{sessionId:'old'},{schemaVersion:1},{modelId:'sedan-v1'},{assetRevision:9},{threeRevision:'184'}])assert.equal(bridge.parseNativeReferenceMessage(envelope('modelReady',patch),config,[pin]),null);
  const tap={zoneId:'tank',view:tank.view,point:{...pin.point},referenceSchemaVersion:2,referenceModelId:model.id};
  assert.deepEqual(bridge.parseNativeReferenceMessage(envelope('surfaceTap',tap),config,[pin]).tap,tap);
  for(const patch of [{zoneId:'imaginary-panel'},{view:'INTERIOR'},{point:{fx:NaN,fy:.5,fz:.5}},{point:{fx:-.0000001,fy:.5,fz:.5}},{point:{fx:1.0000001,fy:.5,fz:.5}},{referenceModelId:'sedan-v1'},{referenceSchemaVersion:null},{stateRevision:1}])assert.equal(bridge.parseNativeReferenceMessage(envelope('surfaceTap',{...tap,...patch}),config,[pin]),null);
});

test('only bound genuine pins and current projection revisions reach the native overlay',()=>{
  const duplicates=[pin,{...pin}];assert.deepEqual(bridge.nativeReferencePins(duplicates,model.id),[]);
  assert.deepEqual(bridge.nativeReferencePins([{...pin,referenceModelId:'sedan-v1'}],model.id),[]);
  assert.deepEqual(bridge.nativeReferencePins([{...pin,zone:'imaginary-panel'}],model.id),[]);
  assert.deepEqual(bridge.nativeReferencePins([{...pin,point:{fx:null,fy:.5,fz:.5}}],model.id),[]);
  const positions=[{id:pin.id,x:25,y:40,visible:true}];
  assert.deepEqual(bridge.parseNativeReferenceMessage(envelope('zonePositions',{positions}),config,[pin]),{type:'zonePositions',positions});
  for(const invalid of [[{...positions[0],id:'invented'}],[...positions,...positions],[{...positions[0],x:Infinity}],[{...positions[0],visible:'yes'}]])assert.equal(bridge.parseNativeReferenceMessage(envelope('zonePositions',{positions:invalid}),config,[pin]),null);
  assert.equal(bridge.parseNativeReferenceMessage(envelope('zonePositions',{positions,stateRevision:0}),config,[pin],1),null);
});

test('HTML composition and commands preserve literal data without accidental script replacement',()=>{
  const special='window.test="$& $` $\'";';
  const output=bridge.composeNativeReferenceHtml(html,special,config);assert.ok(output.includes(special));
  assert.equal(output.includes('/*__THREE_BUNDLE__*/'),false);assert.ok(output.includes('"sessionId":"test-motorcycle"'));
  assert.throws(()=>bridge.composeNativeReferenceHtml('missing placeholders',bundle,config));
  const captured=[];const script=bridge.nativeReferenceCommand(config,'setState',{label:'</script>\u2028$&'});
  vm.runInNewContext(script,{window:{CMReference:{setState:(...args)=>captured.push(args)}}});
  assert.equal(captured[0][0],config.sessionId);assert.equal(captured[0][1].label,'</script>\u2028$&');assert.equal(script.includes('</script>'),false);
});

test('selected asset cache is bounded, shares in-flight reads and retries a rejected load',async()=>{
  const cache=bridge.createNativeReferenceAssetCache(2);let reads=0;
  const first=cache.get('bike',async()=>{reads++;return 'bike-bytes';});assert.equal(cache.get('bike',()=>{throw Error('double read');}),first);
  assert.equal(await first,'bike-bytes');assert.equal(reads,1);
  await cache.get('van',async()=>'van');await cache.get('truck',async()=>'truck');assert.equal(cache.size,2);
  await cache.get('bike',async()=>{reads++;return 'new bike';});assert.equal(reads,2);
  await assert.rejects(cache.get('broken',async()=>{throw Error('disk unavailable');}));
  assert.equal(await cache.get('broken',async()=>'retry success'),'retry success');assert.ok(cache.size<=2);
});

function sourceFile(path){return ts.createSourceFile(path,read(path),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);}
function find(source,predicate){const found=[];function walk(node){if(predicate(node))found.push(node);ts.forEachChild(node,walk);}walk(source);return found;}
function evaluate(code,scope){const loadedModule={exports:{}};const compiled=ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;new Function('module','exports','require',...Object.keys(scope),compiled)(loadedModule,loadedModule.exports,require,...Object.values(scope));return loadedModule.exports;}

test('actual native dispatcher keeps legacy selection separate and never substitutes a legacy shape for schema2',()=>{
  const source=sourceFile('components/damage/ThreeDVehicleViewer.tsx');
  const declaration=find(source,node=>ts.isFunctionDeclaration(node)&&node.name?.text==='ThreeDVehicleViewer')[0];
  const legacy=load('lib/damageModel.ts');
  const {ThreeDVehicleViewer}=evaluate(declaration.getText(source),{damageSchemaKind:contract.damageSchemaKind,getDamageModelDefinition:registry.getDamageModelDefinition,
    selectDamageModel:legacy.selectDamageModel,ReferenceVehicleViewer:'V2',ReferenceViewerUnavailable:'Unavailable',ThreeDVehicleViewerInstance:'Legacy'});
  for(const version of [undefined,null,1])assert.equal(ThreeDVehicleViewer({pins:[],damageSchemaVersion:version,damageModelId:'motorcycle-v1',bodyTypeLabel:'ESTATE'}).props.model,'hatchback');
  const versioned=ThreeDVehicleViewer({pins:[pin],damageSchemaVersion:2,damageModelId:model.id,bodyTypeLabel:'SEDAN'});
  assert.equal(versioned.type,'V2');assert.equal(versioned.props.model.id,'motorcycle-v1');
  for(const version of [0,3,NaN])assert.equal(ThreeDVehicleViewer({pins:[],damageSchemaVersion:version,damageModelId:model.id}).type,'Unavailable');
  for(const id of [undefined,'','unknown-v1',null]){const result=ThreeDVehicleViewer({pins:[],damageSchemaVersion:2,damageModelId:id});assert.equal(result.type,'Unavailable');assert.equal(result.props.manualOnly,id===null);}
});

function componentHarness({editable=true,definition=model,initialPins=[pin],assetCache}={}){
  const source=sourceFile('components/damage/ReferenceVehicleViewer.tsx');
  const component=find(source,node=>ts.isFunctionDeclaration(node)&&node.name?.text==='ReferenceViewerInstance')[0];
  const stylesDeclaration=find(source,node=>ts.isVariableDeclaration(node)&&node.name.getText(source)==='styles')[0];
  const colors=new Proxy({},{get:(_,key)=>String(key)}),fonts=new Proxy({},{get:(_,key)=>String(key)});
  const styles=evaluate('module.exports='+stylesDeclaration.initializer.getText(source),{StyleSheet:{create:value=>value,absoluteFillObject:{}},Colors:colors,palettes:{light:colors},FontFamily:fonts,FontSize:fonts});
  const slots=[];let cursor=0,effects=[],layout=[],dirty=false,tree,laidOut=false;const injected=[],taps=[],locks=[],selected=[],invalidated=[],invalidatedShells=[];
  const webview={injectJavaScript:script=>injected.push(script)};
  const asset=(()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};})();
  const queueEffect=(effect,deps,queue)=>{const index=cursor++;if(!slots[index]?.deps?.every((value,i)=>Object.is(value,deps[i]))){const old=slots[index];slots[index]={deps};queue.push(()=>{old?.cleanup?.();slots[index].cleanup=effect();});}};
  const hooks={useRef(initial){const index=cursor++;slots[index]??={current:initial};return slots[index];},useState(initial){const index=cursor++;slots[index]??={value:typeof initial==='function'?initial():initial};return[slots[index].value,action=>{slots[index].value=typeof action==='function'?action(slots[index].value):action;dirty=true;}];},useMemo(fn,deps){const index=cursor++;if(!slots[index]?.deps?.every((value,i)=>Object.is(value,deps[i])))slots[index]={deps,value:fn()};return slots[index].value;},useCallback(fn,deps){return hooks.useMemo(()=>fn,deps);},useEffect:(effect,deps)=>queueEffect(effect,deps,effects),useLayoutEffect:(effect,deps)=>queueEffect(effect,deps,layout)};
  const setLocked=value=>locks.push(value);
  const scope={...hooks,styles,...bridge,...markerLayout,View:'View',Text:'Text',TouchableOpacity:'Button',WebView:'WebView',Ionicons:'Icon',ActivityIndicator:'Spinner',StyleSheet:{absoluteFillObject:{}},Colors:colors,palettes:{light:colors},
    VIEWS:[['overview','Fit'],['front','Front'],['top','Top']],useScrollLockStore:selector=>selector({setLocked}),
    AppState:{currentState:'active',addEventListener:()=>({remove(){}})},loadShell:async()=>({template:html,bundle}),loadModel:()=>assetCache?assetCache.get(definition.id,()=>asset.promise):asset.promise,
    invalidateModel:(id,request)=>{invalidated.push({id,request});assetCache?.invalidate(id,request);},invalidateShell:request=>invalidatedShells.push(request),
    setTimeout:()=>1,clearTimeout(){}};
  const Instance=evaluate(component.getText(source)+'\nmodule.exports=ReferenceViewerInstance;',scope);
  const boundConfig=definition===model?config:bridge.createNativeReferenceConfig(definition,'test-'+definition.id);
  let props={model:definition,config:boundConfig,retry(){},pins:initialPins,onDamagePinPress:id=>selected.push(id),...(editable?{onReferenceSurfaceTap:tap=>taps.push(tap)}:{})};
  function nodes(){const all=[];function walk(value){if(Array.isArray(value))return value.forEach(walk);if(value?.props){all.push(value);walk(value.props.children);}}walk(tree);return all;}
  function render(patch){if(patch)props={...props,...patch};for(let attempt=0;attempt<8;attempt++){cursor=0;effects=[];layout=[];dirty=false;tree=Instance(props);const view=nodes().find(node=>node.type==='WebView');if(view)view.props.ref.current=webview;layout.forEach(effect=>effect());effects.forEach(effect=>effect());if(!laidOut){laidOut=true;nodes().find(node=>node.props.onLayout).props.onLayout({nativeEvent:{layout:{width:320,height:280}}});}if(!dirty)return tree;}throw Error('Native viewer did not settle');}
  return{render,nodes,injected,taps,locks,asset,selected,invalidated,invalidatedShells,get props(){return props;},envelope:(type,values={})=>JSON.stringify({...boundConfig,type,threeRevision:'169',stateRevision:0,...values}),async flush(){await new Promise(done=>setImmediate(done));render();},message(data){nodes().find(node=>node.type==='WebView').props.onMessage({nativeEvent:{data}});},unmount(){slots.forEach(slot=>slot.cleanup?.());}};
}

test('actual native component waits for the bound transfer, rejects stale taps and exposes44px controls/pins',async()=>{
  const harness=componentHarness();harness.render();await harness.flush();
  harness.message(envelope('modelReady'));assert.equal(harness.nodes().some(node=>node.props.accessibilityLabel?.startsWith('Damage 1.')),false);
  harness.message(envelope('viewerReady'));harness.asset.resolve(bytesFor(model.id).toString('base64'));await harness.flush();
  const calls=[];const api=new Proxy({},{get:(_,name)=>(...args)=>calls.push({name,args})});for(const script of harness.injected)vm.runInNewContext(script,{window:{CMReference:api}});
  assert.ok(calls.some(call=>call.name==='beginModel'));assert.ok(calls.some(call=>call.name==='finishModel'));assert.ok(calls.every(call=>call.args[0]===config.sessionId));
  const tap={zoneId:'tank',view:tank.view,point:{...pin.point},referenceSchemaVersion:2,referenceModelId:model.id};
  harness.message(envelope('surfaceTap',tap));assert.equal(harness.taps.length,0);
  harness.message(envelope('modelReady'));await harness.flush();
  harness.message(envelope('surfaceTap',{...tap,sessionId:'stale'}));assert.equal(harness.taps.length,0);
  harness.message(envelope('surfaceTap',tap));assert.deepEqual(harness.taps,[tap]);
  harness.message(envelope('zonePositions',{positions:[{id:pin.id,x:50,y:50,visible:true}]}));await harness.flush();
  const pinButton=harness.nodes().find(node=>node.props.accessibilityLabel?.startsWith('Damage 1.'));assert.ok(pinButton);
  assert.equal(pinButton.props.style[0].width,44);assert.equal(pinButton.props.style[0].height,44);
  for(const button of harness.nodes().filter(node=>node.type==='Button'&&node.props.style?.minHeight))assert.ok(button.props.style.minHeight>=44&&button.props.style.minWidth>=44);
  harness.render({pins:[{...pin,point:{fx:.5,fy:.5,fz:.5}}]});assert.equal(harness.nodes().some(node=>node.props.accessibilityLabel?.startsWith('Damage 1.')),false);
  harness.message(envelope('zonePositions',{positions:[{id:pin.id,x:50,y:50,visible:true}]}));await harness.flush();assert.equal(harness.nodes().some(node=>node.props.accessibilityLabel?.startsWith('Damage 1.')),false);
  harness.unmount();assert.equal(harness.locks.at(-1),false);
});

test('read-only native component never invokes a surface editor and failure clears projections while keeping props',async()=>{
  const harness=componentHarness({editable:false});harness.render();await harness.flush();harness.message(envelope('viewerReady'));
  harness.asset.resolve(bytesFor(model.id).toString('base64'));await harness.flush();harness.message(envelope('modelReady'));await harness.flush();
  harness.message(envelope('surfaceTap',{zoneId:'tank',view:tank.view,point:pin.point,referenceSchemaVersion:2,referenceModelId:model.id}));assert.equal(harness.taps.length,0);
  harness.message(envelope('zonePositions',{positions:[{id:pin.id,x:50,y:50,visible:true}]}));await harness.flush();
  harness.message(envelope('viewerError',{code:'CONTEXT_LOST'}));await harness.flush();
  assert.equal(harness.nodes().some(node=>node.props.accessibilityLabel?.startsWith('Damage 1.')),false);
  assert.ok(harness.nodes().some(node=>node.props.accessibilityLabel==='Retry loading the 3D vehicle reference'));
  assert.equal(harness.locks.at(-1),false);harness.unmount();
});

test('unmounted native generation cannot inject a late asset into its replacement',async()=>{
  const harness=componentHarness();harness.render();await harness.flush();harness.message(envelope('viewerReady'));harness.unmount();
  const count=harness.injected.length;harness.asset.resolve(bytesFor(model.id).toString('base64'));await harness.flush();assert.equal(harness.injected.length,count);
});

test('native invalid-byte cache eviction is selected-key and request-generation scoped',async()=>{
  const cache=bridge.createNativeReferenceAssetCache(2);
  const rejectedBytes=cache.get('selected',async()=>'invalid bytes');
  const other=cache.get('other',async()=>'other valid bytes');
  await Promise.all([rejectedBytes,other]);
  assert.equal(cache.invalidate('selected',rejectedBytes),true);
  const replacement=cache.get('selected',async()=>'valid replacement');
  assert.notEqual(replacement,rejectedBytes);
  assert.equal(cache.invalidate('selected',rejectedBytes),false);
  assert.equal(cache.get('other',async()=>assert.fail('Another model was evicted')),other);
  assert.equal(cache.get('selected',async()=>assert.fail('Replacement was evicted')),replacement);
  assert.equal(await replacement,'valid replacement');
});

test('actual native invalid-byte failure evicts its model so retry reads fresh bytes and keeps evidence',async()=>{
  const cache=bridge.createNativeReferenceAssetCache(2);
  const other=cache.get('other',async()=>'unrelated cached model');
  const first=componentHarness({assetCache:cache});first.render();await first.flush();
  const before=JSON.stringify(first.props.pins);
  first.message(first.envelope('viewerReady'));first.asset.resolve('not base64');await first.flush();
  assert.equal(first.invalidated.length,1);assert.equal(first.invalidated[0].id,model.id);
  assert.equal(first.invalidatedShells.length,0);assert.equal(JSON.stringify(first.props.pins),before);
  assert.equal(cache.get('other',async()=>assert.fail('Unrelated model was evicted')),other);
  assert.ok(first.nodes().some(node=>node.props.accessibilityLabel==='Retry loading the 3D vehicle reference'));
  first.unmount();
  const retry=componentHarness({assetCache:cache});retry.render();await retry.flush();retry.message(retry.envelope('viewerReady'));
  retry.asset.resolve(bytesFor(model.id).toString('base64'));await retry.flush();
  retry.message(retry.envelope('modelReady'));await retry.flush();
  assert.equal(retry.invalidated.length,0);
  assert.equal(retry.nodes().some(node=>node.props.accessibilityLabel==='Retry loading the 3D vehicle reference'),false);
  assert.equal(JSON.stringify(retry.props.pins),before);retry.unmount();
});

test('actual native runtime model failure evicts validated-read bytes while context loss does not',async()=>{
  for(const code of ['MODEL_LOAD_FAILED','CONTEXT_LOST']){
    const harness=componentHarness();harness.render();await harness.flush();harness.message(harness.envelope('viewerReady'));
    harness.asset.resolve(bytesFor(model.id).toString('base64'));await harness.flush();
    harness.message(harness.envelope('modelReady'));await harness.flush();
    harness.message(harness.envelope('viewerError',{code}));await harness.flush();
    assert.equal(harness.invalidated.length,code==='MODEL_LOAD_FAILED'?1:0);
    harness.message(harness.envelope('viewerError',{code:'MODEL_LOAD_FAILED'}));await harness.flush();
    assert.equal(harness.invalidated.length,code==='MODEL_LOAD_FAILED'?1:0,'A failed generation must ignore later messages');
    assert.deepEqual(harness.props.pins,[pin]);harness.unmount();
  }
});

test('unmounted native invalid-byte response cannot evict a replacement generation',async()=>{
  const harness=componentHarness();harness.render();await harness.flush();harness.message(harness.envelope('viewerReady'));harness.unmount();
  harness.asset.resolve('invalid');await harness.flush();
  assert.equal(harness.invalidated.length,0);assert.equal(harness.invalidatedShells.length,0);
});

test('actual native 100-record transporter groups stay inside320px and every unchanged ID is selectable',async()=>{
  const definition=registry.getDamageModelById('hgv-transporter-v1'),panel=definition.panels[0];
  const pins=Array.from({length:100},(_,index)=>({id:`transporter-${String(index+1).padStart(3,'0')}`,number:index+1,
    zone:panel.id,point:{...panel.point},type:'DENT',hasPhoto:index%3===0,referenceSchemaVersion:2,referenceModelId:definition.id}));
  const before=JSON.stringify(pins),harness=componentHarness({editable:false,definition,initialPins:pins});
  harness.render({selectedDamageId:pins[99].id});await harness.flush();harness.message(harness.envelope('viewerReady'));
  harness.asset.resolve(bytesFor(definition.id).toString('base64'));await harness.flush();harness.message(harness.envelope('modelReady'));await harness.flush();
  harness.message(harness.envelope('zonePositions',{positions:pins.map(pin=>({id:pin.id,x:100,y:100,visible:true}))}));await harness.flush();
  const grouped=()=>harness.nodes().filter(node=>node.type==='Button'&&node.props.accessibilityLabel?.startsWith('100 overlapping'));
  assert.equal(grouped().length,1);
  const target=grouped()[0],style=Object.assign({},...target.props.style.filter(Boolean));
  assert.equal(style.width,44);assert.equal(style.height,44);assert.ok(style.left>=0&&style.left+44<=320);assert.ok(style.top>=0&&style.top+44<=280);
  assert.equal(target.props.accessibilityState.selected,true);
  for(const pin of pins){
    grouped()[0].props.onPress();harness.render();
    const entries=harness.nodes().filter(node=>node.type==='Button'&&node.props.accessibilityLabel?.startsWith('Select damage '));
    assert.equal(entries.length,100);assert.ok(entries.every(node=>node.props.style.minWidth>=44&&node.props.style.minHeight>=44));
    entries.find(node=>node.props.accessibilityLabel.startsWith(`Select damage ${pin.number}.`)).props.onPress();harness.render();
  }
  assert.deepEqual(harness.selected,pins.map(pin=>pin.id));assert.equal(JSON.stringify(pins),before);assert.equal(JSON.stringify(harness.props.pins),before);
  harness.unmount();
});
