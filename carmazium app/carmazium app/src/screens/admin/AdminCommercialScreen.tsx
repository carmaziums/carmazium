import React, { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { Button } from '../../components/Button';
import { ErrorBanner } from '../../components/ui/ErrorBanner';
import { Colors } from '../../constants/colors';
import { FontFamily } from '../../constants/typography';
import { useTabBarClearance } from '../../hooks/useTabBarClearance';
import { apiClient } from '../../lib/apiClient';
import {
  commercialCsv, commercialLabels, commercialMonthRange, commercialPeriodError,
  commercialToday, formatCommercialValue, readCommercialReport, type CommercialReport,
} from '../../lib/adminCommercial';
import type { MainStackParamList } from '../../navigation/MainStackNavigator';
import { useAuthStore } from '../../store/authStore';
import { AdminHeader, adminStyles } from './adminShared';

type Props = NativeStackScreenProps<MainStackParamList, 'AdminCommercial'>;

export const AdminCommercialScreen: React.FC<Props> = ({ navigation }) => {
  const bottomPad = useTabBarClearance();
  const today = commercialToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [from, setFrom] = useState(today.slice(0, 7) + '-01');
  const [to, setTo] = useState(today);
  const [loadedReport, setLoadedReport] = useState<{ userId: string; data: CommercialReport } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState(false);
  const active = useRef(true);
  const loadLock = useRef(false);
  const exportLock = useRef(false);
  const identity = useAuthStore(s => s.user?.id);
  const report = loadedReport?.userId === identity ? loadedReport?.data ?? null : null;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  useEffect(() => { setLoadedReport(null); setError(null); }, [identity]);

  const canContinue = (userId: string | undefined) => {
    const current = useAuthStore.getState();
    return active.current && !!userId && identityRef.current === userId &&
      current.user?.id === userId && current.accountRole === 'admin';
  };

  async function load() {
    if (loadLock.current) return;
    const periodError = commercialPeriodError(from, to);
    if (periodError) { setError(periodError); return; }
    const userId = identity;
    if (!canContinue(userId)) return;
    loadLock.current = true;
    setBusy(true);
    setLoadedReport(null);
    setError(null);
    try {
      const result = await apiClient<{ data: unknown }>(
        `/admin/commercial-performance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      );
      if (userId && canContinue(userId)) setLoadedReport({ userId, data: readCommercialReport(result.data) });
    } catch (err) {
      if (canContinue(userId)) setError(err instanceof Error ? err.message : 'Report unavailable.');
    } finally {
      loadLock.current = false;
      if (active.current) setBusy(false);
    }
  }

  function selectMonth(value: string) {
    setMonth(value);
    const range = commercialMonthRange(value);
    if (range) { setFrom(range.from); setTo(range.to); }
  }

  async function exportCsv() {
    if (!report || exportLock.current) return;
    const userId = identity;
    if (!canContinue(userId)) return;
    exportLock.current = true;
    setExporting(true);
    setError(null);
    let file: string | null = null;
    try {
      if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
      if (!canContinue(userId)) return;
      if (!FileSystem.cacheDirectory) throw new Error('Temporary file storage is unavailable.');
      file = `${FileSystem.cacheDirectory}CarMazium-commercial-${report.fromDay}-${report.toDay}-${Date.now()}.csv`;
      await FileSystem.writeAsStringAsync(file, commercialCsv(report), { encoding: FileSystem.EncodingType.UTF8 });
      if (!canContinue(userId)) return;
      await Sharing.shareAsync(file, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text', dialogTitle: 'Export commercial performance' });
    } catch (err) {
      if (canContinue(userId)) setError(err instanceof Error ? err.message : 'Could not export the report.');
    } finally {
      if (file) await FileSystem.deleteAsync(file, { idempotent: true }).catch(() => {});
      exportLock.current = false;
      if (active.current) setExporting(false);
    }
  }

  return <View style={adminStyles.screen}>
    <AdminHeader title="Commercial performance" onBack={() => navigation.goBack()} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.content, { paddingBottom: bottomPad + 24 }]}>
      <Text style={adminStyles.body}>Participation, fees and recorded seller bonuses. This report does not establish net profit or bank cash flow.</Text>
      <Text style={adminStyles.fieldLabel}>Month (YYYY-MM)</Text>
      <TextInput style={styles.input} value={month} onChangeText={selectMonth} accessibilityLabel="Report month, YYYY-MM" autoCapitalize="none" autoCorrect={false} maxLength={7} editable={!busy && !exporting} />
      <Text style={adminStyles.fieldLabel}>From (YYYY-MM-DD)</Text>
      <TextInput style={styles.input} value={from} onChangeText={setFrom} accessibilityLabel="Report start date, YYYY-MM-DD" autoCapitalize="none" autoCorrect={false} maxLength={10} editable={!busy && !exporting} />
      <Text style={adminStyles.fieldLabel}>To (YYYY-MM-DD)</Text>
      <TextInput style={styles.input} value={to} onChangeText={setTo} accessibilityLabel="Report end date, YYYY-MM-DD" autoCapitalize="none" autoCorrect={false} maxLength={10} editable={!busy && !exporting} />
      <Button label="Load report" onPress={() => void load()} loading={busy} disabled={exporting} />
      <Button label="Export CSV" variant="outline" onPress={() => void exportCsv()} loading={exporting} disabled={!report || busy} />
      {error ? <ErrorBanner message={error} /> : null}
      {report ? <>
        <Text selectable style={adminStyles.body}>{report.fromDay} to {report.toDay}; comparison {report.previousFrom} to {report.previousTo}. Dates use UK time.</Text>
        {Object.entries(report.current).map(([key, value]) => <View key={key} style={styles.metric}>
          <Text selectable style={adminStyles.title}>{commercialLabels[key] || key}</Text>
          <View style={styles.values}>
            <View style={styles.value}><Text style={adminStyles.meta}>Selected period</Text><Text selectable style={styles.number}>{formatCommercialValue(key, value)}</Text></View>
            <View style={styles.value}><Text style={adminStyles.meta}>Previous period</Text><Text selectable style={styles.number}>{formatCommercialValue(key, report.previous[key] ?? 0)}</Text></View>
          </View>
        </View>)}
        <Text accessibilityRole="header" style={adminStyles.title}>Current marketplace snapshot</Text>
        <Text selectable style={adminStyles.body}>Captured {new Date(report.generatedAt).toLocaleString('en-GB', { timeZone: 'Europe/London' })} UK time; these totals are current, regardless of the selected historical period.</Text>
        {Object.entries(report.snapshot).map(([key, value]) => <View key={key} style={styles.metric}>
          <Text selectable style={adminStyles.body}>{commercialLabels[key] || key}</Text>
          <Text selectable style={styles.number}>{formatCommercialValue(key, value)}</Text>
        </View>)}
        <Text accessibilityRole="header" style={adminStyles.title}>Evidence and reconciliation limits</Text>
        {report.limitations.map((value, index) => <Text selectable key={index} style={adminStyles.body}>{value}</Text>)}
      </> : null}
    </ScrollView>
  </View>;
};

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12 },
  input: { ...adminStyles.input, minHeight: 48, marginTop: 0 },
  metric: { borderWidth: 1, borderColor: Colors.border, borderRadius: 12, padding: 14, gap: 8 },
  values: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  value: { flex: 1, minWidth: 120, gap: 4 },
  number: { color: Colors.textPrimary, fontFamily: FontFamily.bold, fontSize: 21 },
});
