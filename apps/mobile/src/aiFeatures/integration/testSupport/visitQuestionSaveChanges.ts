import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { SavedRecordSummarySource } from '../../../diseaseHypotheses/savedSummaries';
import { openLocalAgentMemory } from '../../../memory/localAgentMemory';
import { localMemoryProvider } from '../../../memory/localMemoryProvider';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { fingerprint } from '../evidenceUtils';
import { buildMemoryEvidence } from '../memoryEvidence';
import type { Fixture } from './visitQuestionSaveRecords';

/** What a person or a sync can do between the review and the save. */

export async function rememberNote(text: string) {
  const memory = await openLocalAgentMemory(localMemoryProvider());
  return memory.remember({
    memoryKey: text,
    kind: 'preference',
    importance: 0.8,
    text,
    provenance: {
      sourceIds: ['appointment-1'],
      reviewState: 'user_confirmed',
    },
  } as never);
}

/** The note as an earlier AI answer stored it with its citation. */
export async function noteCitedBefore(
  f: Fixture,
): Promise<SavedRecordSummarySource> {
  const storage = new SqlCipherAgentMemoryStorage(f.database);
  const records = await storage.listRecords();
  const registry = new LocalEvidenceReferenceRegistry();
  const { items } = await buildMemoryEvidence({ records, storage, registry });
  const { text, meta, id } = records[0]!;
  return {
    reference: registry.resolve(items[0]!)!,
    records: [
      { kind: 'reviewed_memory', id, revision: fingerprint({ text, meta }) },
    ],
  };
}

/** The symptom record as an earlier AI answer stored it with its citation. */
export async function symptomCitedBefore(
  f: Fixture,
): Promise<SavedRecordSummarySource> {
  const id = 'symptom';
  const revision = fingerprint(await f.records.get('symptom_entry', id));
  return {
    reference: {
      sourceKind: 'personal_record',
      ...{ sourceId: id, sourceRevision: revision },
      ...{ evidenceId: id, evidenceRevision: revision },
      locator: {
        kind: 'local_record',
        ...{ recordKind: 'symptom_entry', recordId: id, sourceRecordIds: [] },
      },
      ...{ effectiveTime: null, reviewState: 'unreviewed' },
    },
    records: [{ kind: 'symptom_entry', id, revision }],
  };
}

/** Calendar sync writes the same visit again with new record times. */
export async function rewriteAppointment(f: Fixture, change: object = {}) {
  const at = '2026-10-07T04:00:00Z';
  const [appointment] = await f.records.list('appointment');
  await f.records.put('appointment', {
    ...appointment!,
    ...{ recordedAt: at, ingestedAt: at },
    ...change,
  } as never);
}

export const changeHeartRate = (f: Fixture, amount: number) =>
  f.records.get('health_observation', 'heart-rate').then(row =>
    f.records.put('health_observation', {
      ...row!,
      value: { kind: 'quantity', amount, unit: 'count/min' },
    }),
  );

export const deleteEarlierAnswer = (f: Fixture) =>
  createConversationArtifactStorage(f.database).deleteSession('earlier-0');
