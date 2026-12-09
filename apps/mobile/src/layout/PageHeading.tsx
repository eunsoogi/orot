import { useEffect, useRef, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  Platform,
  StyleSheet,
  type Text,
  type TextStyle,
  useWindowDimensions,
} from 'react-native';
import { AppText } from './AppText';
import { pageHeadingStyles } from './pageHeadingPresentation';
import { appLineHeights } from './appTypography';

type Props = {
  readonly children: string;
  readonly testID?: string;
  readonly style?: TextStyle;
  /** Moves VoiceOver to the title whenever this changes to a value, such as the id of
   * the record a screen has just shown, so focus lands on what opened. */
  readonly accessibilityFocusKey?: string | null;
  /** Spoken instead of the visible title when the title alone cannot tell records apart. */
  readonly accessibilityLabel?: string;
};

/** Use a common iOS line box only at default size; explicit leading disturbed
 * some wrapped Korean headings at accessibility sizes. Keep native wrapping. */
export function PageHeading({
  children,
  testID,
  style,
  accessibilityFocusKey,
  accessibilityLabel,
}: Props) {
  const { fontScale } = useWindowDimensions();
  const ref = useRef<ComponentRef<typeof Text>>(null);
  useEffect(() => {
    if (!accessibilityFocusKey) return;
    if (ref.current)
      AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus');
  }, [accessibilityFocusKey]);
  const title =
    Platform.OS === 'ios' && fontScale === 1
      ? styles.defaultTitle
      : pageHeadingStyles.title;
  return (
    <AppText
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="header"
      ref={ref}
      style={style ? [title, style] : title}
      testID={testID}
    >
      {children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  defaultTitle: {
    ...pageHeadingStyles.title,
    lineHeight: appLineHeights.pageTitle,
  },
});
