import { createHash } from 'node:crypto';
import { NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { SimpleDmsGuard } from './simpledms.guard';

const KEY = 'test-key-' + 'x'.repeat(64);
const HASH = createHash('sha256').update(KEY).digest('hex');

function harness(variables: Record<string, string> = {}, presentedKey?: string) {
  const config: any = { get: (name: string) => variables[name] };
  const guard = new SimpleDmsGuard(config);
  const context: any = {
    switchToHttp: () => ({
      getRequest: () => ({
        header: (name: string) => name === 'x-partner-key' ? presentedKey : undefined,
      }),
    }),
  };
  return { guard, context };
}

describe('SimpleDmsGuard', () => {
  const enabled = {
    PARTNER_API_ENABLED: 'true',
    PARTNER_API_SIMPLEDMS_ENABLED: 'true',
    PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED: 'true',
    PARTNER_API_SIMPLEDMS_KEY_SHA256: HASH,
  };

  it('fails closed when global feature is disabled', () => {
    const { guard, context } = harness({ ...enabled, PARTNER_API_ENABLED: 'false' }, KEY);
    expect(() => guard.canActivate(context)).toThrow(NotFoundException);
  });

  it('fails closed when this partner is disabled', () => {
    const { guard, context } = harness({ ...enabled, PARTNER_API_SIMPLEDMS_ENABLED: 'false' }, KEY);
    expect(() => guard.canActivate(context)).toThrow(NotFoundException);
  });

  it('does not expose production data before final signed release approval even if other flags and key are set', () => {
    const { guard, context } = harness({ ...enabled, PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED: 'false' }, KEY);
    expect(() => guard.canActivate(context)).toThrow(NotFoundException);
    const missing = { ...enabled } as Record<string, string>;
    delete missing.PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED;
    expect(() => harness(missing, KEY).guard.canActivate(context)).toThrow(NotFoundException);
  });

  it('refuses to start with no valid stored digest', () => {
    const { guard, context } = harness({ ...enabled, PARTNER_API_SIMPLEDMS_KEY_SHA256: '' }, KEY);
    expect(() => guard.canActivate(context)).toThrow(ServiceUnavailableException);
  });

  it('rejects missing, short and incorrect keys', () => {
    for (const key of [undefined, 'short', 'x'.repeat(64)]) {
      const { guard, context } = harness(enabled, key);
      expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
    }
  });

  it('accepts only a matching partner key, including a rotation overlap', () => {
    const { guard, context } = harness({
      ...enabled,
      PARTNER_API_SIMPLEDMS_KEY_SHA256: createHash('sha256').update('other').digest('hex') + ',' + HASH,
    }, KEY);
    expect(guard.canActivate(context)).toBe(true);
  });

  it('ignores session or user login and still requires a partner key', () => {
    const { guard, context } = harness(enabled);
    expect(() => guard.canActivate(context)).toThrow(UnauthorizedException);
  });

  describe('controlled access window', () => {
    const start = '2026-12-04T14:00:00.000Z';
    const end = '2026-12-04T15:30:00.000Z';
    const window = {
      ...enabled,
      PARTNER_API_SIMPLEDMS_ACCESS_NOT_BEFORE: start,
      PARTNER_API_SIMPLEDMS_ACCESS_EXPIRES_AT: end,
    };
    afterEach(() => jest.restoreAllMocks());

    it.each([
      ['before start', '2026-12-04T13:59:59.999Z', false],
      ['exact start', start, true],
      ['last millisecond', '2026-12-04T15:29:59.999Z', true],
      ['exact expiry', end, false],
      ['after expiry', '2026-12-04T15:30:00.001Z', false],
    ])('%s', (_label, now, allowed) => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.parse(now as string));
      const { guard, context } = harness(window, KEY);
      if (allowed) expect(guard.canActivate(context)).toBe(true);
      else expect(() => guard.canActivate(context)).toThrow(NotFoundException);
    });

    it.each([
      [undefined, end], [start, undefined], ['', end], [start, ''],
      ['invalid', end], [start, 'invalid'], [end, start], [start, start],
      ['2026-02-30T14:00:00.000Z', end],
      ['2026-12-04T14:00:00', end],
      ['2026-12-04T14:00:00.000+00:00', end],
      [start + ' ', end],
    ])('rejects partial, malformed or reversed bounds (%s, %s)', (from, until) => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.parse(start));
      const variables: Record<string, string> = { ...enabled };
      if (from !== undefined) variables.PARTNER_API_SIMPLEDMS_ACCESS_NOT_BEFORE = from;
      if (until !== undefined) variables.PARTNER_API_SIMPLEDMS_ACCESS_EXPIRES_AT = until;
      const { guard, context } = harness(variables, KEY);
      expect(() => guard.canActivate(context)).toThrow(NotFoundException);
    });

    it('checks expiry again for the same guard without restart or scheduled cleanup', () => {
      const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.parse(start));
      const { guard, context } = harness(window, KEY);
      expect(guard.canActivate(context)).toBe(true);
      clock.mockReturnValue(Date.parse(end));
      expect(() => guard.canActivate(context)).toThrow(NotFoundException);
    });

    it('still requires the correct key and all three kill switches inside the window', () => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.parse(start));
      const invalid = harness(window, 'x'.repeat(64));
      expect(() => invalid.guard.canActivate(invalid.context)).toThrow(UnauthorizedException);
      for (const flag of ['PARTNER_API_ENABLED', 'PARTNER_API_SIMPLEDMS_ENABLED', 'PARTNER_API_SIMPLEDMS_PRODUCTION_APPROVED']) {
        const disabled = harness({ ...window, [flag]: 'false' }, KEY);
        expect(() => disabled.guard.canActivate(disabled.context)).toThrow(NotFoundException);
      }
    });

    it('denies outside the window before inspecting a credential or its configuration', () => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.parse(end));
      const { guard } = harness({ ...window, PARTNER_API_SIMPLEDMS_KEY_SHA256: '' });
      const switchToHttp = jest.fn();
      expect(() => guard.canActivate({ switchToHttp } as any)).toThrow(NotFoundException);
      expect(switchToHttp).not.toHaveBeenCalled();
    });
  });
});
