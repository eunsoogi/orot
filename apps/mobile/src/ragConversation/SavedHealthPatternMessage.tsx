import { HealthPatternResultBody } from '../routes/overview/HealthPatternResultBody';
import { presentSavedHealthPattern } from '../routes/overview/healthPatternResultPresentation';
import type { SavedHealthPattern } from '../storage/savedHealthPattern';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';

/** The existing archive row owns visibility and supplies citation actions below the body. */
export function SavedHealthPatternMessage({
  result,
  testID,
}: {
  readonly result: SavedHealthPattern;
  readonly testID?: string;
}) {
  const shown = presentSavedHealthPattern(result);
  return shown ? (
    <HealthPatternResultBody
      result={shown}
      testID={testID ?? 'saved-health-pattern-result'}
    />
  ) : (
    <AppText>{t('healthPatterns.savedUnavailable')}</AppText>
  );
}
