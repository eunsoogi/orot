import { Pressable } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import {
  citationAccessibilityLabel,
  citationButtonLabel,
} from './documentCitation';
import type { createQuestionCardStyles } from './questionCardStyles';
import type {
  NextVisitEvidenceReference,
  NextVisitQuestionsTheme,
} from './types';

/** One cited source on a question card. The label wraps instead of
 * truncating; a document citation is named for VoiceOver explicitly. */
export function CitationSourceButton<
  TReference extends NextVisitEvidenceReference,
>({
  citations,
  citationIndex,
  disabled,
  onOpenSource,
  styles,
  testID,
  theme,
}: {
  readonly citations: readonly TReference[];
  readonly citationIndex: number;
  readonly disabled: boolean;
  readonly onOpenSource: (reference: TReference) => void;
  readonly styles: ReturnType<typeof createQuestionCardStyles>;
  readonly testID: string;
  readonly theme: NextVisitQuestionsTheme;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={citationAccessibilityLabel(citations, citationIndex)}
      disabled={disabled}
      onPress={() => onOpenSource(citations[citationIndex]!)}
      style={[styles.sourceButton, disabled && styles.disabled]}
      testID={testID}
    >
      <AppSymbol name="doc.text" color={theme.colors.textMuted} />
      <Text style={styles.openSource}>
        {citationButtonLabel(citations, citationIndex)}
      </Text>
      <AppSymbol
        name="chevron.right"
        size={14}
        color={theme.colors.textMuted}
      />
    </Pressable>
  );
}
