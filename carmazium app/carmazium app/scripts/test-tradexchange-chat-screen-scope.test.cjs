const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const path = require('node:path');
const ts = require('typescript');
const source = readFileSync(path.join(__dirname, '../src/screens/main/ChatScreen.tsx'), 'utf8');
const ast = ts.createSourceFile('ChatScreen.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
assert.equal(ast.parseDiagnostics.length, 0);
function callback(name) {
  const results = [];
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name && node.arguments.length === 1 && ts.isArrowFunction(node.arguments[0])) results.push(node.arguments[0]);
    ts.forEachChild(node, visit);
  }
  visit(ast); assert.equal(results.length, 1, 'expected one '+name+' subscription');
  return results[0].getText(ast);
}
const receiptSource = readFileSync(path.join(__dirname, '../src/lib/chatMessageSide.ts'),'utf8');
const helpers = {};
runInNewContext(ts.transpileModule(receiptSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:helpers});
function harness() {
  let current = true, messages = [], typing = false, readCalls = 0, remoteReads = 0, pending = [];
  const context = { workspaceScope: {isCurrent:()=>current}, threadId:'room-a',
    room:{serviceViewerSide:'customer',otherUser:{id:'provider'}}, user:{id:'actor'},
    serviceReceiptReads:helpers.serviceReceiptReads, Date,
    setMessages:fn=>pending.push(fn), setOtherUserTyping:v=>{typing=v},
    markAsRead:()=>{readCalls++}, markMessagesAsRead:async()=>{remoteReads++}
  };
  return {callback:name=>runInNewContext('('+callback(name)+')',context),
    stale:()=>{current=false}, flush:()=>{for(const update of pending)messages=update(messages);pending=[];},
    setMessages:v=>{messages=v}, messages:()=>messages, typing:()=>typing,
    reads:()=>[readCalls,remoteReads], queued:()=>pending.length};
}
test('old-workspace message, typing and receipt callbacks cannot change the current chat',()=>{
  const h=harness();const original=[{id:'m',senderId:'actor',serviceSide:'customer',isRead:false}];h.setMessages(original);h.stale();
  h.callback('onNewMessage')({id:'old',chatRoomId:'room-a'});
  h.callback('onTyping')({roomId:'room-a',serviceSide:'provider',isTyping:true});
  h.callback('onMessagesRead')({roomId:'room-a',serviceReaderSide:'provider'});
  h.flush();assert.equal(h.messages(),original);assert.equal(h.typing(),false);assert.deepEqual(h.reads(),[0,0]);
});
test('queued React state updates cannot apply after the workspace changes',()=>{
  const h=harness();const original=[{id:'m',senderId:'actor',serviceSide:'customer',isRead:false}];h.setMessages(original);
  h.callback('onNewMessage')({id:'new',chatRoomId:'room-a'});
  h.callback('onMessagesRead')({roomId:'room-a',serviceReaderSide:'provider'});
  assert.equal(h.queued(),2);h.stale();h.flush();assert.equal(h.messages(),original);
});
test('same-side staff read receipts do not mark outgoing business messages as read',()=>{
  const h=harness();h.setMessages([{id:'own',senderId:'actor',serviceSide:'customer',isRead:false},{id:'team',senderId:'teammate',serviceSide:'customer',isRead:false},{id:'other',senderId:'provider',serviceSide:'provider',isRead:false}]);
  h.callback('onMessagesRead')({roomId:'room-a',serviceReaderSide:'customer'});h.flush();
  assert.deepEqual(Array.from(h.messages(),m=>m.isRead),[false,false,true]);
  h.callback('onMessagesRead')({roomId:'room-a',serviceReaderSide:'provider'});h.flush();
  assert.deepEqual(Array.from(h.messages(),m=>m.isRead),[true,true,true]);
});
test('current workspace retains optimistic deduplication and ignores unrelated rooms',()=>{
  const h=harness();h.setMessages([{id:'local',clientMessageId:'c'}]);
  h.callback('onNewMessage')({id:'server',chatRoomId:'room-a',clientMessageId:'c'});h.flush();
  h.callback('onNewMessage')({id:'server',chatRoomId:'room-a',clientMessageId:'c'});h.flush();
  h.callback('onNewMessage')({id:'wrong',chatRoomId:'room-b'});h.flush();
  assert.deepEqual(Array.from(h.messages(),m=>m.id),['server']);
  h.callback('onTyping')({roomId:'room-a',serviceSide:'customer',isTyping:true});assert.equal(h.typing(),false);
  h.callback('onTyping')({roomId:'room-a',serviceSide:'provider',isTyping:true});assert.equal(h.typing(),true);
});