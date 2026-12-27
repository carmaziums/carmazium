import { MaziumSupportAutoReplyService } from './mazium-support-auto-reply.service';
import { HUMAN_HANDOFF_REPLY, SUPPORT_UNAVAILABLE_REPLY } from '../chat/support-automatic-responses';
import { localSupportGuidance } from '../chat/support-local-guidance';

describe('automatic support delivery', () => {
    const setup = (plan: any) => {
        const config = { get: jest.fn(key => ({ MAZIUM_SUPPORT_AUTO_REPLY_ENABLED: 'true', MAZIUM_SUPPORT_BOT_USER_ID: 'bot' })[key]) };
        const chat = { getRoomMessages: jest.fn().mockResolvedValue({ data: [{ senderId: 'customer', content: 'Question' }] }), inspectSupportAutoReply: jest.fn().mockResolvedValue({ eligible: true, customerId: 'customer', content: 'Question', conversation: [{ role: 'user', content: 'Question' }], plan }), persistSupportAutoReply: jest.fn().mockResolvedValue({ created: true, message: { id: 'reply' } }) };
        const gateway = { broadcastMessage: jest.fn() };
        const ai = { draftSupportReply: jest.fn().mockResolvedValue('Try choosing a smaller photo and uploading again.') };
        return { service: new MaziumSupportAutoReplyService(config as any, chat as any, gateway as any, ai as any), chat, ai, gateway };
    };
    it('sends human acknowledgement without any model call', async () => {
        const { service, chat, ai, gateway } = setup({ kind: 'FIXED', reply: HUMAN_HANDOFF_REPLY });
        expect(await service.processCustomerMessage('room', 'source')).toBe(true);
        expect(ai.draftSupportReply).not.toHaveBeenCalled();
        expect(chat.persistSupportAutoReply).toHaveBeenCalledWith('room', 'source', 'bot', HUMAN_HANDOFF_REPLY, 'FIXED');
        expect(gateway.broadcastMessage).toHaveBeenCalledTimes(1);
    });
    it('answers eligible questions directly as the disclosed assistant', async () => {
        const { service, ai } = setup({ kind: 'AI' });
        await service.processCustomerMessage('room', 'source');
        expect(ai.draftSupportReply).toHaveBeenCalledWith([{ role: 'user', content: 'Question' }], { automatic: true, userId: 'customer' });
    });
    it('passes conversation context and the authenticated role to the support model', async () => {
        const { service, chat, ai } = setup({ kind: 'AI' });
        const conversation = [
            { role: 'user', content: 'My photo upload closes on Samsung' },
            { role: 'assistant', content: 'Try uploading one photo.' },
            { role: 'user', content: 'I tried that already' },
        ];
        chat.inspectSupportAutoReply.mockResolvedValue({ eligible: true, plan: { kind: 'AI' }, content: 'I tried that already', conversation, customerId: 'customer' } as any);
        await service.processCustomerMessage('room', 'source');
        expect(ai.draftSupportReply).toHaveBeenCalledWith(conversation, { automatic: true, userId: 'customer' });
    });
    it('provides a receipt if generation is unavailable or budget is reached', async () => {
        const { service, chat, ai } = setup({ kind: 'AI' });
        await service.processCustomerMessage('room', 'source', false);
        expect(ai.draftSupportReply).not.toHaveBeenCalled();
        expect(chat.persistSupportAutoReply).toHaveBeenCalledWith('room', 'source', 'bot', SUPPORT_UNAVAILABLE_REPLY, 'FIXED');
    });
    it('sends a guarded local receipt when model generation throws', async () => {
        const { service, chat, ai, gateway } = setup({ kind: 'AI' });
        ai.draftSupportReply.mockRejectedValueOnce(new Error('Provider timeout'));
        expect(await service.processCustomerMessage('room', 'source')).toBe(true);
        expect(chat.persistSupportAutoReply).toHaveBeenCalledWith('room', 'source', 'bot', SUPPORT_UNAVAILABLE_REPLY, 'FIXED');
        expect(gateway.broadcastMessage).toHaveBeenCalledTimes(1);
    });
    it('never broadcasts a reply rejected by the final race/duplicate check', async () => {
        const { service, chat, gateway } = setup({ kind: 'AI' });
        chat.persistSupportAutoReply.mockResolvedValue({ created: false, reason: 'SOURCE_CHANGED_OR_SENSITIVE' } as any);
        expect(await service.processCustomerMessage('room', 'source')).toBe(false);
        expect(gateway.broadcastMessage).not.toHaveBeenCalled();
    });
    it('withholds model financial commitments', async () => {
        const { service, chat, ai } = setup({ kind: 'AI' });
        ai.draftSupportReply.mockResolvedValue('I will refund you £100.');
        await service.processCustomerMessage('room', 'source');
        expect(chat.persistSupportAutoReply).toHaveBeenCalledWith('room', 'source', 'bot', SUPPORT_UNAVAILABLE_REPLY, 'FIXED');
    });
    it.each(['unavailable', 'exception', 'rejected', 'budget'])('still helps with the screenshot price request when generation is %s', async failure => {
        const { service, chat, ai, gateway } = setup({ kind: 'AI' });
        const conversation: any = [
            { role: 'assistant', content: 'An earlier notice said the auction ended without a sale and suggested a Retail listing using List in Retail.' },
            { role: 'user', content: 'Put car up for 5000' },
        ];
        chat.inspectSupportAutoReply.mockResolvedValue({ eligible: true, plan: { kind: 'AI' }, content: 'Put car up for 5000', customerId: 'customer', conversation } as any);
        if (failure === 'exception') ai.draftSupportReply.mockRejectedValue(new Error('Unavailable'));
        else ai.draftSupportReply.mockResolvedValue(failure === 'rejected' ? "I've listed your car for £5,000." : null);
        expect(await service.processCustomerMessage('room', 'source', failure !== 'budget')).toBe(true);
        const answer = localSupportGuidance('Put car up for 5000', conversation);
        expect(answer).toContain('£5,000');
        expect(chat.persistSupportAutoReply).toHaveBeenCalledWith('room', 'source', 'bot', answer, 'FIXED');
        expect(gateway.broadcastMessage).toHaveBeenCalledTimes(1);
        if (failure === 'budget') expect(ai.draftSupportReply).not.toHaveBeenCalled();
    });
    it('uses canonical useful guidance when an AI reply hits the delivery cap', async () => {
        const { service, chat } = setup({ kind: 'AI' });
        chat.inspectSupportAutoReply.mockResolvedValue({ eligible: true, plan: { kind: 'AI' }, content: 'Put car up for 5000', customerId: 'customer', conversation: [] } as any);
        chat.persistSupportAutoReply.mockResolvedValueOnce({ created: false, reason: 'DAILY_LIMIT_REACHED' } as any);
        await service.processCustomerMessage('room', 'source');
        expect(chat.persistSupportAutoReply).toHaveBeenLastCalledWith('room', 'source', 'bot', localSupportGuidance('Put car up for 5000'), 'FIXED');
    });
});
