import type { EvidenceReference } from '@orot/agent-runtime';
import type { RecordKind } from '@orot/storage';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  mapRagHitToVisitQuestionEvidence,
  VISIT_QUESTION_RECORD_KINDS,
  visitQuestionCitationKey,
  type VisitQuestionEvidence,
} from './evidence';
import { citedAsWritten } from './citedAsWritten';
import type {
  VisitQuestionChunkBuilder,
  VisitQuestionEvidenceRepository,
} from './visitEvidencePorts';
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

/** Reads the cited records by identity. A record that is the cited version,
 * whichever way the citation names versions, comes back as it is stored; a
 * changed or deleted one stays as the question was written from it. */
export async function loadCitedRecords(
  repository: VisitQuestionEvidenceRepository,
  buildChunks: VisitQuestionChunkBuilder,
  references: readonly VisitQuestionEvidenceItem[],
  kinds: readonly RecordKind[] = recordKinds,
): Promise<VisitQuestionEvidence[]> {
  const chunks = await buildChunks(repository, {
    identities: references.flatMap(({ evidenceId: id }) =>
      kinds.map(kind => ({ kind, id })),
    ),
  });
  const loaded: VisitQuestionEvidence[] = [];
  for (const reference of references) {
    let result: VisitQuestionEvidence | undefined;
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
        result = citedAsWritten(reference, current);
      } catch (error) {
        if (!(error instanceof VisitEvidenceMissingError)) throw error;
      }
    }
    loaded.push(result ?? citedAsWritten(reference));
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
): Promise<VisitQuestionEvidence> {
  const members = await loadCitedRecords(
    repository,
    buildChunks,
    references.map(reference => ({ ...reference, content: '' })),
    // A sensor summary can hold many samples, all in one table.
    (item.locator as Locator).topic === 'sensor_summary'
      ? ['health_observation']
      : recordKinds,
  );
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
