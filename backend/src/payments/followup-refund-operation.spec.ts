import { selectPendingRefundOperation, captureFollowupApproval, assertFollowupApproval, captureInitialRefundApproval, assertInitialRefundApproval, selectInitialRefundOperation } from './followup-refund-operation';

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

describe('immutable initial refund approval',()=>{
    const initial=()=>({...fixture(),externalReference:'qa-refund-v1:4000:'+'a'.repeat(64)});
    it('allows a valid pending initial approval and a reconciliation status transition',()=>{
        const row=initial(), binding=captureInitialRefundApproval(row);
        expect(selectInitialRefundOperation([row],row.jobId,row.paymentId,row.externalReference,row.outcome)).toBe(row);
        expect(assertInitialRefundApproval(binding,{...row,status:'REQUIRES_RECONCILIATION'})).toBeUndefined();
    });
    it.each([
        {id:'other'}, {jobId:'other'}, {paymentId:'other'}, {adminId:'other'},
        {outcome:'REFUND'}, {externalReference:'qa-refund-v1:1:'+'b'.repeat(64)},
        {createdAt:new Date(0)}, {completedAt:new Date()}, {status:'SUCCEEDED'},
    ])('rejects altered approval after interrupted network operation %p',patch=>{
        const row=initial(), binding=captureInitialRefundApproval(row);
        expect(()=>assertInitialRefundApproval(binding,{...row,...patch})).toThrow();
    });
    it('rejects missing approval after network wait',()=>{
        expect(()=>assertInitialRefundApproval(captureInitialRefundApproval(initial()),undefined)).toThrow();
    });
    it('rejects duplicate, completed, mismatched or malformed first approvals',()=>{
        const row=initial();
        const select=(rows:typeof row[])=>selectInitialRefundOperation(rows,row.jobId,row.paymentId,row.externalReference,row.outcome);
        expect(select([])).toBeUndefined();
        expect(()=>select([row,row])).toThrow();
        for(const patch of [{completedAt:new Date()},{adminId:' '},{id:' '},{createdAt:new Date(NaN)},{paymentId:'other'},{jobId:'other'}]) {
            expect(()=>select([{...row,...patch}])).toThrow();
        }
    });
    it('preserves scalar timestamp binding even if the Date changes',()=>{
        const row=initial(), binding=captureInitialRefundApproval(row);
        row.createdAt.setTime(0);
        expect(()=>assertInitialRefundApproval(binding,row)).toThrow();
    });
});
