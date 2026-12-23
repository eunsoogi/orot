import { t } from '../i18n';
import {
  useAiFeatureScreenNavigationState,
  type AiFeatureNavigationStateChange,
} from '../aiFeatures/integration/useAiFeatureNavigationState';
import { useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import { StyleSheet, View } from 'react-native';
import { AdaptiveColumns } from '../layout/AdaptiveColumns';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { MeasuredRouteScrollView } from '../navigation/MeasuredRouteScrollView';
import { SavedSummaryHistory } from './SavedSummaryHistory';
import { DiseaseHypothesesScreenOutput } from './DiseaseHypothesesScreenOutput';
import type { SymptomSummaryHistory } from './savedSummaries';
import type { DiseaseHypothesisAnalysis } from './types';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';

/** Legacy summaries have no verified session mapping: show the original artifact, never invented turns.
 * Health Record Summary was removed, so this reader offers no regenerate action. */
export function ConversationSummaryHistory({
  history,
  onOpenSource,
  navigationRouteKey,
  onNavigationStateChange,
}: {
  readonly navigationRouteKey?: string;
  readonly onNavigationStateChange?: AiFeatureNavigationStateChange;
  readonly history?: SymptomSummaryHistory;
  readonly onOpenSource: (reference: EvidenceReference) => void;
}) {
  useAiFeatureScreenNavigationState(
    navigationRouteKey,
    {
      hasUnsavedChanges: false,
      isRecording: false,
      hasOngoingOperation: false,
    },
    0,
    onNavigationStateChange,
  );
  const [selected, setSelected] = useState<DiseaseHypothesisAnalysis>();
  return (
    <AdaptiveColumns
      testID="summary-history-columns"
      primary={
        <MeasuredRouteScrollView
          testID="summary-history-screen"
          contentStyle={styles.content}
          trailingGutter={historyGutter}
          heading={
            <AppText accessibilityRole="header" style={styles.heading}>
              {t('summaryHistory.conversationTitle')}
            </AppText>
          }
        >
          <AppText accessibilityRole="header">
            {t('summaryHistory.savedPossibilities')}
          </AppText>
          <AppText>{t('summaryHistory.legacyDescription')}</AppText>
          {history ? (
            <SavedSummaryHistory
              history={history}
              current={selected?.savedSummary}
              expanded
              disabled={false}
              onRestore={setSelected}
            />
          ) : (
            <AppText accessibilityRole="alert">
              {t('summaryHistory.unavailable')}
            </AppText>
          )}
          {selected && history ? (
            <View
              testID="conversation-saved-summary-detail"
              style={styles.detail}
            >
              <AppText accessibilityRole="header">
                {t('summaryHistory.selected')}
              </AppText>
              <DiseaseHypothesesScreenOutput
                state={{ status: 'result', value: selected }}
                preview=""
                lastOperation="summary"
                hasSharedCancel
                onCancel={() => {}}
                onOpenSource={onOpenSource}
              />
            </View>
          ) : null}
        </MeasuredRouteScrollView>
      }
    />
  );
}

const historyGutter = 24;

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    padding: historyGutter,
    gap: appSpacing.lg,
    backgroundColor: appColors.background,
  },
  heading: { fontSize: appFontSizes.pageTitle, fontWeight: '700' },
  detail: { gap: appSpacing.lg },
});
