import type { ComponentRef } from 'react';
import {
  Platform,
  StyleSheet,
  type Text,
  type TextStyle,
  useWindowDimensions,
} from 'react-native';
import {
  useFloatingSettingsInset,
  useReportFloatingSettingsTitle,
} from './floatingSettingsInset';
import { AppText } from './AppText';
import { useAccessibilityFocus } from './useAccessibilityFocus';
import { pageHeadingStyles } from './pageHeadingPresentation';
import { appLineHeights } from './appTypography';

type Props = {
  readonly children: string;
  readonly testID?: string;
  readonly style?: TextStyle;
  /** Adjacent header actions already share the same floating exclusion. */
  readonly handlesFloatingSettings?: boolean;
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
  handlesFloatingSettings = false,
}: Props) {
  const trailing = useFloatingSettingsInset();
  const { fontScale } = useWindowDimensions();
  const ref = useAccessibilityFocus<ComponentRef<typeof Text>>(
    accessibilityFocusKey,
  );
  const reportTitle = useReportFloatingSettingsTitle(ref);
  const title =
    Platform.OS === 'ios' && fontScale === 1
      ? styles.defaultTitle
      : pageHeadingStyles.title;
  return (
    <AppText
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="header"
      ref={ref}
      onLayout={reportTitle}
      style={
        trailing && !handlesFloatingSettings
          ? [title, style, { paddingEnd: trailing }]
          : style
            ? [title, style]
            : title
      }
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
