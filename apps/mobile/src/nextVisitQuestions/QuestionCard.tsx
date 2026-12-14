import { t } from '../i18n';
import { OverviewQuestionBullet } from './OverviewQuestionBullet';
import { ActionButton } from './QuestionCardActionButton';
import { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { QuestionPriorityControl } from './QuestionPriorityControl';
import { nextVisitQuestionsCopy as copy } from './copy';
import type {
  NextVisitEvidenceReference,
  NextVisitQuestion,
  NextVisitQuestionsTheme,
} from './types';
import { AutoGrowingQuestionInput } from './AutoGrowingQuestionInput';
import { createQuestionCardStyles } from './questionCardStyles';
import { citationKey } from './documentCitation';
import { CitationSourceButton } from './CitationSourceButton';
type QuestionEdit<T extends NextVisitEvidenceReference> = Partial<
  Pick<NextVisitQuestion<T>, 'questionText' | 'rationale' | 'priority'>
>;
interface QuestionCardProps<TReference extends NextVisitEvidenceReference> {
  readonly question: NextVisitQuestion<TReference>;
  readonly selectionControl?: ReactNode;
  readonly priorityInDetails?: boolean;
  readonly compact?: boolean;
  readonly presentation?: 'overview-widget' | 'visit-day';
  readonly readOnlyArchive?: boolean;
  readonly savedQuestionTestID?: string;
  readonly index: number;
  readonly count: number;
  readonly editable: boolean;
  readonly disabled: boolean;
  readonly theme: NextVisitQuestionsTheme;
  readonly onUpdate: (update: QuestionEdit<TReference>) => void;
  readonly onMove: (offset: -1 | 1) => void;
  readonly onRemove: () => void;
  readonly onOpenSource: (reference: TReference) => void;
}
/** Keeps evidence read-only while the person edits the question and its wording. */
export function QuestionCard<TReference extends NextVisitEvidenceReference>({
  question,
  selectionControl,
  priorityInDetails = false,
  compact = false,
  presentation,
  readOnlyArchive = false,
  savedQuestionTestID,
  index,
  count,
  editable,
  disabled,
  theme,
  onUpdate,
  onMove,
  onRemove,
  onOpenSource,
}: QuestionCardProps<TReference>) {
  const overviewWidget = presentation === 'overview-widget';
  const styles = createQuestionCardStyles(theme, compact, overviewWidget);
  const number = index + 1;
  const archived = !editable && readOnlyArchive;
  const [detailsOpen, setDetailsOpen] = useState(false);
  const editControl = editable ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('visitCard.editDetails', { number })}
      accessibilityState={{ expanded: detailsOpen, disabled }}
      disabled={disabled}
      onPress={() => setDetailsOpen(open => !open)}
      style={styles.detailToggle}
      testID={`next-visit-question-details-${index}`}
    >
      <AppSymbol name="pencil" size={18} color={theme.colors.textMuted} />
    </Pressable>
  ) : null;
  return (
    <View style={styles.card} testID={`next-visit-question-${index}`}>
      <View
        style={styles.headingRow}
        testID={`visit-question-heading-${index}`}
      >
        {compact && editable ? selectionControl : null}
        {!overviewWidget ? (
          <View
            style={styles.numberBadge}
            accessibilityElementsHidden={presentation === 'visit-day'}
          >
            <Text style={styles.heading} testID={`question-number-${index}`}>
              {number}
            </Text>
          </View>
        ) : (
          <OverviewQuestionBullet
            style={editable ? styles.editableBullet : styles.bullet}
          />
        )}
        {editable ? (
          <AutoGrowingQuestionInput
            // UIKit can retain attributed text colors across appearance changes; draft state stays in the controller.
            key={`question-${theme.colors.text}`}
            accessibilityLabel={copy.review.questionLabel(number)}
            editable={!disabled}
            onChangeText={questionText => onUpdate({ questionText })}
            style={styles.questionInput}
            testID={`next-visit-question-text-${index}`}
            value={question.questionText}
          />
        ) : (
          <Text
            style={styles.questionText}
            testID={
              savedQuestionTestID ?? `next-visit-saved-question-text-${index}`
            }
          >
            {question.questionText}
          </Text>
        )}
        {editControl}
        {editable && !priorityInDetails ? (
          <QuestionPriorityControl
            question={question}
            index={index}
            disabled={disabled}
            theme={theme}
            onUpdate={onUpdate}
          />
        ) : null}
      </View>
      {question.rationale && (archived || (compact && !detailsOpen)) ? (
        <Text
          style={[
            styles.rationale,
            overviewWidget && editable && styles.editableRationale,
          ]}
          testID={`visit-rationale-preview-${index}`}
        >
          {question.rationale}
        </Text>
      ) : null}
      {editable && detailsOpen ? (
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
      ) : null}
      {editable && detailsOpen ? (
        <View style={styles.inputGroup}>
          <Text style={styles.inputLabel}>
            {copy.review.rationaleLabel(number)}
          </Text>
          <AutoGrowingQuestionInput
            key={`rationale-${theme.colors.text}`}
            accessibilityLabel={copy.review.rationaleLabel(number)}
            editable={!disabled}
            onChangeText={rationale => onUpdate({ rationale })}
            style={styles.rationaleInput}
            testID={`next-visit-question-rationale-${index}`}
            value={question.rationale}
          />
        </View>
      ) : null}
      {/* Inline review leads with wording; provenance remains available in details. */}
      {!archived && (!priorityInDetails || detailsOpen) ? (
        <>
          <Text style={styles.openSource}>
            {question.kind === 'clarification'
              ? t('visitCard.clarification')
              : question.legacySource
                ? t('visitCard.legacy')
                : t('visitCard.grounded')}
          </Text>
          {question.citations.map((reference, citationIndex) => (
            <CitationSourceButton
              key={citationKey(reference, citationIndex)}
              citations={question.citations}
              citationIndex={citationIndex}
              disabled={disabled}
              onOpenSource={onOpenSource}
              styles={styles}
              testID={`next-visit-source-${index}-${citationIndex}`}
              theme={theme}
            />
          ))}
          {(question.generatedArtifactContext ?? [])
            .filter(
              reference =>
                !question.citations.some(
                  citation =>
                    citation.sourceKind === reference.sourceKind &&
                    citation.sourceId === reference.sourceId,
                ),
            )
            .map((reference, sourceIndex) => (
              <Pressable
                accessibilityRole="button"
                disabled={disabled}
                key={`generated:${reference.sourceId}`}
                onPress={() => onOpenSource(reference)}
                style={[styles.sourceButton, disabled && styles.disabled]}
                testID={`next-visit-generated-source-${index}-${sourceIndex}`}
              >
                <AppSymbol name="doc.text" color={theme.colors.textMuted} />
                <Text style={styles.openSource}>
                  {t('visitCard.generatedSource')}
                </Text>
                <AppSymbol
                  name="chevron.right"
                  size={14}
                  color={theme.colors.textMuted}
                />
              </Pressable>
            ))}
        </>
      ) : null}
    </View>
  );
}
