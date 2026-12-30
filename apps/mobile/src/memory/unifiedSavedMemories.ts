import { expireConversationChanges } from '../storage/conversationChangeExpiry';
import { bindSavedMemoryDatabase } from './savedMemoryReturn';
import { beginSavedMemoryList } from './savedMemoryShare';
import { bindSavedBookmarkRemoval } from './savedBookmarkRemovalTarget';
import { savedBookmarkId } from './savedBookmarkIds';
import { t } from '../i18n';
import type { AgentMemoryHit } from '@orot/agent-memory';
import type { ManualHistoryScreenRecord } from '../manualHistory/types';
import {
  isNoteClosedToModels,
  readNotesWithoutConversation,
} from './noteReuse';
import { manualHistoryMemoryKey } from './userStatementMemory';

export type AgentSavedMemory = Omit<AgentMemoryHit, 'score'> & {
  readonly unavailableReason?: 'unverifiable_parent' | 'source_removed';
  /** The saved text of a memory that AI may not use, for display only. */
  readonly historicalSnapshot?: true;
  /** Ask for a new review, because nothing proves who approved this text. */
  readonly reviewAgain?: true;
};
export interface HistorySavedMemory {
  readonly sourceKind: 'manual_history';
  readonly id: string;
  readonly text: string;
  readonly createdAt: number;
  readonly record: ManualHistoryScreenRecord;
  /** No lookup returns this note to a model, and none will later. A note that
   * only waits for its memory copy does not have this. */
  readonly notReused?: true;
}
export interface GeneratedReportSavedMemory {
  readonly sourceKind: 'saved_generated_report';
  readonly id: string;
  readonly artifactId: string;
  readonly reportKind?:
    | 'health_summary'
    | 'health_summary_section'
    | 'disease_possibilities'
    | 'conversation_disease_possibilities'
    | 'visit_questions';
  readonly text: string;
  readonly createdAt: number;
}
export interface ConversationAnswerSavedMemory {
  readonly sourceKind: 'saved_conversation_answer';
  readonly id: string;
  readonly artifactId: string;
  readonly text: string;
  readonly createdAt: number;
}
export type SavedMemory =
  | AgentSavedMemory
  | HistorySavedMemory
  | GeneratedReportSavedMemory
  | ConversationAnswerSavedMemory;
export function isConversationAnswerMemory(
  row: SavedMemory,
): row is ConversationAnswerSavedMemory {
  return 'sourceKind' in row && row.sourceKind === 'saved_conversation_answer';
}
export function isGeneratedReportMemory(
  row: SavedMemory,
): row is GeneratedReportSavedMemory {
  return 'sourceKind' in row && row.sourceKind === 'saved_generated_report';
}
export function isHistoryMemory(row: SavedMemory): row is HistorySavedMemory {
  return 'sourceKind' in row && row.sourceKind === 'manual_history';
}

function isOriginalHistoryProjection(row: AgentSavedMemory, sourceId: string) {
  return (
    row.kind === 'task_context' &&
    row.provenance.reviewState === 'user_stated' &&
    row.memoryKey === manualHistoryMemoryKey(sourceId)
  );
}

/** Keep original identities editable. The derived statement never owns a
 * separate browser row, even if its older snapshot preceded correction/deletion. */
export function unifySavedMemories(
  memories: AgentSavedMemory[],
  history: ManualHistoryScreenRecord[],
  withoutConversation: ReadonlySet<string> = new Set(),
): SavedMemory[] {
  const copies = new Map(memories.map(row => [row.memoryKey, row]));
  const ids = new Set(history.map(row => row.id));
  return [
    ...memories.filter(row => {
      const refs = row.provenance.sourceReferences;
      return !(
        refs?.length === 1 &&
        refs[0].kind === 'manual_history' &&
        row.provenance.sourceIds.length === 1 &&
        row.provenance.sourceIds[0] === refs[0].id &&
        (ids.has(refs[0].id) || isOriginalHistoryProjection(row, refs[0].id))
      );
    }),
    ...history.map(record => ({
      sourceKind: 'manual_history' as const,
      // Namespaced UI identity does not alter the persisted original or source references.
      id: 'manual-history:' + record.id,
      text: record.title + '\n' + record.details,
      createdAt: Date.parse(record.recordedAt),
      record,
      ...(isNoteClosedToModels(record, copies, withoutConversation) && {
        notReused: true as const,
      }),
    })),
  ].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
}

/** A protected local read only: no projection migration, provider dispatch or record rewrite. */
export async function loadUnifiedLocalMemories(
  selected = () => true,
  shareList = false,
): Promise<SavedMemory[]> {
  if (!selected()) throw new Error('Saved memory list owner retired.');
  const secure = await import('../storage/secureDatabase');
  if (!selected()) throw new Error('Saved memory list owner retired.');
  const database = await secure.openLocalAgentMemoryDatabase();
  const current = () => secure.isCurrentLocalAgentMemoryDatabase(database);
  const requireCurrent = () => {
    if (!current() || !selected())
      throw new Error('Saved memory list owner retired.');
  };
  const [
    { readSavedLocalMemoryDatabase },
    { openLocalManualHistoryRepository },
    { openSavedGeneratedReportReferences },
  ] = await Promise.all([
    import('./savedLocalMemories'),
    import('../manualHistory/localRepository'),
    import('./openSavedGeneratedReportReferences'),
  ]);
  requireCurrent();
  // Opening the list is a moment to remove what can no longer be undone. A
  // locked phone refuses this read as it refuses the ones below.
  if (shareList) await expireConversationChanges(database);
  requireCurrent();
  const [memories, repository, { generated, answers }] = await Promise.all([
    readSavedLocalMemoryDatabase(database, current, selected),
    openLocalManualHistoryRepository(),
    openSavedGeneratedReportReferences(() => current() && selected()).then(
      storage => {
        requireCurrent();
        return (
          storage.listSavedBookmarkRemovalCatalog?.(
            () => current() && selected(),
          ) ??
          Promise.all([
            storage.listSavedGeneratedReportReferences(),
            storage.listSavedConversationAnswers(),
          ]).then(([legacyReports, legacyAnswers]) => ({
            generated: legacyReports.map(row => ({
              ...row,
              unlinkBookmark: undefined,
            })),
            answers: legacyAnswers.map(row => ({
              ...row,
              unlinkBookmark: undefined,
            })),
          }))
        );
      },
    ),
  ]);
  const reportReferences: GeneratedReportSavedMemory[] = generated.map(row => {
    const result: GeneratedReportSavedMemory = {
      sourceKind: 'saved_generated_report',
      id: savedBookmarkId(
        row.reportKind === undefined || row.reportKind === 'health_summary'
          ? 'report'
          : row.reportKind,
        row.artifactId,
      ),
      artifactId: row.artifactId,
      ...(row.reportKind ? { reportKind: row.reportKind } : {}),
      text: t(
        row.reportKind === 'health_summary_section'
          ? 'savedMemory.generatedReportHealthSummarySection'
          : row.reportKind === 'health_summary'
            ? 'savedMemory.generatedReportHealthSummary'
            : row.reportKind === 'disease_possibilities' ||
                row.reportKind === 'conversation_disease_possibilities'
              ? 'savedMemory.generatedReportDiseasePossibilities'
              : row.reportKind === 'visit_questions'
                ? 'savedMemory.generatedReportVisitQuestions'
                : 'savedMemory.generatedReportDaily',
      ),
      createdAt: Date.parse(row.savedAt),
    };
    bindSavedBookmarkRemoval(result, row.unlinkBookmark);
    return result;
  });
  requireCurrent();
  const bindShare = shareList
    ? await beginSavedMemoryList(database, repository).catch(() => undefined)
    : undefined;
  requireCurrent();
  const history = await repository.list();
  requireCurrent();
  // Read after the memories: a copy that is made meanwhile is not mistaken for
  // a lost one, and a conversation that is deleted meanwhile counts at once.
  const withoutConversation = await readNotesWithoutConversation(
    database,
    history,
  );
  requireCurrent();
  const rows = [
    ...unifySavedMemories(memories, history, withoutConversation),
    ...reportReferences,
    ...answers.map(row => {
      const result: ConversationAnswerSavedMemory = {
        sourceKind: 'saved_conversation_answer',
        id: savedBookmarkId('answer', row.artifactId),
        artifactId: row.artifactId,
        text: t('historyDisplay.answerMemoryTitle'),
        createdAt: Date.parse(row.savedAt),
      };
      bindSavedBookmarkRemoval(result, row.unlinkBookmark);
      return result;
    }),
  ].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
  bindSavedMemoryDatabase(rows, current);
  bindShare?.(rows);
  return rows;
}
