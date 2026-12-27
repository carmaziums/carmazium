import { AiService } from './ai.service';

describe('Messages customer-support intelligence', () => {
    const retrievedKnowledge = (request: any): string => request.input.find((item: any) =>
        item.role === 'system' && typeof item.content === 'string'
        && item.content.startsWith('CARMAZIUM VERIFIED PLATFORM KNOWLEDGE'))?.content || '';
    const setup = () => {
        const config = { get: jest.fn(key => key === 'OPENAI_API_KEY' ? 'synthetic-test-only' : undefined) };
        const service = new AiService(config as any, {} as any);
        const create = jest.fn().mockResolvedValue({ output: [], output_text: JSON.stringify({ text: 'Try one smaller image. What error appears?' }) });
        (service as any).openai = {
            moderations: { create: jest.fn().mockResolvedValue({ results: [{ flagged: false }] }) },
            responses: { create },
        };
        return { service, create };
    };
    it('retrieves knowledge from the earlier problem and carries follow-up context', async () => {
        const { service, create } = setup();
        const conversation = [
            { role: 'user' as const, content: 'How do I edit an existing listing?' },
            { role: 'assistant' as const, content: 'Open your inventory and choose Edit.' },
            { role: 'user' as const, content: 'I tried that, but the photos do not save' },
        ];
        expect(await service.draftSupportReply(conversation, { automatic: true })).toBeTruthy();
        const request = create.mock.calls[0][0];
        expect(request.model).toBe('gpt-6.2-sol');
        expect(retrievedKnowledge(request)).toContain('To EDIT an existing listing, DO NOT send anyone to /sell');
        expect(retrievedKnowledge(request)).toContain('/dashboard/user?tab=cars -> find vehicle -> Edit');
        expect(JSON.stringify(request.input)).toContain('already in the official customer-support conversation');
        expect(request.input).toEqual(expect.arrayContaining(conversation));
    });
    it('keeps the latest topic in retrieval even after a long earlier question', async () => {
        const { service, create } = setup();
        await service.draftSupportReply([
            { role: 'user', content: 'Tell me about photos. '.repeat(50) },
            { role: 'user', content: 'How do I post a TradeXchange job?' },
        ], { automatic: true });
        expect(retrievedKnowledge(create.mock.calls[0][0])).toContain('[tradexchange-jobs]');
    });
    it('carries an unsold-auction notice into price-setting knowledge', async () => {
        const { service, create } = setup();
        const conversation = [
            { role: 'assistant' as const, content: 'Your auction ended without a sale. We recommend moving it to a Retail Listing using List in Retail.' },
            { role: 'user' as const, content: 'Put car up for 5000' },
        ];
        await service.draftSupportReply(conversation, { automatic: true });
        const request = create.mock.calls[0][0];
        const knowledge = retrievedKnowledge(request);
        expect(knowledge).toContain('The support notice calls this "List in Retail"');
        expect(knowledge).toContain('The link reuses saved vehicle details');
        expect(knowledge).toContain('Basic is £1 one-off until sold');
        expect(knowledge).toContain('cannot publish an advert or save a price change');
        expect(request.input).toEqual(expect.arrayContaining(conversation));
    });
    it('allows a useful answer to a harmless general question without inventing live access', async () => {
        const { service, create } = setup();
        create.mockResolvedValue({ output: [], output_text: JSON.stringify({ text: 'Ten per cent of £5,000 is £500.' }) });
        expect(await service.draftSupportReply([{ role: 'user', content: 'What is 10 per cent of 5000?' }], { automatic: true }))
            .toBe('Ten per cent of £5,000 is £500.');
        const prompt = create.mock.calls[0][0].input[0].content;
        expect(prompt).toContain('including questions outside car buying and selling');
        expect(prompt).toContain('Do not invent facts, pretend to browse');
        expect(prompt).not.toContain('unsafe or outside normal car-buying/selling assistance');
    });
    it('rejects a made-up support route instead of delivering it', async () => {
        const { service, create } = setup();
        create.mockResolvedValue({ output: [], output_text: JSON.stringify({ text: 'Go to /dashboard/fake-editor.' }) });
        expect(await service.draftSupportReply([{ role: 'user', content: 'My photo upload failed' }], { automatic: true })).toBeNull();
    });
    it('repairs auction misinformation without dropping finance and warranty from a complex question', async () => {
        const { service, create } = setup();
        create.mockResolvedValueOnce({output:[], output_text:JSON.stringify({text:'Private buyers may bid at CarMazium auctions. Finance and warranty are available.'})})
            .mockResolvedValueOnce({output:[], output_text:JSON.stringify({text:'Private buyers cannot bid at CarMazium auctions. Browse Retail at /search; eligible listings offer finance applications and warranty quotes.'})});
        const reply = await service.draftSupportReply([{role:'user',content:'I am private and want an auction car, finance and a warranty.'}], {automatic:true});
        expect(reply).toContain('cannot bid');
        expect(reply).toContain('finance');
        expect(reply).toContain('warranty');
        expect(create).toHaveBeenCalledTimes(2);
    });
    it('bounds the repair and never delivers repeated unauthorised auction guidance', async () => {
        const { service, create } = setup();
        create.mockResolvedValue({output:[],output_text:JSON.stringify({text:'Private buyers may bid at CarMazium auctions.'})});
        const reply = await service.draftSupportReply([{role:'user',content:'Can a private buyer bid at auctions?'}], {automatic:true});
        expect(reply).toBeNull();
        expect(create).toHaveBeenCalledTimes(2);
    });
});
