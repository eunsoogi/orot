import type { EvidenceBatch, EvidenceReference } from '@orot/agent-runtime';
import type { WereDeleted } from '../../storage/readRecordsDeleted';
import { storedReads, type DialogueReads } from './answerReads';
import { captureConversationSources } from './captureConversationSources';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { readMemories } from './readMemories';
import { RetainedSourceInvalidError } from './retainedSourceError';

/** Whether something that a conversation request read was deleted since. */
export function conversationReadsDeleted(
  registry: LocalEvidenceReferenceRegistry,
  wereDeleted: WereDeleted,
  dialogueOf: () => DialogueReads = () => ({ references: [], answers: [] }),
) {
  return async (evidence: EvidenceBatch, signal: AbortSignal) => {
    const dialogue = dialogueOf();
    const sources: ReturnType<typeof captureConversationSources>['sources'][] =
      [];
    /** Without a stored identity. Only its own source can tell. */
    const unnamed: EvidenceReference[] = [];
    const read = [...evidence.items, ...dialogue.references];
    for (const reference of read)
      try {
        sources.push(captureConversationSources([reference], registry).sources);
      } catch (error) {
        if (!(error instanceof RetainedSourceInvalidError)) throw error;
        unnamed.push(reference);
      }
    const { records, periods } = storedReads(sources.flat(), dialogue);
    const memories = readMemories(registry.snapshot().entries, [
      { items: read },
    ]);
    if (
      await wereDeleted({
        records: [
          ...records,
          ...memories.map(id => ['reviewed_memory', id] as const),
        ],
        periods,
      })
    )
      return true;
    for (const reference of unnamed)
      if ((await registry.readSource(reference, signal)).status === 'missing')
        return true;
    return false;
  };
}
