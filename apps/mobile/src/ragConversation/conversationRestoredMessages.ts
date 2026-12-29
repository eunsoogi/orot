import type { RestoredTurn } from './conversationRestoredTurn';
import { dailyReportFields } from './dailyReportSectionLayout';
import type { DisplayMessage } from './ConversationMessage';
import type { StoredSteeringInstruction } from '../storage/conversationSteeringStorage';
import { restoredConversationInterruptionCopy } from './restoredConversationInterruptionCopy';

/** Allocate stable display identities without renumbering already visible pages. */
export function conversationRestoredMessages(
  turns: readonly RestoredTurn[],
  receipts: readonly (readonly StoredSteeringInstruction[])[],
  nextId: () => number,
): DisplayMessage[] {
  return turns.flatMap<DisplayMessage>((turn, index) => {
    // Withheld results have no adjacent user turn, execution activity or resume capability.
    if (turn.historyUnavailable)
      return [
        {
          id: nextId(),
          restoredHistory: true as const,
          voiceTimelineOrder: turn.voiceTimelineOrder,
          historyUnavailable: true as const,
          role: 'assistant' as const,
          content: turn.answer,
          toolMessageId: turn.toolMessageId,
        },
      ];
    return [
      ...(turn.question || turn.submittedInput?.ocr
        ? [
            {
              id: nextId(),
              restoredHistory: true as const,
              voiceTimelineOrder: turn.voiceTimelineOrder,
              role: 'user' as const,
              content: turn.question,
              delivery: turn.delivery,
              ...(turn.attachedFile ? { attachedFile: turn.attachedFile } : {}),
              ...(turn.submittedInput
                ? { submittedInput: turn.submittedInput }
                : {}),
              ...(turn.interrupted ||
              (!turn.answer && turn.completion === 'partial')
                ? { failed: true }
                : {}),
            },
          ]
        : []),
      {
        id: nextId(),
        restoredHistory: true as const,
        voiceTimelineOrder: turn.voiceTimelineOrder,
        role: 'assistant' as const,
        answerCreatedAt: turn.answerCreatedAt,
        steeringInstructions: receipts[index],
        content: turn.preview ?? turn.answer,
        ...(turn.entryIntent === 'possibilities' &&
        !turn.preview &&
        !turn.interrupted &&
        turn.completion !== 'partial' &&
        !turn.healthSummary &&
        !turn.dailyReport &&
        !turn.visitQuestions
          ? { savedPossibilityNarrative: true as const }
          : {}),
        initialResponse: turn.initialResponse,
        citations: turn.citations,
        ...(turn.attachedFile ? { attachedFile: turn.attachedFile } : {}),
        ...(turn.savedCitationSourceCount
          ? { savedCitationSourceCount: turn.savedCitationSourceCount }
          : {}),
        healthSources: turn.healthSources,
        toolMessageId: turn.toolMessageId,
        coldResume: turn.coldResume,
        ...(turn.question && turn.toolMessageId && !turn.interrupted
          ? { retainedTurnId: turn.toolMessageId }
          : {}),
        toolEvents: turn.toolEvents,
        ...(turn.healthSummary !== undefined
          ? { healthSummary: turn.healthSummary }
          : {}),
        visitQuestions: turn.visitQuestions,
        visitQuestionsUnavailable: turn.visitQuestionsUnavailable,
        ...dailyReportFields(turn),
        ...(turn.interrupted || (!turn.answer && turn.completion === 'partial')
          ? {
              incomplete: true,
              interruptionReason:
                turn.interruptionReason ?? 'process-interrupted',
              activity: restoredConversationInterruptionCopy(
                turn.interruptionReason,
              ),
            }
          : {}),
      },
    ];
  });
}
