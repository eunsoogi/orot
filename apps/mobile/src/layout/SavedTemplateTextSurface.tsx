import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { appColors } from './appColors';
import { appRadii } from './appRadii';
import { appSpacing } from './appSpacing';

/** A quiet reading surface for admitted saved text, not for alerts or actions. */
export function SavedTemplateTextSurface({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <View style={styles.surface} testID="saved-template-text-surface">
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  surface: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
    minWidth: 0,
    paddingHorizontal: appSpacing.cozy,
    paddingVertical: appSpacing.md,
  },
});
