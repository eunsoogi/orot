import type { ComponentProps } from 'react';
import { StyleSheet } from 'react-native';
import { AppText } from './AppText';

/**
 * Text of a long document. Far down a page the layout subtracts two large rounded
 * positions, so a paragraph can end up a fraction of a point shorter than its lines, and
 * iOS then leaves out the last line. Less than one pixel of room keeps every line.
 */
export function DocumentText({
  style,
  ...props
}: ComponentProps<typeof AppText>) {
  return <AppText {...props} style={[styles.room, style]} />;
}

const styles = StyleSheet.create({
  room: { paddingBottom: StyleSheet.hairlineWidth * 0.6 },
});
