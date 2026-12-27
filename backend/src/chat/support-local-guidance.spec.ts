import { localSupportGuidance } from './support-local-guidance';
import { safeAutomaticSupportReply } from './mazium-support-policy';
import { hasUnverifiedNavigationPath } from '../ai/mazium-site-navigation';
import type { SupportConversationTurn } from './support-conversation-context';

const retailContext: SupportConversationTurn[] = [{ role: 'assistant', content:
    'An earlier notice said the auction ended without a sale and suggested moving the saved vehicle to a Retail listing using List in Retail.' }];

describe('useful support guidance during a model outage', () => {
    it.each(['Put car up for 5000', 'put it up for £5,000', 'list at 5k', 'Please list my car for five thousand', 'Can you list the vehicle at GBP 5000 please?'])('continues the unsold-auction journey: %s', message => {
        const answer = localSupportGuidance(message, retailContext)!;
        expect(answer).toContain('£5,000');
        expect(answer).toContain('List in Retail');
        expect(answer).toContain('£1 until sold');
        expect(answer).toContain('payment and review');
        expect(answer).toContain('cannot publish or change');
        expect(safeAutomaticSupportReply(answer)).toBe(true);
        expect(hasUnverifiedNavigationPath(answer)).toBe(false);
    });
    it('asks one useful clarification when the listing context is absent', () => {
        const answer = localSupportGuidance('Put car up for 5000')!;
        expect(answer).toContain('£5,000');
        expect(answer).toContain('new advert, an existing Retail listing');
        expect(answer.match(/\?/g)).toHaveLength(1);
    });
    it.each(['5000', '5k please', '£5,000'])('recognises a price reply only after a relevant question: %s', message => {
        const conversation: SupportConversationTurn[] = [...retailContext,
            { role: 'assistant', content: 'What Retail asking price would you like to use?' },
            { role: 'user', content: message }];
        expect(localSupportGuidance(message, conversation)).toContain('£5,000');
        expect(localSupportGuidance(message, [{ role: 'assistant', content: 'What mileage is the car?' }])).toBeNull();
    });
    it('edits a saved Retail listing instead of starting a duplicate', () => {
        const answer = localSupportGuidance('Change the price to 3800', [{ role: 'user', content: 'I have an existing Retail listing.' }])!;
        expect(answer).toContain('£3,800');
        expect(answer).toContain('My Cars');
        expect(answer).toContain('select Edit');
        expect(answer).not.toContain('/sell');
        expect(safeAutomaticSupportReply(answer)).toBe(true);
    });
    it('does not mistake mileage for a price after a topic change', () => {
        const conversation: SupportConversationTurn[] = [...retailContext,
            { role: 'assistant', content: 'What Retail asking price would you like?' },
            { role: 'user', content: 'Actually I need to correct the mileage' },
            { role: 'user', content: '5000' }];
        expect(localSupportGuidance('5000', conversation)).toBeNull();
    });
    it('respects the already-linked Retail notice', () => {
        const answer = localSupportGuidance('Put car up for 5000', [{ role: 'assistant', content: 'An earlier notice said the auction ended without a sale and a linked Retail listing already existed.' }])!;
        expect(answer).toContain('select Edit');
        expect(answer).not.toContain('choose your package');
    });
    it('clarifies reserve versus asking price for an active auction', () => {
        const answer = localSupportGuidance('Put car up for 5000', [{ role: 'user', content: 'My auction is active.' }])!;
        expect(answer).toContain('auction reserve or as a Retail asking price');
    });
    it('clarifies conflicting historical and current auction context', () => {
        const answer = localSupportGuidance('Put car up for 5000', [...retailContext, { role: 'user', content: 'My auction is active.' }])!;
        expect(answer).toContain('auction reserve or as a Retail asking price');
        expect(answer).not.toContain('choose your package');
    });
    it.each([
        'Refund my fee', 'Put car up for 5000 and release my reward',
        'Put car up for 5000; my email is test@example.com',
        'Stop AI and connect me to a person', 'Put car up for -5000',
        'Put car up for 0', 'Put car up for 999999999',
        'Is my car worth 5000?', 'I want to buy a car for 5000',
        'How do I edit my listing? I already tried and it failed',
    ])('does not substitute generic instructions for an unsupported task: %s', message => {
        expect(localSupportGuidance(message, retailContext)).toBeNull();
    });
    it.each([
        ['How much does a retail listing cost?', '£1'],
        ['How do I list my car?', '/sell'],
        ['Where do I download the app?', '/download-app'],
        ['How do I reset my password?', '/auth/forgot-password'],
        ['How can I update my listing?', 'select Edit'],
    ])('keeps verified basic help available: %s', (question, expected) => {
        const answer = localSupportGuidance(question)!;
        expect(answer).toContain(expected);
        expect(safeAutomaticSupportReply(answer)).toBe(true);
        expect(hasUnverifiedNavigationPath(answer)).toBe(false);
    });
});
