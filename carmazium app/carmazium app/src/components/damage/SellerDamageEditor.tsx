import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import * as Crypto from 'expo-crypto';
import { Ionicons } from '@/components/BrandIcon';
import { Colors } from '../../constants/colors';
import { FontFamily, FontSize } from '../../constants/typography';
import { ImageLightbox } from '../ImageLightbox';
import { DamageViewerErrorBoundary } from './DamageViewerErrorBoundary';
import { ThreeDVehicleViewer } from './ThreeDVehicleViewer';
import { DAMAGE_ZONES_3D } from './damageZones';
import { presentBuyerDamage } from '../../lib/buyerDamagePresentation';
import { damageSchemaKind, type DamageModelProvenance } from '../../lib/damageModelContract';
import { additionalManualDamageAreas, getDamageModelDefinition, type DamagePanelView } from '../../lib/damageModelRegistry';
import {
  assertNativeDamageBinding, damageEntryToRecord, editNativeDamageEntry, getNativeDamageEntryIssue,
  nativeDamageZoneLabel, suggestDamageZone, type DamageEntry, type NativeDamageReferenceTap,
} from '../../lib/nativeDamageEvidence';
import type { DamagePoint } from '../../lib/damageMarkers';
import type { NativeReferenceSurfaceTap } from '../../lib/nativeDamageViewerBridge';
import { computeExteriorGradeFromDefectCount, EXTERIOR_GRADE_OPTIONS } from '../../lib/exteriorGrade';

export interface SellerDamageEditorProps {
  records: DamageEntry[];
  binding: DamageModelProvenance;
  readOnlyReason?: string | null;
  onAdd: (entry: DamageEntry) => void;
  onRemove: (id: string) => void;
  onPhoto: (uri: string) => Promise<string>;
  bodyTypeLabel?: string;
  onPendingChange: (pending: boolean) => void;
}

interface PendingDamage {
  original: DamageEntry | null;
  zone: string;
  view: DamagePanelView;
  type: DamageEntry['type'];
  description: string;
  point?: DamagePoint;
  imageUrl?: string;
  freshReferenceTap?: NativeDamageReferenceTap;
}

const DAMAGE_TYPES: DamageEntry['type'][] = ['SCRATCH', 'SCUFF', 'DENT', 'CRACK', 'OTHER'];
const VIEWS: readonly DamagePanelView[] = ['FRONT', 'SIDE', 'REAR', 'TOP', 'INTERIOR'];
const VIEW_LABELS: Record<DamagePanelView, string> = {
  FRONT: 'Front', SIDE: 'Sides and wheels', REAR: 'Rear', TOP: 'Roof and upper areas', INTERIOR: 'Interior',
};

function readableRecord(entry: DamageEntry): unknown {
  try { return damageEntryToRecord(entry); } catch { return entry; }
}

/** A changed saved binding remounts all pending edits and invalidates photo work. */
export function SellerDamageEditor(props: SellerDamageEditorProps) {
  const key = JSON.stringify([[typeof props.binding.damageSchemaVersion, props.binding.damageSchemaVersion],
    [typeof props.binding.damageModelId, props.binding.damageModelId],
    props.bodyTypeLabel, props.readOnlyReason]);
  return <SellerDamageEditorInstance key={key} {...props} />;
}

function SellerDamageEditorInstance({ records, binding, readOnlyReason, onAdd, onRemove, onPhoto,
  bodyTypeLabel, onPendingChange }: SellerDamageEditorProps) {
  const [pending, setPending] = useState<PendingDamage | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [customArea, setCustomArea] = useState('');
  const [customView, setCustomView] = useState<DamagePanelView>('SIDE');
  const [uploading, setUploading] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [openedPhoto, setOpenedPhoto] = useState<string | null>(null);
  const alive = useRef(false);
  const photoRequest = useRef(0);
  const busy = useRef(false);
  const pendingOpen = useRef(false);
  const callbacks = useRef({ onPendingChange });
  useLayoutEffect(() => { callbacks.current = { onPendingChange }; }, [onPendingChange]);
  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false; photoRequest.current++; busy.current = false; pendingOpen.current = false;
      callbacks.current.onPendingChange(false);
    };
  }, []);

  const schema = damageSchemaKind(binding.damageSchemaVersion);
  const model = getDamageModelDefinition(binding);
  const presentation = useMemo(() => presentBuyerDamage({ source: 'listing', snapshot: {
    ...binding, bodyType: bodyTypeLabel, damageRecords: records.map(readableRecord),
  } }), [records, binding, bodyTypeLabel]);
  const entryIssues = useMemo(() => records.map(entry => {
    const issue = getNativeDamageEntryIssue(entry);
    if (issue) return issue;
    try { assertNativeDamageBinding(binding, binding, [entry]); return null; }
    catch (error) { return error instanceof Error ? error.message : 'This saved entry cannot be edited safely.'; }
  }), [records, binding]);
  const unavailableReason = readOnlyReason || (presentation.availability !== 'ready' ? presentation.reason : null)
    || (entryIssues.some(Boolean) ? 'Some saved entries cannot be edited safely. Their details and photos are retained; reopen a supported, complete report before making changes.' : null);
  const editable = !unavailableReason;
  const grade = editable ? computeExteriorGradeFromDefectCount(records.length) : null;
  const gradeLabel = EXTERIOR_GRADE_OPTIONS.find(option => option.value === grade)?.label;
  const areas = useMemo(() => schema === 'v2'
    ? [...(model?.panels ?? []), ...additionalManualDamageAreas(model?.id)]
        .map(area => ({ id: area.id, label: area.label, view: area.view }))
    : DAMAGE_ZONES_3D.map(area => ({ id: area.id, label: area.label, view: area.coords.view })), [model, schema]);
  const displayZone = (zone: string) => nativeDamageZoneLabel(zone, model?.id);
  const viewFor = (zone: string): DamagePanelView => areas.find(area => area.id === zone || area.label === zone)?.view ?? 'SIDE';
  const photoUrls = presentation.photoUrls;
  const visiblePhoto = openedPhoto && photoUrls.includes(openedPhoto) ? openedPhoto : null;

  const reset = () => {
    if (!alive.current || busy.current) return;
    photoRequest.current++;
    pendingOpen.current = false;
    setPending(null); setPhotoFailed(false); setManualOpen(false); setCustomArea('');
    onPendingChange(false);
  };
  const begin = (zone: string, view: DamagePanelView, point?: DamagePoint,
    original: DamageEntry | null = null, freshReferenceTap?: NativeDamageReferenceTap) => {
    if (!alive.current || !editable || busy.current) return;
    if (pendingOpen.current) { Alert.alert('Finish the current damage report', 'Save or cancel the current report before opening another.'); return; }
    if (!original && records.length >= 100) { Alert.alert('Damage report limit', 'A listing can have up to 100 damage records.'); return; }
    photoRequest.current++;
    pendingOpen.current = true;
    setPending({ original, zone, view, point, freshReferenceTap, imageUrl: original?.imageUrl,
      type: original?.type ?? 'SCRATCH', description: original?.description ?? '' });
    setPhotoFailed(false); setManualOpen(false); onPendingChange(true);
  };
  const editRecord = (id: string) => {
    if (!alive.current || !editable) return;
    const index = records.findIndex(entry => entry.id === id);
    if (index < 0 || entryIssues[index] || presentation.records[index]?.id !== id) return;
    const entry = records[index];
    begin(entry.zone, entry.coords?.view ?? viewFor(entry.zone), entry.surfacePoint, entry);
  };
  const chooseManual = (zone: string, view: DamagePanelView) => {
    if (!alive.current || !editable || busy.current) return;
    if (pending) {
      // A named-area choice deliberately abandons the previous exact point,
      // even if the user selects the same panel again.
      setPending({ ...pending, zone, view, point: undefined, freshReferenceTap: undefined });
      setManualOpen(false);
    } else begin(zone, view);
  };
  const referenceTap = (tap: NativeReferenceSurfaceTap) => {
    if (!alive.current || !editable || busy.current || schema !== 'v2' || !model || tap.referenceModelId !== model.id
      || tap.referenceSchemaVersion !== 2) return;
    if (pending) {
      setPending({ ...pending, zone: tap.zoneId, view: tap.view, point: tap.point, freshReferenceTap: tap });
      setManualOpen(false);
    } else begin(tap.zoneId, tap.view, tap.point, null, tap);
  };
  const legacyTap = (point: DamagePoint) => {
    if (schema !== 'legacy') return;
    const zone = suggestDamageZone(point);
    begin(zone, viewFor(zone), point);
  };
  const pickPhoto = async () => {
    if (!alive.current || !pending || !pendingOpen.current || !editable || busy.current) return;
    busy.current = true; setUploading(true);
    const request = ++photoRequest.current;
    const current = () => alive.current && request === photoRequest.current;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.85 });
      if (!current()) return;
      const uri = result.assets?.[0]?.uri;
      if (!result.canceled && uri) {
        const uploaded = await onPhoto(uri);
        if (!current()) return;
        if (typeof uploaded !== 'string' || !uploaded.startsWith('https://')) throw new Error('The photo is not available as a saved URL.');
        setPending(value => value ? { ...value, imageUrl: uploaded } : value); setPhotoFailed(false);
      }
    } catch {
      if (current()) {
        setPhotoFailed(true);
        Alert.alert('Photo upload failed', 'Retry the photo upload before saving this damage report, or explicitly continue without the failed upload.');
      }
    } finally {
      if (current()) { busy.current = false; setUploading(false); }
    }
  };
  const confirm = () => {
    if (!alive.current || !pending || !pendingOpen.current || !editable || busy.current) return;
    if (photoFailed) { Alert.alert('Photo upload incomplete', 'Retry the upload or explicitly continue without the failed photo before saving.'); return; }
    if (!pending.zone.trim()) { Alert.alert('Choose a damage area', 'Select a named area or enter a description of its location.'); return; }
    if (pending.original && records.find(entry => entry.id === pending.original!.id) !== pending.original) {
      Alert.alert('This damage record changed', 'Cancel this edit and reopen the saved entry before making changes.'); return;
    }
    try {
      const entry = editNativeDamageEntry(pending.original, {
        id: pending.original?.id ?? Crypto.randomUUID(), zone: pending.zone, type: pending.type,
        description: pending.description, view: pending.view, surfacePoint: pending.point,
        imageUrl: pending.imageUrl, freshReferenceTap: pending.freshReferenceTap,
      }, { ...binding, bodyType: bodyTypeLabel });
      onAdd(entry); reset();
    } catch (error) {
      Alert.alert('Damage report not saved', error instanceof Error ? error.message : 'The saved reference could not be verified. Reopen the damage report and try again.');
    }
  };

  return <View>
    <View style={styles.summary} accessibilityLiveRegion="polite">
      {grade !== null ? <>
        <Text style={styles.heading}>{schema === 'v2' ? 'Reported damage grade' : 'Exterior grade'} {grade} — {gradeLabel}</Text>
        <Text style={styles.hint}>Calculated from {records.length} seller-reported damage {records.length === 1 ? 'entry' : 'entries'}{schema === 'v2' ? ', including interior areas' : ''}. This is not an independent inspection.</Text>
      </> : <>
        <Text style={styles.heading}>Damage grade unavailable</Text>
        <Text style={styles.hint}>{unavailableReason || 'The saved damage report cannot be verified.'}</Text>
      </>}
    </View>

    {presentation.canRenderModel ? <DamageViewerErrorBoundary height={280}>
      <ThreeDVehicleViewer pins={presentation.pins} selectedDamageId={pending?.original?.id ?? null}
        onDamagePinPress={editable ? editRecord : undefined} bodyTypeLabel={bodyTypeLabel}
        damageSchemaVersion={binding.damageSchemaVersion} damageModelId={binding.damageModelId}
        onSurfaceTap={editable && schema === 'legacy' ? legacyTap : undefined}
        onReferenceSurfaceTap={editable && schema === 'v2' ? referenceTap : undefined} />
    </DamageViewerErrorBoundary> : <View style={styles.notice}>
      <Text style={styles.heading}>{schema === 'v2' && binding.damageModelId === null ? 'Manual damage report' : '3D reference unavailable'}</Text>
      <Text style={styles.hint}>{editable
        ? 'Choose a named area or describe its location below. Photos can show the exact damage.'
        : 'Saved damage details and photos remain available below.'}</Text>
    </View>}

    {pending && editable && <View style={styles.form}>
      <Text style={styles.heading}>{pending.original ? 'Edit damage' : 'Mark damage'}: {displayZone(pending.zone)}</Text>
      <Text style={styles.hint}>{pending.point ? schema === 'v2'
        ? 'Exact point on the saved illustrative reference. Tap a different surface or choose a named area to change it.'
        : 'Suggested area from the legacy 3D reference. Confirm the area below.'
        : 'Named area only. No exact surface point is assigned.'}</Text>
      <TouchableOpacity style={styles.button} onPress={() => setManualOpen(value => !value)} disabled={uploading}
        accessibilityRole="button" accessibilityLabel="Change damage area" accessibilityState={{ disabled: uploading, expanded: manualOpen }}>
        <Text style={styles.buttonText}>Change area</Text>
      </TouchableOpacity>
      <Text style={styles.label}>Damage type</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {DAMAGE_TYPES.map(type => <TouchableOpacity key={type} disabled={uploading}
          style={[styles.button, pending.type === type && styles.activeButton]}
          onPress={() => setPending({ ...pending, type })} accessibilityRole="button"
          accessibilityLabel={`Damage type ${type.toLowerCase()}`} accessibilityState={{ selected: pending.type === type, disabled: uploading }}>
          <Text style={[styles.buttonText, pending.type === type && styles.activeButtonText]}>{type}</Text>
        </TouchableOpacity>)}
      </ScrollView>
      <Text style={styles.label}>Description (optional)</Text>
      <TextInput style={[styles.input, styles.description]} value={pending.description} multiline editable={!uploading}
        onChangeText={description => setPending({ ...pending, description })} accessibilityLabel="Damage description"
        placeholder="For example, a scratch on the lower section" placeholderTextColor={Colors.inputPlaceholder} />
      {pending.imageUrl && <Image source={{ uri: pending.imageUrl }} style={styles.pendingPhoto} accessibilityLabel="Attached damage photo" />}
      <View style={styles.row}>
        <TouchableOpacity style={styles.button} disabled={uploading} onPress={() => void pickPhoto()}
          accessibilityRole="button" accessibilityLabel={pending.imageUrl ? 'Replace damage photo' : 'Attach damage photo'} accessibilityState={{ disabled: uploading }}>
          {uploading && <ActivityIndicator color={Colors.textSecondary} size="small" />}
          <Text style={styles.buttonText}>{uploading ? 'Uploading…' : pending.imageUrl ? 'Replace photo' : 'Attach photo'}</Text>
        </TouchableOpacity>
        {pending.imageUrl && <TouchableOpacity style={styles.button} disabled={uploading}
          onPress={() => setPending({ ...pending, imageUrl: undefined })} accessibilityRole="button"
          accessibilityLabel="Remove attached damage photo" accessibilityState={{ disabled: uploading }}>
          <Text style={styles.buttonText}>Remove photo</Text>
        </TouchableOpacity>}
      </View>
      {photoFailed && <View style={styles.notice} accessibilityLiveRegion="polite">
        <Text style={styles.hint}>The new photo was not uploaded. Retry, or explicitly continue without that upload.</Text>
        <TouchableOpacity style={styles.button} disabled={uploading} onPress={() => setPhotoFailed(false)}
          accessibilityRole="button" accessibilityLabel={pending.imageUrl ? 'Keep the existing damage photo' : 'Continue without a damage photo'}>
          <Text style={styles.buttonText}>{pending.imageUrl ? 'Keep existing photo' : 'Continue without photo'}</Text>
        </TouchableOpacity>
      </View>}
      <View style={styles.row}>
        <TouchableOpacity style={styles.button} disabled={uploading} onPress={reset} accessibilityRole="button"
          accessibilityLabel="Cancel damage edit" accessibilityState={{ disabled: uploading }}><Text style={styles.buttonText}>Cancel</Text></TouchableOpacity>
        <TouchableOpacity style={[styles.button, styles.activeButton]} disabled={uploading} onPress={confirm}
          accessibilityRole="button" accessibilityLabel={pending.original ? 'Save damage changes' : 'Add damage report'} accessibilityState={{ disabled: uploading }}>
          <Text style={styles.activeButtonText}>{pending.original ? 'Save changes' : 'Add damage report'}</Text>
        </TouchableOpacity>
      </View>
    </View>}

    {pending && !editable && <TouchableOpacity style={styles.button} disabled={uploading} onPress={reset}
      accessibilityRole="button" accessibilityLabel="Cancel damage edit" accessibilityState={{ disabled: uploading }}>
      <Text style={styles.buttonText}>Cancel pending edit</Text>
    </TouchableOpacity>}

    {!pending && editable && <TouchableOpacity style={[styles.button, styles.manualToggle]} onPress={() => setManualOpen(value => !value)}
      accessibilityRole="button" accessibilityLabel="Select a damage area manually" accessibilityState={{ expanded: manualOpen }}>
      <Text style={styles.buttonText}>{manualOpen ? 'Hide manual selection' : 'Select a damage area manually'}</Text>
    </TouchableOpacity>}
    {manualOpen && editable && <View style={styles.manual}>
      {VIEWS.map(view => {
        const group = areas.filter(area => area.view === view);
        if (!group.length) return null;
        return <View key={view} style={styles.group}>
          <Text style={styles.label}>{VIEW_LABELS[view]}</Text>
          <View style={styles.row}>{group.map(area => {
            const selected = pending?.zone === area.id || pending?.zone === area.label;
            const marked = presentation.records.some(record => record.rawPart === area.id || record.rawPart === area.label);
            return <TouchableOpacity key={area.id} disabled={uploading} style={[styles.button, selected && styles.activeButton]}
              onPress={() => chooseManual(schema === 'legacy' ? area.label : area.id, area.view)} accessibilityRole="button"
              accessibilityLabel={`Select ${area.label}${marked ? ', damage already recorded' : ''}`} accessibilityState={{ selected, disabled: uploading }}>
              <Text style={[styles.buttonText, selected && styles.activeButtonText]}>{area.label}{marked ? ' •' : ''}</Text>
            </TouchableOpacity>;
          })}</View>
        </View>;
      })}
      <Text style={styles.label}>Another area</Text>
      <TextInput style={styles.input} value={customArea} onChangeText={setCustomArea} editable={!uploading}
        placeholder="For example, the driver’s seat" placeholderTextColor={Colors.inputPlaceholder} accessibilityLabel="Custom damage area" />
      {schema === 'v2' && <View style={styles.row}>{VIEWS.map(view => <TouchableOpacity key={view} disabled={uploading}
        style={[styles.button, customView === view && styles.activeButton]} onPress={() => setCustomView(view)}
        accessibilityRole="button" accessibilityLabel={`Custom area view ${view.toLowerCase()}`} accessibilityState={{ selected: customView === view, disabled: uploading }}>
        <Text style={[styles.buttonText, customView === view && styles.activeButtonText]}>{VIEW_LABELS[view]}</Text>
      </TouchableOpacity>)}</View>}
      <TouchableOpacity style={styles.button} disabled={uploading || !customArea.trim()}
        onPress={() => { chooseManual(customArea.trim(), schema === 'legacy' ? 'FRONT' : customView); setCustomArea(''); }}
        accessibilityRole="button" accessibilityLabel="Use custom damage area" accessibilityState={{ disabled: uploading || !customArea.trim() }}>
        <Text style={styles.buttonText}>Use this area</Text>
      </TouchableOpacity>
    </View>}

    {presentation.records.length > 0 && <View style={styles.list}>
      <Text style={styles.label}>Saved damage entries ({presentation.records.length})</Text>
      {presentation.records.map((row, index) => <View key={row.key} style={styles.record}>
        {row.imageUrl && <TouchableOpacity style={styles.photoButton} onPress={() => setOpenedPhoto(row.imageUrl)}
          accessibilityRole="button" accessibilityLabel={`Open damage photo for ${row.part}`}>
          <Image source={{ uri: row.imageUrl }} style={styles.thumbnail} />
        </TouchableOpacity>}
        <View style={styles.recordText}>
          <Text style={styles.heading}>{row.number}. {row.part}</Text>
          <Text style={styles.hint}>{row.type}{row.description ? ` · ${row.description}` : ''}</Text>
          {(row.issue || entryIssues[index]) && <Text style={styles.issue}>{row.issue || entryIssues[index]}</Text>}
        </View>
        {editable && row.id !== null && !row.issue && !entryIssues[index] && <View style={styles.recordActions}>
          <TouchableOpacity style={styles.iconButton} onPress={() => editRecord(row.id!)} disabled={Boolean(pending) || uploading}
            accessibilityRole="button" accessibilityLabel={`Edit damage report for ${row.part}`} accessibilityState={{ disabled: Boolean(pending) || uploading }}>
            <Ionicons name="pencil" size={18} color={Colors.accentText} />
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconButton} disabled={Boolean(pending) || uploading}
            onPress={() => { if (alive.current && !pendingOpen.current && !busy.current && row.id !== null) onRemove(row.id); }}
            accessibilityRole="button" accessibilityLabel={`Remove damage record for ${row.part}`} accessibilityState={{ disabled: Boolean(pending) || uploading }}>
            <Ionicons name="trash-outline" size={18} color={Colors.accentText} />
          </TouchableOpacity>
        </View>}
      </View>)}
    </View>}
    {visiblePhoto && <ImageLightbox visible images={photoUrls} initialIndex={photoUrls.indexOf(visiblePhoto)} onClose={() => setOpenedPhoto(null)} />}
  </View>;
}

const styles = StyleSheet.create({
  summary: { padding: 12, borderRadius: 12, borderWidth: 1, borderColor: Colors.borderMuted, backgroundColor: Colors.bgCard, gap: 6, marginBottom: 14 },
  heading: { color: Colors.textPrimary, fontFamily: FontFamily.semiBold, fontSize: FontSize.sm, lineHeight: 20 },
  hint: { color: Colors.textSecondary, fontFamily: FontFamily.regular, fontSize: FontSize.xs, lineHeight: 18 },
  label: { color: Colors.textSecondary, fontFamily: FontFamily.semiBold, fontSize: FontSize.xs, marginTop: 8, marginBottom: 8 },
  notice: { padding: 12, gap: 8, borderRadius: 10, backgroundColor: Colors.bgCard, marginVertical: 8 },
  form: { padding: 14, marginTop: 14, borderRadius: 12, borderWidth: 1, borderColor: Colors.borderMuted, backgroundColor: Colors.bgCard, gap: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 44, minWidth: 44, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: Colors.borderMuted, borderRadius: 9, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: Colors.bgCard },
  buttonText: { fontFamily: FontFamily.medium, fontSize: FontSize.xs, color: Colors.textPrimary },
  activeButton: { backgroundColor: Colors.actionFill, borderColor: Colors.actionFill },
  activeButtonText: { fontFamily: FontFamily.semiBold, fontSize: FontSize.xs, color: Colors.onAccent },
  input: { minHeight: 44, padding: 12, borderRadius: 9, borderWidth: 1, borderColor: Colors.inputBorder, color: Colors.textPrimary, backgroundColor: Colors.inputBg, fontFamily: FontFamily.regular, fontSize: FontSize.sm },
  description: { minHeight: 76, textAlignVertical: 'top' },
  pendingPhoto: { width: 112, height: 84, borderRadius: 8 },
  manualToggle: { marginTop: 12 },
  manual: { marginTop: 12, gap: 10 },
  group: { gap: 4 },
  list: { marginTop: 16, gap: 8 },
  record: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', padding: 12, gap: 10, borderRadius: 10, borderWidth: 1, borderColor: Colors.borderMuted },
  recordText: { flex: 1, minWidth: 120, gap: 4 },
  recordActions: { flexDirection: 'row', gap: 4 },
  iconButton: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 9, borderWidth: 1, borderColor: Colors.borderMuted },
  photoButton: { minWidth: 56, minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  thumbnail: { width: 56, height: 48, borderRadius: 6 },
  issue: { color: Colors.warning, fontFamily: FontFamily.regular, fontSize: FontSize.xs, lineHeight: 18 },
});
