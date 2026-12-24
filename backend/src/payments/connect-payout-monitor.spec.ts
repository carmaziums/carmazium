import Stripe from 'stripe';
import { observeConnectPayout } from './connect-payout-monitor';

function fixture() {
    const secret = 'whsec_synthetic';
    const stripe = new Stripe('sk_test_synthetic');
    const config: Record<string,string> = { STRIPE_SECRET_KEY:'sk_test_synthetic', STRIPE_WEBHOOK_SECRET:'whsec_other',
        TRADEXCHANGE_PAYOUT_MONITOR_ENABLED:'true', TRADEXCHANGE_CONNECT_PAYOUT_WEBHOOK_SECRET:secret };
    const payout = {object:'payout',id:'po_123',livemode:false,amount:1500,currency:'gbp',status:'paid',destination:'private_bank',failure_message:'private_details'};
    const event = {type:'payout.paid',account:'acct_123',livemode:false,data:{object:payout}};
    const retrieve = jest.spyOn(stripe.payouts,'retrieve').mockResolvedValue(payout as any);
    const db = { user:{findUnique:jest.fn().mockResolvedValue({id:'supplier'}),findMany:jest.fn().mockResolvedValue([{id:'admin'}])},
        servicePayment:{findFirst:jest.fn().mockResolvedValue({id:'history'})},notification:{createMany:jest.fn()} };
    const run = (body=event, tamper=false, signing=secret) => {
        const payload=JSON.stringify(body);
        const signature=stripe.webhooks.generateTestHeaderString({payload,secret:signing});
        return observeConnectPayout(db as any,{get:(k:string)=>config[k]} as any,async()=>stripe,Buffer.from(payload+(tamper?' ':'')),signature);
    };
    return {config,payout,event,db,retrieve,run};
}

describe('connected account payout observations',()=>{
    it('defaults off and rejects shared secrets, platform signatures and altered bytes before any lookup',async()=>{
        const f=fixture();
        delete f.config.TRADEXCHANGE_PAYOUT_MONITOR_ENABLED;
        await expect(f.run()).rejects.toMatchObject({status:404});
        f.config.TRADEXCHANGE_PAYOUT_MONITOR_ENABLED='true';
        await expect(f.run(undefined,false,'whsec_other')).rejects.toMatchObject({status:400});
        await expect(f.run(undefined,true)).rejects.toMatchObject({status:400});
        f.config.STRIPE_WEBHOOK_SECRET='whsec_synthetic';
        await expect(f.run()).rejects.toMatchObject({status:503});
        expect(f.db.user.findUnique).not.toHaveBeenCalled();
    });
    it('ignores other modes and unrelated events, rejects missing account scope and skips unrelated suppliers',async()=>{
        const f=fixture();
        await f.run({...f.event,livemode:true});
        await f.run({...f.event,type:'charge.succeeded'});
        await expect(f.run({...f.event,account:''})).rejects.toMatchObject({status:400});
        expect(f.db.user.findUnique).not.toHaveBeenCalled();
        f.db.servicePayment.findFirst.mockResolvedValue(null);
        await f.run();
        expect(f.retrieve).not.toHaveBeenCalled();
    });
    it('uses current connected status even for a late paid event and deduplicates each administrator and outcome',async()=>{
        const f=fixture();
        f.db.user.findMany.mockResolvedValue([{id:'a'},{id:'b'}]);
        await f.run();
        f.retrieve.mockResolvedValue({...f.payout,status:'failed'} as any);
        await Promise.all([f.run(),f.run()]);
        expect(f.retrieve).toHaveBeenCalledWith('po_123',{},{stripeAccount:'acct_123',timeout:4000,maxNetworkRetries:0});
        expect(f.db.user.findMany).toHaveBeenCalledWith({where:{role:'ADMIN',deletedAt:null,isEmailVerified:true},select:{id:true}});
        const [paid,failed,again]=f.db.notification.createMany.mock.calls.map(([x])=>x);
        expect(failed.skipDuplicates).toBe(true);
        expect(failed).toEqual(again);
        expect(new Set([...paid.data,...failed.data].map(x=>x.id)).size).toBe(4);
        expect(failed.data[0].data.status).toBe('failed');
        expect(JSON.stringify(failed)).not.toMatch(/private_|jobId|bookingId/);
    });
    it('waits for terminal status, reports cancellation and never marks a booking paid',async()=>{
        const f=fixture();
        for(const status of ['pending','in_transit','canceled']){
            f.retrieve.mockResolvedValue({...f.payout,status} as any);
            await f.run({...f.event,type:'payout.updated'});
        }
        expect(f.db.notification.createMany).toHaveBeenCalledTimes(1);
        expect(f.db.notification.createMany.mock.calls[0][0].data[0].data.status).toBe('canceled');
    });
    it('retries a failure event when the current account read still says paid',async()=>{
        const f=fixture();
        await expect(f.run({...f.event,type:'payout.failed'})).rejects.toMatchObject({status:503});
        expect(f.db.notification.createMany).not.toHaveBeenCalled();
    });
    it.each([
        {amount:0}, {amount:1.5}, {amount:Number.MAX_SAFE_INTEGER+1},
        {amount:'1500'}, {amount:null}, {currency:''}, {currency:'GBP'}, {currency:'gb'},
        {currency:null},
    ])('rejects signed malformed payout money before lookup: %j',async(fields)=>{
        const f=fixture();
        const invalid={...f.payout,...fields};
        f.retrieve.mockResolvedValue(invalid as any);
        await expect(f.run({...f.event,data:{object:invalid}} as any)).rejects.toMatchObject({status:400});
        expect(f.db.user.findUnique).not.toHaveBeenCalled();
        expect(f.retrieve).not.toHaveBeenCalled();
        expect(f.db.notification.createMany).not.toHaveBeenCalled();
    });
    it('distinguishes negative balance funding from supplier bank credit and deduplicates replay',async()=>{
        const f=fixture();
        const payout={...f.payout,amount:-1500};
        f.retrieve.mockResolvedValue(payout as any);
        const event={...f.event,data:{object:payout}};
        await f.run(event);
        await f.run(event);
        const [first,second]=f.db.notification.createMany.mock.calls.map(([x])=>x);
        expect(first).toEqual(second);
        expect(first.skipDuplicates).toBe(true);
        expect(first.data[0].title).toContain('negative payout (balance funding)');
        expect(first.data[0].message).toContain('Do not treat this as supplier bank credit');
    });
    it('preserves review-only non-GBP observations without allocating them to a booking',async()=>{
        const f=fixture();
        const payout={...f.payout,currency:'eur'};
        f.retrieve.mockResolvedValue(payout as any);
        await expect(f.run({...f.event,data:{object:payout}})).resolves.toEqual({received:true});
        expect(f.db.notification.createMany).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(f.db.notification.createMany.mock.calls)).not.toMatch(/jobId|bookingId/);
    });
    it('requests redelivery on retrieval errors, mismatches, absent recipients and failed writes',async()=>{
        const f=fixture();
        f.retrieve.mockRejectedValueOnce(Error('private')).mockResolvedValueOnce({...f.payout,amount:1} as any);
        f.db.user.findMany.mockResolvedValueOnce([]);
        for(let i=0;i<3;i++) await expect(f.run()).rejects.toMatchObject({status:503});
        f.db.notification.createMany.mockRejectedValueOnce(Error('write failed'));
        await expect(f.run()).rejects.toThrow('write failed');
        await expect(f.run()).resolves.toEqual({received:true});
    });
});
