import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, Linking, StyleSheet } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { apiClient } from '../lib/apiClient';
import { Colors } from '../constants/colors';
export type CompletionInput = { completionCode: string; completionSummary: string; completionEvidenceIds: string[] };
type Entry = { id: string; kind: string; label: string; url: string | null };
type Evidence = { entries: Entry[]; proof: { summary: string; evidenceIds: string[] } | null };
type CompletionProps = { jobId: string; status: string; role: 'customer' | 'provider'; onInput?: (value: CompletionInput) => void };
export function CompletionEvidencePanel(props: CompletionProps) {
    return <CompletionEvidenceForm key={JSON.stringify([props.jobId, props.role, props.status])} {...props} />;
}
function CompletionEvidenceForm({ jobId, status, role, onInput }: CompletionProps) {
    // Each mounted job/role/status owns its pending work. In particular, a
    // native file picker must not upload after navigation or an account switch.
    const scope = useRef({ active: true, busy: false, load: 0 });
    useEffect(() => {
        const current = { active: true, busy: false, load: 0 };
        scope.current = current;
        return () => { current.active = false; };
    }, []);
  const [data, setData] = useState<Evidence | null>(null), [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const [code, setCode] = useState(''), [summary, setSummary] = useState(''), [ids, setIds] = useState<string[]>([]);
  const [issued, setIssued] = useState<{ code: string; expiresAt: string } | null>(null);
    const load = useCallback(async () => {
        const current = scope.current, request = ++current.load;
        try {
            const result = await apiClient<{ data: Evidence }>(`/services/operations/jobs/${encodeURIComponent(jobId)}/completion-evidence`);
            if (current.active && request === current.load) setData(result.data);
        } catch (error) {
            if (current.active && request === current.load) throw error;
        }
    }, [jobId]);
  useEffect(() => { void load().catch(e => setMessage(e.message || 'Could not load evidence.')); }, [load, status]);
  useEffect(() => { onInput?.({ completionCode: code, completionSummary: summary, completionEvidenceIds: ids }); }, [code, summary, ids, onInput]);
  useEffect(() => { if (!issued) return; const timer = setTimeout(() => setIssued(null), Math.max(0, Date.parse(issued.expiresAt) - Date.now())); return () => clearTimeout(timer); }, [issued]);
  useEffect(() => { if (status !== 'IN_PROGRESS') { setIssued(null); setCode(''); } }, [status]);
    const run = async (task: () => Promise<void>) => {
        const current = scope.current;
        if (!current.active || current.busy) return;
        current.busy = true; setBusy(true); setMessage('');
        try { await task(); }
        catch (e: any) { if (current.active) setMessage(e.message || 'Could not save.'); }
        finally { current.busy = false; if (current.active) setBusy(false); }
    };
  const button = (label: string, task: () => Promise<void>, disabled = false) => <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: busy || disabled }} disabled={busy || disabled} onPress={() => void run(task)} style={[styles.button, (busy || disabled) && styles.disabled]}><Text style={styles.text}>{label}</Text></TouchableOpacity>;
  const upload = async () => {
    const current = scope.current;
    const picked = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], multiple: false, copyToCacheDirectory: true });
    if (!current.active || picked.canceled || !picked.assets?.[0]) return;
    const file = picked.assets[0]; if (file.size && file.size > 10 * 1024 * 1024) throw new Error('Choose a file no larger than 10 MB.');
    const body = new FormData(); body.append('file', { uri: file.uri, name: file.name, type: file.mimeType || 'application/octet-stream' } as any); body.append('label', file.name);
    const result = await apiClient<{ data: Entry }>(`/services/operations/jobs/${encodeURIComponent(jobId)}/completion-evidence`, { method: 'POST', body });
    if (!current.active) return;
    setIds(old => [...old, result.data.id].slice(0, 10)); await load();
  };
  return <View style={styles.card}>
    <Text style={[styles.text, { fontWeight: '700', fontSize: 18 }]}>Completion evidence and customer code</Text>
    <Text style={styles.text}>{role === 'provider'
        ? 'Finish the work and upload the evidence before asking the customer for their code. Submitting the code records completion. It does not release payment.'
        : 'Share the code with your provider only after checking the work and evidence. The code does not release payment. Check your booking for the release terms. If something is wrong, raise a dispute promptly.'}</Text>
    {data?.proof && <Text style={styles.text}>{data.proof.summary}</Text>}
    {data?.entries.map(e => <View key={e.id}>
      {e.url ? button(e.label || 'View evidence', async () => { await Linking.openURL(e.url!); }) : <Text style={styles.text}>{e.label}: preview unavailable</Text>}
      {role === 'provider' && status === 'IN_PROGRESS' && <TouchableOpacity style={styles.evidenceSelector} accessibilityRole="checkbox" accessibilityLabel={`Use ${e.label} as evidence`} accessibilityState={{ checked: ids.includes(e.id) }} onPress={() => setIds(old => old.includes(e.id) ? old.filter(id => id !== e.id) : [...old, e.id].slice(0, 10))}><Text style={styles.text}>{ids.includes(e.id) ? 'Selected for completion' : 'Select for completion'}</Text></TouchableOpacity>}
      {data.proof?.evidenceIds.includes(e.id) && <Text style={styles.text}>Recorded evidence</Text>}
    </View>)}
    {data && data.entries.length === 0 && <Text style={styles.text}>No completion evidence uploaded yet.</Text>}
    {role === 'provider' && status === 'IN_PROGRESS' && <>
      {button('Upload completion photo or report', upload)}
      <Text style={styles.text}>Select one to ten files. Transport requires a handover photo.</Text>
      <TextInput accessibilityLabel="Completion summary" style={styles.input} multiline maxLength={4000} value={summary} onChangeText={setSummary} placeholder="Completion summary" placeholderTextColor={Colors.textSecondary} />
      <TextInput accessibilityLabel="Eight-digit customer completion code" style={styles.input} keyboardType="number-pad" autoComplete="off" maxLength={8} value={code} onChangeText={text => setCode(text.replace(/\D/g, ''))} placeholder="Eight-digit customer code" placeholderTextColor={Colors.textSecondary} />
    </>}
    {role === 'customer' && status === 'IN_PROGRESS' && <>
      {button(issued ? 'Replace completion code' : 'Generate completion code', async () => { const current = scope.current; const result = await apiClient<{ data: { code: string; expiresAt: string } }>(`/services/jobs/${encodeURIComponent(jobId)}/completion-code`, { method: 'POST' }); if (current.active) setIssued(result.data); }, !data?.entries.length)}
      {!data?.entries.length && <Text style={styles.text}>Available after your provider uploads completion evidence.</Text>}
      {issued && <Text selectable style={[styles.text, { fontWeight: '700', fontSize: 20 }]}>{issued.code}{'\n'}Expires {new Date(issued.expiresAt).toLocaleTimeString('en-GB')}. A replacement invalidates this code.</Text>}
    </>}
    {button('Refresh evidence', load)}
    {!!message && <Text accessibilityRole="alert" style={styles.text}>{message}</Text>}
  </View>;
}
const styles = StyleSheet.create({ card: { backgroundColor: Colors.bgCard, padding: 16, gap: 12, borderWidth: 1, borderColor: Colors.border, borderRadius: 12, marginVertical: 12 }, text: { color: Colors.textPrimary, fontSize: 16, lineHeight: 24 }, evidenceSelector: { minHeight: 48, justifyContent: 'center', paddingVertical: 12 }, disabled: { backgroundColor: Colors.bgTertiary }, button: { minHeight: 48, justifyContent: 'center', padding: 12, borderWidth: 1, borderColor: Colors.textMuted, borderRadius: 8 }, input: { fontSize: 16, lineHeight: 24, padding: 12, color: Colors.textPrimary, borderWidth: 1, borderColor: Colors.textMuted, borderRadius: 8, minHeight: 48 } });
