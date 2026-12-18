import React from 'react';
import { Text, type TextProps } from 'react-native';

/** Keep vehicle information selectable on iOS as well as Android. */
export const ListingText = React.forwardRef<Text, TextProps>(function ListingText(props, ref) {
  return <Text ref={ref} selectable {...props} />;
});
