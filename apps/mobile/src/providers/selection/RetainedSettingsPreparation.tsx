import type { ReactNode } from 'react';
import { View } from 'react-native';

const hidden = { height: 0, overflow: 'hidden', opacity: 0 } as const;

/** Keeps the existing setup owner's exact mount during the ordinary review. */
export function RetainedSettingsPreparation({
  content,
  suspended,
}: {
  readonly content?: ReactNode;
  readonly suspended: boolean;
}) {
  if (!content) return null;
  return (
    <View
      pointerEvents={suspended ? 'none' : 'auto'}
      accessibilityElementsHidden={suspended}
      importantForAccessibility={suspended ? 'no-hide-descendants' : 'auto'}
      style={suspended ? hidden : undefined}
    >
      {content}
    </View>
  );
}
