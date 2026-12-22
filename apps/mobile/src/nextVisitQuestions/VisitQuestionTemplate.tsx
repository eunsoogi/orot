import type { ReactNode } from 'react';
import { View } from 'react-native';
import type { NextVisitQuestionsTheme } from './types';

/** Live edit controls and verified archived question rows share one inline template. */
export function VisitQuestionTemplate({
  theme,
  children,
}: {
  readonly theme: NextVisitQuestionsTheme;
  readonly children: ReactNode;
}) {
  return (
    <View testID="inline-visit-review" style={{ gap: theme.tokens.spacing.sm }}>
      {children}
    </View>
  );
}
