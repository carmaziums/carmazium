import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as jsxRuntime from 'react/jsx-runtime';
const source = fs.readFileSync(new URL('../src/lib/dashboardWorkspace.ts', import.meta.url), 'utf8');
function load(saved = null, path = '/dashboard') {
    let stored = saved && JSON.stringify(saved);
    const module = { exports: {} };
    const window = {
        location: { pathname: path, assign: href => { window.destination = href; } },
        sessionStorage: { getItem: () => stored, setItem: (_, value) => { stored = value; } },
        alert: () => {},
    };
    vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
        { module, exports: module.exports, window, atob: text => Buffer.from(text, 'base64').toString() });
    return { ...module.exports, window };
}
const buyer = { id: 'a', role: 'BUYER', dealerProfile: { id: 'old', isVerified: false } };
const mixed = { id: 'a', role: 'DEALER', dealerProfile: { id: 'own', companyName: 'Own', isVerified: false },
    dealerStaffMemberships: [{ role: 'SALES_AGENT', dealerProfile: { id: 'employer', companyName: 'Employer', isVerified: true } }] };
test('private buyers with an old dealer profile remain personal', () => {
    const m = load(); assert.equal(m.selectedWorkspace(buyer).id, 'personal');
    assert.equal(m.availableWorkspaces(buyer).length, 1);
});
test('mixed accounts start personal and list authorised owned/employer choices', () => {
    const m = load(); assert.equal(m.selectedWorkspace(mixed).id, 'personal');
    assert.deepEqual(Array.from(m.availableWorkspaces(mixed), c => c.id), ['personal', 'dealer:own', 'dealer:employer']);
});
test('existing dedicated dealers retain their dashboard; new dealers can verify', () => {
    const m = load();
    assert.equal(m.selectedWorkspace({ ...mixed, dealerStaffMemberships: [] }).href, '/dashboard/dealer');
    assert.equal(m.selectedWorkspace({ id: 'a', role: 'DEALER' }).id, 'dealer');
});
test('invalid and another account selections are ignored', () => {
    assert.equal(load({ userId: 'other', id: 'dealer:employer' }).selectedWorkspace(mixed).id, 'personal');
    assert.equal(load({ userId: 'a', id: 'dealer:forged' }).selectedWorkspace(mixed).id, 'personal');
});
test('switching workspaces navigates without mutating the account role', () => {
    const m = load(); m.chooseWorkspace(mixed, 'dealer:employer');
    assert.equal(m.window.destination, '/dashboard/dealer');
    assert.equal(m.readWorkspaceSelection().id, 'dealer:employer');
    assert.equal(mixed.role, 'DEALER');
    m.chooseWorkspace(mixed, 'personal'); assert.equal(m.window.destination, '/dashboard/user');
});
test('personal deep links cannot inherit employer scope', () => {
    const m = load({ userId: 'a', id: 'dealer:employer' }, '/dashboard/user');
    assert.equal(m.workspaceRequestHeader()['X-Carmazium-Workspace'], 'personal');
});
test('stored work scope is bound to the token user and discarded after account changes', () => {
    const m = load({ userId: 'a', id: 'dealer:employer' }, '/dashboard/dealer');
    const token = id => 'header.' + Buffer.from(JSON.stringify({ sub: id })).toString('base64url') + '.signature';
    assert.equal(m.workspaceRequestHeader(token('a'))['X-Carmazium-Workspace'], 'dealer:employer');
    assert.equal(Object.keys(m.workspaceRequestHeader(token('other'))).length, 0);
});

const compatibilitySource = fs.readFileSync(new URL('../src/lib/workspaceCompatibility.ts', import.meta.url), 'utf8');
function compatibility(fetcher) {
 const module={exports:{}};
 vm.runInNewContext(ts.transpileModule(compatibilitySource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,
 {module,exports:module.exports,require:()=>({fetchWithRetry:fetcher})});
 return module.exports;
}
test('scoped operations require server workspace support and cache a confirmed context',async()=>{
 let calls=0;
 const m=compatibility(async(url,opts)=>{calls++;return {ok:true,json:async()=>({data:{version:1,workspace:opts.headers['X-Carmazium-Workspace']}})}});
 await m.ensureWorkspaceSupport('https://api.invalid','token','personal');
 await m.ensureWorkspaceSupport('https://api.invalid','token','personal');
 assert.equal(calls,1);
 await m.ensureWorkspaceSupport('https://api.invalid','token','dealer:employer');assert.equal(calls,2);
});
test('an older server or mismatched workspace fails closed before scoped operations',async()=>{
 const old=compatibility(async()=>({ok:false,status:404}));
 await assert.rejects(old.ensureWorkspaceSupport('https://api.invalid','token','dealer:employer'),/temporarily unavailable/);
 const wrong=compatibility(async()=>({ok:true,json:async()=>({data:{version:1,workspace:'personal'}})}));
 await assert.rejects(wrong.ensureWorkspaceSupport('https://api.invalid','token','dealer:employer'),/could not be confirmed/);
});

test('dedicated providers retain their operational home and may choose Personal',()=>{const m=load();const p={id:'p',role:'CONTRACTOR'};assert.equal(m.selectedWorkspace(p).href,'/dashboard/service');m.chooseWorkspace(p,'personal');assert.equal(m.selectedWorkspace(p).href,'/dashboard/user');});

function trading(m) {
 const source=fs.readFileSync(new URL('../src/lib/auctionWorkspacePermissions.ts',import.meta.url),'utf8'), module={exports:{}};
 vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{module,exports:module.exports,require:()=>m});
 return module.exports.auctionWorkspacePermissions;
}
const access={dealerProfileId:'employer',ownerUserId:'owner',isOwner:false,role:'SALES_AGENT',isVerified:true,permissions:['PLACE_BID','MANAGE_INVENTORY']};
test('a BUYER employee can bid in selected Work without changing personal role',()=>{
 const p={...mixed,role:'BUYER'}, m=load({userId:'a',id:'dealer:employer'});
 const result=trading(m)(p,access);
 assert.equal(result.businessUserId,'owner');assert.equal(result.canPlaceBid,true);
 assert.equal(result.canPayAuctionFee,false);assert.equal(p.role,'BUYER');
});
test('Personal never inherits business bid or payment controls, even for a registered dealer',()=>{
 const m=load({userId:'a',id:'personal'}), result=trading(m)(mixed,access);
 assert.equal(result.businessUserId,'a');assert.equal(result.isDealerWorkspace,false);
 assert.equal(result.canPlaceBid,false);assert.equal(result.canManageDealerInventory,false);
});
test('Finance Manager and stale business responses cannot acquire bidding permission',()=>{
 const m=load({userId:'a',id:'dealer:employer'}), permissions=trading(m);
 assert.equal(permissions(mixed,{...access,role:'FINANCE_MANAGER',permissions:['PAY_AUCTION_FEE']}).canPlaceBid,false);
 assert.equal(permissions(mixed,{...access,role:'FINANCE_MANAGER',permissions:['PAY_AUCTION_FEE']}).canPayAuctionFee,true);
 assert.equal(permissions(mixed,{...access,dealerProfileId:'own'}).canPlaceBid,false);
 assert.equal(permissions(mixed,{...access,isVerified:false}).canPlaceBid,false);
});

function renderWorkspaceBoundary(profile, saved, path) {
 const m=load(saved,path), module={exports:{}};
 const code=fs.readFileSync(new URL('../src/components/dashboard/WorkspaceBoundary.tsx',import.meta.url),'utf8');
 const mocks={'react':React,'react/jsx-runtime':jsxRuntime,'next/navigation':{usePathname:()=>path},'next/link':{default:({children,...props})=>React.createElement('a',props,children)},'@/context/AuthContext':{useAuth:()=>({profile})},'@/lib/dashboardWorkspace':m,'./WorkspaceSwitcher':{WorkspaceSwitcher:()=>React.createElement('span',null,'Workspace choice')}};
 vm.runInNewContext(ts.transpileModule(code,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,{module,exports:module.exports,require:name=>{if(!(name in mocks))throw Error(name);return mocks[name];}});
 return renderToStaticMarkup(React.createElement(module.exports.WorkspaceBoundary,null,'PRIVATE BUSINESS FORM'));
}
test('employee Work never mounts independent service setup, while owned Work retains it',()=>{
 const staff=renderWorkspaceBoundary(mixed,{userId:'a',id:'dealer:employer'},'/dashboard/partner');
 assert.match(staff,/Business owner settings/);assert.doesNotMatch(staff,/PRIVATE BUSINESS FORM/);
 assert.match(renderWorkspaceBoundary(mixed,{userId:'a',id:'dealer:own'},'/dashboard/partner'),/PRIVATE BUSINESS FORM/);
 assert.doesNotMatch(renderWorkspaceBoundary(mixed,{userId:'a',id:'personal'},'/dashboard/partner'),/PRIVATE BUSINESS FORM/);
});

test('service history and detail retain explicit business scope with token identity binding', () => {
  const token = id => 'header.' + Buffer.from(JSON.stringify({ sub: id })).toString('base64url') + '.signature';
  for (const path of ['/services/jobs', '/services/jobs/job-1']) {
    const m = load({ userId: 'a', id: 'dealer:employer' }, path);
    assert.equal(m.workspaceRequestHeader(token('a'))['X-Carmazium-Workspace'], 'dealer:employer');
    assert.equal(Object.keys(m.workspaceRequestHeader(token('other'))).length, 0);
    assert.equal(load({ userId: 'a', id: 'personal' }, path).workspaceRequestHeader(token('a'))['X-Carmazium-Workspace'], 'personal');
  }
});
