import { t } from '../i18n';
import { ScrollView, StyleSheet } from 'react-native';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { useNavigationContentInset } from '../navigation/useNavigationContentInset';
import { SavedSummaryHistory } from './SavedSummaryHistory';
import type { SymptomSummaryHistory } from './savedSummaries';
import type { DiseaseHypothesisAnalysis } from './types';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** A separate stack destination keeps history browsing out of the retained summary form. */
export function SummaryHistoryScreen({
  history,
  onRegenerate,
  onRestore,
}: {
  readonly onRegenerate?: () => void;
  readonly history: SymptomSummaryHistory;
  readonly onRestore: (value: DiseaseHypothesisAnalysis) => void;
}) {
  const inset = useNavigationContentInset();
  // Keep saved summaries in one measured region; selection restores the originating screen,
  // which retains the saved content and provenance.
  return (
    <AdaptiveColumns
      primary={
        <ScrollView
          style={styles.scroll}
          testID="summary-history-screen"
          contentContainerStyle={[styles.content, inset]}
        >
          <AppText accessibilityRole="header" style={styles.heading}>
            {t('summaryHistory.title')}
          </AppText>
          <SavedSummaryHistory
            history={history}
            onRegenerate={onRegenerate}
            expanded
            disabled={false}
            onRestore={onRestore}
          />
        </ScrollView>
      }
      testID="summary-history-columns"
    />
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: {
    flexGrow: 1,
    padding: appSpacing.xxl,
    gap: appSpacing.lg,
    backgroundColor: appColors.background,
  },
  heading: { fontSize: appFontSizes.heading, fontWeight: '700' },
});
