import type { EvidenceReference } from '@orot/agent-runtime';
import type { ManualHistoryRepository, RecordKind } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { CitedSource } from './citedMemory';
import {
  localEvidenceFingerprint,
  mapRagHitToVisitQuestionEvidence,
  VISIT_QUESTION_RECORD_KINDS,
  visitQuestionCitationKey,
  type VisitQuestionEvidence,
} from './evidence';
import type {
  VisitQuestionChunkBuilder,
  VisitQuestionEvidenceRepository,
} from './evidenceRevalidation';
import { VisitEvidenceMissingError } from './evidenceSourceSnapshots';
import type { VisitQuestionEvidenceItem } from './taskContract';

const recordKinds = [...new Set(Object.values(VISIT_QUESTION_RECORD_KINDS))];

/** The same version, named the way an earlier AI answer names a record. An
 * answer that had not read the source row names that source by its ID only. */
async function answerCitesCurrentVersion(
  repository: VisitQuestionEvidenceRepository,
  { metadata }: VisitQuestionEvidence,
  reference: EvidenceReference,
) {
  const record = await repository.get(
    metadata.recordKind!,
    metadata.evidenceRecordId!,
  );
  if (!record || fingerprint(record) !== reference.evidenceRevision)
    return false;
  const id = reference.sourceId;
  if (fingerprint({ id }) === reference.sourceRevision) return true;
  for (const kind of ['source_record', ...recordKinds] as RecordKind[]) {
    const source = await repository.get(kind, id);
    if (source && fingerprint(source) === reference.sourceRevision) return true;
  }
  return false;
}

async function refusedRecord(
  repository: VisitQuestionEvidenceRepository,
  reference: EvidenceReference,
): Promise<CitedSource> {
  for (const kind of recordKinds) {
    const row = await repository.get(kind, reference.evidenceId);
    // A deleted symptom keeps its row until its deletion finishes; the other
    // rows that no longer count as evidence were replaced by a newer version.
    if (row)
      return {
        refused:
          kind === 'symptom_entry' &&
          rowUnchanged(row, reference.evidenceRevision)
            ? 'source_deleted'
            : 'evidence_changed',
      };
  }
  return { refused: 'source_deleted' };
}

function rowUnchanged(row: unknown, revision: string) {
  return (
    fingerprint(row) === revision || localEvidenceFingerprint(row) === revision
  );
}

/** Reads the cited records by identity and says for each whether it is still
 * the version that was cited, whichever way the citation names versions. */
export async function loadCitedRecords(
  repository: VisitQuestionEvidenceRepository,
  buildChunks: VisitQuestionChunkBuilder,
  references: readonly EvidenceReference[],
  kinds: readonly RecordKind[] = recordKinds,
): Promise<CitedSource[]> {
  const chunks = await buildChunks(repository, {
    identities: references.flatMap(({ evidenceId: id }) =>
      kinds.map(kind => ({ kind, id })),
    ),
  });
  const loaded: CitedSource[] = [];
  for (const reference of references) {
    let result: CitedSource | undefined;
    for (const chunk of chunks) {
      if (chunk.metadata.evidenceId !== reference.evidenceId) continue;
      try {
        const current = await mapRagHitToVisitQuestionEvidence(repository, {
          ...{ chunk, score: 0, lexicalRank: null, vectorRank: null },
        });
        if (
          visitQuestionCitationKey(current.item) ===
            visitQuestionCitationKey({ ...current.item, ...reference }) ||
          (await answerCitesCurrentVersion(repository, current, reference))
        ) {
          result = current;
          break;
        }
        result = { refused: 'evidence_changed' };
      } catch (error) {
        if (!(error instanceof VisitEvidenceMissingError)) throw error;
        result = { refused: 'source_deleted' };
      }
    }
    loaded.push(result ?? (await refusedRecord(repository, reference)));
  }
  return loaded;
}

type Locator = {
  readonly kind?: unknown;
  readonly topic?: unknown;
  readonly references?: unknown;
};

/** The records behind one overview or sensor summary of an earlier AI answer. */
export function overviewMembers(reference: EvidenceReference) {
  const locator = reference.locator as Locator | null;
  return locator?.kind === 'health_overview' &&
    Array.isArray(locator.references) &&
    locator.references.length
    ? (locator.references as readonly EvidenceReference[])
    : undefined;
}

export async function loadCitedOverview(
  repository: VisitQuestionEvidenceRepository,
  buildChunks: VisitQuestionChunkBuilder,
  item: VisitQuestionEvidenceItem,
  references: readonly EvidenceReference[],
): Promise<CitedSource> {
  const members: VisitQuestionEvidence[] = [];
  for (const member of await loadCitedRecords(
    repository,
    buildChunks,
    references,
    // A sensor summary can hold many samples, all in one table.
    (item.locator as Locator).topic === 'sensor_summary'
      ? ['health_observation']
      : recordKinds,
  )) {
    if ('refused' in member) return member;
    members.push(member);
  }
  return {
    item,
    metadata: {
      sourceRecordIds: [
        ...new Set(members.flatMap(member => member.metadata.sourceRecordIds)),
      ],
      sourceRecordRevisions: [],
      sourceDates: members.flatMap(member => member.metadata.sourceDates),
      members,
    },
  };
}

export const isManualHistoryReference = (reference: EvidenceReference) =>
  (reference.locator as Locator | null)?.kind === 'manual_history';

/** A user-entered history entry has its own table and a single revision. */
export async function loadCitedManualHistory(
  history: Pick<ManualHistoryRepository, 'getEvidence' | 'get'> | undefined,
  item: VisitQuestionEvidenceItem,
): Promise<CitedSource> {
  if (!history) throw new Error('The entered history could not be read.');
  const id = item.evidenceId;
  const entry = await history.getEvidence(id);
  if (entry && fingerprint(entry) === item.evidenceRevision)
    return {
      item,
      metadata: {
        sourceRecordIds: [id],
        sourceRecordRevisions: [],
        sourceDates: [],
        manualHistory: { id, revision: item.evidenceRevision },
      },
    };
  // A corrected entry stays stored under its old ID.
  return {
    refused:
      entry || (await history.get(id)) ? 'evidence_changed' : 'source_deleted',
  };
}
