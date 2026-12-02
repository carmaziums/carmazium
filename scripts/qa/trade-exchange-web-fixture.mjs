/** Local-only rendered component fixture. Never points at production or accepts real credentials.
 * Run CARMAZIUM_LOCAL_QA=1 node scripts/qa/trade-exchange-web-fixture.mjs.
 * Synthetic API responses are not backend, authentication or live-route evidence.
 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
if (process.env.CARMAZIUM_LOCAL_QA !== '1') throw new Error('Explicit local QA opt-in required.');
const root = process.cwd(), directory = resolve(root, 'src/app/trade-exchange-qa-local');
if (existsSync(directory)) throw new Error('Fixture route already exists; inspect it before continuing.');
const rule = { version: 'synthetic:1', model: { kind: 'MILEAGE', pencePerMile: 125 }, billableLegs: ['COLLECTION_TO_DESTINATION'], basePence: 0, minimumPence: 5000, discountTiming: 'BEFORE_MINIMUM', charges: [], discounts: [], tax: { mode: 'NONE' } };
let config = { schemaVersion: 1, title: 'Vehicle delivery', description: 'Synthetic QA business for interface testing only.', vehicleTypes: ['CAR'], collectionCoverage: { kind: 'POSTCODE_AREAS', areas: ['B', 'CV'] }, destinationCoverage: { kind: 'UK_NATIONWIDE' }, pricing: rule, inspectionPackages: [], availability: { timeZone: 'Europe/London', weekly: [{ day: 1, startMinute: 540, endMinute: 1020, capacity: 2 }], unavailableDates: [], bookingMode: 'PROVIDER_CONFIRMED' } };
const categories = ['delivery', 'collection', 'recovery', 'inspection'];
const configurations = Object.fromEntries(categories.map(category => [category, structuredClone(config)]));
configurations.inspection = { ...structuredClone(config), title: 'Vehicle inspection', destinationCoverage: null, pricing: null, inspectionPackages: [{ id: 'synthetic-package', name: 'Synthetic inspection package', description: 'For local UI testing only', includedChecks: ['Synthetic mechanical check', 'Synthetic written report'], durationMinutes: 60, vehicleTypes: ['CAR'], pricing: { ...structuredClone(rule), model: { kind: 'FIXED', pricePence: 20000 }, billableLegs: [] } }] };
for (const c of categories) configurations[c].title = `Vehicle ${c}`;
const revisions = Object.fromEntries(categories.map(c => [c, 1]));
const row = (category = 'delivery') => ({ id: `qa-${category}-${revisions[category]}`, capabilityId: category === 'inspection' ? 'qa-inspection' : 'qa-capability', category, revision: revisions[category], configuration: configurations[category], missingFields: [], published: false });
const provider = (category = 'delivery') => { const config = configurations[category]; return { id: row(category).id, category, businessUserId: 'qa-business', businessId: 'qa-shared-business', businessName: 'Synthetic QA Motors', logo: null, operatingArea: 'B19', profileHref: `/profile/qa-business#service-${category}`, title: config.title, description: config.description, vehicleTypes: config.vehicleTypes, collectionCoverage: config.collectionCoverage, destinationCoverage: config.destinationCoverage, pricing: config.pricing, inspectionPackages: config.inspectionPackages, workingHours: config.availability.weekly, timeZone: 'Europe/London', verified: true, instantBookingAvailable: false }; };
mkdirSync(directory);
writeFileSync(resolve(directory, 'page.tsx'), `"use client"
import { useState } from 'react'
import { ProviderServiceManager } from '@/components/tradexchange/marketplace/ProviderServiceManager'
import { ServiceMarketplace } from '@/components/tradexchange/marketplace/ServiceMarketplace'
import { BusinessServices } from '@/components/tradexchange/marketplace/BusinessServices'
import { BusinessDashboardCards } from '@/components/dashboard/BusinessDashboardCards'
export default function QA() { const [view,setView] = useState('settings'); return <main className="mx-auto max-w-6xl px-5 pt-28 pb-12"><div className="rounded-xl bg-amber-100 text-amber-950 p-4 mb-5 font-semibold">ISOLATED UI FIXTURE — synthetic business and API. No real account, route, booking or payment.</div><nav className="flex flex-wrap gap-4 mb-5">{['dashboard','settings','marketplace','profile'].map(v=><button key={v} onClick={()=>setView(v)} className="rounded-xl border px-4 py-3">{v}</button>)}</nav>{view==='dashboard'?<BusinessDashboardCards userId="synthetic-dashboard-user"/>:view==='settings'?<ProviderServiceManager businessUserId="qa-business" capabilities={[{id:'qa-capability',serviceType:'DELIVERY',status:'APPROVED',verificationStatus:'VERIFIED',verificationExpiresAt:'2099-01-01T00:00:00Z'},{id:'qa-inspection',serviceType:'INSPECTION',status:'APPROVED',verificationStatus:'VERIFIED',verificationExpiresAt:'2099-01-01T00:00:00Z'}]}/>:view==='marketplace'?<ServiceMarketplace/>:<><h1 className="text-3xl font-bold mb-6">Synthetic QA Motors · shared profile sections</h1><BusinessServices businessUserId="qa-business"/></>}</main> }
`);
const dashboardCards = JSON.parse(readFileSync(resolve(root,'src/data/businessDashboardCards.json'),'utf8'));
let dashboardLayout = {order:[],hidden:[]}, dashboardRevision = 0;
const dashboardFixture = () => ({businessId:'synthetic-dashboard-business',businessName:'Synthetic QA Motors',revision:dashboardRevision,preferences:dashboardLayout,cards:dashboardCards.map(c=>({...c,value:c.metrics[0]==='open'?'Open':'Example',detail:'Synthetic interface preview · not live business data'})),alerts:[{id:'synthetic-insurance',label:'Example: review insurance before new bookings',href:'/dashboard/partner#provider-business',stackScreen:'PartnerDashboard'}]});
const server = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:4300'); res.setHeader('Access-Control-Allow-Credentials', 'true'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-CSRF-Token'); res.setHeader('Access-Control-Allow-Methods', 'GET,PUT,POST,OPTIONS'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Type', 'application/json');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    const url = new URL(req.url, 'http://127.0.0.1:4310');
    const send = (data, status=200) => { res.writeHead(status); res.end(JSON.stringify({ success: status === 200, data })); };
    let text = ''; for await (const chunk of req) { text += chunk; if (text.length > 100_000) { return send(null, 413); } }
    let body = {}; try { body = text ? JSON.parse(text) : {}; } catch { return send(null, 400); }
    if (url.pathname === '/profiles/qa-business') return send({ id: 'qa-business', displayName: 'Synthetic QA Motors', avatar: null, accountLabel: 'Synthetic QA business', role: 'DEALER', firstName: null, lastName: null, profileImage: null, location: 'B19', memberSince: '2026-12-02T00:00:00Z', verification: { email: true, address: false, business: true }, business: { id: 'qa-shared-business', companyName: 'Synthetic QA Motors', registrationNumber: null, businessAddress: null, logo: null, description: 'Isolated local fixture. No real business, account, road route, booking or payment.', phone: null, website: null, openingHours: null, isVerified: true }, provider: null, badges: [], rating: { average: 0, count: 0, distribution: [] } });
    if (url.pathname.startsWith('/profiles/qa-business/reviews')) return send({ data: [], total: 0 });
    if (url.pathname === '/services/offerings/my') return send(categories.map(row));
    if (url.pathname === '/services/capabilities/qa-capability/transport-settings' && req.method === 'PUT') {
        if (categories.slice(0,3).some(c => body.expectedRevisions?.[c] !== revisions[c])) { res.writeHead(409); return res.end(JSON.stringify({ message: 'Shared settings changed. Reload.' })); }
        for (const c of categories.slice(0,3)) { configurations[c] = { ...structuredClone(body.settings.defaults), ...structuredClone(body.settings.overrides[c] || {}), title: `Vehicle ${c}`, ...(c === 'delivery' ? { transportSettings: structuredClone(body.settings) } : {}) }; revisions[c]++; }
        return send(categories.slice(0,3).map(row));
    }
    const editingCategory = url.pathname.split('/').at(-1);
    if (url.pathname.includes('/offerings/') && categories.includes(editingCategory) && req.method === 'PUT') {
        if (body.expectedRevision !== revisions[editingCategory]) { res.writeHead(409); return res.end(JSON.stringify({ message: 'These settings changed. Reload before saving.' })); }
        configurations[editingCategory] = body.configuration; revisions[editingCategory]++; return send(row(editingCategory));
    }
    if (url.pathname.endsWith('/readiness')) return send({ eligible: false, reasons: ['serviceVerification'] });
    if (url.pathname === '/services/marketplace/providers') { const items = !url.searchParams.get('collectionPostcode') || url.searchParams.get('collectionPostcode').toUpperCase().startsWith('B') ? (url.searchParams.has('businessUserId') ? categories : [url.searchParams.get('category') || 'delivery']).filter(c => categories.includes(c)).map(provider) : []; return send({ items, total: items.length, page: 1, pageSize: 20 }); }
    if (url.pathname.endsWith('/quotations')) { res.writeHead(503); return res.end(JSON.stringify({ message: 'Fixture routing unavailable. No booking or payment has been made.' })); }
    if (url.pathname === '/dashboard/business' && req.method === 'GET') return send(dashboardFixture());
    if (url.pathname === '/dashboard/business/layout' && req.method === 'PUT') {
      if (body.businessId !== 'synthetic-dashboard-business' || body.expectedRevision !== dashboardRevision) {res.writeHead(409);return res.end(JSON.stringify({message:'Your dashboard changed on another device. Reload before saving.'}));}
      dashboardLayout=body.preferences;dashboardRevision++;return send(dashboardFixture());
    }
    if (url.pathname === '/settings/public') return send({});
    return send([], 404);
});
server.listen(4310, '127.0.0.1', () => console.log('Synthetic fixture API http://127.0.0.1:4310'));
const next = spawn(process.execPath, [resolve(root,'node_modules/next/dist/bin/next'), 'dev', '--webpack', '--hostname', '127.0.0.1', '--port', '4300'], { stdio: 'inherit', env: { ...process.env, NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_API_URL: 'http://127.0.0.1:4310', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:4310', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'synthetic-local-qa-not-a-key', NEXT_PUBLIC_TRADEXCHANGE_PROVIDER_DRAFTS_ENABLED: 'true', NEXT_PUBLIC_TRADEXCHANGE_MARKETPLACE_ENABLED: 'true' } });
let closing = false;
function close() { if (closing) return; closing = true; next.kill(); server.close(); rmSync(directory, { recursive: true, force: true }); }
process.on('SIGINT', () => { close(); process.exit(0); }); process.on('SIGTERM', () => { close(); process.exit(0); }); process.on('exit', close);
next.on('exit', code => { close(); process.exit(code ?? 0); });
