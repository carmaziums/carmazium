import { classifySupportMessage, safeAutomaticSupportReply } from './mazium-support-policy';
import { verifiedNavigationReply } from '../ai/mazium-site-navigation';
import type { SupportConversationTurn } from './support-conversation-context';

/** Narrow, audited public guidance when model generation is unavailable.
 * This never reads or changes an account and never echoes free-form input.
 * Keep primary answers conversational: complicated or unmatched requests
 * remain with the model or existing staff-review path.
 * Sources: ListingWizard, seller/auctions, listings.service and pricing pages.
 */
export function localSupportGuidance(message: string, conversation: SupportConversationTurn[] = []): string | null {
    if (classifySupportMessage(message).action !== 'DRAFT') return null;
    const text = message.trim().replace(/[‘’]/g, "'").replace(/[.!?]+$/, '').trim();
    if (text.length > 220 || /[?;\n]|\b(?:but|also|and|already tried|still|not working|doesn't|cannot|can't|failed|error)\b/i.test(text)) return null;
    const recent = conversation.slice(-8);
    const context = recent.map(turn => turn.content).join('\n');
    const retailContext = /\b(?:retail|list in retail)\b/i.test(context);
    const unsoldContext = /\b(?:ended without a sale|unsold|no sale|did(?:n't| not) sell)\b/i.test(context) && retailContext;
    const existingRetailContext = /\b(?:(?:retail listing (?:already existed|is already live|is live))|(?:existing retail listing)|(?:already (?:listed|advertised).{0,30}retail))\b/i.test(context);
    const amountPattern = '(?:£\\s*|GBP\\s*)?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d{1,2})?\\s*(?:k|pounds?|GBP)?|five thousand';
    const vehicle = '(?:(?:my|the|this|that|our|a)\\s+)?(?:car|vehicle|it)(?:\\s+up)?';
    const list = new RegExp('^(?:please\\s+)?(?:(?:can|could|would) you\\s+)?(?:put|list|advertise|sell)\\s+(?:' + vehicle + '\\s+)?(?:in retail\\s+)?(?:for|at)\\s+(' + amountPattern + ')(?:\\s+please)?$', 'i');
    const change = new RegExp('^(?:please\\s+)?(?:(?:can|could|would) you\\s+)?(?:change|update|set|lower|reduce|increase|raise)\\s+(?:(?:my|the|its|this)\\s+)?(?:(?:asking|listing|retail)\\s+)?price\\s+(?:to|at)\\s+(' + amountPattern + ')(?:\\s+please)?$', 'i');
    const replyAmount = new RegExp('^(' + amountPattern + ')(?:\\s+please)?$', 'i');
    const listingMatch = text.match(list);
    const changeMatch = text.match(change);
    const priorTurns = recent.filter((turn, index) => !(index === recent.length - 1 && turn.role === 'user' && turn.content.trim() === message.trim()));
    // A bare number must answer the immediately preceding price question;
    // do not reuse an older question after the customer changed the subject.
    const previous = priorTurns.at(-1);
    const lastAssistant = previous?.role === 'assistant' ? previous.content : '';
    const shortReply = retailContext && /\b(?:what|which|how much)\b.{0,65}\b(?:price|ask|list)\b|\b(?:asking|retail) price\b.{0,65}\?/i.test(lastAssistant) ? text.match(replyAmount) : null;
    const priceMatch = listingMatch || changeMatch || shortReply;
    if (priceMatch) {
        const raw = priceMatch[1].toLowerCase().replace(/[,£\s]|gbp|pounds?/g, '');
        const amount = raw === 'fivethousand' ? 5000 : Number(raw.replace(/k$/, '')) * (raw.endsWith('k') ? 1000 : 1);
        if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) return null;
        const price = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 2 }).format(amount).replace(/\.00$/, '');
        if (/\b(?:active|running|live) auction\b|\bauction (?:is |still )?(?:active|running|live)\b/i.test(context)) {
            return `Do you mean ${price} as the auction reserve or as a Retail asking price? The available controls depend on the auction status and bids; I can guide you once that is clear.`;
        }
        if (changeMatch || existingRetailContext) {
            return `To set an existing advert's asking price to ${price}, open that vehicle in My Cars (/dashboard/user?tab=cars), or Stock / Inventory (/dashboard/dealer/inventory) for a dealer, and select Edit. Enter ${price} in the price field and save if editing is available; sale or auction status may restrict changes. I can guide you here, but cannot change the price from this chat.`;
        }
        if (unsoldContext) {
            return `For the Retail listing suggested above, use ${price} as your asking price. Open the saved vehicle from your seller dashboard and follow the List in Retail option mentioned in the notice, then enter ${price} and choose your package. Basic Retail costs £1 until sold; complete the displayed payment and review steps before it goes live. I can guide you, but cannot publish or change the listing from this chat.`;
        }
        return `You want to advertise the car at ${price}. Is this a new advert, an existing Retail listing, or a car whose auction has ended? That tells me the right steps without creating a duplicate listing.`;
    }
    let answer: string | null = null;
    if (/^(?:how much (?:does|is|to)|what (?:is|are))\b.{0,70}\b(?:retail|basic)\b.{0,35}\b(?:listing|advert|cost|fee|price)\b/i.test(text)) {
        answer = 'Basic Retail costs £1 until sold; Standard is £10 and Premium is £25. These are advertising packages, separate from the vehicle asking price. You can compare the current packages at /pricing.';
    } else if (/^(?:how (?:do|can) i|where (?:do|can) i) (?:list|advertise|sell) (?:my |a |the )?(?:car|vehicle)$/i.test(text)) {
        answer = 'For a new private-seller listing, start at /sell; dealers can use /dashboard/dealer/add-listing. Follow the vehicle details, photos and Auction or Retail steps. If this car is already saved, open it from your dashboard instead of creating another advert.';
    } else if (/^(?:where|how) (?:do|can) i (?:download|install|get) (?:the |your |carmazium )?(?:mobile )?app$/i.test(text)) {
        answer = 'Open /download-app for the current CarMazium installation options, then choose your device. The available store or download option shows the current release; installing it is a separate step.';
    } else if (/^how (?:do|can) i reset (?:my |a )?password$/i.test(text)) {
        answer = 'Use Forgot Password at /auth/forgot-password and follow the reset email. Never share your password or reset code in chat. If the link has expired, request a fresh reset email.';
    } else if (/^(?:how|where)\b/i.test(text)) {
        answer = verifiedNavigationReply(text);
    }
    return answer && safeAutomaticSupportReply(answer) ? answer : null;
}
