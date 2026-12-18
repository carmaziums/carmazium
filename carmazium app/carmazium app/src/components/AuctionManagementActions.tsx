import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from './Button';
import { AuctionArchiveAction } from './AuctionArchiveAction';
import { ManagedAuction } from '../lib/auctionManagement';
import { Colors } from '../constants/colors';
import { FontFamily, FontSize } from '../constants/typography';

/** Use the server's current seller capabilities in both native auction lists. */
export function AuctionManagementActions({ auction, canManage, onEditVehicle, onEditAuction, onRelist, onChanged }: {
  auction: ManagedAuction;
  canManage: boolean;
  onEditVehicle: () => void;
  onEditAuction: () => void;
  onRelist: () => void;
  onChanged: (archived: boolean) => void | Promise<void>;
}) {
  const policy = auction.sellerManagement;
  if (!canManage || !policy) return null;
  return <View style={styles.container}>
    <View style={styles.actions}>
      {policy.canEditVehicle && <Button label="Edit vehicle" size="sm" variant="outline" onPress={onEditVehicle} />}
      {policy.canEditAuction && <Button label="Edit auction" size="sm" variant="outline" onPress={onEditAuction} />}
      {policy.canRelist && <Button label="Relist vehicle" size="sm" variant="outline" onPress={onRelist} />}
      <AuctionArchiveAction auctionId={auction.id} policy={policy} canManage={canManage} onChanged={onChanged} />
    </View>
    {['ENDED', 'CANCELLED'].includes(auction.status || '') && !policy.canRelist && policy.relistReason && !auction.winnerId
      ? <Text style={styles.reason}>{policy.relistReason}</Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  container: { gap: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reason: { fontFamily: FontFamily.regular, fontSize: FontSize.sm, color: Colors.textMuted, lineHeight: 20 },
});
