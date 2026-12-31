import type { EvidenceBatch, EvidenceReference } from '@orot/agent-runtime';
import { ReadRecordDeletedError } from '../../storage/conversationWaitingReads';
import type { HoldRecords } from '../../storage/readRecordsDeleted';
import { storedReads, type DialogueReads } from './answerReads';
import { captureConversationSources } from './captureConversationSources';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { readMemories } from './readMemories';
import { RetainedSourceInvalidError } from './retainedSourceError';

/** While the person is asked about sending a request, they or Apple Health can
 * delete a memory or a record that it read. Then it must not be sent. Edits,
 * additions and deletions of anything else change nothing. */
export function deletedWhileAsked(
  registry: LocalEvidenceReferenceRegistry,
  holdRecords: HoldRecords,
  dialogueOf: () => DialogueReads = () => ({ references: [], answers: [] }),
) {
  return async (evidence: EvidenceBatch, signal: AbortSignal) => {
    const dialogue = dialogueOf();
    const sources: ReturnType<typeof captureConversationSources>['sources'][] =
      [];
    /** Read from their own source, for example the next appointment. */
    const unnamed: EvidenceReference[] = [];
    const read = [...evidence.items, ...dialogue.references];
    for (const reference of read)
      try {
        sources.push(captureConversationSources([reference], registry).sources);
      } catch (error) {
        if (!(error instanceof RetainedSourceInvalidError)) throw error;
        unnamed.push(reference);
      }
    const status = async (reference: EvidenceReference) =>
      (await registry.readSource(reference, signal)).status;
    const { records, periods } = storedReads(sources.flat(), dialogue);
    const memories = readMemories(registry.snapshot().entries, [
      { items: read },
    ]);
    const lost =
      records.length || memories.length || periods.length
        ? await holdRecords({
            records: [
              ...records,
              ...memories.map(id => ['reviewed_memory', id] as const),
            ],
            periods,
          })
        : async () => false;
    const opened: EvidenceReference[] = [];
    for (const reference of unnamed)
      if ((await status(reference)) === 'available') opened.push(reference);
    return async () => {
      let deleted = await lost();
      for (const reference of opened)
        deleted ||= (await status(reference)) === 'missing';
      if (deleted) throw new ReadRecordDeletedError();
    };
  };
}
