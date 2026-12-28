import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import type { NextVisitQuestionsTheme } from './types';

/** Says that a question is stored, on a card that can still save questions and
 * on one that can only be read. */
export function SavedQuestionMark({
  index,
  theme: { colors, tokens },
}: {
  readonly index: number;
  readonly theme: NextVisitQuestionsTheme;
}) {
  const fontSize = tokens.typography.sizes.caption;
  return (
    <View
      style={[styles.mark, { gap: tokens.spacing.xs }]}
      testID={`inline-visit-saved-mark-${index}`}
    >
      <AppSymbol
        name="checkmark.circle.fill"
        size={14}
        color={colors.textMuted}
      />
      <AppText
        style={[
          styles.text,
          { color: colors.textMuted, fontSize, lineHeight: fontSize * 1.5 },
        ]}
      >
        {t('visitQuestions.inline.question.origin.saved')}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  mark: { flexDirection: 'row', alignItems: 'center' },
  text: { flexShrink: 1 },
});
