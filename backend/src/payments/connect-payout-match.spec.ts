import { readUniquePayoutCredit } from './connect-payout-match';

const credit = { id: 'txn_credit', source: 'py_credit', object: 'balance_transaction',
    currency: 'gbp', amount: 4550, fee: 0, net: 4550, exchange_rate: null, type: 'payment', status: 'available' };
const other = { ...credit, id: 'txn_other', source: 'py_other' };
const page = (data: unknown[], has_more = false) => ({ object: 'list', data, has_more });
const scan = (reader: jest.Mock) => readUniquePayoutCredit(reader, 'py_credit', 4550);

describe('connected payout unique credit evidence', () => {
    it('accepts a complete single page with an unrelated entry', async () => {
        await expect(scan(jest.fn().mockResolvedValue(page([other, credit])))).resolves.toBe(4550);
    });
    it('scans later pages even after finding the matching credit', async () => {
        const reader = jest.fn().mockResolvedValueOnce(page([credit], true)).mockResolvedValueOnce(page([other]));
        await expect(scan(reader)).resolves.toBe(4550);
        expect(reader.mock.calls).toEqual([[undefined], ['txn_credit']]);
    });
    it('accepts a uniquely matching credit on a later page', async () => {
        const reader = jest.fn().mockResolvedValueOnce(page([other], true)).mockResolvedValueOnce(page([credit]));
        await expect(scan(reader)).resolves.toBe(4550);
    });
    it('rejects another credit for the same destination with a different transaction ID', async () => {
        const reader = jest.fn().mockResolvedValueOnce(page([credit], true))
            .mockResolvedValueOnce(page([{ ...credit, id: 'txn_second_credit' }]));
        await expect(scan(reader)).rejects.toMatchObject({ status: 409 });
    });
    it('identifies the original gross credit even when a separately reported fee reduces its net', async () => {
        await expect(scan(jest.fn().mockResolvedValue(page([{ ...credit, fee: 150, net: 4400 }])))).resolves.toBe(4550);
    });
    it.each([{ fee: undefined }, { net: undefined }, { fee: 150, net: 4550 },
        { fee: 0.5, net: 4549.5 }, { fee: 4551, net: -1 }, { exchange_rate: 1.05 }])
        ('rejects financially inconsistent or converted matching credit (%#)', async change => {
            await expect(scan(jest.fn().mockResolvedValue(page([{ ...credit, ...change }])))).rejects.toMatchObject({ status: 409 });
        });
    it('rejects duplicate IDs after an otherwise valid matching credit', async () => {
        await expect(scan(jest.fn().mockResolvedValue(page([credit, other, other])))).rejects.toMatchObject({ status: 409 });
    });
    it('rejects an incomplete five-page scan even with a first-page match', async () => {
        const reader = jest.fn().mockResolvedValueOnce(page([credit], true));
        for (let n = 1; n <= 4; n++) reader.mockResolvedValueOnce(page([{ ...other, id: 'txn_other_' + n }], true));
        await expect(scan(reader)).rejects.toMatchObject({ status: 409 });
        expect(reader).toHaveBeenCalledTimes(5);
    });
    it('does not swallow a later-page interruption', async () => {
        const reader = jest.fn().mockResolvedValueOnce(page([credit], true)).mockRejectedValueOnce(new Error('fixture timeout'));
        await expect(scan(reader)).rejects.toThrow('fixture timeout');
    });
    it.each([null, { ...page([credit]), has_more: undefined }, page([]), page([credit, null]),
        page([{ ...credit, amount: 1 }]), page([{ ...credit, currency: 'usd' }]),
        page([{ ...credit, status: 'pending' }]), page([other])])('rejects invalid or missing evidence (%#)', async (response) => {
        await expect(scan(jest.fn().mockResolvedValue(response))).rejects.toMatchObject({ status: 409 });
    });
});
