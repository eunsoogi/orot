import { retainedMemory } from '../../aiFeatures/integration/retainedMaterial';
import type { CitedMemoryPort } from './citedMemory';
import { visitQuestionCitationKey } from './evidence';
import type { VisitQuestionEvidenceCollection } from './evidenceCollection';

/** Names the stored form of each found note for an answer that is saved with
 * it. A note that is gone by now is still named by its identity. */
export async function retainVisitMemories(
  collection: VisitQuestionEvidenceCollection,
  memory: CitedMemoryPort | undefined,
): Promise<VisitQuestionEvidenceCollection> {
  const notes = collection.batch.items.filter(
    item => item.sourceKind === 'reviewed_memory',
  );
  if (!notes.length) return collection;
  const records = await (memory?.listRecords() ?? Promise.resolve([])).catch(
    () => [],
  );
  const metadataByCitation = new Map(collection.metadataByCitation);
  for (const item of notes) {
    const key = visitQuestionCitationKey(item);
    const record = records.find(entry => entry.id === item.evidenceId);
    metadataByCitation.set(key, {
      ...metadataByCitation.get(key)!,
      retained: record
        ? retainedMemory(record)
        : {
            records: [
              {
                kind: 'reviewed_memory',
                id: item.evidenceId,
                revision: item.evidenceRevision,
              },
            ],
          },
    });
  }
  return { ...collection, metadataByCitation };
}
