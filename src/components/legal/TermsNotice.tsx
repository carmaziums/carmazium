"use client"
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useAuth } from '@/context/AuthContext'
import { apiClient } from '@/lib/apiClient'
export function TermsNotice() {
 const {user,profile}=useAuth()
 const [identity,setIdentity]=useState('');const [needed,setNeeded]=useState(false)
 useEffect(()=>{let active=true;setNeeded(false);setIdentity('');if(user&&profile)apiClient<{data:{accepted:boolean}}>('/legal/terms/status').then(r=>{if(active){setNeeded(!r.data.accepted);setIdentity(user.id)}}).catch(()=>{});return()=>{active=false}},[user?.id,profile?.id])
 useEffect(()=>{const accepted=(event:Event)=>{if((event as CustomEvent).detail?.userId===user?.id)setNeeded(false)};window.addEventListener('carmazium:terms-accepted',accepted);return()=>window.removeEventListener('carmazium:terms-accepted',accepted)},[user?.id])
 if(!needed||identity!==user?.id)return null
 return <aside aria-label="Terms update" className="border-b border-[var(--border-default)] bg-[var(--bg-card)] px-5 py-4 text-sm"><div className="mx-auto max-w-6xl">We have clarified vehicle photograph permissions and our Terms update process. <Link href="/terms-review" className="font-bold underline">Review the Terms and accept once</Link>. You can object at <a href="mailto:info@carmazium.com" className="underline">info@carmazium.com</a>. A notice alone does not grant new rights.</div></aside>
}
