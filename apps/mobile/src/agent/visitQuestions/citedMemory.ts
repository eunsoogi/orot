import type { AgentMemoryHit, PersistedMemoryRecord } from '@orot/agent-memory';
import type { EvidenceReference } from '@orot/agent-runtime';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  mapMemoryHitToVisitQuestionEvidence,
  visitQuestionCitationKey,
  type VisitQuestionEvidence,
} from './evidence';
import type { VisitQuestionRefusalReason } from './saveRefusal';

/** Reads one remembered note by its identity, as recall would return it. */
export interface CitedMemoryPort {
  readonly getById: (
    id: string,
  ) => Promise<Omit<AgentMemoryHit, 'score'> | null>;
  readonly listRecords: () => Promise<readonly PersistedMemoryRecord[]>;
}

export type CitedSource =
  VisitQuestionEvidence | { readonly refused: VisitQuestionRefusalReason };

/** Finds a cited note by its stored identity. A text search ranks notes and can
 * leave out the one that was cited, although nothing about it changed. */
export async function loadCitedMemory(
  memory: CitedMemoryPort | undefined,
  reference: EvidenceReference,
): Promise<CitedSource> {
  // An unreadable store says nothing about the note, so it is not a change.
  if (!memory) throw new Error('The remembered notes could not be read.');
  const hit = await memory.getById(reference.evidenceId);
  const current = hit && mapMemoryHitToVisitQuestionEvidence(hit);
  if (!current) return { refused: 'source_deleted' };
  if (
    visitQuestionCitationKey(current.item) ===
    visitQuestionCitationKey({ ...current.item, ...reference })
  )
    return current;
  // An earlier AI answer names the same note by the revision that answers use.
  const record = (await memory.listRecords()).find(
    entry => entry.id === reference.evidenceId,
  );
  return record && memoryAnswerRevision(record) === reference.evidenceRevision
    ? current
    : { refused: 'evidence_changed' };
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
