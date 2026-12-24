import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {EventEmitter} from 'node:events';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
const file=ts.createSourceFile('runner.cjs',readFileSync(new URL('./qa/verify-tradexchange-release-web.cjs',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
const stop=file.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='stopServer');
assert.ok(stop,'Runner must expose its local preview cleanup function');
function harness({alreadyExited=false,terminate}={}){const child=Object.assign(new EventEmitter(),{pid:12345,exitCode:alreadyExited?0:null,signalCode:null});const calls=[];const scope={serverProcess:child,execFileSync:(...args)=>{calls.push(args);return terminate?.(child)},setTimeout:fn=>setTimeout(fn,5),clearTimeout,Error};runInNewContext(stop.getText(file),scope);return {scope,child,calls,run:()=>scope.stopServer()};}
test('already exited owned preview is cleared without issuing a termination command',async()=>{const h=harness({alreadyExited:true});await h.run();assert.equal(h.scope.serverProcess,null);assert.equal(h.calls.length,0)});
test('owned preview is cleared only after its exit event is observed',async()=>{const h=harness({terminate:child=>{queueMicrotask(()=>{child.exitCode=1;child.emit('exit',1)})}});await h.run();assert.equal(h.scope.serverProcess,null);assert.deepEqual(JSON.parse(JSON.stringify(h.calls[0].slice(0,2))),['taskkill',['/PID','12345','/T','/F']]);assert.equal(h.child.listenerCount('exit'),0)});
test('failed termination without a confirmed exit rejects and keeps the owned process handle',async()=>{const h=harness({terminate:()=>{throw Error('termination denied')}});await assert.rejects(h.run(),/exit was not confirmed/);assert.equal(h.scope.serverProcess,h.child);assert.equal(h.child.listenerCount('exit'),0)});
test('a successful command without an exit event is also unconfirmed',async()=>{const h=harness();await assert.rejects(h.run(),/exit was not confirmed/);assert.equal(h.scope.serverProcess,h.child)});
const measurement=file.statements.find(node=>ts.isFunctionDeclaration(node)&&node.name?.text==='measurementComplete');assert.ok(measurement);const scope={};runInNewContext(measurement.getText(file),scope);
const complete={visibility:'visible',initialVisibility:'visible',visibilityChanges:[],fcpMs:50,lcp:{startTime:100}};
test('only visible complete paint observations qualify for measurement',()=>{assert.equal(scope.measurementComplete(complete),true);for(const value of [{...complete,fcpMs:null},{...complete,fcpMs:NaN},{...complete,lcp:null},{...complete,lcp:{startTime:Infinity}},{...complete,visibility:'hidden'},{...complete,initialVisibility:'hidden'},{...complete,visibilityChanges:[{state:'hidden'},{state:'visible'}]}])assert.equal(scope.measurementComplete(value),false)});
