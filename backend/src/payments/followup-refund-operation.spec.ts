import { selectPendingRefundOperation, captureFollowupApproval, assertFollowupApproval } from './followup-refund-operation';

const fixture=()=>({
    id:'operation-a',status:'STARTED',jobId:'job-a',paymentId:'payment-a',adminId:'admin-a',
    priorPence:4120,servicePence:4000,previousReversal:'trr_a',outcome:'PARTIAL_REFUND',
    approval:'qa-refund-v1:4000:'+'a'.repeat(64),
    externalReference:'qa-refund-v1:4000:'+'a'.repeat(64),
    createdAt:new Date(),completedAt:null as Date|null,
});

describe('locked pending follow-up refund evidence',()=>{
    it('returns no operation when there is no pending row',()=>{
        expect(selectPendingRefundOperation([],'job-a')).toBeUndefined();
    });
    it.each(['STARTED','REQUIRES_RECONCILIATION'])('retains valid %s operation for retry',status=>{
        const row={...fixture(),status};
        expect(selectPendingRefundOperation([row],'job-a')).toBe(row);
    });
    it('rejects more than one pending operation',()=>{
        expect(()=>selectPendingRefundOperation([fixture(),{...fixture(),id:'operation-b'}],'job-a')).toThrow();
    });
    it.each(['FAILED','SUCCEEDED','UNKNOWN',''])('rejects non-resumable status %p',status=>{
        expect(()=>selectPendingRefundOperation([{...fixture(),status}],'job-a')).toThrow();
    });
    it.each([
        {jobId:'other-job'}, {completedAt:new Date()}, {externalReference:'re_unrelated'},
        {approval:'invalid',externalReference:'invalid'}, {id:' '},
        {createdAt:new Date(NaN)},
    ])('rejects contradictory immutable evidence %p',patch=>{
        expect(()=>selectPendingRefundOperation([{...fixture(),...patch}],'job-a')).toThrow();
    });
});

describe('immutable in-flight follow-up refund approval',()=>{
    it('allows a retry status transition with the same original approval and timestamp',()=>{
        const row=fixture();
        const binding=captureFollowupApproval(row);
        expect(()=>assertFollowupApproval(binding,{...row,status:'REQUIRES_RECONCILIATION',createdAt:new Date(row.createdAt.getTime())})).not.toThrow();
    });
    it.each([
        {id:'different'}, {paymentId:'different'}, {jobId:'different'}, {adminId:'different'},
        {priorPence:4100}, {servicePence:3999}, {previousReversal:null}, {outcome:'REFUND'},
        {approval:'qa-refund-v1:4001:'+'b'.repeat(64),externalReference:'qa-refund-v1:4001:'+'b'.repeat(64)},
        {createdAt:new Date(0)}, {completedAt:new Date()}, {status:'SUCCEEDED'},
    ])('rejects changed approval evidence %p',patch=>{
        const row=fixture(), binding=captureFollowupApproval(row);
        expect(()=>assertFollowupApproval(binding,{...row,...patch})).toThrow();
    });
    it('rejects a missing operation after the network wait',()=>{
        expect(()=>assertFollowupApproval(captureFollowupApproval(fixture()),undefined)).toThrow();
    });
    it('captures the timestamp as a value rather than a mutable Date reference',()=>{
        const row=fixture(), binding=captureFollowupApproval(row);
        row.createdAt.setTime(0);
        expect(()=>assertFollowupApproval(binding,row)).toThrow();
    });
});
