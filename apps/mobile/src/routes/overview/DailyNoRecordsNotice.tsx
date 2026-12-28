import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { overviewArtifactStyles } from './overviewArtifactStyles';

/** The retained refusal is readable without announcing again on remount. */
export function DailyNoRecordsNotice({
  refused,
}: {
  readonly refused: number;
}) {
  const text = t('dailyReport.empty');
  return refused ? (
    <AppText
      style={overviewArtifactStyles.caption}
      testID="overview-daily-report-no-records"
    >
      {text}
    </AppText>
  ) : null;
}
