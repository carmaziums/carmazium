import { ConflictException } from '@nestjs/common';

type PendingRefund = {
    id:string; status:string; jobId:string; approval:string;
    externalReference:string|null; createdAt:Date; completedAt:Date|null;
};

// Only an unambiguous, still-open approval may be resumed.
export function selectPendingRefundOperation<T extends PendingRefund>(rows:readonly T[],jobId:string):T|undefined {
    const conflict=()=>new ConflictException('Payment fee accounting requires reconciliation.');
    if (rows.length>1) throw conflict();
    const row=rows[0];
    if (!row) return undefined;
    if (!['STARTED','REQUIRES_RECONCILIATION'].includes(row.status) ||
        row.jobId!==jobId || typeof row.id!=='string' || !row.id.length || row.id.trim()!==row.id ||
        typeof row.approval!=='string' || !/^qa-refund-v1:[1-9][0-9]{0,9}:[a-f0-9]{64}$/.test(row.approval) ||
        row.externalReference!==row.approval || row.completedAt!==null ||
        !(row.createdAt instanceof Date) || !Number.isFinite(row.createdAt.getTime())) throw conflict();
    return row;
}

type FollowupApproval = PendingRefund & {
    paymentId:string; adminId:string; priorPence:number; servicePence:number;
    previousReversal:string|null; outcome:string;
};

// Match the immutable columns protected by the database history trigger.
// Take a scalar snapshot so even a mutable Date object cannot extend authority.
export function captureFollowupApproval(row:FollowupApproval) {
    selectPendingRefundOperation([row],row.jobId);
    return Object.freeze([row.id,row.paymentId,row.jobId,row.adminId,row.priorPence,
        row.previousReversal,row.servicePence,row.outcome,row.approval,row.createdAt.getTime()] as const);
}

export function assertFollowupApproval(expected:ReturnType<typeof captureFollowupApproval>,row:FollowupApproval|undefined) {
    if (!row || captureFollowupApproval(row).some((value,index)=>value!==expected[index]))
        throw new ConflictException('Payment fee accounting requires reconciliation.');
}

type InitialRefundApproval = {
    id:string; status:string; jobId:string; paymentId:string; adminId:string;
    outcome:string; externalReference:string|null; createdAt:Date; completedAt:Date|null;
};

export function selectInitialRefundOperation<T extends InitialRefundApproval>(rows:readonly T[],jobId:string,paymentId:string,reference:string|null,outcome:string):T|undefined {
    const conflict=()=>new ConflictException('Payment fee accounting requires reconciliation.');
    if (rows.length>1) throw conflict();
    const row=rows[0];
    if (!row) return undefined;
    const id=(value:unknown):value is string=>typeof value==='string' && value.length>0 && value.trim()===value;
    if (!id(row.id) || !id(row.adminId) || !id(row.jobId) || !id(row.paymentId) ||
        row.jobId!==jobId || row.paymentId!==paymentId ||
        !['REFUND','PARTIAL_REFUND'].includes(row.outcome) || row.outcome!==outcome ||
        typeof row.externalReference!=='string' || !/^qa-refund-v1:[1-9][0-9]{0,9}:[a-f0-9]{64}$/.test(row.externalReference) ||
        row.externalReference!==reference || !['STARTED','REQUIRES_RECONCILIATION'].includes(row.status) ||
        row.completedAt!==null || !(row.createdAt instanceof Date) || !Number.isFinite(row.createdAt.getTime())) throw conflict();
    return row;
}

export function captureInitialRefundApproval(row:InitialRefundApproval) {
    selectInitialRefundOperation([row],row.jobId,row.paymentId,row.externalReference,row.outcome);
    return Object.freeze([row.id,row.jobId,row.paymentId,row.adminId,row.outcome,row.externalReference,row.createdAt.getTime()] as const);
}

export function assertInitialRefundApproval(expected:ReturnType<typeof captureInitialRefundApproval>,row:InitialRefundApproval|undefined) {
    if (!row || captureInitialRefundApproval(row).some((value,index)=>value!==expected[index]))
        throw new ConflictException('Payment fee accounting requires reconciliation.');
}
