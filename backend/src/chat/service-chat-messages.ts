import { Prisma } from '@prisma/client';
type Db = { $queryRaw: any };
/** Historical customer-staff messages retain their side after membership or flag changes. */
async function hasLedger(db: Db): Promise<boolean> {
    const rows = await db.$queryRaw(Prisma.sql`SELECT to_regclass('public.service_customer_action_events') IS NOT NULL AS present`);
    return rows?.[0]?.present === true;
}
function customerPredicate(customer: Prisma.Sql, ledger: boolean) {
    return Prisma.sql`(m."senderId" = ${customer} ${ledger ? Prisma.sql`OR EXISTS (
        SELECT 1 FROM service_customer_action_events a
        WHERE a.action = 'CUSTOMER_CHAT_MESSAGE_SENT' AND a."resourceId" = m.id
          AND a."businessOwnerUserId" = ${customer} AND a."actorUserId" = m."senderId")` : Prisma.empty})`;
}
export async function serviceUnreadCounts(db: Db, roomIds: string[]) {
    if (!roomIds.length) return new Map<string, { customer: number; provider: number }>();
    const ledger = await hasLedger(db);
    const rows = await db.$queryRaw(Prisma.sql`
        SELECT m."chatRoomId" AS id,
          count(*) FILTER (WHERE ${customerPredicate(Prisma.sql`j."customerId"`, ledger)})::int AS customer,
          count(*) FILTER (WHERE NOT ${customerPredicate(Prisma.sql`j."customerId"`, ledger)})::int AS provider
        FROM messages m JOIN chat_rooms r ON r.id = m."chatRoomId"
        JOIN service_jobs j ON j.id = r."serviceJobId"
        WHERE m."chatRoomId" IN (${Prisma.join(roomIds)}) AND NOT m."isRead" AND m."deletedAt" IS NULL
        GROUP BY m."chatRoomId"`);
    return new Map<string, { customer: number; provider: number }>((rows ?? []).map((r: any) => [r.id, r]));
}
export async function serviceMessageSides<T extends { id: string; senderId: string }>(db: Db, messages: T[], customerId: string) {
    if (!messages.length) return [];
    const ledger = await hasLedger(db);
    const rows = ledger ? await db.$queryRaw(Prisma.sql`
        SELECT DISTINCT "resourceId" AS id FROM service_customer_action_events
        WHERE action = 'CUSTOMER_CHAT_MESSAGE_SENT' AND "businessOwnerUserId" = ${customerId}
          AND "resourceId" IN (${Prisma.join(messages.map(m => m.id))})`) : [];
    const customerMessages = new Set((rows ?? []).map((r: any) => r.id));
    return messages.map(m => ({ ...m, serviceSide: m.senderId === customerId || customerMessages.has(m.id) ? 'customer' as const : 'provider' as const }));
}
export async function markServiceMessagesRead(db: Db, roomId: string, customerId: string, readerIsCustomer: boolean) {
    const predicate = customerPredicate(Prisma.sql`${customerId}`, await hasLedger(db));
    const rows = await db.$queryRaw(Prisma.sql`UPDATE messages m SET "isRead" = true, "updatedAt" = CURRENT_TIMESTAMP
        WHERE m."chatRoomId" = ${roomId} AND NOT m."isRead" AND m."deletedAt" IS NULL
          AND ${readerIsCustomer ? Prisma.sql`NOT ${predicate}` : predicate} RETURNING m.id`);
    return rows.length;
}
