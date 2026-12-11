import { useContext, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { AppProgress } from '../../layout/AppProgress';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { appLineHeights, appTypography } from '../../layout/appTypography';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { useOverviewLoadingDisplay } from './useOverviewLoadingDisplay';

export type OverviewWidgetStatusShown =
  'reserved' | 'loading' | 'error' | 'settled';

/** The one status line every At a Glance widget shows below its title: a
 * reserved blank line, then a spinner with its loading text after the shared
 * delay, a failed read (also after the shared time-out), or the owner's
 * settled text. Only a failure is announced; spinner and symbol are hidden. */
export function OverviewWidgetStatusLine({
  loading,
  failed = false,
  attempt = 0,
  settledText,
  loadingText,
  errorText,
  hideSpinner = false,
  emphasizeSettled = false,
  testID,
  reservedTestID = `${testID}-reserved`,
  accessibilityLabel,
  announceError = true,
  renderAfter,
  inlineAfter = false,
}: {
  readonly loading: boolean;
  readonly failed?: boolean;
  /** Restart the shared timing when the owner reads again. */
  readonly attempt?: number;
  /** Nothing is drawn for a settled widget without text. */
  readonly settledText?: string;
  readonly loadingText: string;
  readonly errorText: string;
  /** The card's own generation button already spins (one spinner a card). */
  readonly hideSpinner?: boolean;
  readonly emphasizeSettled?: boolean;
  readonly testID: string;
  readonly reservedTestID?: string;
  readonly accessibilityLabel?: string;
  /** Leave the failure unannounced when a section already announces it. */
  readonly announceError?: boolean;
  readonly inlineAfter?: boolean;
  readonly renderAfter?: (shown: OverviewWidgetStatusShown) => ReactNode;
}) {
  const reduceMotion = useContext(NavigationMotionContext);
  const display = useOverviewLoadingDisplay(loading, attempt);
  const shown: OverviewWidgetStatusShown =
    display === 'timed-out' || (display === 'settled' && failed)
      ? 'error'
      : display === 'settled'
        ? 'settled'
        : display;
  const text =
    shown === 'error'
      ? errorText
      : shown === 'loading'
        ? loadingText
        : settledText;
  const line =
    shown === 'reserved' ? (
      // Keep the line's height so the content below does not move.
      <AppText
        style={styles.text}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        testID={reservedTestID}
      >
        {' '}
      </AppText>
    ) : text === undefined ? null : (
      <View
        style={[
          styles.row,
          inlineAfter && shown === 'error' && styles.inlineText,
        ]}
      >
        {shown === 'loading' && !hideSpinner ? (
          <View
            style={styles.slot}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            testID={`${testID}-progress`}
          >
            {reduceMotion ? (
              <AppSymbol name="clock" size={18} color={appColors.secondary} />
            ) : (
              <AppProgress size="small" color={appColors.secondary} />
            )}
          </View>
        ) : null}
        <AppText
          accessibilityRole={
            shown === 'error' && announceError ? 'alert' : undefined
          }
          accessibilityLiveRegion="none"
          accessibilityLabel={
            shown === 'loading' ? accessibilityLabel : undefined
          }
          style={[
            styles.text,
            emphasizeSettled && shown === 'settled' && styles.emphasis,
          ]}
          testID={testID}
        >
          {text}
        </AppText>
      </View>
    );
  const after = renderAfter?.(shown);
  if (inlineAfter && shown === 'error' && after)
    return (
      <View style={styles.inline}>
        {line}
        {after}
      </View>
    );
  return (
    <>
      {line}
      {after}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: appSpacing.sm,
    minWidth: 0,
  },
  // At default sizes the copy and action share the available line. At
  // narrow widths or large text, they wrap rather than trimming either.
  inline: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: appSpacing.sm,
  },
  inlineText: { flexBasis: '55%', flexGrow: 1, flexShrink: 1 },
  slot: {
    width: 20,
    height: appLineHeights.subhead,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { ...appTypography.subhead, color: appColors.secondary, flexShrink: 1 },
  emphasis: { ...appTypography.headline, color: appColors.text },
});
