import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import type { NextVisitQuestionsTheme } from './types';

/** Beside a save button that is off because a selected question breaks a rule. */
export function SaveHint({
  shown,
  theme,
}: {
  readonly shown: boolean;
  readonly theme: NextVisitQuestionsTheme;
}) {
  if (!shown) return null;
  const { caption } = theme.tokens.typography.sizes;
  return (
    <AppText
      testID="visit-question-save-hint"
      style={{
        color: theme.colors.textMuted,
        fontSize: caption,
        lineHeight: caption * 1.5,
      }}
    >
      {t('visitQuestions.save.fixFirst')}
    </AppText>
  );
}
