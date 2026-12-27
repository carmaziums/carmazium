import { Logger } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AiDescriptionDto } from './ai.dto';
import { AiService } from './ai.service';

const GENERATED_TEXT = 'A Tesla Model 3 with electric power and automatic transmission.';
const UNAVAILABLE = {
    status: 503,
    response: {
        code: 'AI_DESCRIPTION_UNAVAILABLE',
        message: 'AI description generation is temporarily unavailable. Please try again.',
    },
};

describe('AI description generation failure contract', () => {
    let errorLog: jest.SpyInstance;

    beforeEach(() => {
        errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    function setup() {
        const completionCreate = jest.fn().mockResolvedValue({
            choices: [{ message: { content: GENERATED_TEXT } }],
        });
        const moderationCreate = jest.fn().mockResolvedValue({
            results: [{ flagged: false }],
        });
        const prisma = {
            dealerProfile: { findUnique: jest.fn().mockResolvedValue(null) },
            dealerStaff: { findMany: jest.fn().mockResolvedValue([]) },
        };
        const service = new AiService({
            get: (key: string) => key === 'OPENAI_API_KEY' ? 'test-key' : undefined,
        } as any, prisma as any);
        (service as any).openai = {
            chat: { completions: { create: completionCreate } },
            moderations: { create: moderationCreate },
        };
        return { service, completionCreate, moderationCreate, prisma };
    }

    it('accepts the normalized editor payload and preserves the successful response contract', async () => {
        const { service, completionCreate, moderationCreate } = setup();
        const payload = plainToInstance(AiDescriptionDto, {
            aiConsentAcknowledged: true,
            make: 'Tesla',
            model: 'Model 3',
            year: '2020',
            mileage: '56000',
            fuelType: 'Electric',
            transmission: 'Automatic',
            color: 'Blue',
            features: ['Heated seats'],
            vrm: 'AB12CDE',
            motStatus: 'Valid',
            condition: 'Used',
            bodyType: 'Saloon',
            serviceHistory: 'Documented service history',
            owners: '2',
            engineSize: '0',
        });
        expect(await validate(payload)).toEqual([]);
        const original = JSON.stringify(payload);

        await expect(service.generateDescription(payload, 'owner-id'))
            .resolves.toEqual({ text: GENERATED_TEXT });

        expect(JSON.stringify(payload)).toBe(original);
        expect(completionCreate).toHaveBeenCalledWith(expect.objectContaining({
            model: 'gpt-4o-mini',
        }), { timeout: 18_000, maxRetries: 0 });
        expect(moderationCreate).toHaveBeenCalledWith({
            model: 'omni-moderation-latest',
            input: GENERATED_TEXT,
        }, { timeout: 5_000, maxRetries: 0 });
    });

    it.each([401, 404, 429, 503])('returns a sanitized error for provider status %s', async (status) => {
        const { service, completionCreate, moderationCreate } = setup();
        completionCreate.mockRejectedValueOnce(Object.assign(
            new Error('Sensitive provider body with private vehicle data and sk-secret'),
            { status },
        ));

        await expect(service.generateDescription({ make: 'Tesla' }, 'owner-id'))
            .rejects.toMatchObject(UNAVAILABLE);

        expect(completionCreate).toHaveBeenCalledTimes(1);
        expect(moderationCreate).not.toHaveBeenCalled();
        expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('AI description completion failed: PROVIDER_'));
        expect(errorLog).toHaveBeenCalledWith(expect.stringContaining(`status=${status}`));
        expect(JSON.stringify(errorLog.mock.calls)).not.toMatch(/Sensitive|private vehicle|sk-secret/);
    });

    it('reports completion timeout without silently retrying or changing the model', async () => {
        const { service, completionCreate } = setup();
        completionCreate.mockRejectedValueOnce(Object.assign(new Error('provider timeout details'), {
            name: 'APIConnectionTimeoutError',
        }));

        await expect(service.generateDescription({ make: 'Tesla' }))
            .rejects.toMatchObject(UNAVAILABLE);

        expect(completionCreate).toHaveBeenCalledTimes(1);
        expect(completionCreate).toHaveBeenCalledWith(expect.objectContaining({
            model: 'gpt-4o-mini',
        }), { timeout: 18_000, maxRetries: 0 });
        expect(errorLog).toHaveBeenCalledWith('AI description completion failed: PROVIDER_TRANSIENT');
    });

    it.each(['', null, 'seller.example.com'])('rejects empty or contact-only output: %s', async (content) => {
        const { service, completionCreate, moderationCreate } = setup();
        completionCreate.mockResolvedValueOnce({ choices: [{ message: { content } }] });

        await expect(service.generateDescription({ make: 'Tesla' }))
            .rejects.toMatchObject(UNAVAILABLE);

        expect(moderationCreate).not.toHaveBeenCalled();
        expect(errorLog).toHaveBeenCalledWith('AI description completion failed: INVALID_MODEL_OUTPUT');
    });

    it.each([
        { status: 503 },
        { name: 'APIConnectionTimeoutError' },
    ])('withholds description when its bounded moderation call fails: %j', async (details) => {
        const { service, moderationCreate } = setup();
        moderationCreate.mockRejectedValueOnce(Object.assign(
            new Error('Private provider moderation response'),
            details,
        ));

        await expect(service.generateDescription({ make: 'Tesla' }))
            .rejects.toMatchObject(UNAVAILABLE);

        expect(moderationCreate).toHaveBeenCalledTimes(1);
        expect(moderationCreate).toHaveBeenCalledWith(expect.any(Object), {
            timeout: 5_000,
            maxRetries: 0,
        });
        expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('AI description moderation failed: PROVIDER_TRANSIENT'));
        expect(JSON.stringify(errorLog.mock.calls)).not.toContain('Private provider');
    });

    it('withholds description when the moderation response lacks a decision', async () => {
        const { service, moderationCreate } = setup();
        moderationCreate.mockResolvedValueOnce({ results: [] });

        await expect(service.generateDescription({ make: 'Tesla' }))
            .rejects.toMatchObject(UNAVAILABLE);

        expect(errorLog).toHaveBeenCalledWith('AI description moderation failed: INVALID_MODEL_OUTPUT');
    });

    it('returns a blocked outcome instead of replacement copy when moderation flags the draft', async () => {
        const { service, moderationCreate } = setup();
        moderationCreate.mockResolvedValueOnce({ results: [{ flagged: true }] });

        await expect(service.generateDescription({ make: 'Tesla' }))
            .rejects.toMatchObject({
                status: 422,
                response: {
                    code: 'AI_DESCRIPTION_BLOCKED',
                    message: 'We could not generate a description from these details. Please review them and try again.',
                },
            });

        expect(errorLog).not.toHaveBeenCalled();
    });

    it('allows a new explicit attempt to succeed after a transient failure', async () => {
        const { service, completionCreate, moderationCreate } = setup();
        completionCreate.mockRejectedValueOnce(Object.assign(new Error('Temporary provider failure'), {
            status: 503,
        }));

        await expect(service.generateDescription({ make: 'Tesla' }))
            .rejects.toMatchObject(UNAVAILABLE);
        await expect(service.generateDescription({ make: 'Tesla' }))
            .resolves.toEqual({ text: GENERATED_TEXT });

        expect(completionCreate).toHaveBeenCalledTimes(2);
        expect(moderationCreate).toHaveBeenCalledTimes(1);
        for (const [request, options] of completionCreate.mock.calls) {
            expect(request.model).toBe('gpt-4o-mini');
            expect(options).toEqual({ timeout: 18_000, maxRetries: 0 });
        }
    });

    it('keeps vehicle-only generation available when optional dealer details cannot be read', async () => {
        const { service, prisma } = setup();
        prisma.dealerProfile.findUnique.mockRejectedValueOnce(new Error('Database lookup unavailable'));

        await expect(service.generateDescription({ make: 'Tesla' }, 'owner-id'))
            .resolves.toEqual({ text: GENERATED_TEXT });
    });
});
