import { ImageLightbox } from '../ImageLightbox';
import { ListingText as Text } from '../ListingText';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@/components/BrandIcon';
import { Colors } from '../../constants/colors';
import { FontFamily, FontSize } from '../../constants/typography';
import { ThreeDVehicleViewer } from './ThreeDVehicleViewer';
import { DamageViewerErrorBoundary } from './DamageViewerErrorBoundary';
import { presentBuyerDamage, type BuyerDamagePresentation, type BuyerDamageReportState } from '../../lib/buyerDamagePresentation';
import { createNativeWorkspaceScope } from '../../lib/nativeWorkspaceScope';
import { useAuthStore } from '../../store/authStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

/** One committed screen identity. Late transport completions must still belong
 * to the same account, workspace generation, route and mounted wrapper. */
export function useNativeBuyerScope(entityId: string) {
  const ownerId = useAuthStore(state => state.user?.id ?? null);
  const authLoading = useAuthStore(state => state.isLoading);
  const generation = useWorkspaceStore(state => state.generation);
  const workspaceOwner = useWorkspaceStore(state => state.userId);
  const identityKey = JSON.stringify([entityId, ownerId, generation]);
  const workspaceScope = useMemo(() => createNativeWorkspaceScope(), [identityKey]);
  const activeScope = useRef<string | null>(null);
  const pending = authLoading || workspaceOwner !== ownerId;
  useLayoutEffect(() => {
    activeScope.current = pending ? null : identityKey;
    return () => { activeScope.current = null; };
  }, [identityKey, pending]);
  const isCurrent = useCallback(() => {
    const auth = useAuthStore.getState();
    return activeScope.current === identityKey && !auth.isLoading
      && (auth.user?.id ?? null) === ownerId && workspaceScope.isCurrent();
  }, [identityKey, ownerId, workspaceScope]);
  return { identityKey, isCurrent, pending };
}

interface OwnedBuyerReport extends BuyerDamageReportState {
  identityKey: string;
  entityId: string;
  attempt: number;
  refreshKey?: string | number | null;
}

/** Fetch a complete envelope only after the canonical detail is verified.
 * Refreshes keep same-owner evidence; an invalid empty envelope cannot erase it. */
export function useNativeBuyerReport({ entityId, identityKey, snapshot, enabled, refreshKey,
  loadReport, isCurrent }: {
  entityId: string;
  identityKey: string;
  snapshot: unknown;
  enabled: boolean;
  refreshKey?: string | number | null;
  loadReport: (id: string) => Promise<unknown>;
  isCurrent: () => boolean;
}) {
  const [report, setReport] = useState<OwnedBuyerReport | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  const mounted = useRef(false);
  const snapshotRef = useRef(snapshot);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; request.current++; };
  }, [entityId, identityKey, enabled, refreshKey, attempt]);
  useLayoutEffect(() => { snapshotRef.current = snapshot; }, [snapshot]);
  useEffect(() => {
    if (!enabled || !entityId || !isCurrent()) return;
    const nonce = ++request.current;
    let cancelled = false;
    const active = () => mounted.current && !cancelled && request.current === nonce && isCurrent();
    setReport(previous => ({ identityKey, entityId, attempt, refreshKey, status: 'loading',
      value: previous?.identityKey === identityKey && previous.entityId === entityId ? previous.value : undefined }));
    void loadReport(entityId).then(value => {
      if (!active()) return;
      const incoming = presentBuyerDamage({ source: 'listing', snapshot: snapshotRef.current,
        report: { status: 'success', value } });
      setReport(previous => {
        if (!active()) return previous;
        const retained = previous?.identityKey === identityKey && previous.entityId === entityId
          ? previous.value : undefined;
        if (retained !== undefined && ['unsupported', 'mismatch', 'malformed', 'unavailable'].includes(incoming.availability)) {
          return { identityKey, entityId, attempt, refreshKey, status: 'error', value: retained };
        }
        return { identityKey, entityId, attempt, refreshKey, status: 'success', value };
      });
    }).catch(() => {
      if (!active()) return;
      setReport(previous => ({ identityKey, entityId, attempt, refreshKey, status: 'error',
        value: previous?.identityKey === identityKey && previous.entityId === entityId ? previous.value : undefined }));
    });
    return () => { cancelled = true; request.current++; };
  }, [entityId, identityKey, enabled, refreshKey, loadReport, isCurrent, attempt]);
  const current = enabled && report?.identityKey === identityKey && report.entityId === entityId ? report : null;
  const status = current && (current.attempt !== attempt || current.refreshKey !== refreshKey)
    ? 'loading' : current?.status ?? 'loading';
  const presentation = presentBuyerDamage({ source: 'listing', snapshot: enabled ? snapshot : undefined,
    report: { status, value: current?.value,
      stale: current?.value !== undefined && status !== 'success' } });
  const retry = useCallback(() => {
    if (isCurrent()) { request.current++; setAttempt(value => value + 1); }
  }, [isCurrent]);
  return { presentation, retry };
}

interface Props {
  presentation: BuyerDamagePresentation;
  identityKey: string;
  onRetry?: () => void;
  /** Purchase records mount the WebView only after an explicit preview request. */
  showModel?: boolean;
}

const PIN_COLORS: Record<string, string> = {
  SCRATCH: Colors.warning,
  SCUFF: Colors.infoBlue,
  DENT: Colors.error,
};
const getPinColor = (type: string): string => PIN_COLORS[type.toUpperCase()] ?? Colors.textMuted;

export const BuyerDamageViewer: React.FC<Props> = ({ presentation, identityKey, onRetry, showModel = true }) => {
  const [selection, setSelection] = useState<{ identityKey: string; source: unknown; id: string } | null>(null);
  const [damagePhoto, setDamagePhoto] = useState<{ identityKey: string; source: unknown; url: string } | null>(null);
  const source = presentation.rawRecordValue;
  const selectedDamageId = selection?.identityKey === identityKey && selection.source === source
    && presentation.records.some(record => record.id === selection.id) ? selection.id : null;
  const photo = damagePhoto?.identityKey === identityKey && damagePhoto.source === source
    && presentation.photoUrls.includes(damagePhoto.url) ? damagePhoto.url : null;
  const toggleRecord = (id: string) => setSelection(selectedDamageId === id ? null : { identityKey, source, id });
  const modelKey = JSON.stringify([identityKey, presentation.viewerProvenance.damageSchemaVersion,
    presentation.viewerProvenance.damageModelId]);

  return (
    <View>
      {showModel && presentation.canRenderModel && (
        <DamageViewerErrorBoundary key={modelKey} height={280}>
          <ThreeDVehicleViewer
            pins={presentation.pins}
            selectedDamageId={selectedDamageId}
            onDamagePinPress={toggleRecord}
            bodyTypeLabel={presentation.viewerProvenance.bodyType}
            damageSchemaVersion={presentation.viewerProvenance.damageSchemaVersion}
            damageModelId={presentation.viewerProvenance.damageModelId}
          />
        </DamageViewerErrorBoundary>
      )}
      {presentation.reason && (
        <View style={styles.errorState} accessibilityLiveRegion="polite">
          <Ionicons name="information-circle-outline" size={22} color={Colors.warning} />
          <View style={styles.emptyTextBlock}>
            <Text style={styles.emptyTitle}>{presentation.availability === 'loading' ? 'Loading damage records' : 'Damage information'}</Text>
            <Text style={styles.emptySubtitle}>{presentation.reason}</Text>
          </View>
          {onRetry && presentation.availability !== 'loading' && (
            <TouchableOpacity style={styles.retryBtn} onPress={onRetry} activeOpacity={0.75}
              accessibilityRole="button" accessibilityLabel="Retry damage report">
              <Ionicons name="refresh" size={18} color={Colors.white} />
            </TouchableOpacity>
          )}
        </View>
      )}
      {presentation.canGrade && presentation.viewerProvenance.damageSchemaVersion === 2 && (
        <Text style={styles.listHeading}>Reported damage grade reflects the count of seller-reported damage entries. It is not an independent inspection.</Text>
      )}
      {presentation.canSayNoDamage && (
        <View style={styles.emptyState}>
          <Ionicons name="shield-checkmark-outline" size={22} color={Colors.success} />
          <View style={styles.emptyTextBlock}>
            <Text style={styles.emptyTitle}>No damage reported by the seller</Text>
            <Text style={styles.emptySubtitle}>No damage details were provided; this is not an independent inspection.</Text>
          </View>
        </View>
      )}
      {presentation.records.length > 0 && (
        <>
          <Text style={styles.listHeading}>{presentation.availability === 'ready'
            ? `${presentation.records.length} damage report${presentation.records.length !== 1 ? 's' : ''} from seller`
            : 'Saved damage details'}</Text>
          <View style={styles.list}>
            {presentation.records.map(record => {
              const isSelected = record.id !== null && selectedDamageId === record.id;
              return (
                <TouchableOpacity key={record.key} style={[styles.listRow, isSelected && styles.listRowSelected]}
                  activeOpacity={0.75} onPress={() => {
                    if (record.id !== null) toggleRecord(record.id);
                    if (record.imageUrl) setDamagePhoto({ identityKey, source, url: record.imageUrl });
                  }} accessibilityRole="button" accessibilityLabel={`View damage: ${record.part}`}>
                  {record.imageUrl ? (
                    <Image source={{ uri: record.imageUrl }} style={styles.thumb} contentFit="cover" cachePolicy="memory-disk" />
                  ) : <View style={[styles.pinDot, { backgroundColor: getPinColor(record.type) }]} />}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowTitle}>{record.part}</Text>
                    <Text style={styles.rowSub}>{record.type}{record.size ? ` — ${record.size}` : ''}</Text>
                    {!!record.description && record.description !== record.type && <Text style={styles.rowSub}>{record.description}</Text>}
                    {!!record.issue && <Text style={styles.rowSub}>{record.issue}</Text>}
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        </>
      )}
      <ImageLightbox visible={!!photo} images={photo ? [photo] : []} onClose={() => setDamagePhoto(null)} />
    </View>
  );
};

const styles = StyleSheet.create({
  skeletonRect: {
    width: '100%',
    backgroundColor: Colors.whiteAlpha06,
    borderRadius: 12,
  },
  emptyState: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.successAlpha06,
    borderWidth: 1,
    borderColor: Colors.successAlpha20,
    borderRadius: 12,
    padding: 16,
    marginTop: 12,
  },
  listHeading: {
    fontFamily: FontFamily.medium,
    fontSize: FontSize.size12,
    color: Colors.textMuted,
    marginTop: 12,
    marginBottom: 8,
  },
  errorState: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: Colors.warningAlpha08,
    borderWidth: 1,
    borderColor: Colors.warningAlpha20,
    borderRadius: 12,
    padding: 16,
  },
  retryBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.whiteAlpha08,
  },
  emptyTextBlock: { flex: 1 },
  emptyTitle: {
    fontFamily: FontFamily.bold,
    fontSize: FontSize.size14,
    color: Colors.white,
  },
  emptySubtitle: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.size12,
    color: Colors.textMuted,
    marginTop: 2,
  },
  list: {
    gap: 8,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 10,
    backgroundColor: Colors.whiteAlpha04,
    borderWidth: 1,
    borderColor: Colors.whiteAlpha08,
  },
  listRowSelected: {
    backgroundColor: Colors.accentAlpha06,
    borderColor: Colors.accentAlpha25,
  },
  thumb: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: Colors.bgTertiary,
  },
  pinDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginHorizontal: 4,
  },
  rowTitle: {
    fontFamily: FontFamily.semiBold,
    fontSize: FontSize.sm,
    color: Colors.white,
  },
  rowSub: {
    fontFamily: FontFamily.regular,
    fontSize: FontSize.xs,
    color: Colors.textMuted,
    marginTop: 2,
  },
});
