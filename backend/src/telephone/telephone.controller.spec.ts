import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { RolesGuard } from '../auth/guards/roles.guard';
import {
  TelephoneAdminController,
  requireTelephoneOrigin,
} from './telephone.controller';
import { CsrfMiddleware } from '../core/middleware/csrf.middleware';

describe('telephone HTTP authorization', () => {
  const context = (req: any) =>
    ({
      getHandler: () => TelephoneAdminController.prototype.dashboard,
      getClass: () => TelephoneAdminController,
      switchToHttp: () => ({ getRequest: () => req }),
    }) as any;
  it('rejects anonymous admin access', async () => {
    const guard = new RolesGuard(new Reflector(), {} as any, {} as any);
    await expect(guard.canActivate(context({}))).rejects.toThrow();
  });
  it('rejects non-admin and stale cached admin roles', async () => {
    const db = {
      user: {
        findUnique: jest
          .fn()
          .mockResolvedValue({
            role: 'BUYER',
            email: 'test@example.com',
            deletedAt: null,
          }),
      },
    };
    const guard = new RolesGuard(new Reflector(), db as any, {} as any);
    await expect(
      guard.canActivate(
        context({ user: { id: 'u1', role: 'ADMIN' }, method: 'GET' }),
      ),
    ).rejects.toThrow();
  });
  it('requires a trusted origin for cookie mutations', () => {
    expect(() =>
      requireTelephoneOrigin({
        headers: { origin: 'https://evil.example' },
      } as any),
    ).toThrow();
    expect(() => requireTelephoneOrigin({ headers: {} } as any)).toThrow();
  });
  it('allows bearer-authenticated mutations after guard validation', () => {
    expect(() =>
      requireTelephoneOrigin({
        headers: { authorization: 'Bearer already-validated-by-guard' },
      } as any),
    ).not.toThrow();
  });
  it('exempts only exact signed webhook from CSRF', () => {
    const csrf = new CsrfMiddleware(),
      next = jest.fn();
    csrf.use(
      { method: 'POST', path: '/telephone/webhook' } as any,
      {} as any,
      next,
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect(() =>
      csrf.use(
        {
          method: 'POST',
          path: '/telephone/webhook/extra',
          originalUrl: '/telephone/webhook/extra',
          headers: {},
        } as any,
        {} as any,
        next,
      ),
    ).toThrow();
  });
});
