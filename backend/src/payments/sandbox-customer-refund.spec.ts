import { reconcileSandboxRefund } from './sandbox-customer-refund';

jest.mock('./service-processing-fee-evidence',()=>({
    readServiceProcessingFeeEvidence:async()=>({status:'VERIFIED',chargeId:'ch_a',balanceTransactionId:'txn_fee',processingFeePence:200}),
}));

const list=(data:any[])=>({object:'list',has_more:false,data});
const metadata=(refundOperation:string)=>({serviceJobId:'job',servicePaymentId:'payment',refundOperation});
const movement=(id:string,source:string,amount:number,type:string)=>({
    id,object:'balance_transaction',source,amount,net:amount,fee:0,fee_details:[],type,
    reporting_category:type==='refund'?'refund':'transfer_reversal',currency:'gbp',status:'available',
});
function fixture(revised=false) {
    const charge={id:'ch_a',object:'charge',payment_intent:'pi_a',currency:'gbp',livemode:false,paid:true,captured:true,
        status:'succeeded',amount:10300,amount_captured:10300,amount_refunded:4120,refunded:false,disputed:false,balance_transaction:'txn_fee'};
    const refund=(op:string,amount:number)=>({id:'re_'+op,object:'refund',charge:charge.id,payment_intent:'pi_a',
        status:'succeeded',currency:'gbp',amount,metadata:metadata(op),balance_transaction:movement('txn_ref_'+op,'re_'+op,-amount,'refund')});
    const reversal=(op:string,amount:number)=>({id:'trr_'+op,object:'transfer_reversal',transfer:'tr_a',source_refund:null,
        currency:'gbp',amount,metadata:metadata(op),balance_transaction:'txn_rev_'+op});
    const refunds=[refund('first',4120)];
    const transfer={id:'tr_a',object:'transfer',currency:'gbp',livemode:false,source_transaction:charge.id,destination:'acct_a',
        transfer_group:'service-job-job',amount:revised?5460:9100,amount_reversed:revised?0:3640,reversed:false,
        metadata:revised?{...metadata('first'),settlement:'revised-share'}:{...metadata('unused'),releaseClaim:'claim'},
        reversals:list(revised?[]:[reversal('first',3640)])};
    const stripe:any={
        balance:{retrieve:async()=>({livemode:false})},charges:{retrieve:async()=>charge},disputes:{list:async()=>list([])},
        balanceTransactions:{retrieve:async(id:string)=>movement(id,transfer.id,id==='txn_rev_first'?3640:5460,'transfer_refund')},
        refunds:{list:async()=>list(refunds),create:jest.fn(async({amount}:{amount:number})=>{
            refunds.unshift(refund('second',amount));charge.amount_refunded+=amount;charge.refunded=true;
            throw Error('lost response');
        })},
        transfers:{list:async()=>list([transfer]),create:jest.fn(),createReversal:jest.fn(async(_:string,{amount}:{amount:number})=>{
            transfer.reversals.data.push(reversal('second',amount));transfer.amount_reversed+=amount;transfer.reversed=true;
        })},
    };
    const scope:any={binding:{jobId:'job',paymentId:'payment',paymentIntentId:'pi_a',testMode:true,grossPence:10300},
        operationId:'second',createdAt:new Date(),chargeId:'ch_a',feeId:'txn_fee',processing:200,transferId:'tr_a',
        destination:'acct_a',releaseClaim:'claim',transferred:transfer.amount,returnToCustomer:6180,recoverFromTransfer:5460,revisedTransfer:0,
        prior:[{operationId:'first',refundId:'re_first',reversalId:revised?null:'trr_first',customer:4120,
            reversed:revised?0:3640,revisedTransfer:revised?5460:0}]};
    return {stripe,scope,refunds,transfer};
}
it.each([false,true])('recovers the final refund without repeating either movement, revised first transfer %s',async revised=>{
    const {stripe,scope}=fixture(revised);
    const check=jest.fn(async()=>undefined);
    await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow('lost response');
    expect(check).toHaveBeenCalledTimes(2);
    scope.createdAt=new Date(0);
    expect(await reconcileSandboxRefund(stripe,scope)).toMatchObject({refundId:'re_second',reversalId:'trr_second',transferId:'tr_a'});
    expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    expect(stripe.transfers.create).not.toHaveBeenCalled();
});
it('blocks writes when earlier approval evidence differs or a credit is pending',async()=>{
    const {stripe,scope,refunds,transfer}=fixture();
    const check=jest.fn(async()=>undefined);
    refunds[0].metadata=metadata('unrelated');
    await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
    refunds[0].metadata=metadata('first');
    transfer.reversals.data[0].id='trr_unrelated';
    await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
    transfer.reversals.data[0].id='trr_first';
    refunds[0].balance_transaction.status='pending';
    await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
    expect(check).not.toHaveBeenCalled();
    expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
    expect(stripe.refunds.create).not.toHaveBeenCalled();
});


it('never sends another refund or reversal when earlier refund reuses the original processing movement',async()=>{
    const {stripe,scope,refunds}=fixture();
    refunds[0].balance_transaction.id=scope.feeId;
    const check=jest.fn(async()=>undefined);
    await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
    expect(check).not.toHaveBeenCalled();
    expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
    expect(stripe.refunds.create).not.toHaveBeenCalled();
    expect(stripe.transfers.create).not.toHaveBeenCalled();
});

describe('immutable cumulative reversal credits',()=>{
    it.each([0.97,1,0])('does not accept a converted prior reversal credit %p',async exchange_rate=>{
        const {stripe,scope}=fixture();
        const read=stripe.balanceTransactions.retrieve;
        stripe.balanceTransactions.retrieve=async(id:string)=>({...await read(id),exchange_rate});
        const check=jest.fn(async()=>undefined);
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
        expect(check).not.toHaveBeenCalled();
        expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
        expect(stripe.refunds.create).not.toHaveBeenCalled();
    });
    it('does not reuse a completed approval identity for a new partial refund',async()=>{
        const {stripe,scope,refunds,transfer}=fixture();
        scope.prior[0].operationId=scope.operationId;
        refunds[0].metadata=metadata(scope.operationId);
        transfer.reversals.data[0].metadata=metadata(scope.operationId);
        const check=jest.fn(async()=>undefined);
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
        expect(check).not.toHaveBeenCalled();
        expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
        expect(stripe.refunds.create).not.toHaveBeenCalled();
    });
    it('accepts an explicit null exchange rate for canonical GBP reversal credit',async()=>{
        const {stripe,scope}=fixture();
        const read=stripe.balanceTransactions.retrieve;
        stripe.balanceTransactions.retrieve=async(id:string)=>({...await read(id),exchange_rate:null});
        const check=jest.fn(async()=>undefined);
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow('lost response');
        expect(await reconcileSandboxRefund(stripe,scope)).toMatchObject({refundId:'re_second',reversalId:'trr_second'});
        expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
        expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
    });
});


describe('bounded cumulative refund and reversal evidence',()=>{
    it.each([-1,0,0.5,NaN,Infinity])('rejects invalid customer refund pence %p before any write',async amount=>{
        const {stripe,scope}=fixture();
        scope.returnToCustomer=amount;
        const check=jest.fn(async()=>undefined);
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
        expect(check).not.toHaveBeenCalled();
        expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
        expect(stripe.refunds.create).not.toHaveBeenCalled();
    });
    it.each([-1,0.5,NaN,Infinity])('rejects invalid reversal pence %p before any write',async amount=>{
        const {stripe,scope}=fixture();
        scope.recoverFromTransfer=amount;
        const check=jest.fn(async()=>undefined);
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
        expect(check).not.toHaveBeenCalled();
        expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
        expect(stripe.refunds.create).not.toHaveBeenCalled();
    });
    it('rejects a truncated reversal list even when a known reversal is present',async()=>{
        const {stripe,scope,transfer}=fixture();
        transfer.reversals.has_more=true;
        stripe.transfers.listReversals=jest.fn(async()=>transfer.reversals);
        const check=jest.fn(async()=>undefined);
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
        expect(stripe.transfers.listReversals).toHaveBeenCalledTimes(1);
        expect(check).not.toHaveBeenCalled();
    });
});

describe('strict refund approval boundary',()=>{
    it.each([' ', ' second', 'second ', 123])('rejects malformed current approval identity %p before Stripe access',async operationId=>{
        const {stripe,scope}=fixture();
        scope.operationId=operationId;
        const check=jest.fn(async()=>undefined);
        stripe.balance.retrieve=jest.fn(stripe.balance.retrieve);
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
        expect(stripe.balance.retrieve).not.toHaveBeenCalled();
        expect(check).not.toHaveBeenCalled();
        expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
        expect(stripe.refunds.create).not.toHaveBeenCalled();
    });
    it.each([' ', ' first', 'first ', 123])('rejects malformed historical approval identity %p before Stripe access',async operationId=>{
        const {stripe,scope}=fixture();
        scope.prior[0].operationId=operationId;
        const check=jest.fn(async()=>undefined);
        stripe.balance.retrieve=jest.fn(stripe.balance.retrieve);
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
        expect(stripe.balance.retrieve).not.toHaveBeenCalled();
        expect(check).not.toHaveBeenCalled();
    });
    it.each(['true',1,false,undefined])('requires explicit boolean sandbox evidence %p',async testMode=>{
        const {stripe,scope}=fixture();
        scope.binding.testMode=testMode;
        const check=jest.fn(async()=>undefined);
        stripe.balance.retrieve=jest.fn(stripe.balance.retrieve);
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow();
        expect(stripe.balance.retrieve).not.toHaveBeenCalled();
        expect(check).not.toHaveBeenCalled();
    });
});

describe('interrupted refund authority and write window',()=>{
    it.each([new Date(0), new Date(NaN), 'not-a-date', new Date(Date.now()+3600000)])(
        'rejects invalid or expired approval timestamp %p before write authority',async createdAt=>{
        const {stripe,scope}=fixture();
        scope.createdAt=createdAt;
        const check=jest.fn(async()=>undefined);
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toMatchObject({
            guidance:expect.stringContaining('write window has closed'),
        });
        expect(check).not.toHaveBeenCalled();
        expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
        expect(stripe.refunds.create).not.toHaveBeenCalled();
    });
    it('rechecks authority after the reversal and recovers without repeating it',async()=>{
        const {stripe,scope}=fixture();
        const check=jest.fn(async()=>undefined)
            .mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('administrator revoked'));
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow('administrator revoked');
        expect(check).toHaveBeenCalledTimes(2);
        expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
        expect(stripe.refunds.create).not.toHaveBeenCalled();
        await expect(reconcileSandboxRefund(stripe,scope)).rejects.toThrow();
        expect(stripe.refunds.create).not.toHaveBeenCalled();
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toThrow('lost response');
        scope.createdAt=new Date(0);
        expect(await reconcileSandboxRefund(stripe,scope)).toMatchObject({refundId:'re_second',reversalId:'trr_second'});
        expect(stripe.transfers.createReversal).toHaveBeenCalledTimes(1);
        expect(stripe.refunds.create).toHaveBeenCalledTimes(1);
        expect(stripe.transfers.createReversal.mock.calls[0][2].idempotencyKey).toBe('qa-customer-second-reversal');
        expect(stripe.refunds.create.mock.calls[0][1].idempotencyKey).toBe('qa-customer-second-refund');
    });
    it('checks the write window again after waiting for authority',async()=>{
        const {stripe,scope}=fixture();
        const check=jest.fn(async()=>{scope.createdAt.setTime(0);});
        await expect(reconcileSandboxRefund(stripe,scope,check)).rejects.toMatchObject({
            guidance:expect.stringContaining('write window has closed'),
        });
        expect(check).toHaveBeenCalledTimes(1);
        expect(stripe.transfers.createReversal).not.toHaveBeenCalled();
        expect(stripe.refunds.create).not.toHaveBeenCalled();
    });
});
