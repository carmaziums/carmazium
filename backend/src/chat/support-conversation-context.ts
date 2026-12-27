import { classifySupportMessage, hasSensitiveSupportContent } from './mazium-support-policy';

export type SupportConversationTurn = { role: 'user' | 'assistant'; content: string };

/** Only a recognised notice from the room's server-verified support participant
 * becomes context. Do not forward arbitrary staff text, vehicle details or
 * instructions as policy. A historical notice is not a live account lookup. */
function officialNoticeContext(content: string): string | null {
    if (!/^Your auction for .{1,250} has ended without a sale\./i.test(content)) return null;
    if (/Your Retail Listing is already live/i.test(content)) {
        return 'An earlier CarMazium notice in this conversation said an auction ended without a sale and that a linked Retail listing already existed. This is historical context, not a current listing-status check. Help the customer manage the existing Retail listing rather than creating a duplicate.';
    }
    if (/recommend moving it to a Retail Listing/i.test(content) && /List in Retail/i.test(content)) {
        return 'An earlier CarMazium notice in this conversation said an auction ended without a sale and suggested moving the saved vehicle to a Retail listing using List in Retail. This is historical context, not a current listing-status check. The customer is replying to that suggestion.';
    }
    return null;
}

/** Bounded, same-room text only. Do not forward private details from older turns. */
export function safeSupportConversation(
    history: { content: string | null; senderId: string; aiGenerated: boolean }[],
    customerId: string,
    latest: string,
    officialSupportId?: string,
): SupportConversationTurn[] {
    let turns: SupportConversationTurn[] = [];
    let allowOpeningAssistant = true;
    for (const message of history) {
        const content = message.content?.trim();
        if (!content) continue;
        if (hasSensitiveSupportContent(content) || content.length > 4000) {
            // Start a new context after protected content, including replies
            // which could repeat it. Never echo sensitive history to the model.
            turns = [];
            allowOpeningAssistant = false;
            continue;
        }
        if (message.senderId === customerId && !message.aiGenerated) {
            if (classifySupportMessage(content).action === 'DRAFT') {
                turns.push({ role: 'user', content });
                allowOpeningAssistant = true;
            } else {
                turns = []; // Do not answer follow-ups using context from before a staff request.
                allowOpeningAssistant = false;
            }
        } else if (officialSupportId && message.senderId === officialSupportId && !message.aiGenerated) {
            const notice = officialNoticeContext(content);
            if (notice) turns.push({ role: 'assistant', content: notice });
        } else if (message.aiGenerated && allowOpeningAssistant) {
            turns.push({ role: 'assistant', content });
        }
    }
    if (turns.at(-1)?.role !== 'user' || turns.at(-1)?.content !== latest.trim()) {
        if (classifySupportMessage(latest).action === 'DRAFT') turns.push({ role: 'user', content: latest.trim() });
    }
    return turns.slice(-40);
}
