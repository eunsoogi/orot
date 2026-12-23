import { Fragment, type ComponentProps } from 'react';
import { useColorScheme, View } from 'react-native';
import { createNextVisitQuestionsTheme } from '../aiFeatures/integration/nextVisitQuestionsRoutePresentation';
import { QuestionCard } from '../nextVisitQuestions/QuestionCard';
import { QuestionCardSourcePills } from '../nextVisitQuestions/CitationSourceButton';
import { savedSpanReference } from '../agent/visitQuestions/savedSpanReference';
import type { GeneratedVisitQuestion, SavedVisitSourceTarget } from './types';

const noAction = () => {};

/** Reuse the Conversation question card without importing its editable review session. */
export function GeneratedVisitQuestions({
  questions,
  savedQuestionTestIDPrefix,
  presentation,
  disabled = false,
  onOpenSource,
}: {
  readonly questions: readonly GeneratedVisitQuestion[];
  readonly savedQuestionTestIDPrefix?: string;
  readonly presentation?: ComponentProps<typeof QuestionCard>['presentation'];
  readonly disabled?: boolean;
  readonly onOpenSource?: (target: SavedVisitSourceTarget) => void;
}) {
  const theme = createNextVisitQuestionsTheme(useColorScheme() === 'dark');
  return (
    <View style={{ gap: theme.tokens.spacing.sm }}>
      {questions.map(
        ({ id, questionText, rationale, priority, sourceLinks }, index) => (
          <Fragment key={id}>
            <QuestionCard
              question={{ questionText, rationale, priority, citations: [] }}
              index={index}
              count={questions.length}
              editable={false}
              disabled
              readOnlyArchive
              presentation={presentation}
              savedQuestionTestID={
                savedQuestionTestIDPrefix &&
                `${savedQuestionTestIDPrefix}-${id}`
              }
              theme={theme}
              onUpdate={noAction}
              onMove={noAction}
              onRemove={noAction}
              onOpenSource={noAction}
            />
            {onOpenSource && sourceLinks?.length ? (
              <QuestionCardSourcePills
                citations={sourceLinks.map(target => ({
                  ...savedSpanReference(
                    'spanId' in target.visitQuestion
                      ? target.visitQuestion.spanId
                      : 'savedPeriod' in target.visitQuestion
                        ? target.visitQuestion.savedPeriod.id
                        : target.visitQuestion.savedConversation.id,
                  ),
                  content: '',
                  target,
                }))}
                generated={[]}
                disabled={disabled}
                index={index}
                onOpenSource={({ target }) => onOpenSource(target)}
              />
            ) : null}
          </Fragment>
        ),
      )}
    </View>
  );
}
