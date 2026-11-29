import React, {useEffect,useState} from 'react';
import {View,Text,TouchableOpacity,Platform,Linking} from 'react-native';
import {apiClient} from '../lib/apiClient';
import {useAuthStore} from '../store/authStore';
import {Colors} from '../constants/colors';
type TermsStatus={version:string;sha256:string;text:string;summary:string;accepted:boolean;earliestEffectiveAt:string};
export function TermsAccountAcceptance(){
 const id=useAuthStore(s=>s.user?.id);const authenticated=useAuthStore(s=>s.isAuthenticated);
 const [status,setStatus]=useState<TermsStatus|null>(null);const [checked,setChecked]=useState(false);const [expanded,setExpanded]=useState(false);const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [identity,setIdentity]=useState('');
 useEffect(()=>{let active=true;setStatus(null);setChecked(false);setIdentity('');if(authenticated&&id)apiClient<{data:TermsStatus}>('/legal/terms/status').then(r=>{if(active){setStatus(r.data);setIdentity(id)}}).catch(()=>{if(active)setError('Unable to load acceptance status. Reopen this page to retry.')});return()=>{active=false}},[id,authenticated]);
 async function accept(){if(!status||!checked||identity!==id)return;setBusy(true);setError('');try{await apiClient('/legal/terms/accept',{method:'POST',body:JSON.stringify({version:status.version,sha256:status.sha256,explicitAcceptance:true,channel:Platform.OS==='ios'?'IOS':'ANDROID'})});if(useAuthStore.getState().user?.id===identity)setStatus({...status,accepted:true})}catch{setError('Acceptance was not saved. Please try again.')}finally{setBusy(false)}}
 if(!authenticated)return null;
 return <View style={{padding:18,gap:14,borderWidth:1,borderColor:Colors.borderMuted,borderRadius:12}}>
  <Text style={{color:Colors.textPrimary,fontWeight:'bold'}}>Account Terms acceptance</Text>
  {!!error&&<Text accessibilityRole="alert" style={{color:Colors.textPrimary}}>{error}</Text>}
  {status&&identity===id&&<><Text style={{color:Colors.textPrimary}}>{status.summary}</Text><Text style={{color:Colors.textPrimary}}>Version {status.version}. Notified changes for existing accounts take effect no earlier than {new Date(status.earliestEffectiveAt).toLocaleDateString('en-GB')} unless expressly accepted sooner.</Text>
   <TouchableOpacity accessibilityRole="button" onPress={()=>setExpanded(!expanded)}><Text style={{color:Colors.accent,textDecorationLine:'underline'}}>{expanded?'Hide':'Read'} the exact Terms being accepted</Text></TouchableOpacity>
   {expanded&&<Text selectable style={{color:Colors.textPrimary,lineHeight:23}}>{status.text}</Text>}
   {status.accepted?<Text style={{color:Colors.textPrimary}}>Acceptance saved. No separate signature is required for each photo or listing.</Text>:<><TouchableOpacity accessibilityRole="checkbox" accessibilityState={{checked}} onPress={()=>setChecked(!checked)}><Text style={{color:Colors.textPrimary}}>{checked?'[Selected] ':'[Not selected] '}I have read and agree to these Terms, including public photograph permissions. This does not opt existing listings into partner distribution.</Text></TouchableOpacity><TouchableOpacity accessibilityRole="button" disabled={!checked||busy} onPress={()=>void accept()} style={{padding:14,backgroundColor:Colors.accent,opacity:!checked||busy?0.4:1,borderRadius:8}}><Text style={{color:'#FFFFFF',fontWeight:'bold'}}>{busy?'Saving...':'Accept Terms once'}</Text></TouchableOpacity></>}
   <TouchableOpacity accessibilityRole="link" onPress={()=>void Linking.openURL('mailto:info@carmazium.com?subject=Terms%20objection')}><Text style={{color:Colors.accent}}>Object or request removal</Text></TouchableOpacity></>}
 </View>;
}
