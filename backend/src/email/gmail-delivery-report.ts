import { simpleParser } from 'mailparser';
import { classifyDeliveryFailure } from './email-delivery-policy';

export async function parseGmailDeliveryReport(source: Buffer) {
    if (source.length > 131072) return [];
    const mail = await simpleParser(source, { keepDeliveryStatus: true, skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });
    if (mail.from?.value?.length !== 1 || mail.from.value[0].address?.toLowerCase() !== 'mailer-daemon@googlemail.com') return [];
    const type = mail.headers.get('content-type') as any;
    if (type?.value !== 'multipart/report' || type.params?.['report-type'] !== 'delivery-status') return [];
    // Trust only Gmail's topmost authentication result, never a quoted body/header.
    const auth = mail.headerLines.find(h => h.key === 'authentication-results' || h.key === 'arc-authentication-results')?.line || '';
    if (!/\bmx\.google\.com;/.test(auth) || !/\bdkim=pass\b[^;]*header\.i=@googlemail\.com\b/.test(auth)) return [];
    if (!mail.messageId || !mail.inReplyTo) return [];
    const reports: Array<{ email: string; messageId: string; sourceId: string; reason: ReturnType<typeof classifyDeliveryFailure> }> = [];
    for (const part of mail.attachments.filter(a => a.contentType === 'message/delivery-status')) {
        const text = part.content.toString('utf8').replace(/\r?\n[ \t]+/g, ' ');
        for (const block of text.split(/\r?\n\r?\n/)) {
            const email = /^Final-Recipient:\s*rfc822;\s*([^\s<>]+@[^\s<>]+)\s*$/im.exec(block)?.[1];
            const action = /^Action:\s*(\w+)/im.exec(block)?.[1];
            const status = /^Status:\s*([245]\.\d{1,3}\.\d{1,3})/im.exec(block)?.[1];
            const diagnostic = /^Diagnostic-Code:\s*(.*)$/im.exec(block)?.[1] || '';
            if (!email || !['failed','delayed'].includes(action || '') || !status || status.startsWith('2.')) continue;
            reports.push({ email, messageId: mail.inReplyTo, sourceId: mail.messageId, reason: classifyDeliveryFailure(status, diagnostic) });
        }
    }
    return reports;
}
