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
