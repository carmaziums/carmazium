/**
 * Conservative gate for MaziuM replies in official SUPPORT conversations.
 * This module does not send messages or grant administrative privileges.
 * An authenticated backend workflow must verify the room, latest message,
 * human takeover state, and idempotency before any delivery.
 */
export type SupportDecision =
    | { action: 'ESCALATE'; reason: string }
    | { action: 'DRAFT'; reason: 'ROUTINE_SUPPORT' };

// Financial commitments and privileged actions require a person. Merely
// mentioning a fee, verification, a complaint or an account is not a decision.
const PRIVATE_CONTENT = [
    /\b(?:my (?:api key|one.time code|otp|cvv)|(?:api key|one.time code|otp|cvv|password)\s*(?:is\b|:|=))/i,
    /\b(?:(?:my bank (?:account|details)|my sort code)\s*(?:is\b|are\b|:|=)|iban\b|card number\b|account number\b|sortcode\b)/i,
    /\b(?:send|give|share|here (?:is|are))\b.{0,30}\b(?:bank (?:account|details|transfer details)|payment details)\b/i,
    // Never send obviously sensitive free-text support enquiries to an
    // external model on a default-on support channel; a staff member reviews.
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
    /\b(?:\+44\s?7|07)\d(?:[\s-]?\d){8}\b/i,
    /\b(?:passport number|national insurance number|ni number|date of birth|my full address|my home address|my driving licence number)\b/i,
    /\b(?:medical condition|disability|anxiety disorder|mental health|pregnancy|diagnosis|health records?|medical records?)\b/i,
];

export function hasSensitiveSupportContent(message: string): boolean {
    return PRIVATE_CONTENT.some(pattern => pattern.test(message));
}

/** Separate private data from requests requiring a staff decision. Public help
 * about payouts, refunds or listing prices is not itself a financial action. */
// Financial action words in explanations ("does that approve my bonus?") are
// not instructions to this assistant. Require an imperative or an explicit
// request to the assistant; retain requests later in a compound question.
const ACTION_REQUEST = String.raw`(?:^\s*|[.!?;]\s*|\b(?:and|also|then)\s+|\b(?:can|could|would|will)\s+you\s+|\b(?:want|need|ask)\s+(?:you|(?:a |the |your )?(?:human|agent|support team|staff))\s+to\s+)(?:please\s+)?`;
const STAFF_ACTION = [
    new RegExp(ACTION_REQUEST + String.raw`(?:send|release|approve|process|make|issue|pay|expedite|guarantee)\s+(?:(?:me|my|our|the|this|that|a|an|your|seller|pending|outstanding|full|entire|approved|him|her|them|his|their)\s+){0,5}(?:payout|bonus|reward|£?100|money|payment)\b`, 'i'),
    /^(?:please )?(?:change|update) my bank (?:account|details)\b/i,
    /\b(?:delete|close) (?:my |the )?account\b/i,
    /\b(?:change|waive|reduce|cancel) (?:the |my )?(?:fee|payment|invoice|role)\b/i,
    new RegExp(ACTION_REQUEST + String.raw`(?:approve|reject|override|reinstate|ban|suspend) (?:my |the |this |a )?(?:dealer |business )?(?:account|payment|refund|listing|verification|kyc|user)\b`, 'i'),
    /\b(?:gdpr|data erasure|personal data request|subject access|remove my data)\b/i,
    /\b(?:legal action|solicitor|court|sue|lawsuit|litigation|small claims|trading standards)\b/i,
    /\b(?:hacked|unauthorised access|stolen account|security breach|phishing|privacy complaint|data breach|identity theft)\b/i,
    /\b(?:dispute this sale|chargeback|compensate me|compensation for|reverse (?:a |the )?charge)\b/i,
    new RegExp(ACTION_REQUEST + String.raw`(?:refund|reimburse|repay|release|withdraw|transfer)\b[^.!?;]{0,35}\b(?:my|me|our|money|funds|payment|fee|reward)\b`, 'i'),
    /\b(?:paid|charged|debited) (?:twice|two times)|\bduplicate (?:charge|payment)\b/i,
];

// Exact task intent, not a broad mention of money. Do not let a general-help
// prefix exempt a compound request to issue money or alter privileges.
export function requiresStaffDecision(message: string): boolean {
    return STAFF_ACTION.some(pattern => {
        for (const match of message.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))) {
            // A coordinated predicate keeps the subject of its question:
            // "will it approve the advert and release my reward?" asks about
            // behaviour; it does not instruct the assistant to release funds.
            // Do not exempt a fresh sentence, "also", "please", or a direct
            // request to "you". Continue scanning for later real requests.
            const clause = message.slice(0, match.index).split(/[.!?;]/).pop() || '';
            const explanatoryContinuation = /^(?:and\s+|then\s+)/i.test(match[0])
                && !/\bplease\b/i.test(match[0])
                && /\b(?:does|do|did|will|would|can|could|should|may|might)\s+(?:it|that|this|editing|changing|paying|uploading)\b/i.test(clause)
                && !/\b(?:but|please|also|you)\b/i.test(clause);
            if (!explanatoryContinuation) return true;
        }
        return false;
    });
}

/** A firm refusal or repeated request must bypass the one-time offer. */
export function requiresImmediateHumanSupport(message: string): boolean {
    return /\b(?:stop|disable|turn off|opt out|no more|don'?t|do not|no longer|instead|still|insist|already asked|asked before|just connect|just transfer|human only|person only)\b/i.test(message);
}

export function classifySupportMessage(message: string): SupportDecision {
    const content = message.trim();
    if (!content || content.length > 4000) {
        return { action: 'ESCALATE', reason: 'EMPTY_OR_OVERSIZED' };
    }
    if (requestsHumanSupport(content) || hasSensitiveSupportContent(content) || requiresStaffDecision(content)) {
        return { action: 'ESCALATE', reason: 'SENSITIVE_OR_APPROVAL_REQUIRED' };
    }
    return { action: 'DRAFT', reason: 'ROUTINE_SUPPORT' };
}

/** Never silently enable AI replies when an administrator is involved. */
export function canPrepareSupportDraft(input: {
    context: string;
    supportClosedAt: Date | null;
    humanAssigned: boolean;
    latestSenderIsCustomer: boolean;
    alreadyRepliedToLatestMessage: boolean;
    consentToAi: boolean;
}): boolean {
    return input.context === 'SUPPORT'
        && input.supportClosedAt === null
        && !input.humanAssigned
        && input.latestSenderIsCustomer
        && !input.alreadyRepliedToLatestMessage
        && input.consentToAi;
}

/**
 * Gate for unattended delivery. A draft being available is not authorisation
 * to send: every condition must be rechecked against fresh database state
 * immediately before the atomic delivery operation.
 */
export function canAutoReplyToSupport(input: {
    enabled: boolean;
    context: string;
    roomClosed: boolean;
    roomDeleted: boolean;
    aiDisclosedAndConsented: boolean;
    optedOut: boolean;
    humanTakeover: boolean;
    latestMessageFromCustomer: boolean;
    /** Trusted server-side sender/participant check; never infer from message text. */
    senderIdentityVerified: boolean;
    /** Reply must originate from the dedicated, server-owned AI account. */
    dedicatedAiSenderVerified: boolean;
    latestMessageHasAttachment: boolean;
    latestMessageIdMatches: boolean;
    alreadyProcessed: boolean;
    withinRateAndBudgetLimits: boolean;
    incomingMessage: string;
    proposedReply: string;
}): boolean {
    return input.enabled
        && input.context === 'SUPPORT'
        && !input.roomClosed
        && !input.roomDeleted
        && input.aiDisclosedAndConsented
        && !input.optedOut
        && !input.humanTakeover
        && input.latestMessageFromCustomer
        && input.senderIdentityVerified
        && input.dedicatedAiSenderVerified
        && !input.latestMessageHasAttachment
        && input.latestMessageIdMatches
        && !input.alreadyProcessed
        && input.withinRateAndBudgetLimits
        && classifySupportMessage(input.incomingMessage).action === 'DRAFT'
        && safeAutomaticSupportReply(input.proposedReply);
}

/**
 * Stable delivery key for retries of the same inbound support message.
 * The sender's unique clientMessageId index enforces at-most-one stored
 * reply per incoming message; it is not sufficient on its own to prevent
 * a human/AI race, which must be resolved in a database transaction.
 */
export function supportAutoReplyClientMessageId(incomingMessageId: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(incomingMessageId)) {
        throw new Error('Invalid incoming support message identifier');
    }
    return `mazium-support-${incomingMessageId.toLowerCase()}`;
}

/**
 * A customer's plain-language request for a person is an opt-out signal.
 * The caller must persist the preference and route the room to human support;
 * this classifier does not itself mutate the room or send a message.
 */
export function requestsHumanSupport(message: string): boolean {
    // Negation applies to the explicit contact request, not the entire message:
    // a later 'but connect me to a person' must still be honoured. Normalise
    // apostrophes used by mobile keyboards. Never strip a refusal of AI.
    const content = message.replace(/[‘’]/g, "'").replace(
        /\b(?:do not|don't|dont|never|no longer)\s+(?:(?:want|need|wish)\s+(?:to\s+)?)?(?:(?:talk|speak|chat)\s+(?:to|with)\s+|(?:connect|transfer|send|pass)\s+me\s+to\s+)?(?:a |an |the |your )?(?:human(?: support| agent| being| representative)?|real person|actual person|live agent|support agent|staff member|manager|supervisor|person|customer support|support team)\b/gi,
        ' [declined human contact] ',
    );
    return [
        /^(?:a |an |the )?(?:human|real person|actual person|live agent|support agent|staff member|manager|supervisor)(?: please)?[.!? ]*$/i,
        /\b(?:want|need|prefer|request)\s+(?:(?:to\s+)?(?:speak|talk|chat)\s+(?:to|with)\s+)?(?:a |an |the |your )?(?:human|real person|actual person|live agent|support agent|staff member|manager|supervisor)\b/i,
        /\b(?:speak|talk|chat|connect|transfer|put me through|pass me|escalate)\b[^.!?;]{0,40}\b(?:human|real person|actual person|live agent|support agent|staff member|manager|supervisor)\b/i,
        /\b(?:speak|talk|chat|connect|transfer|put me through)\s+(?:me\s+)?(?:to|with)\s+(?:a|an|the|someone|somebody)?\s*(?:person|representative|someone|somebody|agent)\b/i,
        /\b(stop|disable|turn off|opt out of|no more) (?:the |your )?(?:ai|bot|automated|automatic)\b/i,
        /\b(don't|do not|no longer) (?:want to )?(?:talk to|chat with|speak to) (?:an? )?(?:ai|bot|robot)\b/i,
        /\b(?:transfer|connect|put me through|pass me|send me|escalate|speak|talk|chat)\b.{0,35}\b(?:customer (?:service|support|care|team|department)|support (?:team|department)|your team|someone from (?:support|your team))\b/i,
        /\b(?:need|want|prefer|request|speak to)\b.{0,25}\b(?:human support|person instead|real person|human being|human representative|actual human)\b/i,
    ].some((pattern) => pattern.test(content));
}

/**
 * Determine the sender from trusted persisted user/room IDs, never from
 * message text, display name, role labels supplied by a client, or content.
 * Only the non-support participant can trigger a support AI response.
 * The official support account and every other sender fail closed.
 */
export function isInboundCustomerSupportMessage(input: {
    context: string;
    senderId: string;
    initiatorId: string;
    participantId: string;
    officialSupportAccountId: string;
    senderIsAutomated: boolean;
}): boolean {
    const { context, senderId, initiatorId, participantId, officialSupportAccountId, senderIsAutomated } = input;
    if (context !== 'SUPPORT' || senderIsAutomated || !senderId || !officialSupportAccountId) return false;
    if (initiatorId === participantId) return false;
    if (officialSupportAccountId !== initiatorId && officialSupportAccountId !== participantId) return false;
    const customerId = officialSupportAccountId === initiatorId ? participantId : initiatorId;
    return senderId === customerId && senderId !== officialSupportAccountId;
}


/** Read-only support can explain listing changes, but cannot claim to make them.
 * Keep these checks tied to a listing/price object so ordinary wording such as
 * "I've listed the steps" or "I can guide you" remains useful support.
 */
function claimsListingMutation(reply: string): boolean {
    const listing = String.raw`(?:(?:your|the|this|that|a|an|existing|retail|auction)\s+){0,4}(?:cars?|vehicles?|listings?|adverts?|advertisements?|ads?|asking\s+price|reserve\s+price|price)\b(?!['’]s\s|\s+(?:details|features|options|steps|requirements|specifications|calculation)\b)`;
    const actor = String.raw`\b(?:I|we)(?:'ve| have| will| can| shall|'ll|'m| am|'re| are)?\s+(?:(?:already|just|now|successfully)\s+){0,3}`;
    const action = String.raw`(?:list(?:ed|ing)?|re-?list(?:ed|ing)?|publish(?:ed|ing)?|updat(?:e|ed|ing)|repric(?:e|ed|ing))`;
    const pricedPronoun = String.raw`(?:it|them)\s+(?:to|at|for)\s+£?\d`;
    if (new RegExp(actor + action + String.raw`\s+(?:` + listing + '|' + pricedPronoun + ')', 'i').test(reply)) return true;
    if (new RegExp(actor + String.raw`set\s+(?:(?:your|the|this|that)\s+)?(?:asking\s+|reserve\s+)?price\b`, 'i').test(reply)) return true;

    const passive = new RegExp(String.raw`\b(?:your|the|this|that)\s+` + listing +
        String.raw`\s+(?:(?:has|have)\s+(?:(?:already|just|now)\s+)?been|is|are|was|were)\s+(?:(?:already|just|now|successfully)\s+){0,3}(?:listed|re-?listed|published|updated|repriced)\b(?:\s+(?:just\s+)?now)?`, 'gi');
    for (const match of reply.matchAll(passive)) {
        // A successful read-only lookup may report "Your car is listed" or
        // "was listed". Withhold completion claims, not plain observed status.
        if (!/\b(?:has|have|now|just)\b/i.test(match[0])) continue;
        const prefix = reply.slice(0, match.index).split(/[.!?;\n]/).pop() || '';
        // "Once your car has been listed ..." and "Check whether your car
        // has been listed" describe a condition, not an accomplished action.
        const conditional = /\b(?:if|once|when|after|before|until|whether)\s*$/i.test(prefix);
        const unverified = /\b(?:I|we)\s+(?:cannot|can't|couldn't|can not)\s+(?:confirm|verify|say)\s+(?:that\s+)?$/i.test(prefix);
        if (!conditional && !unverified) return true;
    }
    return false;
}

/** Informational wording about money is allowed; commitments and impersonation are not. */
export function safeAutomaticSupportReply(reply: string): boolean {
    const text = reply.replace(/[‘’]/g, "'");
    return !!reply.trim() && reply.length <= 6000
        && !claimsListingMutation(text)
        && !/\b(?:I|we)(?:'ve| have| will| can| shall|'ll)?\s+(?:already\s+)?(?:approved|approve|authorised|authorize|authorise|issued|issue|processed|process|sent|send|pay|paid|refund|refunded|waive|waived|guarantee|guaranteed|changed|deleted|verified)\b/i.test(text)
        && !/\b(?:I am|I'm) (?:a |your )?(?:human|real person|human agent)\b/i.test(text)
        && !/\b(?:your (?:refund|payout|payment|reward) (?:is|has been) (?:approved|processed|sent|guaranteed)|send (?:me|us) (?:your )?(?:password|otp|card number|bank details))\b/i.test(text);
}
