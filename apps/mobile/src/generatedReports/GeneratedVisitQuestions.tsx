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
  sourceDisabled = false,
  openSource,
}: {
  readonly questions: readonly GeneratedVisitQuestion[];
  readonly savedQuestionTestIDPrefix?: string;
  readonly sourceDisabled?: boolean;
  readonly openSource?: (target: SavedVisitSourceTarget) => void;
  readonly presentation?: ComponentProps<typeof QuestionCard>['presentation'];
}) {
  const theme = createNextVisitQuestionsTheme(useColorScheme() === 'dark');
  return (
    <View style={{ gap: theme.tokens.spacing.sm }}>
      {questions.map(
        ({ id, questionText, rationale, priority, sourceLinks }, index) => {
          const links = sourceLinks?.map(target => ({
            ...savedSpanReference(
              'spanId' in target.visitQuestion
                ? target.visitQuestion.spanId
                : 'savedConversation' in target.visitQuestion
                  ? target.visitQuestion.savedConversation.id
                  : target.visitQuestion.savedPeriod.id,
            ),
            content: '',
            target,
          }));
          return (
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
              {openSource && links?.length ? (
                <QuestionCardSourcePills
                  citations={links}
                  generated={[]}
                  disabled={sourceDisabled}
                  index={index}
                  onOpenSource={({ target }) => openSource(target)}
                />
              ) : null}
            </Fragment>
          );
        },
      )}
    </View>
  );
}
