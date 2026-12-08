import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const compile = file => ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 } }).outputText
const views = {}
runInNewContext(compile('src/lib/serviceRequestViews.ts'), { exports: views })
const icons = Object.fromEntries(['MapPin','ArrowRight','Car','Calendar','AlertTriangle','Clock'].map(name => [name, () => null]))
const modules = {
 react: React,
 'next/link': { default: ({ children, ...props }) => React.createElement('a', props, children) },
 '@/components/ui/buttonVariants': { buttonVariants: () => '' },
 'lucide-react': icons,
 '@/lib/serviceRequestViews': views,
}
const bits = {}
runInNewContext(compile('src/components/services/JobBits.tsx'), { exports: bits, require: name => { assert.ok(name in modules, name); return modules[name] } })
const direct = (status = 'ACCEPTED', directBookingStatus = 'AWAITING_PROVIDER') => ({
 id: 'job-fixture', title: 'Booked transport', status, directBooking: true, directBookingStatus,
 serviceType: 'DELIVERY', pickupPostcode: 'B1 1AA', deliveryPostcode: 'B2 2BB', vehicles: [],
})
const cases = [
 ['REQUESTED', direct(), 'Waiting for provider confirmation', 'View booking status'],
 ['CONFIRMED', direct('ACCEPTED','AWAITING_PAYMENT'), 'Provider confirmed — awaiting payment', 'View booking status'],
 ['paid', direct('PAID'), 'Paid — ready', 'Awaiting provider start'],
 ['cancelled', direct('CANCELLED'), 'Cancelled', 'View request'],
 ['expired', direct('EXPIRED'), 'Expired', 'View request'],
 ['missing', { ...direct(), directBookingStatus: undefined }, 'Booking status unavailable', 'Check booking status'],
 ['unknown', direct('ACCEPTED','UNKNOWN'), 'Booking status unavailable', 'Check booking status'],
 ['contradictory', { ...direct('ACCEPTED','AWAITING_PAYMENT'), directBooking: false }, 'Booking status unavailable', 'Check booking status'],
 ['unknown job status', direct('constructor'), 'Status unavailable', 'View request'],
]
for (const [name, job, status, action] of cases) test('actual shared web list card: '+name+' has canonical status and a review-only CTA', () => {
 const html = renderToStaticMarkup(React.createElement(bits.JobListCard, {
  job, href: '/services/jobs/' + job.id, trailing: React.createElement('span', null, views.requestNextStep(job)),
 }))
 assert.ok(html.includes(status), html)
 assert.ok(html.includes(action), html)
 assert.ok(!html.includes('Continue to payment'), html)
 assert.match(html, /href="\/services\/jobs\/job-fixture"/)
})
test('legacy badges and list actions remain appropriate without direct metadata', () => {
 const job = { ...direct(), directBooking: false, directBookingStatus: undefined }
 const html = renderToStaticMarkup(React.createElement(bits.JobListCard, { job, href:'/services/jobs/'+job.id, trailing:views.requestNextStep(job) }))
 assert.match(html,/Awaiting payment/)
 assert.match(html,/Continue to payment/)
 assert.equal(views.requestMatches(job,'action'),true)
})
test('shared list filters do not call a requested booking customer action, and unknown metadata fails closed', () => {
 assert.equal(views.requestMatches(direct(),'action'),false)
 assert.equal(views.requestMatches(direct('ACCEPTED','AWAITING_PAYMENT'),'action'),true)
 for (const directBookingStatus of [undefined,null,'UNKNOWN','REQUESTED','CONFIRMED','constructor']) {
  const job={...direct(),directBookingStatus}
  assert.equal(views.requestStatusLabel(job),'Booking status unavailable')
  assert.equal(views.requestNextStep(job),'Check booking status')
  assert.equal(views.requestMatches(job,'action'),false)
 }
 for (const status of ['PAID','IN_PROGRESS','COMPLETED','RELEASED','CANCELLED','EXPIRED','DISPUTED']) {
  assert.equal(views.requestStatusLabel(direct(status,'AWAITING_PROVIDER')),views.requestStatusLabel({status}))
  assert.equal(views.requestNextStep(direct(status,'AWAITING_PROVIDER')),views.requestNextStep({status}))
 }
 assert.equal(read('src/lib/serviceRequestViews.ts').replace(/\r\n/g,'\n'), read('carmazium app/carmazium app/src/lib/serviceRequestViews.ts').replace(/\r\n/g,'\n'))
})

test('assigned jobs distinguish original allocations from active shares', () => {
 const label = (status, amount) => renderToStaticMarkup(React.createElement(bits.ProviderAllocation, { status, amount }))
 for (const status of ['CANCELLED', 'EXPIRED']) {
  assert.match(label(status, 'GBP 91'), />Original allocation GBP 91</)
  assert.match(label(status, null), />Provider share unavailable</)
 }
 assert.match(label('PAID', 'GBP 91'), />GBP 91 before adjustments under the agreed terms</)
})
