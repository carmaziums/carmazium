import { selectPendingRefundOperation } from './followup-refund-operation';

const fixture=()=>({
    id:'operation-a',status:'STARTED',jobId:'job-a',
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
