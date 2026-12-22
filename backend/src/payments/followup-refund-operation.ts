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
