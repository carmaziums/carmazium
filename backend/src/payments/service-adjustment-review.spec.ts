import { verifiedMovements, reviewAdjustments, reviewTransferPosition } from './service-adjustment-review';
import { reviewedRecovery } from './customer-charge-review';
const original = { chargeId:'ch_a', paymentIntentId:'pi_a', balanceTransactionId:'txn_original', grossPence:10000, processingFeePence:170, testMode:true };
const charge = { object:'charge', id:'ch_a', payment_intent:'pi_a', currency:'gbp', livemode:false, status:'succeeded',
    balance_transaction:'txn_original', amount:10000, amount_captured:10000, paid:true, captured:true, amount_refunded:0, refunded:false, disputed:true };
const list = (...data:any[]) => ({object:'list',has_more:false,data});
const movement = (source:string, amount:number, fee:number, suffix='a') => ({
    object:'balance_transaction',id:'txn_'+suffix,source,amount,fee,net:amount-fee,currency:'gbp',status:'available',
    type:source.startsWith('re_')?'refund':'adjustment',reporting_category:amount<0?'dispute':'dispute_reversal',
    fee_details:fee?[{type:'stripe_fee',currency:'gbp',amount:fee}]:[],
});
const loss = {object:'dispute',id:'dp_a',charge:'ch_a',payment_intent:'pi_a',currency:'gbp',livemode:false,
    amount:10000,status:'lost',balance_transactions:[movement('dp_a',-10000,1500)]};
const run = (d:any) => reviewAdjustments(original,charge,list(),list(d));
it('reverses the entire commission on full loss and retains only the two supplier costs before transfers',()=>{
    expect(run(loss)).toMatchObject({status:'ALLOCATION_ONLY',commissionPence:0,commissionVatPence:0,
        lostPrincipalPence:10000,refundedPence:0,supplierNetBeforeTransfersPence:-1670});
});
it('nets partial principal and fee recoveries once regardless of ordering or replay',()=>{
    const rows=[movement('dp_a',4000,-500,'b'),...loss.balance_transactions];
    const result=run({...loss,balance_transactions:rows});
    expect(result).toMatchObject({originalCommissionPence:900,reversedCommissionPence:540,remainingServicePence:4000,commissionPence:360,lostPrincipalPence:6000,disputeFeePence:1000,supplierNetBeforeTransfersPence:2470});
    expect(run({...loss,balance_transactions:rows.reverse()})).toEqual(result);
});
it('restores commission and supplier earnings when all disputed amounts return',()=>{
    expect(run({...loss,status:'won',balance_transactions:[...loss.balance_transactions,movement('dp_a',10000,-1500,'b')]}))
        .toMatchObject({commissionPence:900,supplierNetBeforeTransfersPence:8930});
});
it.each([{status:'under_review'},{livemode:true},{charge:'ch_other'},{status:'won'},{balance_transactions:[]},
    {balance_transactions:[...loss.balance_transactions,...loss.balance_transactions]},
    {balance_transactions:[{...loss.balance_transactions[0],status:'pending'}]},
    {balance_transactions:[{...loss.balance_transactions[0],reporting_category:'dispute_reversal'}]},
    {balance_transactions:[movement('dp_other',-10000,1500)]}])('withholds uncertain dispute allocations %p',change=>{
    expect(run({...loss,...change}).status).toBe('REVIEW_REQUIRED');
});
it.each([[10000,0,0,-170],[10000,170,0,0],[2000,50,720,7160]])('accounts for confirmed refunds and credits %p', (amount,credit,commission,net)=>{
    const refund={object:'refund',id:'re_a',charge:'ch_a',payment_intent:'pi_a',currency:'gbp',amount,status:'succeeded',
        balance_transaction:movement('re_a',-amount,-credit)};
    const current={...charge,disputed:false,amount_refunded:amount,refunded:amount===10000};
    expect(reviewAdjustments(original,current,list(refund),list())).toMatchObject({commissionPence:commission,supplierNetBeforeTransfersPence:net});
    expect(reviewAdjustments(original,current,{...list(refund),has_more:true},list()).status).toBe('REVIEW_REQUIRED');
    expect(reviewAdjustments(original,{...current,disputed:true},list(refund),list(loss)).status).toBe('REVIEW_REQUIRED');
});

it('subtracts a prior transfer and counts each confirmed reversal once',()=>{
    const scope={jobId:'j',paymentId:'p',chargeId:'ch_a',grossPence:10000,testMode:true,destination:'acct_a',
        transferIds:['tr_a'],reversalId:'trr_a',released:true};
    const reversal={id:'trr_a',object:'transfer_reversal',transfer:'tr_a',currency:'gbp',amount:4000};
    const transfer={id:'tr_a',object:'transfer',currency:'gbp',livemode:false,source_transaction:'ch_a',destination:'acct_a',
        transfer_group:'service-job-j',metadata:{serviceJobId:'j',servicePaymentId:'p'},amount:8930,amount_reversed:4000,
        reversed:false,reversals:list(reversal)};
    expect(reviewTransferPosition(scope,list(transfer),-1670)).toMatchObject({differenceBeforeOtherRecoveriesPence:-6600});
    // The diagnostic must not publish invalid or unbounded penny allocations.
    for (const net of [NaN, Infinity, 1.5, 10001, -2147483648])
        expect(reviewTransferPosition(scope,list(transfer),net).status).toBe('REVIEW_REQUIRED');
    for (const grossPence of [NaN, Infinity, 10000.5, 2147483648])
        expect(reviewTransferPosition({...scope,grossPence},list(transfer),-1670).status).toBe('REVIEW_REQUIRED');
    expect(reviewTransferPosition({...scope,testMode:undefined as any},list(transfer),-1670).status).toBe('REVIEW_REQUIRED');
    expect(reviewTransferPosition(scope,list(transfer),-2147483647).status).toBe('REVIEW_REQUIRED');
    for(const history of [list(),list(transfer,transfer),list({...transfer,destination:'acct_b'}),
        list({...transfer,reversals:list(reversal,reversal)}),list({...transfer,amount_reversed:0})])
        expect(reviewTransferPosition(scope,history,-1670).status).toBe('REVIEW_REQUIRED');
});

it('credits the difference of rounded commission totals and holds pending refund movements', () => {
    const refund = { object:'refund', id:'re_a', charge:'ch_a', payment_intent:'pi_a', currency:'gbp',
        amount:1, status:'succeeded', balance_transaction:movement('re_a',-1,0) };
    const read = () => reviewAdjustments({ ...original, grossPence:10006 },
        { ...charge, amount:10006, amount_captured:10006, disputed:false, amount_refunded:1 }, list(refund), list());
    expect(read()).toMatchObject({ originalCommissionPence:901, reversedCommissionPence:1,
        remainingServicePence:10005, commissionPence:900, commissionVatPence:0 });
    refund.balance_transaction.status = 'pending';
    expect(read().status).toBe('REVIEW_REQUIRED');
});

it('recognises the observed du dispute identifier while requiring matching charge, intent, mode and movement source', () => {
    const d = { ...loss, id:'du_sandbox', balance_transactions:[movement('du_sandbox',-10000,2000)] };
    const read = (change: object) => reviewAdjustments({ ...original, processingFeePence:335 }, charge, list(), list({ ...d, ...change }));
    expect(read({})).toMatchObject({ status:'ALLOCATION_ONLY', reversedCommissionPence:900, commissionPence:0,
        disputeFeePence:2000, supplierNetBeforeTransfersPence:-2335 });
    for (const change of [{id:'du_'},{id:'other_sandbox'},{charge:'ch_other'},{payment_intent:'pi_other'},
        {livemode:true},{balance_transactions:[movement('dp_other',-10000,2000)]}])
        expect(read(change).status).toBe('REVIEW_REQUIRED');
    expect(read({status:'won',balance_transactions:[...d.balance_transactions,movement(d.id,10000,0,'b')]}))
        .toEqual({status:'REVIEW_REQUIRED',reason:'WON_FEE_REVIEW'});
    expect(read({balance_transactions:[{...d.balance_transactions[0],status:'pending'}]}))
        .toEqual({status:'REVIEW_REQUIRED',reason:'MOVEMENT_PENDING'});
});

it.each(['won','lost'])('withholds an oversized %s dispute even after principal is returned', status=>{
    const rows=[movement('dp_a',-11000,0),movement('dp_a',status==='won'?11000:1000,0,'b')];
    expect(run({...loss,status,amount:11000,balance_transactions:rows}).status).toBe('REVIEW_REQUIRED');
});
it('withholds a recorded loss when the entire principal has returned',()=>{
    const rows=[...loss.balance_transactions,movement('dp_a',10000,-1500,'b')];
    expect(run({...loss,balance_transactions:rows}).status).toBe('REVIEW_REQUIRED');
});

it('allocates only a confirmed net fee on a win with the new supplier agreement',()=>{
    const won={...loss,status:'won',balance_transactions:[...loss.balance_transactions,movement(loss.id,10000,-600,'b')]};
    const read=(accepted:boolean)=>verifiedMovements(original,charge,list(),list(won),accepted);
    expect(read(false)).toEqual({status:'REVIEW_REQUIRED',reason:'WON_FEE_REVIEW'});
    expect(read(true)).toMatchObject({status:'VERIFIED',lost:0,disputeFees:900});
    won.balance_transactions[1].status='pending';
    expect(read(true)).toEqual({status:'REVIEW_REQUIRED',reason:'MOVEMENT_PENDING'});
});


describe('combined refund and final bank adjustment evidence',()=>{
    const paid={...original,grossPence:10300,processingFeePence:278};
    const current={...charge,amount:10300,amount_captured:10300,amount_refunded:4120};
    const refund={object:'refund',id:'re_a',charge:'ch_a',payment_intent:'pi_a',currency:'gbp',amount:4120,
        status:'succeeded',balance_transaction:movement('re_a',-4120,-58,'refund')};
    const dispute={...loss,amount:6180,balance_transactions:[movement('dp_a',-6180,2000,'bank')]};
    const read=(c:any=current,r:any=refund,d:any=dispute)=>verifiedMovements(paid,c,list(r),list(d),true,'FINAL_REMAINDER_REVIEW');
    it('recognises only the final unrefunded principal with a single cumulative fee credit',()=>{
        expect(read()).toEqual({status:'VERIFIED',refunded:4120,credits:58,lost:6180,disputeFees:2000});
        const result=read();
        if(result.status!=='VERIFIED') throw Error('Expected verified movements');
        const paidOnce=[{amountPence:220}];
        expect(reviewedRecovery(paid.processingFeePence,result.credits,paidOnce))
            .toEqual({retained:220,recovered:220,remainingPence:0});
        // A later bank adjustment does not create another original processing debit.
        expect(reviewedRecovery(paid.processingFeePence,result.credits,paidOnce).remainingPence-result.disputeFees).toBe(-2000);
        expect(read()).toEqual(result);
    });
    it('keeps a restored win distinct from a loss and preserves the retained bank fee',()=>{
        expect(read(current,refund,{...dispute,status:'won',balance_transactions:[
            ...dispute.balance_transactions,movement('dp_a',6180,-500,'restore')]}))
            .toEqual({status:'VERIFIED',refunded:4120,credits:58,lost:0,disputeFees:1500});
    });
    it.each([1,6179,6181,10300])('withholds ambiguous bank loss amount %i',amount=>{
        expect(read(current,refund,{...dispute,amount,balance_transactions:[movement('dp_a',-amount,2000,'bank')]}))
            .toMatchObject({status:'REVIEW_REQUIRED',reason:'REFUND_DISPUTE_OVERLAP'});
    });
    it('rejects a refund or dispute reusing the original processing transaction ID',()=>{
        expect(read(current,{...refund,balance_transaction:{...refund.balance_transaction,id:paid.balanceTransactionId}}))
            .toMatchObject({status:'REVIEW_REQUIRED',reason:'UNVERIFIED_MOVEMENT'});
        expect(read(current,refund,{...dispute,balance_transactions:[{...dispute.balance_transactions[0],id:paid.balanceTransactionId}]}))
            .toMatchObject({status:'REVIEW_REQUIRED',reason:'UNVERIFIED_MOVEMENT'});
    });
    it('rejects a dispute reusing a refund transaction ID',()=>{
        expect(read(current,refund,{...dispute,balance_transactions:[{...dispute.balance_transactions[0],id:refund.balance_transaction.id}]}))
            .toMatchObject({status:'REVIEW_REQUIRED',reason:'UNVERIFIED_MOVEMENT'});
    });
    it.each([null,'txn_other',{id:'txn_other'}])('requires the charge to identify its immutable fee transaction %p',balance_transaction=>{
        expect(read({...current,balance_transaction})).toEqual({status:'REVIEW_REQUIRED',reason:'CHARGE'});
    });
    it.each([-1,0.5,10301])('withholds invalid original processing fee %p',processingFeePence=>{
        expect(verifiedMovements({...paid,processingFeePence},current,list(refund),list(dispute),true,'FINAL_REMAINDER_REVIEW').status)
            .toBe('REVIEW_REQUIRED');
    });
});

describe('live dispute fee authority gate (synthetic inputs, no Stripe calls)',()=>{
    const live={...original,testMode:false};
    const current={...charge,livemode:true};
    it.each([1500,2000])('holds a live loss with retained fee %i without a supplier allocation', fee=>{
        const dispute={...loss,livemode:true,balance_transactions:[movement(loss.id,-10000,fee)]};
        expect(verifiedMovements(live,current,list(),list(dispute))).toMatchObject({status:'VERIFIED',lost:10000,disputeFees:fee});
        expect(reviewAdjustments(live,current,list(),list(dispute)))
            .toEqual({status:'REVIEW_REQUIRED',reason:'DISPUTE_FEE_AUTHORITY_REQUIRED'});
    });
    it('keeps a principal-only loss and commission reversal separate from disputed fees',()=>{
        const dispute={...loss,livemode:true,balance_transactions:[movement(loss.id,-10000,0)]};
        expect(reviewAdjustments(live,current,list(),list(dispute))).toMatchObject({
            status:'ALLOCATION_ONLY',commissionPence:0,reversedCommissionPence:900,lostPrincipalPence:10000,
            disputeFeePence:0,supplierNetBeforeTransfersPence:-170,
        });
    });
    it('allows a restored win after all dispute fees are returned',()=>{
        const dispute={...loss,livemode:true,status:'won',balance_transactions:[
            movement(loss.id,-10000,1500),movement(loss.id,10000,-1500,'b')]};
        expect(reviewAdjustments(live,current,list(),list(dispute))).toMatchObject({
            status:'ALLOCATION_ONLY',commissionPence:900,disputeFeePence:0,supplierNetBeforeTransfersPence:8930,
        });
    });
});
