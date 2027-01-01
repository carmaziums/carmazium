import { classifyDeliveryFailure, recipientHash } from './email-delivery-policy';
import { parseGmailDeliveryReport } from './gmail-delivery-report';
import { EmailService } from './email.service';
import { AuthService } from '../auth/auth.service';
import { resolveFrontendUrl } from '../core/frontend-url';

const dsn = (diagnostic='552 1 Requested mail action aborted, mailbox not found', status='5.1.1', auth='dkim=pass header.i=@googlemail.com') => Buffer.from([
    'From: Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
    'To: sender@example.invalid', 'Message-ID: <bounce@example.invalid>', 'In-Reply-To: <original@example.invalid>',
    `ARC-Authentication-Results: i=1; mx.google.com; ${auth}; dmarc=pass`,
    'MIME-Version: 1.0', 'Content-Type: multipart/report; boundary="report"; report-type=delivery-status','',
    '--report','Content-Type: text/plain','','Delivery failure',
    '--report','Content-Type: message/delivery-status','','Reporting-MTA: dns; googlemail.com','',
    'Final-Recipient: rfc822; recipient@example.invalid','Action: failed',`Status: ${status}`,`Diagnostic-Code: smtp; ${diagnostic}`,'',
    '--report--','',
].join('\r\n'));

describe('delivery failure policy',()=>{
    it.each([
        ['5.1.1','550 5.1.1 unauthorized sender','SENDER_AUTH'],
        ['5.1.1','552 1 Requested mail action aborted, mailbox not found','INVALID_RECIPIENT'],
        ['5.2.2','Mailbox full','TEMPORARY'],['4.2.0','Please retry later','TEMPORARY'],
        ['5.7.1','DKIM failed','SENDER_AUTH'],['5.7.1','Policy rejected','UNKNOWN'],
    ])('classifies %s %s without deleting accounts',(status,text,want)=>expect(classifyDeliveryFailure(status,text)).toBe(want));
    it('normalizes only case and outer whitespace',()=>{
        expect(recipientHash(' A+tag@Example.invalid ')).toBe(recipientHash('a+tag@example.invalid'));
        expect(recipientHash('a+tag@example.invalid')).not.toBe(recipientHash('a@example.invalid'));
    });
    it('parses a real MIME delivery-status part without retaining message bodies',async()=>{
        expect(await parseGmailDeliveryReport(dsn())).toEqual([{email:'recipient@example.invalid',messageId:'<original@example.invalid>',sourceId:'<bounce@example.invalid>',reason:'INVALID_RECIPIENT'}]);
    });
    it('classifies relay rejection separately from nonexistent mailbox',async()=>{
        expect((await parseGmailDeliveryReport(dsn('550 5.1.1 unauthorized sender')))[0].reason).toBe('SENDER_AUTH');
    });
    it('rejects spoofed/untrusted, unrelated and oversized reports',async()=>{
        expect(await parseGmailDeliveryReport(dsn('mailbox not found','5.1.1','dkim=fail header.i=@googlemail.com'))).toEqual([]);
        expect(await parseGmailDeliveryReport(Buffer.from(dsn().toString().replace('mailer-daemon@googlemail.com','attacker@example.invalid')))).toEqual([]);
        expect(await parseGmailDeliveryReport(Buffer.alloc(131073))).toEqual([]);
    });
});

describe('outbound delivery enforcement',()=>{
    function make(){
        const s:any=Object.create(EmailService.prototype);
        s.primary='gmail';s.fallback='resend';s.logger={log:jest.fn(),warn:jest.fn(),error:jest.fn()};
        s.delivery={allowed:jest.fn().mockResolvedValue(true),accepted:jest.fn().mockResolvedValue(undefined),recordFailure:jest.fn().mockResolvedValue(undefined)};
        s.sendViaGmail=jest.fn().mockResolvedValue('accepted');s.sendViaResend=jest.fn().mockResolvedValue('fallback');
        return s;
    }
    const message={to:'recipient@example.invalid',subject:'Synthetic test',html:'Test'};
    it('blocks a known bad address without provider calls',async()=>{
        const s=make();s.delivery.allowed.mockResolvedValue(false);
        expect(await s.sendEmail(message)).toBeNull();expect(s.sendViaGmail).not.toHaveBeenCalled();expect(s.sendViaResend).not.toHaveBeenCalled();
    });
    it('does not duplicate accepted mail when the receipt write fails',async()=>{
        const s=make();s.delivery.accepted.mockRejectedValue(new Error('DB unavailable'));
        expect(await s.sendEmail(message)).toEqual({id:'accepted'});expect(s.sendViaResend).not.toHaveBeenCalled();
    });
    it('does not blindly fallback after an ambiguous send timeout',async()=>{
        const s=make();s.sendViaGmail.mockRejectedValue({code:'ETIMEDOUT',message:'timeout after DATA'});
        expect(await s.sendEmail(message)).toBeNull();expect(s.sendViaResend).not.toHaveBeenCalled();
    });
    it('can fallback after credentials are rejected before submission',async()=>{
        const s=make();s.sendViaGmail.mockRejectedValue({code:'EAUTH',message:'auth failed'});
        expect(await s.sendEmail(message)).toEqual({id:'fallback'});
    });
    it('does not fallback when a private integration provider returns no acceptance receipt',async()=>{
        const s=make();s.sendViaGmail.mockResolvedValue(null);
        expect(await s.sendEmail({...message,sensitiveRecipients:true})).toBeNull();
        expect(s.sendViaResend).not.toHaveBeenCalled();
    });
    it.each(['ECONNECTION','ETIMEDOUT','ECONNRESET'])('does not fallback for private integration %s after possible submission',async code=>{
        const s=make();s.sendViaGmail.mockRejectedValue({code,message:'connection closed during DATA'});
        expect(await s.sendEmail({...message,sensitiveRecipients:true})).toBeNull();
        expect(s.sendViaResend).not.toHaveBeenCalled();
    });
    it('can safely fallback a private integration after authentication rejection',async()=>{
        const s=make();s.sendViaGmail.mockRejectedValue({code:'EAUTH',message:'auth failed'});
        expect(await s.sendEmail({...message,sensitiveRecipients:true})).toEqual({id:'fallback'});
    });
    it('redacts private integration routing addresses from failure logs',async()=>{
        const s=make();const address='synthetic-route@invite.trustpilot.com';
        s.sendViaGmail.mockRejectedValue({code:'ETIMEDOUT',message:'Timeout for '+address});
        expect(await s.sendEmail({...message,to:address,sensitiveRecipients:true})).toBeNull();
        expect(JSON.stringify(s.logger.error.mock.calls)).not.toContain(address);
        expect(s.sendViaResend).not.toHaveBeenCalled();
    });
});

describe('verification request boundaries',()=>{
    function make(pending=true){
        const s:any=Object.create(AuthService.prototype);
        s.prisma={$queryRaw:jest.fn().mockResolvedValue(pending?[{id:'pending'}]:[])};
        s.delivery={claimVerification:jest.fn().mockResolvedValue(true)};
        s.supabase={auth:{admin:{generateLink:jest.fn().mockResolvedValue({data:{properties:{action_link:'https://example.invalid/verify'},user:{user_metadata:{}}}})}}};
        s.emailService={sendBrandedEmail:jest.fn().mockResolvedValue({id:'synthetic'})};s.logger={log:jest.fn(),error:jest.fn()};
        return s;
    }
    it('does not create unknown users or send verified-account login links',async()=>{
        const s=make(false);await s.sendVerificationEmail('unknown@example.invalid','https://evil.invalid');
        expect(s.supabase.auth.admin.generateLink).not.toHaveBeenCalled();
    });
    it('does not invalidate a link or send again when rate limited',async()=>{
        const s=make();s.delivery.claimVerification.mockResolvedValue(false);
        await s.sendVerificationEmail('pending@example.invalid','https://evil.invalid');expect(s.supabase.auth.admin.generateLink).not.toHaveBeenCalled();
    });
    it('keeps the resend action readable without gradients and preserves the verification URL',async()=>{
        const s=make();
        const link='https://example.invalid/verify?token=example&type=magiclink&redirect_to=carmazium%3A%2F%2Fauth%2Fcallback';
        s.supabase.auth.admin.generateLink.mockResolvedValue({data:{properties:{action_link:link}}});
        await s.sendVerificationEmail('pending@example.invalid','carmazium://auth/callback');
        const {bodyHtml}=s.emailService.sendBrandedEmail.mock.calls[0][0];
        expect(bodyHtml).toContain('bgcolor="#ffffff"');
        expect(bodyHtml).toContain('color:#941023;text-decoration:underline;">Verify my email</a>');
        expect(bodyHtml).not.toMatch(/gradient|[;"]color:\s*#fff(?:fff)?;/i);
        expect(bodyHtml.match(/href="([^"]+)"/g)).toEqual(['href="'+link.replace(/&/g,'&amp;')+'"']);
    });
    it('normalizes the address and pins the callback to the configured frontend',async()=>{
        const s=make();await s.sendVerificationEmail(' Pending@Example.invalid ','https://evil.invalid/callback');
        expect(s.supabase.auth.admin.generateLink).toHaveBeenCalledWith(expect.objectContaining({email:'pending@example.invalid',options:{redirectTo:`${new URL(resolveFrontendUrl(process.env.FRONTEND_URL)).origin}/auth/callback?redirect_to=%2Fauth%2Fonboarding`} }));
    });
});
