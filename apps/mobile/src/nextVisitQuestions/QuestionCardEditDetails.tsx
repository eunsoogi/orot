import { View } from 'react-native';
import { t } from '../i18n';
import { AppText } from '../layout/AppText';
import { AutoGrowingQuestionInput } from './AutoGrowingQuestionInput';
import { nextVisitQuestionsCopy as copy } from './copy';
import { ActionButton } from './QuestionCardActionButton';
import { createQuestionCardStyles } from './questionCardStyles';
import { QuestionPriorityControl } from './QuestionPriorityControl';
import type {
  NextVisitEvidenceReference,
  NextVisitQuestion,
  NextVisitQuestionUpdate,
  NextVisitQuestionsTheme,
} from './types';

/** Shared expanded editor for priority, ordering, removal, and rationale copy. */
export function QuestionCardEditDetails<
  TReference extends NextVisitEvidenceReference,
>({
  question,
  index,
  count,
  disabled,
  theme,
  priorityInDetails,
  rationalePillTone = 'background',
  onUpdate,
  onMove,
  onRemove,
}: {
  readonly question: NextVisitQuestion<TReference>;
  readonly index: number;
  readonly count: number;
  readonly disabled: boolean;
  readonly theme: NextVisitQuestionsTheme;
  readonly priorityInDetails: boolean;
  readonly rationalePillTone?: 'background' | 'surface';
  readonly onUpdate: (update: NextVisitQuestionUpdate<TReference>) => void;
  readonly onMove: (offset: -1 | 1) => void;
  readonly onRemove: () => void;
}) {
  const styles = createQuestionCardStyles(theme);
  const number = index + 1;
  return (
    <>
      <View style={styles.actions}>
        {priorityInDetails ? (
          <QuestionPriorityControl
            question={question}
            index={index}
            disabled={disabled}
            theme={theme}
            onUpdate={onUpdate}
            compact
          />
        ) : null}
        <ActionButton
          accessibilityLabel={copy.review.moveUp(number)}
          disabled={disabled || index === 0}
          onPress={() => onMove(-1)}
          theme={theme}
          testID={`next-visit-question-up-${index}`}
          title={t('visitCard.up')}
        />
        <ActionButton
          accessibilityLabel={copy.review.moveDown(number)}
          disabled={disabled || index === count - 1}
          onPress={() => onMove(1)}
          theme={theme}
          testID={`next-visit-question-down-${index}`}
          title={t('visitCard.down')}
        />
        <ActionButton
          accessibilityLabel={copy.review.remove(number)}
          disabled={disabled}
          onPress={onRemove}
          theme={theme}
          testID={`next-visit-question-remove-${index}`}
          title={t('visitCard.remove')}
        />
      </View>
      <View style={styles.inputGroup}>
        <AppText style={styles.inputLabel}>
          {copy.review.rationaleLabel(number)}
        </AppText>
        <AutoGrowingQuestionInput
          key={`rationale-${theme.colors.text}`}
          accessibilityLabel={copy.review.rationaleLabel(number)}
          editable={!disabled}
          onChangeText={rationale => onUpdate({ rationale })}
          pillTone={rationalePillTone}
          style={styles.rationaleInput}
          testID={`next-visit-question-rationale-${index}`}
          value={question.rationale}
        />
      </View>
    </>
  );
}
