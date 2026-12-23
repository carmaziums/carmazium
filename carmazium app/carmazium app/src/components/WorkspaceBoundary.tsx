import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useWorkspaceStore } from '../store/workspaceStore';
import { workspaceRouteRequirement } from '../lib/workspaceRoutes';
import { Colors } from '../constants/colors';
import { FontFamily, FontSize } from '../constants/typography';
import { Spacing } from '../constants/spacing';
import { WebsiteTopBar } from './WebsiteTopBar';
import { WorkspaceSelector } from './WorkspaceSelector';
import { Button } from './Button';

export function WorkspaceRequirement({ requirement }: { requirement: 'personal' | 'work' | 'owner' }) {
  const navigation = useNavigation<any>();
  const hasOwnedWork = useWorkspaceStore(state => state.choices.some(choice => choice.kind === 'provider' || choice.isOwner));
  return <View style={s.screen}><WebsiteTopBar/><ScrollView contentContainerStyle={s.content}>
    <Text accessibilityRole="header" style={s.title}>{requirement === 'owner' ? 'Business owner settings' : requirement === 'personal' ? 'Choose Personal' : 'Choose a Work workspace'}</Text>
    <Text style={s.body}>{requirement === 'owner'
      ? 'Business verification, service setup and business payouts are managed by the owner of this workplace. Your own account does not need dealer verification to work for them.'
      : requirement === 'personal' ? 'Open your Personal workspace to manage your own cars and purchases.'
      : 'Choose the business you want to work for. Your account type and the permissions granted by that business stay unchanged.'}</Text>
    <WorkspaceSelector/>
    {!hasOwnedWork && requirement !== 'owner' && <Button label="Explore my own Partner Account setup" variant="outline" onPress={() => navigation.navigate('PartnerDashboard')}/>}
    <Button label="Open dashboard" variant="outline" onPress={() => navigation.navigate('Tabs', { screen: 'Profile' })}/>
  </ScrollView></View>;
}

export function WorkspaceBoundary({ routeName, children }: { routeName: string; children: React.ReactNode }) {
  const selected = useWorkspaceStore(state => state.selected);
  const hasOwnedWork = useWorkspaceStore(state => state.choices.some(choice => choice.kind === 'provider' || choice.isOwner));
  const requirement = workspaceRouteRequirement(routeName, selected, hasOwnedWork);
  return requirement ? <WorkspaceRequirement requirement={requirement}/> : <>{children}</>;
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: Colors.bgPrimary }, content: { padding: Spacing.screenH, gap: Spacing.itemGap, paddingBottom: 100 },
  title: { fontFamily: FontFamily.bold, fontSize: FontSize['2xl'], color: Colors.textPrimary },
  body: { fontSize: FontSize.base, lineHeight: 24, color: Colors.textSecondary },
});
