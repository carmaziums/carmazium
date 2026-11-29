import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
function fixture() {
  const slots=[],effects=[],listeners={};let cursor=0,tree;
  const react={createElement:(type,props,...children)=>({type,props:{...props,children}}),useRef:initial=>{const i=cursor++;return slots[i]??=( {current:initial} );},useState:initial=>{const i=cursor++;slots[i]??=initial;return[slots[i],value=>{slots[i]=value}];},useEffect:fn=>{const i=cursor++;if(!slots[i]){slots[i]=true;effects.push(fn)}}};
  const element={clientWidth:400,clientHeight:600,getBoundingClientRect:()=>({left:0,top:0,width:400,height:600}),setPointerCapture(){},addEventListener:(key,fn)=>listeners[key]=fn,removeEventListener(){}};
  const exports={};runInNewContext(ts.transpileModule(readFileSync(new URL('../src/components/features/ZoomableListingPhoto.tsx',import.meta.url),'utf8'),{compilerOptions:{jsx:ts.JsxEmit.React,module:ts.ModuleKind.CommonJS,esModuleInterop:true,target:ts.ScriptTarget.ES2022}}).outputText,{exports,require:id=>id==='react'?react:{default:'Image'},ResizeObserver:class{observe(){}disconnect(){}}});
  const swipes=[];
  function render(){cursor=0;tree=exports.ZoomableListingPhoto({src:'evidence.jpg',alt:'Hood damage',onSwipe:x=>swipes.push(x)});tree.props.ref.current=element;while(effects.length)effects.shift()();return tree;}
  render();
  function event(name,id,x,y){render().props[name]({pointerId:id,pointerType:'touch',clientX:x,clientY:y,currentTarget:element,stopPropagation(){}});render();}
  const transform=()=>render().props.children[0].props.style.transform;
  return {render,event,transform,swipes,listeners};
}
test('Windows photo controls zoom, reset, pinch cumulatively and pan without changing photos',()=>{
 const f=fixture();f.event('onPointerDown',1,100,150);f.event('onPointerDown',2,300,150);f.event('onPointerMove',2,500,150);
 assert.match(f.transform(),/scale\(2\)/);f.event('onPointerUp',2,500,150);f.event('onPointerUp',1,100,150);assert.deepEqual(f.swipes,[]);
 f.event('onPointerDown',1,100,150);f.event('onPointerDown',2,300,150);f.event('onPointerMove',2,400,150);assert.match(f.transform(),/scale\(3\)/);
 f.event('onPointerUp',2,400,150);f.event('onPointerUp',1,100,150);
 f.event('onPointerDown',1,100,150);f.event('onPointerMove',1,900,950);f.event('onPointerUp',1,900,950);assert.deepEqual(f.swipes,[]);
 const controls=f.render().props.children[1].props.children;controls[1].props.onClick();assert.equal(f.transform(),'translate(0px, 0px) scale(1)');
 f.event('onPointerDown',1,300,150);f.event('onPointerUp',1,100,150);assert.deepEqual(f.swipes,[1]);
 controls[2].props.onClick();assert.match(f.transform(),/scale\(1.5\)/);controls[0].props.onClick();assert.match(f.transform(),/scale\(1\)/);
 let prevented=false;f.listeners.wheel({deltaY:-100,clientX:100,clientY:100,preventDefault(){prevented=true}});assert.ok(prevented);assert.notEqual(f.transform(),'translate(0px, 0px) scale(1)');
});
test('double click toggles zoom and cancellation cannot produce a false swipe',()=>{
 const f=fixture();f.render().props.onDoubleClick({clientX:100,clientY:100,stopPropagation(){}});assert.match(f.transform(),/scale\(2\)/);
 f.render().props.onDoubleClick({clientX:100,clientY:100,stopPropagation(){}});assert.match(f.transform(),/scale\(1\)/);
 f.event('onPointerDown',1,300,150);f.event('onPointerCancel',1,100,150);f.event('onPointerUp',1,100,150);assert.deepEqual(f.swipes,[]);
});
