import { commercialPerformance } from './commercial-performance';
describe('commercial date windows', () => {
  const db = { $queryRaw: jest.fn().mockResolvedValue([]) } as any;
  it('rejects invalid and excessive ranges before querying', async () => {
    db.$queryRaw.mockClear();
    await expect(
      commercialPerformance(db, '2026-02-30', '2026-03-01'),
    ).rejects.toThrow();
    await expect(
      commercialPerformance(db, '2025-01-01', '2026-12-01'),
    ).rejects.toThrow();
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it('compares a single calendar month with the whole preceding month', async () => {
    const r = await commercialPerformance(db, '2026-03-01', '2026-03-31');
    expect([r.previousFrom, r.previousTo]).toEqual([
      '2026-02-01',
      '2026-02-28',
    ]);
  });
  it('compares a multi-month range with the preceding equal number of days', async () => {
    const r = await commercialPerformance(db, '2026-10-01', '2026-11-30');
    expect([r.previousFrom, r.previousTo]).toEqual([
      '2026-08-01',
      '2026-09-30',
    ]);
  });
});
