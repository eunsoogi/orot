import { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** Follows the system Reduce Transparency setting. */
export function useReduceTransparency(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let current = true;
    let notified = false;
    const subscription = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      value => {
        notified = true;
        setEnabled(value);
      },
    );
    AccessibilityInfo.isReduceTransparencyEnabled()
      .then(value => {
        if (current && !notified) setEnabled(value);
      })
      .catch(() => undefined);
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return enabled;
}

/**
 * White text in a dark capsule over a photo (DESIGN_SPEC area 3): the time overlay and
 * the page badge. With Reduce Transparency the capsule is opaque `#101318`.
 */
export function MealPhotoCapsule({
  text,
  style,
  testID,
}: {
  readonly text: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}) {
  const opaque = useReduceTransparency();
  return (
    <View
      style={[styles.capsule, opaque && styles.opaque, style]}
      testID={testID}
    >
      <Text style={styles.text}>{text}</Text>
    </View>
  );
}

/* eslint-disable orot-design/no-raw-color-literals -- The capsule always sits on a photo, not on an app surface, so its fixed dark fill and white text (DESIGN_SPEC area 3, 9.5:1 or more) do not follow the appearance. */
const styles = StyleSheet.create({
  capsule: {
    backgroundColor: 'rgba(16,19,24,0.72)',
    borderRadius: appRadii.full,
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.micro,
    position: 'absolute',
  },
  opaque: { backgroundColor: '#101318' },
  text: {
    color: '#ffffff',
    fontSize: appFontSizes.footnote,
    fontVariant: ['tabular-nums'],
  },
});
/* eslint-enable orot-design/no-raw-color-literals */
