import { Text, View } from 'react-native';
import { nextVisitQuestionsCopy as copy } from './copy';
import { EvidenceCaveats } from './EvidenceCaveats';
import { QuestionCard } from './QuestionCard';
import { SaveHint } from './SaveHint';
import { createNextVisitStyles } from './styles';
import type { NextVisitQuestionsController } from './controllerTypes';
import type {
  NextVisitEvidenceReference,
  NextVisitQuestionsTheme,
} from './types';

interface QuestionReviewSectionProps<
  TReference extends NextVisitEvidenceReference,
> {
  readonly controller: NextVisitQuestionsController<TReference>;
  readonly isSaving: boolean;
  readonly theme: NextVisitQuestionsTheme;
  readonly onOpenSource: (reference: TReference) => void;
}

/** Keeps caveats next to the editable list so review does not hide evidence limits. */
export function QuestionReviewSection<
  TReference extends NextVisitEvidenceReference,
>({
  controller,
  isSaving,
  theme,
  onOpenSource,
}: QuestionReviewSectionProps<TReference>) {
  const {
    draftQuestions: questions,
    questionProblems: problems,
    caveats,
    localNotices,
    fixBeforeSave,
    saveMessage,
    moveQuestion,
    removeQuestion,
    updateQuestion,
  } = controller;
  const styles = createNextVisitStyles(theme);
  return (
    <View style={styles.section} testID="next-visit-review-list">
      {questions.length === 0 ? (
        <Text style={styles.warning}>{copy.review.empty}</Text>
      ) : (
        questions.map((question, index) => (
          <QuestionCard
            count={questions.length}
            editable
            index={index}
            key={question.identity?.id ?? `draft-${index}`}
            onMove={offset => moveQuestion(index, offset)}
            onOpenSource={onOpenSource}
            onRemove={() => removeQuestion(index)}
            onUpdate={update => updateQuestion(index, update)}
            question={question}
            problems={problems[index]}
            theme={theme}
            disabled={isSaving}
          />
        ))
      )}
      <EvidenceCaveats
        caveats={caveats}
        notices={localNotices}
        questions={questions}
        theme={theme}
      />
      <Text style={styles.muted}>{copy.review.saveHint}</Text>
      <Text style={styles.muted}>{copy.clinicalNotice}</Text>
      <SaveHint shown={fixBeforeSave} theme={theme} />
      {saveMessage ? (
        <Text accessibilityRole="alert" style={styles.error}>
          {saveMessage}
        </Text>
      ) : null}
    </View>
  );
}
