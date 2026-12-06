import {reviewCustomerChargePosition as review} from './customer-charge-review';
import {customerChargeSplit} from '../services/marketplace-customer-charge';
const price={...customerChargeSplit(10000),currency:'GBP'};
const first={id:'r1',status:'succeeded',movementStatus:'available',servicePence:4000,customerPence:4120,processingCreditPence:0};
const last={...first,id:'r2',servicePence:6000,customerPence:6180};
const full={chargedPence:10300,processingPence:278,transferredPence:9100,reversedPence:9100,refundedPence:10300,disputed:false,refunds:[first,last]};
describe('Customer charge reconciliation',()=>{
    it('separates retained processor costs from returned customer funds and supplier principal',()=>{
        expect(review(price,full)).toMatchObject({status:'RECONCILED',customerRefundedPence:10300,customerChargeRefundedPence:300,
            commissionCreditPence:900,remainingSupplierSharePence:0,supplierDifferenceBeforeCostsPence:0,
            retainedProcessingPence:278,platformBeforeRecoveryAndOtherCostsPence:-278,retainedRefundCostNeedsReview:true});
    });
    it('tracks outstanding reversals and applies later fee credits once',()=>{
        expect(review(price,{...full,reversedPence:0,refunds:[first],refundedPence:4120})).toMatchObject({
            supplierDifferenceBeforeCostsPence:-3640,remainingCommissionPence:540,remainingChargePence:180});
        expect(review(price,{...full,refunds:[first,{...last,processingCreditPence:278}]})).toMatchObject({
            retainedProcessingPence:0,retainedRefundCostNeedsReview:false,platformBeforeRecoveryAndOtherCostsPence:0});
    });
    it('does not debit processing twice or reduce an ordinary supplier share',()=>{
        expect(review(price,{...full,transferredPence:0,reversedPence:0,refundedPence:0,refunds:[]})).toMatchObject({
            supplierDifferenceBeforeCostsPence:9100,platformBeforeRecoveryAndOtherCostsPence:922,retainedRefundCostNeedsReview:false});
    });
    it('withholds totals for ambiguous or incomplete evidence',()=>{
        for(const change of [{disputed:true},{chargedPence:10000},{refundedPence:10000},{reversedPence:9200},
            {refunds:[first,{...last,id:first.id}]},{refunds:[first]},{refunds:[first,{...last,status:'failed'}]},
            {refunds:[first,{...last,movementStatus:'pending'}]},{refunds:[first,{...last,processingCreditPence:279}]},
            {refunds:[first,{...last,customerPence:6000}]}])
            expect(review(price,{...full,...change})).toEqual({status:'REVIEW_REQUIRED'});
    });
});
