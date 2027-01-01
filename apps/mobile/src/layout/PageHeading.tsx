import {
  Platform,
  StyleSheet,
  type TextStyle,
  useWindowDimensions,
} from 'react-native';
import { PageTitleText } from './PageTitleText';
import { pageHeadingStyles } from './pageHeadingPresentation';
import { appLineHeights } from './appTypography';

type Props = {
  readonly children: string;
  readonly testID?: string;
  readonly style?: TextStyle;
  readonly restTop?: number;
  /** Moves VoiceOver to the title whenever this changes to a value, such as the id of
   * the record a screen has just shown, so focus lands on what opened. */
  readonly accessibilityFocusKey?: string | null;
  readonly onAccessibilityFocus?: () => void;
  /** Spoken instead of the visible title when the title alone cannot tell records apart. */
  readonly accessibilityLabel?: string;
};

/** Use a common iOS line box only at default size; explicit leading disturbed
 * some wrapped Korean headings at accessibility sizes. Keep native wrapping. */
export function PageHeading({ style, ...props }: Props) {
  const { fontScale } = useWindowDimensions();
  const title =
    Platform.OS === 'ios' && fontScale === 1
      ? styles.defaultTitle
      : pageHeadingStyles.title;
  return <PageTitleText {...props} style={style ? [title, style] : title} />;
}

const styles = StyleSheet.create({
  defaultTitle: {
    ...pageHeadingStyles.title,
    lineHeight: appLineHeights.pageTitle,
  },
});
