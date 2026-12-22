import { AppText } from '../layout/AppText';
import { t } from '../i18n';

/** This state contains no summary text, citations or inferred clinical explanation.
 * Health Record Summary was removed, so it offers no action that makes a new one. */
export function SavedSummaryUnavailable() {
  return (
    <AppText accessibilityRole="alert" testID="summary-period-unavailable">
      {t('summaryHistory.periodUnavailable')}
    </AppText>
  );
}
