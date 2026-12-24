import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';
import { t } from '../../i18n';
import { AppText } from '../../layout/AppText';
import { overviewArtifactStyles } from './overviewArtifactStyles';

/** Why a saved summary was not analyzed again: its day has no record left.
 * `refused` counts the presses, so that VoiceOver answers each of them. */
export function DailyNoRecordsNotice({
  refused,
}: {
  readonly refused: number;
}) {
  const text = t('dailyReport.empty');
  useEffect(() => {
    if (refused) AccessibilityInfo.announceForAccessibility(text);
  }, [refused, text]);
  return refused ? (
    <AppText
      style={overviewArtifactStyles.caption}
      testID="overview-daily-report-no-records"
    >
      {text}
    </AppText>
  ) : null;
}
