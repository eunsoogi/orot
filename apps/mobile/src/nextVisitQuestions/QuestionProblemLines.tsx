import { View } from 'react-native';
import { AppText } from '../layout/AppText';
import type { NextVisitQuestionsTheme } from './types';

/** What the person has to know or change about one question, under that question. */
export function QuestionProblemLines({
  lines,
  index,
  theme,
}: {
  readonly lines: readonly string[];
  readonly index: number;
  readonly theme: NextVisitQuestionsTheme;
}) {
  if (!lines.length) return null;
  const { spacing, typography } = theme.tokens;
  return (
    <View
      style={{ gap: spacing.xs }}
      testID={`visit-question-problems-${index}`}
    >
      {lines.map(line => (
        <AppText
          key={line}
          style={{
            color: theme.colors.danger,
            fontSize: typography.sizes.caption,
            lineHeight: typography.sizes.caption * 1.5,
          }}
        >
          {line}
        </AppText>
      ))}
    </View>
  );
}
