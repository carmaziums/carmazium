import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const nativeRoot = new URL('../src/', import.meta.url), webRoot = new URL('../../../src/', import.meta.url);
const tick = () => new Promise(setImmediate);
const token = id => 'header.' + Buffer.from(JSON.stringify({ sub: id, exp: Math.floor(Date.now()/1000)+3600 })).toString('base64url') + '.signature';
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { resolve, promise }; };
function compile(root, path, modules = {}, globals = {}) {
  const exports = {};
  runInNewContext(ts.transpileModule(readFileSync(new URL(path, root), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React, esModuleInterop: true },
  }).outputText, { exports, require: n => { assert.ok(n in modules, n); return modules[n]; },
    atob, AbortController, setTimeout, clearTimeout, console, process: { env: {} }, __DEV__: false, ...globals });
  return exports;
}
async function harness(kind, options = {}) {
  const root = kind === 'web' ? webRoot : nativeRoot;
  const helper = compile(root, 'lib/chatSocketScope.ts', {}, { fetch: options.probe || (async (_url, args) => ({ok:true,json:async()=>({data:{version:1,userId:'actor',workspace:args.headers['X-Carmazium-Workspace']}})})) });
  let user = { id: 'actor' }, workspace = { version: 1, userId: 'actor', selected: 'dealer:a' };
  let current, tree, recovery = null;
  const sockets = [];
  const getToken = options.getToken || (async () => token(user.id));
  const getRooms = options.getRooms || (async () => []);
  const api = { getChatRooms: getRooms, getChatRoomsPage: async () => ({ rooms: await getRooms(), pagination: { hasMore:false,nextCursor:null } }),
    getUnreadCount: options.getUnreadCount || (async () => 0), getAccessToken: getToken, getWebSocketUrl: () => 'https://example.invalid' };
  const io = (url, settings) => {
    const handlers = new Map(), sends = [];
    const socket = { connected:true, handlers, settings, sends,
      on: (event, handler) => { handlers.set(event, handler); return socket; },
      emit: (...args) => { sends.push(args); return socket; }, timeout: () => socket,
      disconnect: () => { socket.connected=false; }, connect: () => { socket.connected=true; },
      removeAllListeners: () => handlers.clear() };
    sockets.push(socket); return socket;
  };
  const authState = () => ({ user,isAuthenticated:!!user,isLoading:false,authRecovery:recovery });
  const useAuthStore = Object.assign(selector => selector(authState()), { getState: authState });
  const modules = { react: React, 'socket.io-client': { io },
    '../lib/chatSocketScope': helper, '@/lib/chatSocketScope': helper,
    '../lib/supabase': { getAccessToken:getToken }, '../lib/chatApi':api, '@/lib/chatApi':api,
    '../store/authStore': { useAuthStore },
    '../lib/useNativeWorkspace': { useNativeWorkspace: () => workspace },
    '../lib/tradeWorkspaceAdapter': { getWorkspaceSnapshot:()=>workspace, workspaceHeaders: () => ({ 'X-Carmazium-Workspace': workspace.selected }) },
    './AuthContext': { useAuth: () => ({user,profile:user,loading:false}) },
    'next/navigation': { usePathname: () => '/dashboard/dealer/messages' },
    '@/lib/dashboardWorkspace': { readWorkspaceSelection: () => ({userId:user?.id,id:workspace.selected}),
      workspaceRequestHeader: () => ({'X-Carmazium-Workspace':workspace.selected}) },
  };
  const module = compile(root, kind === 'web' ? 'context/ChatContext.tsx' : 'context/ChatContext.tsx', modules);
  function Reader() { current=module.useChat(); return null; }
  const element = () => React.createElement(module.ChatProvider,null,React.createElement(Reader));
  await act(async()=>{ tree=renderer.create(element()); await tick(); });
  return { sockets, current:()=>current, changeBeforeRender:selected=>{
    workspace={...workspace,selected,version:workspace.version+1};
  }, recoverBeforeRender: () => { recovery = 'retry'; }, recover:async () => {
    recovery = 'retry'; workspace={version:workspace.version+1,userId:null,selected:null};
    await act(async()=>{tree.update(element());await tick();});
  }, switch:async selected => {
    workspace={...workspace,selected,version:workspace.version+1};
    await act(async()=>{ tree.update(element()); await tick(); });
  }, signOut:async()=>{ user=null; workspace={...workspace,userId:null,version:workspace.version+1};
    await act(async()=>{tree.update(element());await tick();}); },
  emit:async(event,payload,socket=sockets.at(-1))=>act(async()=>{socket.handlers.get(event)?.(payload);await tick();}),
  close:async()=>act(async()=>{tree.unmount();await tick();}) };
}
for (const kind of ['native','web']) {
  test(kind + ': selected-workspace chat waits for matching server acknowledgement', async () => {
    const h=await harness(kind); const s=h.sockets[0];
    await h.emit('connect');
    assert.equal(h.current().isConnected,false);
    await assert.rejects(h.current().sendMessage('job','hello','request'), /unavailable/);
    await h.emit('message:new',{chatRoomId:'job',senderId:'other'});
    assert.equal(h.current().unreadCount,0);
    let auth; s.settings.auth(value=>{auth=value;}); await tick();
    assert.equal(auth.workspace,'dealer:a'); assert.equal(JSON.parse(Buffer.from(auth.token.split('.')[1],'base64url')).sub,'actor');
    await h.emit('workspace:ready',{version:1,userId:'actor',workspace:'dealer:a'});
    assert.equal(h.current().isConnected,true);
    await h.close();
  });
  test(kind + ': an older HTTP API cannot open a scoped socket', async () => {
    const h=await harness(kind,{probe:async()=>({ok:true,json:async()=>({data:{}})})});
    assert.equal(h.sockets.length,0); assert.equal(h.current().isConnected,false);
    await h.close();
  });
  test(kind + ': wrong server scope disconnects without exposing chat content', async () => {
    const h=await harness(kind);
    await h.emit('workspace:ready',{version:1,userId:'actor',workspace:'dealer:b'});
    assert.equal(h.sockets[0].connected,false);
    await h.emit('message:new',{chatRoomId:'job',senderId:'other'});
    assert.equal(h.current().unreadCount,0);
    await h.close();
  });
  test(kind + ': switching workspaces clears rooms and ignores old socket events and acknowledgements', async () => {
    const h=await harness(kind,{getRooms:async()=>[{id:'old-job',updatedAt:new Date().toISOString()}]});
    const old=h.sockets[0];
    await h.emit('workspace:ready',{version:1,userId:'actor',workspace:'dealer:a'});
    const handler=old.handlers.get('message:new');
    const pending=h.current().sendMessage('job','hello','request');
    const rejected=assert.rejects(pending,/selected account changed/);
    const ack=old.sends.find(s=>s[0]==='message:send')[2];
    await h.switch('personal');
    assert.equal(old.connected,false);
    await act(async()=>{handler({chatRoomId:'job',senderId:'other'});ack(null,{ok:true,message:{id:'old'}});await tick();});
    await rejected;
    assert.equal(h.current().unreadCount,0);
    assert.equal(h.current().isConnected,false);
    await h.close();
  });
  test(kind + ': changing selection closes old socket authority before React rerenders', async () => {
    const h=await harness(kind);
    await h.emit('workspace:ready',{version:1,userId:'actor',workspace:'dealer:a'});
    const handler=h.sockets[0].handlers.get('message:new');
    h.changeBeforeRender('personal');
    await assert.rejects(h.current().sendMessage('job','hello','request'), /unavailable/);
    await act(async()=>{handler({chatRoomId:'job',senderId:'other'});await tick();});
    assert.equal(h.current().unreadCount,0);
    await h.close();
  });
  test(kind + ': a late token cannot open a socket after sign-out', async () => {
    const pending=deferred(); const h=await harness(kind,{getToken:()=>pending.promise});
    await h.signOut();
    await act(async()=>{pending.resolve(token('actor'));await tick();});
    assert.equal(h.sockets.length,0); assert.equal(h.current().rooms.length,0);
    await h.close();
  });
  test(kind + ': old room fetches cannot repopulate the new workspace', async () => {
    const pending=deferred(); let first=true;
    const h=await harness(kind,{getRooms:()=> first ? (first=false,pending.promise) : Promise.resolve([])});
    await h.switch('personal');
    await act(async()=>{pending.resolve([{id:'old-private'}]);await tick();});
    assert.equal(h.current().rooms.length,0);
    await h.close();
  });
  test(kind + ': socket lease rejects wrong accounts, expiry and stale reconnect replies', () => {
    let current=true; const {createChatSocketScope}=compile(kind==='web'?webRoot:nativeRoot,'lib/chatSocketScope.ts');
    const scope=createChatSocketScope('actor','dealer:a',()=>current);
    assert.throws(()=>scope.auth(token('other')),/CHAT_SCOPE_CHANGED/);
    assert.throws(()=>scope.auth('invalid'),/CHAT_SCOPE_CHANGED/);
    const expired='header.'+Buffer.from(JSON.stringify({sub:'actor',exp:1})).toString('base64url')+'.signature';
    assert.throws(()=>scope.auth(expired),/CHAT_SCOPE_CHANGED/);
    scope.auth(token('actor')); assert.equal(scope.ready(),false);
    assert.equal(scope.confirm({version:1,userId:'actor',workspace:'dealer:a'}),true);
    scope.auth(token('actor')); assert.equal(scope.ready(),false);
    current=false;
    assert.equal(scope.confirm({version:1,userId:'actor',workspace:'dealer:a'}),false);
    assert.throws(()=>scope.auth(token('actor')),/CHAT_SCOPE_CHANGED/);
  });
}

for (const kind of ['native', 'web']) {
  test(kind + ': service receipts preserve the other side reading distinction', () => {
    const {serviceReceiptReads}=compile(kind==='web'?webRoot:nativeRoot,'lib/chatMessageSide.ts');
    const staffMessage={senderId:'staff-a',serviceSide:'customer'};
    const teammateMessage={senderId:'staff-b',serviceSide:'customer'};
    const providerMessage={senderId:'provider',serviceSide:'provider'};
    assert.equal(serviceReceiptReads(staffMessage,'staff-a','customer','customer'),false);
    assert.equal(serviceReceiptReads(teammateMessage,'staff-a','customer','customer'),false);
    assert.equal(serviceReceiptReads(providerMessage,'staff-a','customer','customer'),true);
    assert.equal(serviceReceiptReads(staffMessage,'staff-a','customer','provider'),true);
    assert.equal(serviceReceiptReads(teammateMessage,'staff-a','customer','provider'),true);
    assert.equal(staffMessage.senderId,'staff-a');
  });
  test(kind + ': optimistic messages require our author and opposite business side', () => {
    const {serviceReceiptReads}=compile(kind==='web'?webRoot:nativeRoot,'lib/chatMessageSide.ts');
    assert.equal(serviceReceiptReads({senderId:'me'},'me','customer','provider'),true);
    assert.equal(serviceReceiptReads({senderId:'me'},'me','customer','customer'),false);
    assert.equal(serviceReceiptReads({senderId:'other'},'me','customer','provider'),false);
    assert.equal(serviceReceiptReads({senderId:'me'},'me',undefined,'provider'),false);
  });
  test(kind + ': service messages refresh business unread totals instead of counting teammates as incoming', async () => {
    let unread=0,calls=0;
    const h=await harness(kind,{getUnreadCount:async()=>{calls++;return unread;}});
    await h.emit('workspace:ready',{version:1,userId:'actor',workspace:'dealer:a'});
    const before=calls;
    await h.emit('message:new',{id:'one',chatRoomId:'job',senderId:'teammate',serviceSide:'customer',createdAt:new Date().toISOString()});
    assert.ok(calls>before); assert.equal(h.current().unreadCount,0);
    unread=1;
    await h.emit('message:new',{id:'two',chatRoomId:'job',senderId:'provider',serviceSide:'provider',createdAt:new Date().toISOString()});
    assert.equal(h.current().unreadCount,1);
    await h.close();
  });
}

test('native: recovery immediately blocks stale HTTP and socket actions, then hides previous messages', async () => {
  let reads=0;
  const h=await harness('native',{getRooms:async()=>{reads++;return [{id:'private'}];},getUnreadCount:async()=>2});
  const socket=h.sockets[0];
  await h.emit('workspace:ready',{version:1,userId:'actor',workspace:'dealer:a'});
  const old=h.current();
  assert.equal(old.rooms.length,1);
  const before=reads;
  h.recoverBeforeRender();
  await old.refreshRooms();
  assert.equal(reads,before);
  await assert.rejects(old.sendMessage('job','hello','request'),/unavailable/);
  old.markAsRead('job');old.startTyping('job');
  assert.equal(socket.sends.length,0);
  await h.recover();
  assert.equal(socket.connected,false);
  assert.equal(h.current().rooms.length,0);
  assert.equal(h.current().unreadCount,0);
  await old.refreshRooms();
  assert.equal(reads,before);
  await h.close();
});

test('native: reauthentication blocks read, typing and inbound events until scope acknowledgement', async () => {
  const h=await harness('native',{getUnreadCount:async()=>3});
  const socket=h.sockets[0];
  await h.emit('workspace:ready',{version:1,userId:'actor',workspace:'dealer:a'});
  assert.equal(h.current().unreadCount,3);
  let authenticated;
  socket.settings.auth(value=>{authenticated=value;});
  h.current().markAsRead('job');h.current().startTyping('job');
  await h.emit('message:new',{chatRoomId:'job',senderId:'other'});
  assert.equal(socket.sends.length,0);
  assert.equal(h.current().unreadCount,3);
  assert.equal(authenticated.workspace,'dealer:a');
  await h.emit('workspace:ready',{version:1,userId:'actor',workspace:'dealer:a'});
  await act(async()=>{h.current().markAsRead('job');});
  assert.equal(socket.sends[0][0],'message:read');
  await h.close();
});