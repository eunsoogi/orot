import { useMemo, type ReactNode } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { materialLibraryStyles } from '../layout/MaterialLibraryRows';
import { recordingLibraryStyles as styles } from './RecordingLibraryPanel.styles';

/** A saved row becomes the original rounded card as it moves. The same offset
 * keeps the paint, separator, and action-lane reveal continuous through rebound. */
export function RecordingLibraryRowFace({
  children,
  divider,
  offset,
  testID,
}: {
  readonly children: ReactNode;
  readonly divider: boolean;
  readonly offset?: Animated.Value;
  readonly testID: string;
}) {
  const contour = useMemo(() => {
    if (!offset) return null;
    // Complete the shape change within the first point. An exact zero is the only
    // grouped state, including after a short drag rebounds or gets cancelled.
    const range = { inputRange: [-1, 0], extrapolate: 'clamp' as const };
    return {
      borderRadius: offset.interpolate({ ...range, outputRange: [20, 0] }),
      borderBottomWidth: divider
        ? offset.interpolate({
            ...range,
            outputRange: [0, StyleSheet.hairlineWidth],
          })
        : undefined,
      // A painted separator must not change row height as it peels off the list.
      paddingBottom: divider
        ? offset.interpolate({
            ...range,
            outputRange: [
              materialLibraryStyles.row.paddingVertical +
                StyleSheet.hairlineWidth,
              materialLibraryStyles.row.paddingVertical,
            ],
          })
        : undefined,
    };
  }, [divider, offset]);
  return contour ? (
    <Animated.View
      style={[
        styles.materialItem,
        styles.summaryActionRow,
        materialLibraryStyles.row,
        divider && materialLibraryStyles.divider,
        contour,
      ]}
      testID={testID}
    >
      {children}
    </Animated.View>
  ) : (
    <View style={[styles.item, styles.summaryActionRow]} testID={testID}>
      {children}
    </View>
  );
}
