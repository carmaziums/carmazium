import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { TERMS_DOCUMENT } from './terms-document';

export const TERMS_VERSION = '2026-11-29';
export const TERMS_SHA256 = createHash('sha256').update(TERMS_DOCUMENT).digest('hex');
export const TERMS_NOTICE = 'We have clarified public vehicle photograph permissions and reuse in Terms sections 8 and 47, and the notice process in section 72. Private identity and handover images are excluded. You have at least 30 days from this notice to object at info@carmazium.com. Silence does not grant new photograph rights or GDPR consent. Existing listing eligibility is unchanged. Read and explicitly accept once at https://www.carmazium.com/terms-review.';
const NOTICE_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;

@Injectable()
export class TermsService {
 constructor(private readonly prisma: PrismaService) {}
 document() { return { version: TERMS_VERSION, sha256: TERMS_SHA256, text: TERMS_DOCUMENT, summary: TERMS_NOTICE }; }
 private noticeId(userId: string) { return createHash('sha256').update(`terms-notice:${TERMS_VERSION}:${userId}`).digest('hex'); }
 private async activeUser(userId: string) {
  const user = await this.prisma.user.findFirst({ where: { id: userId, deletedAt: null }, select: { id: true } });
  if (!user) throw new NotFoundException('Account not found');
 }
 private async immutableUpsert<T>(write:()=>Promise<T>, read:()=>Promise<T|null>):Promise<T> {
  try { return await write(); } catch(error) {
   // Prisma may emulate an empty-update upsert: concurrent first writes can
   // collide. Return the winning receipt without ever changing its timestamp.
   if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
   const existing=await read(); if(!existing) throw error; return existing;
  }
 }
 async notify(userId: string) {
  // The legal delivery receipt is server-only. Customer-editable inbox rows
  // cannot forge, backdate or erase the 30-day notice period.
  const deliver=()=>this.prisma.$transaction(async tx=>{
   const receipt=await tx.termsNoticeDelivery.upsert({
    where:{userId_version:{userId,version:TERMS_VERSION}},update:{},
    create:{userId,version:TERMS_VERSION,documentSha256:TERMS_SHA256},
   });
   const content={type:'TERMS_UPDATE',title:'Please review the updated CarMazium Terms',message:TERMS_NOTICE,
    data:{version:TERMS_VERSION,sha256:TERMS_SHA256,link:'/terms-review',screen:'Terms',noticeDays:30},createdAt:receipt.notifiedAt};
   await tx.notification.upsert({where:{id:this.noticeId(userId)},update:{userId,...content},create:{id:this.noticeId(userId),userId,...content}});
   return {createdAt:receipt.notifiedAt};
  });
  try{return await deliver()}catch(error){
   if(!(error instanceof Prisma.PrismaClientKnownRequestError)||error.code!=='P2002')throw error;
   return deliver();
  }
 }
 async status(userId: string) {
  await this.activeUser(userId);
  const notice = await this.notify(userId);
  const acceptance = await this.prisma.termsAcceptance.findUnique({where:{userId_version:{userId,version:TERMS_VERSION}}});
  return { ...this.document(), accepted: !!acceptance, acceptance,
   notifiedAt: notice.createdAt, earliestEffectiveAt: new Date(notice.createdAt.getTime()+NOTICE_PERIOD_MS),
   // A notice/elapsed time alone never writes acceptance or partner eligibility.
  };
 }
 async accept(userId: string, body: {version?: unknown; sha256?: unknown; explicitAcceptance?: unknown; channel?: unknown}) {
  if (body?.explicitAcceptance !== true || body.version !== TERMS_VERSION || body.sha256 !== TERMS_SHA256 ||
      !['WEB','ANDROID','IOS'].includes(body.channel as string)) throw new BadRequestException('Review the current Terms and explicitly accept them.');
  await this.activeUser(userId);
  const acceptance = await this.immutableUpsert(()=>this.prisma.termsAcceptance.upsert({
   where: {userId_version:{userId,version:TERMS_VERSION}}, update: {},
   create: {userId,version:TERMS_VERSION,documentSha256:TERMS_SHA256,channel:body.channel as string},
  }),()=>this.prisma.termsAcceptance.findUnique({where:{userId_version:{userId,version:TERMS_VERSION}}}));
  return {accepted:true,acceptance};
 }
 async notificationPreview() {
  const [eligible,notified] = await Promise.all([
   this.prisma.user.count({where:{deletedAt:null}}),
   this.prisma.termsNoticeDelivery.count({where:{version:TERMS_VERSION,user:{deletedAt:null}}}),
  ]);
  return {version:TERMS_VERSION,channel:'IN_APP',eligible,notified,pending:Math.max(0,eligible-notified),summary:TERMS_NOTICE};
 }
 async notifyBatch() {
  const users=await this.prisma.user.findMany({where:{deletedAt:null,termsNotices:{none:{version:TERMS_VERSION}}},select:{id:true},orderBy:{id:'asc'},take:100});
  for(const user of users) await this.notify(user.id);
  return {processed:users.length,...await this.notificationPreview()};
 }
}
