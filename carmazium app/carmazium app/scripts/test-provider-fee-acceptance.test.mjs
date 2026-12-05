import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { act, create } from 'react-test-renderer';
import ts from 'typescript';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const nativeRoot = path.resolve(import.meta.dirname, '..'), repo = path.resolve(nativeRoot, '../..');
const actor = '10000000-0000-4000-8000-000000000001', other = '20000000-0000-4000-8000-000000000001';
const document = (id = actor) => ({ version: 'provider-fees-2026-12-05-v3', sha256: 'a'.repeat(64), text: '9% commission plus processing fees. Provider bears retained refund fees.', expectedActorId: id, acceptance: null, settlementActivated: false });
const receipt = () => ({ id: '30000000-0000-4000-8000-000000000001', policyVersion: document().version, documentSha256: document().sha256, channel: 'WEB', acceptedAt: '2026-12-05T12:00:00.000Z' });
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
function harness(platform, enabled=true) {
    const state = { reads: 0, writes: [], currentActor: actor, get: async () => document(state.currentActor), put: async () => receipt() };
    const cache = new Map();
    const apiClient = async (url, request={}) => {
        if (!request.method) { state.reads++; return {data:await state.get()}; }
        state.writes.push({url,request,body:JSON.parse(request.body)}); return {data:await state.put()};
    };
    function load(filename) {
        filename=path.resolve(filename); if(cache.has(filename)) return cache.get(filename);
        const exports={};cache.set(filename,exports);
        const code=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText;
        function req(name) {
            if(name==='react')return React;
            if(name==='react/jsx-runtime')return jsx;
            if(name==='react-native')return {Text:'Text',View:'View',Switch:'Switch'};
            if(name.endsWith('/apiClient'))return {apiClient};
            if(name.endsWith('/providerPricingApi'))return {assertPricingScope:scope=>{if(scope.userId!==state.currentActor)throw Error('Scope changed');}};
            if(name.endsWith('/MarketplaceFields'))return {marketStyles:{card:{},body:{fontSize:16},title:{}},MarketButton:p=>React.createElement('Button',p)};
            if(name==='@/components/ui/Button')return {Button:p=>React.createElement('Button',p)};
            if(name==='@/lib/tradeMarketplace')return load(path.join(repo,'src/lib/tradeMarketplace.ts'));
            if(name.startsWith('.'))return load(path.resolve(path.dirname(filename),name)+'.ts');
            throw Error('Unexpected import '+name);
        }
        new Function('exports','require','process',code)(exports,req,{env:{NEXT_PUBLIC_TRADEXCHANGE_PROVIDER_FEE_ACCEPTANCE_ENABLED:enabled?'true':'false',EXPO_PUBLIC_TRADEXCHANGE_PROVIDER_FEE_ACCEPTANCE_ENABLED:enabled?'true':'false'}});
        return exports;
    }
    const source=platform==='web'?path.join(repo,'src/components/tradexchange/marketplace/ProviderFeeAcceptance.tsx'):path.join(nativeRoot,'src/components/tradexchange/NativeProviderFeeAcceptance.tsx');
    const Component=load(source)[platform==='web'?'ProviderFeeAcceptance':'NativeProviderFeeAcceptance'];
    let scope={userId:actor,selected:'dealer:owned-business',version:1};
    const props=()=>platform==='web'?{actorId:state.currentActor}:{scope,blocked:false};
    return {state,api:load(path.join(platform==='web'?repo:nativeRoot,'src/lib/tradeMarketplace.ts')),
        async mount(){let tree;await act(async()=>{tree=create(React.createElement(Component,props()))});return {
            tree,
            async switchActor(){state.currentActor=other;scope={...scope,userId:other,version:2};await act(async()=>tree.update(React.createElement(Component,props())));},
            async close(){await act(async()=>tree.unmount());}
        };}
    };
}
const text=tree=>JSON.stringify(tree.toJSON());
const button=(tree,label)=>tree.root.findAllByType('Button').find(n=>(n.props.label??n.props.children)===label);
async function press(tree,label,platform){const b=button(tree,label);await act(async()=>{await (platform==='web'?b.props.onClick():b.props.onPress());});}
async function check(tree,platform,value=true){await act(async()=>{if(platform==='web')tree.root.findByType('input').props.onChange({target:{checked:value}});else tree.root.findByType('Switch').props.onValueChange(value);});}
for(const platform of ['web','native']) {
    test(platform+': disabled feature neither displays nor fetches acceptance',async()=>{
        const h=harness(platform,false),v=await h.mount();assert.equal(v.tree.toJSON(),null);assert.equal(h.state.reads,0);await v.close();
    });
    test(platform+': requires deliberate consent and persists the exact actor/document/channel',async()=>{
        const h=harness(platform),v=await h.mount();
        assert.equal(button(v.tree,'Accept provider fee policy').props.disabled,true);
        await press(v.tree,'Accept provider fee policy',platform);assert.equal(h.state.writes.length,0);
        await check(v.tree,platform);await press(v.tree,'Accept provider fee policy',platform);
        assert.deepEqual(h.state.writes[0].body,{expectedActorId:actor,version:document().version,sha256:document().sha256,accepted:true,channel:platform==='web'?'WEB':'NATIVE'});
        if(platform==='native')assert.equal(h.state.writes[0].request.expectedActorId,actor);
        assert.match(text(v.tree),/acknowledgement is saved/);assert.match(text(v.tree),/activation remains separate/);await v.close();
    });
    test(platform+': a lost acceptance response requires status reload, with no automatic repeat',async()=>{
        const h=harness(platform);h.state.put=async()=>{throw Error('Lost response');};const v=await h.mount();
        await check(v.tree,platform);await press(v.tree,'Accept provider fee policy',platform);
        assert.match(text(v.tree),/could not be confirmed/);assert.equal(h.state.writes.length,1);
        assert.equal(button(v.tree,'Accept provider fee policy'),undefined);
        h.state.get=async()=>({...document(),acceptance:receipt()});
        await press(v.tree,'Reload fee acknowledgement',platform);assert.match(text(v.tree),/acknowledgement is saved/);
        assert.equal(h.state.writes.length,1);await v.close();
    });
    test(platform+': stale account reads cannot display or authorise the next account',async()=>{
        const h=harness(platform),wait=deferred();h.state.get=()=>wait.promise;
        const v=await h.mount();h.state.get=async()=>document(other);await v.switchActor();
        await act(async()=>wait.resolve(document(actor)));await check(v.tree,platform);await press(v.tree,'Accept provider fee policy',platform);
        assert.equal(h.state.writes[0].body.expectedActorId,other);await v.close();
    });
    test(platform+': duplicate button callbacks make one in-flight write',async()=>{
        const h=harness(platform),wait=deferred();h.state.put=()=>wait.promise;const v=await h.mount();await check(v.tree,platform);
        const b=button(v.tree,'Accept provider fee policy'),callback=platform==='web'?b.props.onClick:b.props.onPress;
        await act(async()=>{callback();callback();});assert.equal(h.state.writes.length,1);
        await act(async()=>wait.resolve(receipt()));await v.close();
    });
    test(platform+': rejects mismatched returned receipts and unknown activation state',async()=>{
        const h=harness(platform);
        for(const bad of [{...document(),version:'provider-processing-2026-12-05-v1'},{...document(),expectedActorId:other},{...document(),settlementActivated:true},{...document(),acceptance:undefined},{...document(),acceptance:{...receipt(),documentSha256:'b'.repeat(64)}}])assert.throws(()=>h.api.checkedFeeDisclosure(bad,actor));
        h.state.put=async()=>({...receipt(),policyVersion:'other'});const v=await h.mount();
        await check(v.tree,platform);await press(v.tree,'Accept provider fee policy',platform);assert.match(text(v.tree),/could not be confirmed/);await v.close();
    });
}
