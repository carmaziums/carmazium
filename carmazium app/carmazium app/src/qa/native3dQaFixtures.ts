import { DAMAGE_MODEL_IDS, type DamageModelId } from '../lib/damageModelContract';
import { getDamageModelById } from '../lib/damageModelRegistry';
import { damageRecordToEntry } from '../lib/nativeDamageEvidence';

/** Synthetic local data only. No transport, account, persistence or photo URLs. */
export function createNative3dQaFixture(modelId: DamageModelId, dense = false) {
  const model = getDamageModelById(modelId);
  if (!model) throw new Error('The requested QA model is not in the bundled catalogue.');
  const front = model.panels.find(panel => panel.view === 'FRONT');
  const side = model.panels.find(panel => panel.view === 'SIDE');
  const rear = model.panels.find(panel => panel.view === 'REAR');
  if (!front || !side || !rear) throw new Error('The QA reference requires front, side and rear panels.');
  const modelIndex = DAMAGE_MODEL_IDS.indexOf(modelId);
  const panels = [front, side, rear];
  const records = Array.from({ length: dense ? 100 : 3 }, (_, index) => {
    const panel = dense ? front : panels[index];
    return {
      id: `ca3d0000-${modelIndex.toString(16).padStart(4, '0')}-4000-8000-${String(index + 1).padStart(12, '0')}`,
      part: panel.id, type: `DENT - Synthetic local fixture ${index + 1}`, size: 'MINOR', imageUrl: null,
      coords: { x: panel.point.fx, y: panel.point.fy, view: panel.view,
        surfacePoint: { ...panel.point }, referenceSchemaVersion: 2, referenceModelId: modelId },
    };
  });
  const binding = { damageSchemaVersion: 2 as const, damageModelId: modelId };
  return { model, binding, records, entries: records.map(record => damageRecordToEntry(record)),
    snapshot: { ...binding, damageRecords: records } };
}

export type Native3dQaMode = 'buyer' | 'surface' | 'seller';
export interface Native3dQaSelection { modelId: DamageModelId; dense: boolean; mode: Native3dQaMode }
export const INITIAL_NATIVE_3D_QA_SELECTION: Native3dQaSelection = { modelId: 'sedan-v1', dense: false, mode: 'buyer' };

export function nextNative3dQaModel(modelId: DamageModelId, direction: -1 | 1): DamageModelId {
  const index = DAMAGE_MODEL_IDS.indexOf(modelId);
  if (index < 0) throw new Error('The requested QA model is not in the bundled catalogue.');
  return DAMAGE_MODEL_IDS[(index + direction + DAMAGE_MODEL_IDS.length) % DAMAGE_MODEL_IDS.length];
}
