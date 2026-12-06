import { customerChargeRefund, customerChargeCheckoutItems, customerChargeSplit, customerChargePosition } from './marketplace-customer-charge';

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

describe('Proportional customer refunds', () => {
    const price = (p: number) => ({...customerChargeSplit(p),currency:'GBP'});
    it('credits the service charge and commission on partial and final refunds', () => {
        expect(customerChargeRefund(price(10000),0,4000)).toMatchObject({
            customerRefundPence:4120,chargeRefundPence:120,commissionCreditPence:360,supplierReductionPence:3640,
            remainingCustomerPence:6180,remainingSupplierPence:5460,remainingCommissionPence:540,remainingChargePence:180,
        });
        expect(customerChargeRefund(price(10000),4000,6000)).toMatchObject({
            customerRefundPence:6180,chargeRefundPence:180,commissionCreditPence:540,supplierReductionPence:5460,
            cumulativeCustomerRefundPence:10300,remainingCustomerPence:0,remainingSupplierPence:0,
            remainingCommissionPence:0,remainingChargePence:0,
        });
    });
    it('conserves every penny across repeated refunds including half-penny boundaries', () => {
        for (const p of [30,49,50,51,99,150,999,6250,10003]) {
            const original=price(p);
            let customer=0,supplier=0,commission=0,fee=0;
            for(let i=0;i<p;i++) {
                const r=customerChargeRefund(original,i,1);
                customer+=r.customerRefundPence; supplier+=r.supplierReductionPence;
                commission+=r.commissionCreditPence; fee+=r.chargeRefundPence;
                if(customer!==supplier+commission+fee || customer+r.remainingCustomerPence!==original.grossPence ||
                    supplier+r.remainingSupplierPence!==original.contractorPence ||
                    commission+r.remainingCommissionPence!==original.platformFeePence ||
                    fee+r.remainingChargePence!==original.customerServiceChargePence) throw Error('Unbalanced refund');
            }
            expect(customer).toBe(original.grossPence);
        }
    });
    it('rejects invalid history, over-refunds and altered or legacy quotes', () => {
        for(const [prior,next] of [[0,0],[0,-1],[-1,1],[9999,2],[0,1.5],[NaN,1]])
            expect(()=>customerChargeRefund(price(10000),prior,next)).toThrow();
        for(const change of [{customerServiceChargePence:299},{customerChargePolicy:'legacy'},{currency:'EUR'}])
            expect(()=>customerChargeRefund({...price(10000),...change},0,1)).toThrow();
    });
});
