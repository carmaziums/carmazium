import { DamageAnalysisController } from './damage.controller';
import { DamageAnalysisService } from './damage.service';

describe('Damage session identity guard — Block 10', () => {
  const make = () => {
    const service = {
      saveDamageRecords: jest.fn().mockResolvedValue({}),
      getDamageReport: jest.fn().mockResolvedValue({ records: [], damageSchemaVersion: null, damageModelId: null }),
      analyzeImages: jest.fn().mockResolvedValue([]),
    };
    return { controller: new DamageAnalysisController(service as unknown as DamageAnalysisService), service };
  };

  it('prefers the canonical cookie session over stale req.user when saving damage', async () => {
    const { controller, service } = make();
    await controller.save('listing-one', { detections: [] },
      { id: 'stale-other-account' }, { session: { userId: 'actual-owner' } } as any);
    expect(service.saveDamageRecords).toHaveBeenCalledWith('listing-one', [], 'actual-owner', { schemaVersion: undefined, modelId: undefined });
  });

  it('uses the verified Bearer-token identity when no existing cookie session user is set', async () => {
    const { controller, service } = make();
    await controller.save('listing-one', { detections: [] },
      { id: 'bearer-owner' }, { session: undefined } as any);
    expect(service.saveDamageRecords).toHaveBeenCalledWith('listing-one', [], 'bearer-owner', { schemaVersion: undefined, modelId: undefined });
  });

  it('prefers session identity when viewing a draft instead of an old cached user', async () => {
    const { controller, service } = make();
    await controller.get('listing-one', { id: 'stale-other-account' },
      { session: { userId: 'actual-owner' } } as any);
    expect(service.getDamageReport).toHaveBeenCalledWith('listing-one', 'actual-owner', undefined);
  });

  it('leaves public ACTIVE records readable without authentication (service still enforces status)', async () => {
    const { controller, service } = make();
    await controller.get('listing-one', undefined, { session: undefined } as any);
    expect(service.getDamageReport).toHaveBeenCalledWith('listing-one', undefined, undefined);
  });

  it('forwards the complete v2 write envelope even when the set is empty', async () => {
    const { controller, service } = make();
    await controller.save('listing-one', { detections: [], schemaVersion: 2, modelId: 'motorcycle-v1' },
      { id: 'owner' }, {} as any);
    expect(service.saveDamageRecords).toHaveBeenCalledWith('listing-one', [], 'owner', { schemaVersion: 2, modelId: 'motorcycle-v1' });
  });

  it('returns exact model provenance on a compatible empty condition report', async () => {
    const { controller, service } = make();
    service.getDamageReport.mockResolvedValue({ records: [], damageSchemaVersion: 2 as any, damageModelId: 'motorcycle-v1' as any });
    const result = await controller.get('listing-one', undefined, {} as any, '2');
    expect(service.getDamageReport).toHaveBeenCalledWith('listing-one', undefined, '2');
    expect(result).toEqual({ success: true, data: [], damageSchemaVersion: 2, damageModelId: 'motorcycle-v1' });
  });
});
