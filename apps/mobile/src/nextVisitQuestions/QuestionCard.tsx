import { t } from '../i18n';
import { OverviewQuestionBullet } from './OverviewQuestionBullet';
import { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { QuestionCardEditDetails } from './QuestionCardEditDetails';
import { QuestionProblemLines } from './QuestionProblemLines';
import { SavedQuestionMark } from './SavedQuestionMark';
import { QuestionPriorityControl } from './QuestionPriorityControl';
import { nextVisitQuestionsCopy as copy } from './copy';
import type {
  NextVisitEvidenceReference,
  NextVisitQuestion,
  NextVisitQuestionsTheme,
} from './types';
import { AutoGrowingQuestionInput } from './AutoGrowingQuestionInput';
import { createQuestionCardStyles } from './questionCardStyles';
import { QuestionCardSourcePills } from './CitationSourceButton';
type QuestionEdit<T extends NextVisitEvidenceReference> = Partial<
  Pick<NextVisitQuestion<T>, 'questionText' | 'rationale' | 'priority'>
>;
interface QuestionCardProps<TReference extends NextVisitEvidenceReference> {
  readonly question: NextVisitQuestion<TReference>;
  /** What the person has to know or change about this question. */
  readonly problems?: readonly string[];
  readonly selectionControl?: ReactNode;
  readonly priorityInDetails?: boolean;
  readonly compact?: boolean;
  readonly presentation?: 'overview-widget' | 'visit-day';
  readonly readOnlyArchive?: boolean;
  /** Marks a question of a read-only card that is stored in Records. */
  readonly saved?: boolean;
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
  problems = [],
  selectionControl,
  priorityInDetails = false,
  compact = false,
  presentation,
  readOnlyArchive = false,
  saved = false,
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
    <>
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
              pillTone={overviewWidget ? 'surface' : 'background'}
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
        {archived && saved ? (
          <SavedQuestionMark index={index} theme={theme} />
        ) : null}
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
          <QuestionCardEditDetails
            question={question}
            index={index}
            count={count}
            disabled={disabled}
            theme={theme}
            priorityInDetails={priorityInDetails}
            rationalePillTone={overviewWidget ? 'surface' : 'background'}
            onUpdate={onUpdate}
            onMove={onMove}
            onRemove={onRemove}
          />
        ) : null}
        <QuestionProblemLines lines={problems} index={index} theme={theme} />
        {!archived &&
        (!priorityInDetails || detailsOpen) &&
        (question.kind === 'clarification' || question.legacySource) ? (
          <Text style={styles.openSource}>
            {question.kind === 'clarification'
              ? t('visitCard.clarification')
              : t('visitCard.legacy')}
          </Text>
        ) : null}
      </View>
      {!archived ? (
        <QuestionCardSourcePills
          citations={question.citations}
          generated={question.generatedArtifactContext ?? []}
          disabled={disabled}
          index={index}
          onOpenSource={onOpenSource}
        />
      ) : null}
    </>
  );
}
