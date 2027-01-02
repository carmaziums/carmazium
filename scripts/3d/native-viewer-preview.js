/* Local QA transport only; geometry, transfer and validation are actual native code. */
(() => {
  const bridge=window.CMNativeBridge,models=window.CMNativeModels;
  const byId=id=>document.getElementById(id),frame=byId('viewer');
  let template,bundle,model,config,pins=[],revision=0,generation=0,ready=false,selected=null,positions=[],broken=false,started=false;
  const events=[];
  const log=value=>{events.unshift(typeof value==='string'?value:JSON.stringify(value));byId('events').textContent=events.slice(0,24).join('\n');};
  const status=value=>{byId('status').textContent=value;};
  function command(name,...args){if(config)frame.contentWindow?.CMReference?.[name]?.(config.sessionId,...args);}
  function sendState(){revision++;command('setState',{pins:bridge.nativeReferenceWirePins(pins,model.id),editable:byId('editable').checked,revision});positions=[];renderRows();}
  function renderRows(){
    const visible=positions.filter(position=>position.visible);
    byId('count').textContent=`${pins.length} entries · ${visible.length} visible pins`;
    byId('records').replaceChildren();byId('pins').replaceChildren();
    pins.forEach(pin=>{
      const button=document.createElement('button');button.textContent=`${pin.number}. ${pin.zone} · ${pin.approximate?'approximate panel':'exact surface'}`;
      button.setAttribute('aria-pressed',String(selected===pin.id));button.onclick=()=>{selected=selected===pin.id?null:pin.id;renderRows();log({selected:pin.id,point:pin.point,referenceModelId:pin.referenceModelId});};byId('records').append(button);
      const position=visible.find(item=>item.id===pin.id);if(!position)return;
      const mark=document.createElement('button');mark.className='pin'+(pin.approximate?' approximate':'')+(selected===pin.id?' selected':'');
      mark.style.left=position.x+'%';mark.style.top=position.y+'%';mark.textContent=String(pin.number);mark.title=button.textContent;mark.setAttribute('aria-label',button.textContent);mark.onclick=button.onclick;byId('pins').append(mark);
    });
  }
  async function load({bad=false,preserve=false}={}){
    const previous=config;if(previous)command('dispose');generation++;ready=false;started=false;broken=bad;revision=0;positions=[];
    model=models[byId('model').value];config=bridge.createNativeReferenceConfig(model,`qa-${generation}-${model.id}`);
    if(!preserve){pins=[];selected=null;}renderRows();status('Loading '+model.label+'…');
    const shim='<script>window.ReactNativeWebView={postMessage:function(data){parent.postMessage({nativeReferencePreview:true,data:data},"*")}};<\/script>';
    frame.srcdoc=bridge.composeNativeReferenceHtml(template,bundle,config).replace('<head>','<head>'+shim);
    log({load:model.id,session:config.sessionId,bytes:model.byteSize});
  }
  window.addEventListener('message',async event=>{
    if(event.source!==frame.contentWindow||!event.data?.nativeReferencePreview||!config)return;
    const message=bridge.parseNativeReferenceMessage(event.data.data,config,pins,revision);if(!message)return;
    if(message.type==='viewerReady'){
      if(started)return;started=true;const request=generation;
      try {
        const response=await fetch('/models/'+model.id+'.glb');if(!response.ok)throw Error('Asset request failed');
        const bytes=new Uint8Array(await response.arrayBuffer());if(request!==generation)return;
        let text='';for(let index=0;index<bytes.length;index+=16384)text+=String.fromCharCode(...bytes.subarray(index,index+16384));
        const chunks=bridge.nativeReferenceChunks(btoa(text),model.byteSize);
        command('beginModel',chunks.length);
        for(let index=0;index<chunks.length-(broken?1:0);index++)command('appendModelChunk',index,chunks[index]);
        sendState();command('finishModel');
      }catch(error){status('Local asset load failed');log(String(error));}
    }else if(message.type==='modelReady'){ready=true;status('Ready · '+model.label+' · Three169');log({type:message.type,modelId:model.id,session:config.sessionId});}
    else if(message.type==='viewerError'){ready=false;positions=[];renderRows();status('Preview failed · entries retained');log(message);}
    else if(message.type==='zonePositions'){positions=message.positions;renderRows();}
    else if(message.type==='surfaceTap'&&ready&&byId('editable').checked){
      const tap=message.tap;const number=pins.length+1;
      pins.push({id:`qa-${generation}-${number}`,number,zone:tap.zoneId,point:tap.point,type:'SCRATCH',hasPhoto:false,approximate:false,
        referenceSchemaVersion:2,referenceModelId:tap.referenceModelId});sendState();log(tap);
    }
  });
  byId('model').onchange=()=>load();byId('reload').onclick=()=>load({preserve:true});
  byId('editable').onchange=sendState;
  byId('size').onchange=()=>{const sizes={wide:['100%','450px'],phone:['320px','280px'],largephone:['390px','360px'],tall:['320px','500px']};const [width,height]=sizes[byId('size').value];byId('viewport').style.width=width;byId('viewport').style.maxWidth='100%';byId('viewport').style.height=height;};
  document.querySelectorAll('[data-view]').forEach(button=>button.onclick=()=>command('setView',button.dataset.view));
  document.querySelectorAll('[data-zoom]').forEach(button=>button.onclick=()=>command('zoom',Number(button.dataset.zoom)));
  byId('anchors').onclick=()=>{pins=model.panels.map((panel,index)=>({id:`qa-${generation}-anchor-${index}`,number:index+1,zone:panel.id,point:{...panel.point},type:'OTHER',hasPhoto:false,approximate:true,referenceSchemaVersion:2,referenceModelId:model.id}));sendState();};
  byId('clear').onclick=()=>{pins=[];selected=null;sendState();};
  byId('badChunks').onclick=()=>load({bad:true,preserve:true});
  byId('loseContext').onclick=()=>{const canvas=frame.contentDocument?.querySelector('canvas');const context=canvas?.getContext('webgl2');const extension=context?.getExtension('WEBGL_lose_context');if(extension)extension.loseContext();else log('Context-loss extension unavailable.');};
  byId('stale').onclick=()=>{const result=bridge.parseNativeReferenceMessage(JSON.stringify({...config,type:'surfaceTap',sessionId:'old-session',stateRevision:revision}),config,pins,revision);log({staleSessionRejected:result===null});};
  Promise.all([fetch('/viewer-template.html').then(response=>response.text()),fetch('/three-bundle.txt').then(response=>response.text())]).then(values=>{
    [template,bundle]=values;for(const model of Object.values(models)){const option=document.createElement('option');option.value=model.id;option.textContent=model.label+' · '+model.id;byId('model').append(option);}
    byId('model').value='motorcycle-v1';return load();
  }).catch(error=>{status('Local runtime unavailable');log(String(error));});
})();
