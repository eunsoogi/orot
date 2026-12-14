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
 * the page badge. Rounded minimum contrast is 7.47:1 over white photo pixels,
 * and 18.61:1 with Reduce Transparency's opaque fill.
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

const styles = StyleSheet.create({
  capsule: {
    // eslint-disable-next-line orot-design/no-raw-color-literals -- Fixed scrim over photo pixels.
    backgroundColor: 'rgba(16,19,24,0.72)',
    borderRadius: appRadii.full,
    paddingHorizontal: appSpacing.sm,
    paddingVertical: appSpacing.micro,
    position: 'absolute',
  },
  // eslint-disable-next-line orot-design/no-raw-color-literals -- Opaque equivalent for Reduce Transparency.
  opaque: { backgroundColor: '#101318' },
  text: {
    // eslint-disable-next-line orot-design/no-raw-color-literals -- Fixed white over the dark scrim.
    color: '#ffffff',
    fontSize: appFontSizes.footnote,
    fontVariant: ['tabular-nums'],
  },
});
