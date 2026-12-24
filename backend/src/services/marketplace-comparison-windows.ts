import { Prisma, PrismaClient } from '@prisma/client';
import type { CatalogueRow } from './marketplace-catalogue.service';
import { fitsReservationDuration, londonMinuteToUtc, requireReservationDate, reservationWindows } from './marketplace-reservation-calendar';

const london = new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'});
const day = (date:Date) => {
    const p=Object.fromEntries(london.formatToParts(date).map(x=>[x.type,x.value]));
    return p.year+'-'+p.month+'-'+p.day;
};
export type ComparisonWindow={date:string;startsAt:string;endsAt:string};
type Occupied={count:number;limit:number};

// Read the same shared transport capacity as reservation holds in two bounded
// date-range queries. Only a suggested window leaves the server.
export async function comparisonWindows(db:PrismaClient,rows:CatalogueRow[],preferred:string|undefined,now:Date) {
    const first=preferred ? requireReservationDate(preferred,now) : day(now);
    const dates=Array.from({length:preferred?1:30},(_,i)=>new Date(Date.parse(first)+i*86400000).toISOString().slice(0,10));
    const last=dates[dates.length-1];
    const ids=[...new Set(rows.map(r=>r.capabilityId))];
    const blocked=new Set<string>(), occupied=new Map<string,Occupied>();
    const add=(id:string,date:string,limit=Infinity)=>{
        const key=id+'/'+date, prior=occupied.get(key);
        occupied.set(key,{count:(prior?.count ?? 0)+1,limit:Math.min(prior?.limit ?? Infinity,limit)});
    };
    if (ids.length) {
        const type=rows[0].category==='inspection'?'INSPECTION':'DELIVERY';
        const [holds,jobs]=await db.$transaction([
            db.marketplaceCapacityHold.findMany({
                where:{serviceDate:{gte:new Date(first),lte:new Date(last)},expiresAt:{gt:now},cancellation:null,booking:null,
                    quotation:{revision:{capabilityId:{in:ids}}}},
                select:{serviceDate:true,capacityLimit:true,quotation:{select:{revision:{select:{capabilityId:true}}}}},
            }),
            db.serviceJob.findMany({
                where:{contractor:{capabilities:{some:{id:{in:ids}}}},serviceType:type,
                    status:{in:['ACCEPTED','PAID','IN_PROGRESS','DISPUTED']},
                    OR:[{requestedFor:null},{requestedFor:{gte:londonMinuteToUtc(first,0)!,lt:londonMinuteToUtc(last,1440)!}}]},
                select:{requestedFor:true,contractor:{select:{capabilities:{where:{id:{in:ids},serviceType:type},select:{id:true}}}}},
            }),
        ],{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
        for (const h of holds) add(h.quotation.revision.capabilityId,h.serviceDate.toISOString().slice(0,10),h.capacityLimit);
        for (const job of jobs) for (const cap of job.contractor?.capabilities ?? []) {
            if (!job.requestedFor) blocked.add(cap.id);
            else add(cap.id,day(job.requestedFor));
        }
    }
    const cache=new Map<string,ReturnType<typeof reservationWindows>>();
    return (row:CatalogueRow,duration?:number):ComparisonWindow|null=>{
        if (blocked.has(row.capabilityId) || !row.verificationExpiresAt) return null;
        for (const date of dates) {
            const key=row.id+'/'+date, busy=occupied.get(row.capabilityId+'/'+date);
            let windows=cache.get(key);
            if (!windows) {
                windows=reservationWindows(row.configuration,date,new Date(row.verificationExpiresAt),now)
                    .filter(w=>Math.min(w.capacity,busy?.limit ?? Infinity)>(busy?.count ?? 0))
                    .sort((a,b)=>a.startMinute-b.startMinute);
                cache.set(key,windows);
            }
            // Transport has no inspection-package duration; only that case may omit it.
            const window=windows.find(w=>(row.category!=='inspection' && duration===undefined) || fitsReservationDuration(w,duration));
            if (window) return {date,startsAt:window.startsAt,endsAt:window.endsAt};
        }
        return null;
    };
}
