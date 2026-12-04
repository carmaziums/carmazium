import { PrismaService } from '../prisma/prisma.service';
import { MarketplaceDiscovery } from './marketplace-discovery';
import { refreshDiscoveryIndex } from './marketplace-discovery-index';

/** Explicit maintenance only. No scheduler, startup hook or public write endpoint. */
async function main() {
    const args = process.argv.slice(2);
    if (process.env.TRADEXCHANGE_DISCOVERY_INDEX_REFRESH_ENABLED !== 'true' || !args.includes('--write') ||
        args.some(a => a !== '--write' && !/^--max-batches=\d+$/.test(a) && !/^--after=[A-Za-z0-9_-]{1,120}$/.test(a))) {
        throw new Error('Requires explicit refresh flag and --write; optional --max-batches=1..100 and --after=cursor.');
    }
    const maxBatches = Number(args.find(a => a.startsWith('--max-batches='))?.split('=')[1] ?? 1);
    if (!Number.isInteger(maxBatches) || maxBatches < 1 || maxBatches > 100) throw new Error('Invalid batch budget.');
    const db = new PrismaService(), discovery = new MarketplaceDiscovery(true);
    let cursor = args.find(a => a.startsWith('--after='))?.slice(8) ?? '', scanned = 0, written = 0;
    try {
        for (let batch = 0; batch < maxBatches; batch++) {
            const result = await refreshDiscoveryIndex(db, discovery, cursor);
            scanned += result.scanned; written += result.written;
            if (!result.nextCursor) { console.log(JSON.stringify({ scanned, written, complete: true })); return; }
            cursor = result.nextCursor;
        }
        console.log(JSON.stringify({ scanned, written, complete: false, nextCursor: cursor }));
    } finally { await db.$disconnect(); }
}
if (require.main === module) main().catch(() => {
    // Never emit credential-bearing Prisma/HTTP errors or private addresses.
    console.error('Location refresh did not complete. Check the explicit flags, database migration and source availability.');
    process.exitCode = 1;
});
