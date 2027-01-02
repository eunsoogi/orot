import {
  possibilityReportPresentation,
  type PossibilityReportPresentation,
} from './conversationReportPresentation';
import type { ArchivedConversationPresentationMetadata } from '../storage/archivedConversationPresentationMetadata';
import { dailyReportFields } from './dailyReportSectionLayout';
import type { ConversationHistoryCursor } from './conversationHistoryPage';
import type { DisplayMessage } from './conversationDisplayMessage';
export { visibleSavedHistoryDisplay } from './conversationRefreshDisplay';
import { splitContinuedInPlace } from './continuedInPlace';
import { restoredConversationInterruptionCopy } from './restoredConversationInterruptionCopy';
import type { ConversationRecoveryReason } from './conversationExecutionLease';
import type { RetainedConversationTask } from './conversationTaskState';
import type { SavedArchivedCitation } from './savedArchivedCitations';
import { savedHistoryRowOrigin } from './savedHistoryRowOrigin';
import { storedAnswerDisplayText } from './storedVisitCard';
/** Persisted history is display-only, including explicitly incomplete state. */
export type SavedHistoryDisplayRow = {
  readonly id: string;
  readonly createdAt: string;
} & (
  | (ArchivedConversationPresentationMetadata &
      PossibilityReportPresentation & {
        readonly kind: 'answer';
        readonly question: string;
        readonly answer: string;
        readonly historyUnavailable?: true;
        readonly unsavedAnswerMemory?: true;
        readonly archivedA2UIPresentation?: DisplayMessage['archivedA2UIPresentation'];
        readonly directPhoto?: true;
        readonly archivedCitationTarget?: import('./useArchivedCitationOpen').ArchivedCitationTarget;
        readonly interruptionReason?: ConversationRecoveryReason;
        readonly partial?: true;
        readonly healthPattern?: DisplayMessage['healthPattern'];
        readonly healthSummary?: NonNullable<DisplayMessage['healthSummary']>;
        readonly dailyReport?: NonNullable<DisplayMessage['dailyReport']>;
        readonly dailyReportSections?: DisplayMessage['dailyReportSections'];
        readonly archivedVisitBookmark?: DisplayMessage['archivedVisitBookmark'];
        readonly savedCitations?: readonly SavedArchivedCitation[];
        readonly savedCitationSourceCount?: number;
        readonly steeringInstructions?: DisplayMessage['steeringInstructions'];
      })
  | { readonly kind: 'authored'; readonly question: string }
  | {
      readonly kind: 'opening';
      readonly question: string;
      readonly initialResponse: import('../storage/conversationReviewedOpeningStorage').ReviewedOpening;
      readonly interruptionReason?: ConversationRecoveryReason;
    }
  | {
      readonly kind: 'interrupted';
      readonly question: string;
      readonly unsavedAnswerMemory?: true;
      readonly interruptionReason?: ConversationRecoveryReason;
    }
);

export type ReadSavedHistoryDisplay = (
  sessionId: string,
  version: number,
  signal: AbortSignal,
  cursor?: ConversationHistoryCursor,
) => Promise<{
  readonly rows: readonly SavedHistoryDisplayRow[];
  readonly nextCursor: ConversationHistoryCursor | null;
  readonly taskCards?: readonly RetainedConversationTask[];
}>;

export type SavedHistoryDisplayItem = {
  readonly row: SavedHistoryDisplayRow;
  readonly questionId: number;
  readonly answerId: number;
};

/** Keep row identity through older prepends and never replace an already mounted live turn. */
export function prependSavedHistoryDisplay(
  rows: readonly SavedHistoryDisplayRow[],
  existing: readonly SavedHistoryDisplayItem[],
  nextId: () => number,
) {
  const ids = new Set(existing.map(item => item.row.id));
  const added: SavedHistoryDisplayItem[] = [];
  for (const row of rows) {
    if (ids.has(row.id)) continue;
    ids.add(row.id);
    added.push({ row, questionId: nextId(), answerId: nextId() });
  }
  return [...added, ...existing];
}

/** Adapt only inside the transcript view, never in the send-context or canonical session stores. */
export function savedHistoryTranscript(
  saved: readonly SavedHistoryDisplayItem[],
  messages: readonly DisplayMessage[],
): readonly DisplayMessage[] {
  if (!saved.length) return messages;
  const { live, continued } = splitContinuedInPlace(messages);
  const liveIds = new Set(
    live.map(message => message.toolMessageId ?? message.directPhotoTurnId),
  );
  const rejectedOpenings = new Map<string, DisplayMessage['initialResponse']>();
  for (const message of live)
    if (message.rejectedOpeningTurnId && message.initialResponse)
      rejectedOpenings.set(
        message.rejectedOpeningTurnId,
        message.initialResponse,
      );
  const historical: DisplayMessage[] = [];
  for (const { row, questionId, answerId } of saved) {
    const pair = continued(row.id, questionId, answerId);
    historical.push(...pair);
    if (pair.length || liveIds.has(row.id)) continue;
    const shown = rejectedOpenings.get(row.id);
    // Keep the live pair only when it is the exact archived opening.
    if (
      row.kind === 'opening' &&
      shown?.callId === row.initialResponse.callId &&
      shown.text === row.initialResponse.text
    )
      continue;
    const origin = savedHistoryRowOrigin(row);
    const incomplete =
      row.kind === 'interrupted' || (row.kind === 'answer' && row.partial);
    const activity = incomplete
      ? restoredConversationInterruptionCopy(row.interruptionReason)
      : undefined;
    const directPhoto = row.kind === 'answer' && row.directPhoto;
    const finished = row.kind === 'answer' && !incomplete && !directPhoto;
    const shownRow: DisplayMessage[] = [
      ...(row.question || directPhoto
        ? [
            {
              ...origin,
              id: questionId,
              role: 'user' as const,
              content: row.question,
              ...(directPhoto
                ? { photoAttached: true, archivedDirectPhotoId: row.id }
                : {}),
              ...(row.kind === 'answer' && row.delivery
                ? { delivery: row.delivery }
                : {}),
            },
          ]
        : []),
    ];
    // A reviewed opening can stand alone; do not invent an empty interrupted assistant bubble.
    if (row.kind === 'answer' || row.kind === 'opening' || activity) {
      shownRow.push({
        ...origin,
        id: answerId,
        role: 'assistant',
        ...(row.kind === 'answer' && row.answerCreatedAt
          ? { answerCreatedAt: row.answerCreatedAt }
          : {}),
        ...(incomplete ? { incomplete: true as const } : {}),
        content: row.kind === 'answer' ? storedAnswerDisplayText(row) : '',
        ...(row.kind === 'answer' && row.historyUnavailable
          ? { historyUnavailable: true as const }
          : {}),
        ...((row.kind === 'answer' || row.kind === 'interrupted') &&
        row.unsavedAnswerMemory
          ? { unsavedAnswerMemory: true as const }
          : {}),
        ...(finished && row.archivedA2UIPresentation
          ? { archivedA2UIPresentation: row.archivedA2UIPresentation }
          : {}),
        ...(directPhoto ? { directPhotoReply: true } : {}),
        ...(row.kind === 'answer'
          ? possibilityReportPresentation(row, directPhoto)
          : {}),
        ...(row.kind !== 'interrupted' &&
        row.kind !== 'authored' &&
        row.initialResponse
          ? { initialResponse: row.initialResponse }
          : {}),
        ...(activity ? { activity } : {}),
        ...(finished && row.healthPattern
          ? { healthPattern: row.healthPattern }
          : {}),
        ...(row.kind === 'answer' && row.healthSummary
          ? { healthSummary: row.healthSummary }
          : {}),
        ...(row.kind === 'answer' ? dailyReportFields(row) : {}),
        ...(finished && row.archivedVisitBookmark
          ? { archivedVisitBookmark: row.archivedVisitBookmark }
          : {}),
        ...(row.kind === 'answer' && row.steeringInstructions
          ? { steeringInstructions: row.steeringInstructions }
          : {}),
        ...(row.kind === 'answer' && row.savedCitations
          ? { savedCitations: row.savedCitations }
          : {}),
        ...(row.kind === 'answer' && row.savedCitationSourceCount !== undefined
          ? { savedCitationSourceCount: row.savedCitationSourceCount }
          : {}),
        ...(row.kind === 'answer' && row.archivedCitationTarget
          ? { archivedCitationTarget: row.archivedCitationTarget }
          : {}),
      });
    }
    historical.push(...shownRow);
  }
  return [...historical, ...live];
}
