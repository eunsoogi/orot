import { possibilityReportPresentation } from '../../ragConversation/conversationReportPresentation';
import { bindArchivedRichText } from '../../ragConversation/archivedRichTextDisplayBinding';
import { dailyReportFields } from '../../ragConversation/dailyReportSectionLayout';
import { isProtectedArchivedA2UILayout } from '../../ragConversation/archivedRichTextDisplayBinding';
import { bindMountedPairedDetails } from '../../storage/archivedPairedDetailsOwner';
import { bindArchivedPairedDetails } from '../../ragConversation/archivedPairedDetailsBinding';
import { bindArchivedVisitBookmark } from '../../storage/archivedVisitBookmarkIdentity';
import type { ReadSavedHistoryDisplay } from '../../ragConversation/conversationSavedHistoryDisplay';
import type { createConversationSessionStorage } from './conversationSessionStorage';
import { fingerprint } from './evidenceUtils';
import { observeOptInConversationHistory as observe } from '../../providers/conversationHistoryDiagnostic';

/** Select owned retained text only. No evidence aliases, tool results or model input are constructed here. */
export function conversationSavedHistoryDisplayOption(
  openStorage: ReturnType<typeof createConversationSessionStorage>,
): ReadSavedHistoryDisplay {
  type Args = Parameters<ReadSavedHistoryDisplay>;
  const read = async (
    [sessionId, version, signal, cursor]: Args,
    afterWrites: boolean,
  ): ReturnType<ReadSavedHistoryDisplay> => {
    const assertCurrent = () => {
      if (signal.aborted)
        throw new Error('Conversation restoration was cancelled.');
    };
    assertCurrent();
    const storage = await observe('history_display_open', openStorage, signal);
    const readDisplayTimeline = () =>
      storage.listTimeline(
        sessionId,
        version,
        cursor,
        undefined,
        true,
        afterWrites,
      );
    const page = await observe(
      'history_display_timeline',
      readDisplayTimeline,
      signal,
    );
    const revision = storage.captureRichTextDisplayRevision?.();
    assertCurrent();
    const taskIds = page.items
      .filter(item => item.kind === 'task')
      .map(item => item.id);
    const taskCards = taskIds.length
      ? await storage.readTaskCards(sessionId, version, taskIds, true)
      : [];
    assertCurrent();
    const turns = page.items.filter(item => item.kind === 'turn');
    const saved = await observe(
      'history_display_presentation',
      () =>
        storage.readSessionPresentationMany(
          sessionId,
          version,
          turns.map(item => item.id),
        ),
      signal,
    );
    assertCurrent();
    // Fence deletes and pending lease changes between timeline selection and row reading.
    if (
      saved.length !== turns.length ||
      fingerprint(
        await observe('history_display_recheck', readDisplayTimeline, signal),
      ) !== fingerprint(page)
    )
      throw new Error('Conversation content changed during restoration.');
    assertCurrent();
    // A saved rich layout needs a revision that no running write can change.
    // Only such a page waits for the writes queued ahead of it.
    if (
      !afterWrites &&
      revision?.current() !== true &&
      saved.some(
        row =>
          row &&
          'archivedA2UIPresentation' in row &&
          row.archivedA2UIPresentation &&
          isProtectedArchivedA2UILayout(row.archivedA2UIPresentation),
      )
    )
      return read([sessionId, version, signal, cursor], true);
    let turnIndex = 0;
    return {
      // Preserve the position of task cards without hydrating their evidence.
      rows: page.items
        .flatMap<
          import('../../ragConversation/conversationSavedHistoryDisplay').SavedHistoryDisplayRow
        >(item => {
          if (item.kind === 'task') return [];
          const row = saved[turnIndex++];
          if (!row) return [];
          if (
            row.id !== item.id ||
            row.sessionId !== sessionId ||
            row.createdAt !== item.createdAt
          )
            throw new Error('Conversation content changed during restoration.');
          if (row.status === 'authored')
            return [
              {
                kind: 'authored',
                id: row.id,
                createdAt: row.createdAt,
                question: row.question,
              },
            ];
          if (row.status === 'opening')
            return [
              {
                kind: 'opening',
                id: row.id,
                createdAt: row.createdAt,
                question: row.question,
                initialResponse: row.initialResponse,
                ...(row.interruptionReason
                  ? { interruptionReason: row.interruptionReason }
                  : {}),
              },
            ];
          if (row.status === 'interrupted')
            return [
              {
                kind: 'interrupted',
                id: row.id,
                createdAt: row.createdAt,
                question: row.question,
                ...(row.unsavedAnswerMemory
                  ? { unsavedAnswerMemory: true as const }
                  : {}),
                ...(row.interruptionReason
                  ? { interruptionReason: row.interruptionReason }
                  : {}),
              },
            ];
          let surface = row.archivedA2UIPresentation;
          if (surface && isProtectedArchivedA2UILayout(surface)) {
            if (revision?.current() === true)
              bindArchivedRichText(surface, {
                revision,
                lease: { id: sessionId, version },
              });
            else surface = undefined;
          }
          if (surface && storage.readMountedPairedDetails) {
            const lease = { id: sessionId, version };
            const bound = bindMountedPairedDetails(surface, lease);
            if (bound)
              bindArchivedPairedDetails(surface, {
                ...bound,
                lease,
                verify: storage.readMountedPairedDetails,
              });
          }
          return [
            {
              kind: 'answer',
              id: row.id,
              createdAt: row.createdAt,
              question: row.question,
              answer: row.answer,
              ...(row.historyUnavailable
                ? { historyUnavailable: true as const }
                : {}),
              ...(row.unsavedAnswerMemory
                ? { unsavedAnswerMemory: true as const }
                : {}),
              ...(surface ? { archivedA2UIPresentation: surface } : {}),
              ...(row.directPhoto ? { directPhoto: true } : {}),
              ...possibilityReportPresentation(row, row.directPhoto),
              ...(row.delivery ? { delivery: row.delivery } : {}),
              ...(row.attachedFile ? { attachedFile: row.attachedFile } : {}),
              ...(row.answerCreatedAt
                ? { answerCreatedAt: row.answerCreatedAt }
                : {}),
              ...(row.initialResponse
                ? { initialResponse: row.initialResponse }
                : {}),
              ...(row.status === 'complete' && row.healthPattern
                ? { healthPattern: row.healthPattern }
                : {}),
              ...(row.healthSummary
                ? { healthSummary: row.healthSummary }
                : {}),
              ...dailyReportFields(row),
              ...(row.archivedVisitBookmark
                ? {
                    archivedVisitBookmark: bindArchivedVisitBookmark(
                      row.archivedVisitBookmark,
                      version,
                    ),
                  }
                : {}),
              ...(row.savedCitations?.length ||
              row.healthSummary?.archivedSectionCitations?.some(
                section => section.length,
              )
                ? {
                    archivedCitationTarget: {
                      sessionId,
                      sessionVersion: version,
                      turnId: row.id,
                      createdAt: row.createdAt,
                    },
                  }
                : {}),
              ...(row.steeringInstructions
                ? { steeringInstructions: row.steeringInstructions }
                : {}),
              ...(row.savedCitations
                ? { savedCitations: row.savedCitations }
                : {}),
              ...(row.savedCitationSourceCount !== undefined
                ? { savedCitationSourceCount: row.savedCitationSourceCount }
                : {}),
              ...(row.status === 'partial' ? { partial: true } : {}),
              ...(row.interruptionReason
                ? { interruptionReason: row.interruptionReason }
                : {}),
            },
          ];
        })
        .reverse(),
      nextCursor: page.nextCursor,
      taskCards,
    };
  };
  return (...args) => read(args, false);
}
