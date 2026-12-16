import { StyleSheet } from 'react-native';
import { AppText } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { appTypography } from '../../layout/appTypography';
import type { OverviewChangeSpan } from './overviewCompactChangeText';

/** Both surfaces show the formatter's exact spans. The detail card owns its
 * entire spoken label, while the dashboard keeps its longer comparison. */
export function OverviewChangeSentence({
  spans,
  accessibilityLabel,
  testID,
}: {
  readonly spans: readonly OverviewChangeSpan[];
  readonly accessibilityLabel?: string;
  readonly testID: string;
}) {
  return (
    <AppText
      accessible={accessibilityLabel !== undefined}
      accessibilityLabel={accessibilityLabel}
      style={styles.sentence}
      testID={testID}
    >
      {spans.map((span, index) =>
        span.kind === 'evidence' ? (
          <AppText
            accessible={false}
            key={index}
            style={styles.evidence}
            testID="overview-recent-change-evidence"
          >
            {span.text}
          </AppText>
        ) : (
          span.text
        ),
      )}
    </AppText>
  );
}

const styles = StyleSheet.create({
  sentence: { flexShrink: 1, ...appTypography.title3, color: appColors.text },
  evidence: { color: appColors.primaryText },
});
