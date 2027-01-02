import type { AgentMemoryHit, PersistedMemoryRecord } from '@orot/agent-memory';
import type { EvidenceReference } from '@orot/agent-runtime';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  mapMemoryHitToVisitQuestionEvidence,
  visitQuestionCitationKey,
  type VisitQuestionEvidence,
} from './evidence';
import { citedAsWritten } from './citedAsWritten';
import type { VisitQuestionEvidenceItem } from './taskContract';

/** Reads one remembered note by its identity, as recall would return it. */
export interface CitedMemoryPort {
  readonly getById: (
    id: string,
  ) => Promise<Omit<AgentMemoryHit, 'score'> | null>;
  readonly listRecords: () => Promise<readonly PersistedMemoryRecord[]>;
}

const withoutRecords = (
  item: VisitQuestionEvidenceItem,
): VisitQuestionEvidence => ({
  item,
  metadata: { sourceRecordIds: [], sourceRecordRevisions: [], sourceDates: [] },
});

/** Finds a cited note by its stored identity. A text search ranks notes and can
 * leave out the one that was cited, although nothing about it changed. */
export async function loadCitedMemory(
  memory: CitedMemoryPort | undefined,
  item: VisitQuestionEvidenceItem,
): Promise<VisitQuestionEvidence> {
  const hit = await memory?.getById(item.evidenceId);
  const current = hit && mapMemoryHitToVisitQuestionEvidence(hit);
  if (!current) return withoutRecords(item);
  return (await citesCurrentNote(memory!, current, item))
    ? current
    : citedAsWritten(item, current);
}

async function citesCurrentNote(
  memory: CitedMemoryPort,
  current: VisitQuestionEvidence,
  reference: EvidenceReference,
) {
  if (
    visitQuestionCitationKey(current.item) ===
    visitQuestionCitationKey({ ...current.item, ...reference })
  )
    return true;
  // An earlier AI answer names the same note by the revision that answers use.
  const record = (await memory.listRecords()).find(
    entry => entry.id === reference.evidenceId,
  );
  return (
    !!record && memoryAnswerRevision(record) === reference.evidenceRevision
  );
}

/** The revision of a note in a Conversation or report citation. */
export const memoryAnswerRevision = (record: PersistedMemoryRecord) =>
  fingerprint({
    id: record.id,
    text: record.text,
    meta: record.meta,
    createdAt: record.createdAt,
    reinforcements: record.reinforcements,
  });
