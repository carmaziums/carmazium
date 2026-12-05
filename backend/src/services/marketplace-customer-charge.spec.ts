import { customerChargeCheckoutItems, customerChargeSplit, customerChargePosition } from './marketplace-customer-charge';

describe('Customer service charge', () => {
    it('keeps commission and supplier share on the service price', () => {
        expect(customerChargeSplit(10000)).toMatchObject({grossPence:10300,customerServiceChargePence:300,
            platformFeePence:900,contractorPence:9100});
    });
    it('has no minimum and rounds half pennies up once per booking', () => {
        expect([0,1,16,17,50,150].map(p=>customerChargeSplit(p).customerServiceChargePence)).toEqual([0,0,0,1,2,5]);
    });
    it('balances every penny without passing processor shortfalls back to suppliers', () => {
        for(let p=0;p<10001;p++) {
            const a=customerChargePosition(p,350);
            if(a.grossPence!==a.contractorPence+a.platformNetPence+350) throw Error('Unbalanced amount '+p);
        }
        expect(customerChargePosition(10000,350)).toMatchObject({serviceChargeBalancePence:-50,platformNetPence:850,contractorPence:9100});
    });
    it('builds two exact checkout lines and rejects stale or altered totals', () => {
        const price={...customerChargeSplit(10000),currency:'GBP'};
        expect(customerChargeCheckoutItems(price).map(i=>i.price_data.unit_amount)).toEqual([10000,300]);
        for(const change of [{currency:'USD'},{grossPence:10000},{contractorPence:8800},
            {customerChargePolicy:'old'},{customerServiceChargePence:301},{platformFeePence:927}])
            expect(()=>customerChargeCheckoutItems({...price,...change})).toThrow();
    });
    it('rejects invalid or overflowing amounts and missing costs', () => {
        for(const p of [-1,0.1,NaN,Infinity,2147483647]) expect(()=>customerChargeSplit(p)).toThrow();
        expect(()=>customerChargePosition(100,NaN)).toThrow();
    });
});
