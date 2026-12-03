import React from 'react';
import {render, fireEvent, waitFor, act} from '@testing-library/react-native';
import {Platform} from 'react-native';
import {TermsAccountAcceptance} from '../TermsAccountAcceptance';
import {apiClient} from '../../lib/apiClient';
import {resolveMobileNotificationTarget} from '../../lib/notificationRouting';

let mockIdentity = {user: {id: 'synthetic-owner'}, isAuthenticated: true};
jest.mock('../../store/authStore', () => ({
  useAuthStore: Object.assign((selector: any) => selector(mockIdentity), {getState: () => mockIdentity}),
}));
jest.mock('../../lib/apiClient', () => ({apiClient: jest.fn()}));
jest.mock('../../lib/auctionApi', () => ({getAuction: jest.fn(), auctionToListingParam: jest.fn()}));
const request = apiClient as jest.Mock;
const status = {version:'2026-11-29',sha256:'synthetic-document-hash',text:'Exact synthetic legal document',summary:'Synthetic notice only',accepted:false,earliestEffectiveAt:'2026-12-29T18:45:00Z'};
const checkbox = 'I have read and agree to these Terms, including public photograph permissions. This does not opt existing listings into partner distribution.';
const deferred = () => {let resolve!: (v:any)=>void; const promise = new Promise(r=>{resolve=r}); return {promise,resolve};};
beforeEach(()=>{jest.clearAllMocks();mockIdentity={user:{id:'synthetic-owner'},isAuthenticated:true};request.mockResolvedValue({data:status});});

test('signed-out viewers cannot accept and make no account-status request',()=>{
 mockIdentity.isAuthenticated=false;const ui=render(<TermsAccountAcceptance/>);
 expect(ui.queryByText('Accept Terms once')).toBeNull();expect(request).not.toHaveBeenCalled();
});
test('reading the exact document does not accept; an unchecked box blocks submission',async()=>{
 const ui=render(<TermsAccountAcceptance/>);await ui.findByText('Accept Terms once');
 fireEvent.press(ui.getByText('Accept Terms once'));
 fireEvent.press(ui.getByText('Read the exact Terms being accepted'));
 expect(ui.getByText(status.text)).toBeTruthy();expect(request.mock.calls.filter(c=>c[1]?.method==='POST')).toHaveLength(0);
});
test.each(['android','ios'])('explicit %s acceptance uses the reviewed version and hides repeat acceptance',async os=>{
 Object.defineProperty(Platform,'OS',{configurable:true,value:os});
 const ui=render(<TermsAccountAcceptance/>);await ui.findByText('Accept Terms once');
 fireEvent.press(ui.getByText('[Not selected] '+checkbox));fireEvent.press(ui.getByText('Accept Terms once'));
 await ui.findByText('Acceptance saved. No separate signature is required for each photo or listing.');
 const post=request.mock.calls.find(c=>c[1]?.method==='POST');
 expect(post[0]).toBe('/legal/terms/accept');expect(JSON.parse(post[1].body)).toEqual({version:status.version,sha256:status.sha256,explicitAcceptance:true,channel:os==='ios'?'IOS':'ANDROID'});
 expect(ui.queryByText('Accept Terms once')).toBeNull();
});
test('failed acceptance remains unsaved and can be retried',async()=>{
 const ui=render(<TermsAccountAcceptance/>);await ui.findByText('Accept Terms once');
 request.mockRejectedValueOnce(new Error('synthetic offline'));
 fireEvent.press(ui.getByText('[Not selected] '+checkbox));fireEvent.press(ui.getByText('Accept Terms once'));
 await ui.findByText('Acceptance was not saved. Please try again.');expect(ui.queryByText(/Acceptance saved\./)).toBeNull();
 request.mockResolvedValueOnce({accepted:true});fireEvent.press(ui.getByText('Accept Terms once'));
 await ui.findByText('Acceptance saved. No separate signature is required for each photo or listing.');
});
test('late status from the previous account cannot render its document for the next account',async()=>{
 const old=deferred();request.mockReturnValueOnce(old.promise);
 const ui=render(<TermsAccountAcceptance/>);
 mockIdentity={user:{id:'synthetic-next'},isAuthenticated:true};ui.rerender(<TermsAccountAcceptance/>);
 await ui.findByText(status.summary);
 await act(async()=>old.resolve({data:{...status,summary:'WRONG ACCOUNT DOCUMENT',accepted:true}}));
 expect(ui.queryByText('WRONG ACCOUNT DOCUMENT')).toBeNull();expect(ui.getByText('Accept Terms once')).toBeTruthy();
});
test('pending acceptance response cannot mark another account accepted',async()=>{
 const ui=render(<TermsAccountAcceptance/>);await ui.findByText('Accept Terms once');const pending=deferred();request.mockReturnValueOnce(pending.promise);
 fireEvent.press(ui.getByText('[Not selected] '+checkbox));fireEvent.press(ui.getByText('Accept Terms once'));
 mockIdentity={user:{id:'synthetic-next'},isAuthenticated:true};ui.rerender(<TermsAccountAcceptance/>);
 await waitFor(()=>expect(request.mock.calls.filter(c=>c[0]==='/legal/terms/status')).toHaveLength(2));
 await act(async()=>pending.resolve({accepted:true}));
 expect(ui.queryByText(/Acceptance saved\./)).toBeNull();expect(ui.getByText('Accept Terms once')).toBeTruthy();
});
test('delivered Terms notice opens the registered native Terms screen',async()=>{
 expect(await resolveMobileNotificationTarget({type:'TERMS_UPDATE',data:{link:'/terms-review',screen:'Terms'}},'buyer')).toEqual({screen:'Terms',params:undefined});
});

test.each(['android','ios'])('existing %s account acknowledges only the missing notice once',async os=>{
 Object.defineProperty(Platform,'OS',{configurable:true,value:os});
 const accountNotice={version:'account-fixture',sha256:'notice-hash',text:'Synthetic account notice for future listings',partnerPrivacyUrl:'https://www.simpledms.co.uk/privacy#carmazium-buysmart',accepted:false,withdrawn:false};
 request.mockResolvedValueOnce({data:{...status,accepted:true,accountNotice}});
 const ui=render(<TermsAccountAcceptance/>);await ui.findByText('Acknowledge notice once');
 expect(ui.getByText(accountNotice.text)).toBeTruthy();expect(ui.queryByText('Accept Terms once')).toBeNull();
 fireEvent.press(ui.getByRole('checkbox'));request.mockResolvedValueOnce({data:{accountNoticeAccepted:true}});
 fireEvent.press(ui.getByText('Acknowledge notice once'));
 await ui.findByText('Acceptance saved. No separate signature is required for each photo or listing.');
 const payload=JSON.parse(request.mock.calls.find(c=>c[1]?.method==='POST')[1].body);
 expect(payload.accountNotice).toEqual({version:accountNotice.version,sha256:accountNotice.sha256,acknowledged:true});
 expect(ui.queryByText('Acknowledge notice once')).toBeNull();
});
test('notice not saved or concurrently withdrawn cannot be displayed as accepted',async()=>{
 request.mockResolvedValueOnce({data:{...status,accepted:true,accountNotice:{version:'account-fixture',sha256:'notice-hash',text:'Synthetic notice',partnerPrivacyUrl:'https://www.simpledms.co.uk/privacy',accepted:false,withdrawn:false}}});
 const ui=render(<TermsAccountAcceptance/>);await ui.findByText('Acknowledge notice once');
 fireEvent.press(ui.getByRole('checkbox'));request.mockResolvedValueOnce({data:{accountNoticeAccepted:false}});fireEvent.press(ui.getByText('Acknowledge notice once'));
 await ui.findByText('Acceptance was not saved. Please try again.');expect(ui.queryByText(/Acceptance saved\./)).toBeNull();
});
