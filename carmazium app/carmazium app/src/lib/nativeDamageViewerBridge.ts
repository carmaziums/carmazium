import type { BuyerDamagePin, DamagePoint } from './damageMarkers';
import { getDamageModelById, isValidModelSurfacePoint, type DamageModelDefinition, type DamagePanelView } from './damageModelRegistry';

export interface NativeReferenceSurfaceTap {
  zoneId: string;
  point: DamagePoint;
  view: DamagePanelView;
  referenceSchemaVersion: 2;
  referenceModelId: string;
}

export interface NativeReferenceBinding {
  sessionId: string;
  schemaVersion: 2;
  modelId: string;
  assetRevision: number;
}

export interface NativeReferenceConfig extends NativeReferenceBinding {
  label: string;
  byteSize: number;
  bounds: DamageModelDefinition['bounds'];
  panels: Array<{ id: string; view: DamagePanelView }>;
}

export interface NativeReferenceWirePin extends DamagePoint {
  id: string;
  zoneId: string;
  referenceSchemaVersion: 2;
  referenceModelId: string;
}

export interface NativeReferencePosition { id: string; x: number; y: number; visible: boolean }

export type NativeReferenceMessage =
  | { type: 'viewerReady' | 'modelReady' }
  | { type: 'viewerError'; code: 'CONTEXT_LOST' | 'MODEL_LOAD_FAILED' | 'RUNTIME_FAILED' }
  | { type: 'surfaceTap'; tap: NativeReferenceSurfaceTap }
  | { type: 'zonePositions'; positions: NativeReferencePosition[] };

const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const unit = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
const identifier = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 128;

let nextSession = 0;
export function createNativeReferenceSession(): string {
  nextSession += 1;
  return `cmref-${Date.now().toString(36)}-${nextSession.toString(36)}`;
}

export function createNativeReferenceConfig(model: DamageModelDefinition, sessionId: string): NativeReferenceConfig {
  if (!identifier(sessionId) || !/^[a-zA-Z0-9:_-]+$/.test(sessionId)) throw new Error('Invalid reference viewer session.');
  return {
    sessionId, schemaVersion: 2, modelId: model.id, assetRevision: model.assetRevision,
    label: model.label, byteSize: model.byteSize, bounds: model.bounds,
    panels: model.panels.map(panel => ({ id: panel.id, view: panel.view })),
  };
}

/** Only this immutable model's genuine records may reach its projection layer. */
export function nativeReferencePins(pins: readonly BuyerDamagePin[], modelId: string): BuyerDamagePin[] {
  const model = getDamageModelById(modelId);
  if (!model) return [];
  const counts = new Map<string, number>();
  for (const pin of pins) counts.set(pin.id, (counts.get(pin.id) ?? 0) + 1);
  return pins.filter(pin => identifier(pin.id) && counts.get(pin.id) === 1
    && pin.referenceSchemaVersion === 2 && pin.referenceModelId === model.id
    && model.panels.some(panel => panel.id === pin.zone) && isValidModelSurfacePoint(pin.point)).slice(0, 100);
}

export function nativeReferenceWirePins(pins: readonly BuyerDamagePin[], modelId: string): NativeReferenceWirePin[] {
  return nativeReferencePins(pins, modelId).map(pin => ({ id: pin.id, zoneId: pin.zone,
    fx: pin.point.fx, fy: pin.point.fy, fz: pin.point.fz,
    referenceSchemaVersion: 2, referenceModelId: modelId }));
}

/** Reject stale WebViews, wrong assets, malformed geometry messages and invented pin IDs. */
export function parseNativeReferenceMessage(
  data: unknown, binding: NativeReferenceBinding, allowedPins: readonly BuyerDamagePin[], stateRevision = 0,
): NativeReferenceMessage | null {
  if (typeof data !== 'string' || data.length > 100_000) return null;
  let message: unknown;
  try { message = JSON.parse(data); } catch { return null; }
  if (!object(message) || message.sessionId !== binding.sessionId || message.schemaVersion !== 2
    || message.modelId !== binding.modelId || message.assetRevision !== binding.assetRevision) return null;
  if (message.type === 'viewerReady' || message.type === 'modelReady') {
    return message.threeRevision === '169' ? { type: message.type } : null;
  }
  if (message.type === 'viewerError') {
    const code = message.code === 'CONTEXT_LOST' || message.code === 'MODEL_LOAD_FAILED' ? message.code : 'RUNTIME_FAILED';
    return { type: 'viewerError', code };
  }
  if (message.type === 'surfaceTap') {
    if (message.stateRevision !== stateRevision) return null;
    const panel = getDamageModelById(binding.modelId)?.panels.find(item => item.id === message.zoneId);
    const point = message.point;
    if (!panel || message.view !== panel.view || message.referenceSchemaVersion !== 2
      || message.referenceModelId !== binding.modelId || !object(point)
      || !unit(point.fx) || !unit(point.fy) || !unit(point.fz)) return null;
    return { type: 'surfaceTap', tap: { zoneId: panel.id, view: panel.view,
      point: { fx: point.fx, fy: point.fy, fz: point.fz },
      referenceSchemaVersion: 2, referenceModelId: binding.modelId } };
  }
  if (message.type === 'zonePositions') {
    if (message.stateRevision !== stateRevision) return null;
    const ids = new Set(nativeReferencePins(allowedPins, binding.modelId).map(pin => pin.id));
    if (!Array.isArray(message.positions) || message.positions.length > ids.size) return null;
    const seen = new Set<string>();
    const positions: NativeReferencePosition[] = [];
    for (const value of message.positions) {
      if (!object(value) || !identifier(value.id) || !ids.has(value.id) || seen.has(value.id)
        || typeof value.x !== 'number' || !Number.isFinite(value.x) || value.x < 0 || value.x > 100
        || typeof value.y !== 'number' || !Number.isFinite(value.y) || value.y < 0 || value.y > 100
        || typeof value.visible !== 'boolean') return null;
      seen.add(value.id);
      positions.push({ id: value.id, x: value.x, y: value.y, visible: value.visible });
    }
    return { type: 'zonePositions', positions };
  }
  return null;
}

function javascriptValue(value: unknown): string {
  const encoded = JSON.stringify(value);
  if (encoded === undefined) throw new Error('Invalid reference viewer command.');
  return encoded.replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

export type NativeReferenceCommand = 'beginModel' | 'appendModelChunk' | 'finishModel' | 'setState' | 'setView' | 'zoom' | 'setActive' | 'dispose';
export function nativeReferenceCommand(binding: NativeReferenceBinding, command: NativeReferenceCommand, ...values: unknown[]): string {
  return `if(window.CMReference){window.CMReference.${command}(${[binding.sessionId, ...values].map(javascriptValue).join(',')});}true;`;
}

/** Exactly the same assembly is used by the app and the loopback QA harness. */
export function composeNativeReferenceHtml(template: string, bundle: string, config: NativeReferenceConfig): string {
  for (const token of ['/*__THREE_BUNDLE__*/', '/*__REFERENCE_CONFIG__*/']) {
    if (template.split(token).length !== 2) throw new Error('The reference viewer template is invalid.');
  }
  return template.replace('/*__THREE_BUNDLE__*/', () => bundle)
    .replace('/*__REFERENCE_CONFIG__*/', () => javascriptValue(config));
}

export function nativeReferenceChunks(base64: string, expectedBytes: number): string[] {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  if (!Number.isInteger(expectedBytes) || expectedBytes <= 0 || expectedBytes > 1_000_000
    || base64.length !== 4 * Math.ceil(expectedBytes / 3) || base64.length / 4 * 3 - padding !== expectedBytes
    || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new Error('The local reference model is incomplete.');
  return base64.match(/.{1,65536}/g) ?? [];
}

/** A small shared cache avoids retaining base64 copies of the whole catalogue. */
export function createNativeReferenceAssetCache<T>(limit = 2) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Invalid asset cache size.');
  const pending = new Map<string, Promise<T>>();
  return {
    get(key: string, load: () => Promise<T>): Promise<T> {
      const cached = pending.get(key);
      if (cached) { pending.delete(key); pending.set(key, cached); return cached; }
      const promise = Promise.resolve().then(load);
      pending.set(key, promise);
      while (pending.size > limit) pending.delete(pending.keys().next().value!);
      void promise.catch(() => { if (pending.get(key) === promise) pending.delete(key); });
      return promise;
    },
    /** A failed old viewer cannot evict a newer read under the same model key. */
    invalidate(key: string, expected: Promise<T>): boolean {
      if (pending.get(key) !== expected) return false;
      return pending.delete(key);
    },
    get size() { return pending.size; },
  };
}
