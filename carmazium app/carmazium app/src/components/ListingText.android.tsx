import React from 'react';
import { Text, type TextProps } from 'react-native';

export function ListingText(props: TextProps) {
  return <Text selectable {...props} />;
}
