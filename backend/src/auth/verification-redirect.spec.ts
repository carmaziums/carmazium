import { AuthService } from './auth.service';

describe('verification email redirect allowlist', () => {
    const frontend = 'https://www.carmazium.com';
    const nativeCallback = 'carmazium://auth/callback';
    const fallback = `${frontend}/auth/callback?redirect_to=%2Fauth%2Fonboarding`;
    const previousFrontend = process.env.FRONTEND_URL;

    beforeAll(() => { process.env.FRONTEND_URL = frontend; });
    afterAll(() => {
        if (previousFrontend === undefined) delete process.env.FRONTEND_URL;
        else process.env.FRONTEND_URL = previousFrontend;
    });

    function make(pending = true) {
        const service: any = Object.create(AuthService.prototype);
        service.prisma = { $queryRaw: jest.fn().mockResolvedValue(pending ? [{ id: 'pending-user' }] : []) };
        service.delivery = { claimVerification: jest.fn().mockResolvedValue(true) };
        const generateLink = jest.fn().mockResolvedValue({
            data: {
                properties: { action_link: 'https://auth.example.invalid/verify' },
                user: { user_metadata: {} },
            },
            error: null,
        });
        service.supabase = { auth: { admin: { generateLink } } };
        service.emailService = { sendBrandedEmail: jest.fn().mockResolvedValue({ id: 'fixture-message' }) };
        service.logger = { log: jest.fn(), error: jest.fn() };
        return { service, generateLink };
    }

    async function expectRedirect(input: unknown, expected: string) {
        const { service, generateLink } = make();
        await service.sendVerificationEmail('pending@example.invalid', input);
        expect(generateLink).toHaveBeenCalledTimes(1);
        expect(generateLink).toHaveBeenCalledWith({
            type: 'magiclink',
            email: 'pending@example.invalid',
            options: { redirectTo: expected },
        });
        expect(service.emailService.sendBrandedEmail).toHaveBeenCalledTimes(1);
    }

    it('returns verification initiated by the app to its exact native callback', async () => {
        await expectRedirect(nativeCallback, nativeCallback);
    });

    it.each([
        `${frontend}/auth/callback?redirect_to=%2Fauth%2Fonboarding`,
        '/auth/callback?redirect_to=/auth/onboarding',
    ])('preserves the existing configured-frontend callback: %s', async (redirect) => {
        await expectRedirect(redirect, redirect);
    });

    it.each([
        `${nativeCallback}?role=DEALER`,
        `${nativeCallback}#role=DEALER`,
        `${nativeCallback}?redirect_to=https%3A%2F%2Fevil.invalid`,
        `${nativeCallback}#access_token=fixture&refresh_token=fixture`,
        `${nativeCallback}/`,
        `${nativeCallback}/extra`,
        'carmazium://auth.evil.invalid/callback',
        'carmazium://evil@auth/callback',
        'carmazium://auth:443/callback',
        'carmazium:///auth/callback',
        'carmazium://reset-password',
        'other-app://auth/callback',
    ])('does not expand native verification to an altered callback: %s', async (redirect) => {
        await expectRedirect(redirect, fallback);
    });

    it.each([
        'https://evil.invalid/auth/callback',
        '//evil.invalid/auth/callback',
        'https://www.carmazium.com.evil.invalid/auth/callback',
        'https://www.carmazium.com@evil.invalid/auth/callback',
        'http://www.carmazium.com/auth/callback',
        'https://www.carmazium.com:444/auth/callback',
        `${frontend}/auth/callback/extra`,
        `${frontend}/dashboard`,
        'javascript:alert(1)',
        'https://[invalid',
        '',
        null,
        undefined,
        { redirectTo: nativeCallback },
    ])('keeps untrusted or malformed destinations on the existing web fallback: %p', async (redirect) => {
        await expectRedirect(redirect, fallback);
    });

    it('does not let the native destination bypass the existing unverified-account boundary', async () => {
        const { service, generateLink } = make(false);
        await service.sendVerificationEmail('verified-or-unknown@example.invalid', nativeCallback);
        expect(generateLink).not.toHaveBeenCalled();
        expect(service.emailService.sendBrandedEmail).not.toHaveBeenCalled();
    });
});
