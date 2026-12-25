import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { AutoGrowingQuestionInput } from './AutoGrowingQuestionInput';
import { QuestionCardSourcePills } from './CitationSourceButton';
import { nextVisitQuestionsCopy as copy } from './copy';
import { QuestionCardEditDetails } from './QuestionCardEditDetails';
import { QuestionProblemLines } from './QuestionProblemLines';
import type {
  NextVisitEvidenceReference,
  NextVisitQuestion,
  NextVisitQuestionUpdate,
  NextVisitQuestionsTheme,
} from './types';
import { createVisitQuestionCandidateCardStyles } from './visitQuestionCandidateCardStyles';

export interface VisitQuestionCandidateCardProps<
  TReference extends NextVisitEvidenceReference,
> {
  readonly question: NextVisitQuestion<TReference>;
  readonly selected: boolean;
  /** The question is stored, also while an edit of it is not saved yet. */
  readonly saved?: boolean;
  /** What the person has to know or change about this question. */
  readonly problems?: readonly string[];
  readonly index: number;
  readonly count: number;
  readonly disabled: boolean;
  readonly theme: NextVisitQuestionsTheme;
  readonly onToggleSelection: () => void;
  readonly onUpdate: (update: NextVisitQuestionUpdate<TReference>) => void;
  readonly onMove: (offset: -1 | 1) => void;
  readonly onRemove: () => void;
  readonly onOpenSource: (reference: TReference) => void;
}

/**
 * Unified full-width selection card for Visit Questions candidates.
 * Tapping the card body or check badge toggles selection, while evidence pills
 * and the edit control live in a sibling footer row so they act independently.
 */
export function VisitQuestionCandidateCard<
  TReference extends NextVisitEvidenceReference,
>({
  question,
  selected,
  saved = false,
  problems = [],
  index,
  count,
  disabled,
  theme,
  onToggleSelection,
  onUpdate,
  onMove,
  onRemove,
  onOpenSource,
}: VisitQuestionCandidateCardProps<TReference>) {
  const styles = createVisitQuestionCandidateCardStyles(theme);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const number = index + 1;
  const savedLabel = t('visitQuestions.inline.question.origin.saved');
  const selectLabel = [
    t('visitQuestions.inline.question.select', { number }),
    ...(saved ? [savedLabel] : []),
  ].join(', ');
  const hasSources =
    question.citations.length > 0 ||
    (question.generatedArtifactContext?.length ?? 0) > 0;
  const savedMark = saved ? (
    <View style={styles.savedMark} testID={`inline-visit-saved-mark-${index}`}>
      <AppSymbol
        name="checkmark.circle.fill"
        size={14}
        color={theme.colors.textMuted}
      />
      <AppText style={styles.savedMarkText}>{savedLabel}</AppText>
    </View>
  ) : null;
  const checkCircle = (
    <View
      style={[styles.checkCircle, selected && styles.checkCircleSelected]}
      testID={`inline-visit-check-circle-${index}`}
    >
      {selected ? (
        <AppSymbol name="checkmark" size={14} color={theme.colors.onAccent} />
      ) : null}
    </View>
  );

  return (
    <View
      style={[
        styles.card,
        selected && styles.cardSelected,
        disabled && styles.cardDisabled,
      ]}
      testID={`next-visit-question-${index}`}
    >
      {detailsOpen ? (
        <View style={styles.editorSection}>
          <AutoGrowingQuestionInput
            // UIKit can retain attributed text colors across appearance changes; draft state stays in the controller.
            key={`question-${theme.colors.text}`}
            accessibilityLabel={copy.review.questionLabel(number)}
            editable={!disabled}
            onChangeText={questionText => onUpdate({ questionText })}
            pillTone="background"
            style={styles.questionInput}
            testID={`next-visit-question-text-${index}`}
            value={question.questionText}
          />
          {savedMark}
          <QuestionCardEditDetails
            question={question}
            index={index}
            count={count}
            disabled={disabled}
            theme={theme}
            priorityInDetails
            rationalePillTone="background"
            onUpdate={onUpdate}
            onMove={onMove}
            onRemove={onRemove}
          />
          {question.kind === 'clarification' || question.legacySource ? (
            <AppText style={styles.kindNotice}>
              {question.kind === 'clarification'
                ? t('visitCard.clarification')
                : t('visitCard.legacy')}
            </AppText>
          ) : null}
        </View>
      ) : (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityLabel={selectLabel}
          accessibilityState={{
            checked: selected,
            selected,
            disabled,
          }}
          disabled={disabled}
          onPress={onToggleSelection}
          style={styles.cardBody}
          testID={`inline-visit-select-${index}`}
        >
          <AppText
            style={styles.questionText}
            testID={`next-visit-question-preview-${index}`}
          >
            {question.questionText}
          </AppText>
          {savedMark}
          {question.rationale ? (
            <AppText
              style={styles.rationale}
              testID={`visit-rationale-preview-${index}`}
            >
              {question.rationale}
            </AppText>
          ) : null}
        </Pressable>
      )}

      <QuestionProblemLines lines={problems} index={index} theme={theme} />

      <View style={styles.footerRow} testID={`visit-question-footer-${index}`}>
        {hasSources ? (
          <View style={styles.footerSources}>
            <QuestionCardSourcePills
              citations={question.citations}
              generated={question.generatedArtifactContext ?? []}
              disabled={disabled}
              index={index}
              onOpenSource={onOpenSource}
            />
          </View>
        ) : null}
        <View style={styles.footerActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('visitCard.editDetails', { number })}
            accessibilityState={{ expanded: detailsOpen, disabled }}
            disabled={disabled}
            onPress={() => setDetailsOpen(open => !open)}
            style={styles.editButton}
            testID={`next-visit-question-details-${index}`}
          >
            <AppText style={styles.editButtonText}>
              {detailsOpen ? t('visitCard.doneEditing') : t('visitCard.edit')}
            </AppText>
          </Pressable>
          {/* Keep exactly one accessible checkbox per card while letting touch users tap the badge in both modes. */}
          {detailsOpen ? (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityLabel={selectLabel}
              accessibilityState={{ checked: selected, selected, disabled }}
              disabled={disabled}
              onPress={onToggleSelection}
              style={styles.checkTarget}
              testID={`inline-visit-select-${index}`}
            >
              {checkCircle}
            </Pressable>
          ) : (
            <Pressable
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              disabled={disabled}
              onPress={onToggleSelection}
              style={styles.checkTarget}
              testID={`inline-visit-check-badge-${index}`}
            >
              {checkCircle}
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}
