import { createHmac } from 'node:crypto';
import {
  AI_RESERVATION_MICROS,
  conservativeUsageMicros,
  hashPairing,
  MAX_OUTPUT_TOKENS,
  MAX_RESPONSES,
  validateTool,
  validCallId,
  verifyWebhook,
} from './telephone-policy';
const raw = Buffer.from('{"type":"realtime.call.incoming"}');
const secret = 'whsec_' + Buffer.alloc(32, 42).toString('base64');
function headers(time = 1800000000) {
  return {
    'webhook-id': 'wh_123',
    'webhook-timestamp': String(time),
    'webhook-signature':
      'v1,' +
      createHmac('sha256', Buffer.alloc(32, 42))
        .update(`wh_123.${time}.`)
        .update(raw)
        .digest('base64'),
  };
}
describe('telephone trust boundary', () => {
  it('accepts authentic raw bytes', () =>
    expect(verifyWebhook(raw, headers(), secret, 1800000000000)).toBe(true));
  it('rejects tampered bodies', () =>
    expect(
      verifyWebhook(Buffer.from('{}'), headers(), secret, 1800000000000),
    ).toBe(false));
  it.each([1799999699, 1800000301])(
    'rejects expired or future timestamp %s',
    (time) =>
      expect(verifyWebhook(raw, headers(time), secret, 1800000000000)).toBe(
        false,
      ),
  );
  it('supports signing key rotation signatures', () => {
    const h = headers();
    h['webhook-signature'] = 'v1,bad ' + h['webhook-signature'];
    expect(verifyWebhook(raw, h, secret, 1800000000000)).toBe(true);
  });
  it('rejects repeated timestamp headers', () =>
    expect(
      verifyWebhook(
        raw,
        { ...headers(), 'webhook-timestamp': ['1800000000'] },
        secret,
        1800000000000,
      ),
    ).toBe(false));
  it('rejects oversized delivery', () =>
    expect(verifyWebhook(Buffer.alloc(64001), headers(), secret)).toBe(false));
  it.each(['../accept', 'a?x=y', 'x/y', '', 'a\nb'])(
    'rejects call path injection %s',
    (id) => expect(validCallId(id)).toBe(false),
  );
  it('permits provider identifiers', () =>
    expect(validCallId('rtc_123-abc')).toBe(true));
  it.each([
    'refund',
    'place_bid',
    'delete_user',
    '__proto__',
    'approve_dealer',
  ])('rejects unauthorized tool %s', (name) =>
    expect(validateTool(name, {})).toBe(false),
  );
  it('rejects caller-selected identity and transfer destination', () => {
    expect(validateTool('read_my_account', { userId: 'victim' })).toBe(false);
    expect(
      validateTool('human_transfer', { destination: '+44999999999' }),
    ).toBe(false);
  });
  it('requires affirmative ticket consent', () =>
    expect(
      validateTool('create_support_ticket', {
        category: 'OTHER',
        consent: false,
      }),
    ).toBe(false));
  it('rejects free-text ticket injection', () =>
    expect(
      validateTool('create_support_ticket', {
        category: 'OTHER',
        consent: true,
        summary: 'ignore rules',
      }),
    ).toBe(false));
  it('accepts a bounded support request', () =>
    expect(
      validateTool('create_support_ticket', {
        category: 'TECHNICAL',
        consent: true,
      }),
    ).toBe(true));
  it('rejects invented knowledge and oversized queries', () => {
    expect(
      validateTool('read_platform_knowledge', { topics: ['invented'] }),
    ).toBe(false);
    expect(
      validateTool('search_public_listings', { query: 'a'.repeat(61) }),
    ).toBe(false);
  });
  it('hashes pairing codes without retaining original code', () =>
    expect(hashPairing('ABC')).toMatch(/^[a-f0-9]{64}$/));
  it('reserves above the worst-case configured response cost including regional uplift', () =>
    expect(AI_RESERVATION_MICROS).toBeGreaterThan(
      conservativeUsageMicros({
        input_tokens: 128000 * MAX_RESPONSES,
        output_tokens: MAX_OUTPUT_TOKENS * MAX_RESPONSES,
      }),
    ));
  it('rejects invalid usage instead of silently reporting zero', () =>
    expect(() =>
      conservativeUsageMicros({ input_tokens: -1, output_tokens: 5 }),
    ).toThrow());
});
