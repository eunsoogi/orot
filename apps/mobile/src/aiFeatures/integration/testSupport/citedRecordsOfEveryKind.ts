import type { RecordKind } from '@orot/storage';
import {
  healthObservation,
  importedDoseEvent,
  medicationDefinition,
  transcriptSegment,
} from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createVisitQuestionEvidenceCollection } from '../../../agent/visitQuestions/evidenceCollection';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import {
  removedSourceId,
  withVisitListOverSource,
  type DeletedSourceKind,
} from './visitListOverDeletedSource';

export type Fixture = Parameters<
  Parameters<typeof withVisitListOverSource>[1]
>[0];
/** The record names the stored source, or it names no stored source. */
export type Anchor = 'source' | 'self';
export interface CitedRecord {
  readonly kind: RecordKind;
  readonly id: string;
}

const at = '2026-10-01T06:00:00.000Z';

/** One record of every other kind a visit question can cite. */
export async function seedCitedRecords(
  f: Fixture,
  source: DeletedSourceKind,
  by: Anchor,
) {
  const ids = by === 'source' ? [removedSourceId] : [];
  const base = (id: string) => ({
    id,
    effectiveAt: at,
    recordedAt: at,
    ingestedAt: at,
    provenance: { origin: 'user_reported' as const, sourceRecordIds: ids },
    reviewState: { status: 'unreviewed' as const },
  });
  const linked = <T extends { provenance: object }>(row: T) => ({
    ...row,
    provenance: {
      ...row.provenance,
      // An imported sample names an external source that has no row here.
      sourceRecordIds: by === 'source' ? ids : ['external-sample'],
    },
  });
  const rows: [RecordKind, { id: string }][] = [
    [
      'appointment',
      {
        ...appointment,
        ...base('c-appointment'),
        effectiveAt: appointment.effectiveAt,
      } as never,
    ],
    [
      'encounter',
      {
        ...base('c-encounter'),
        encounterKind: 'outpatient',
        summary: '합성표식 진료',
      } as never,
    ],
    [
      'health_observation',
      linked(healthObservation('c-observation', 'heart_rate', at)),
    ],
    [
      'medication_assertion',
      {
        ...base('c-assertion'),
        assertionKind: 'current_medication_confirmation',
        confirmedByUserId: 'synthetic-user',
        medicationName: '합성표식약',
      } as never,
    ],
    ['medication_definition', linked(medicationDefinition('medication-1', at))],
    ['dose_event', linked(importedDoseEvent('c-dose', at, 'taken'))],
    [
      'symptom_entry',
      {
        ...base('c-symptom'),
        status: 'active',
        description: '합성표식 증상',
        severity: 3,
      } as never,
    ],
  ];
  for (const [kind, row] of rows) await f.records.put(kind, row as never);
  const out: CitedRecord[] = rows.map(([kind, row]) => ({ kind, id: row.id }));
  if (by === 'source') {
    out.push({ kind: 'evidence_span', id: 'removed-span' });
    if (source === 'recording') {
      const segment = transcriptSegment(removedSourceId, '합성표식 녹취');
      await f.records.transcripts.append([segment]);
      out.push({ kind: 'transcript_segment', id: segment.id });
    }
  }
  return out;
}

/** The live answer's citations, captured while every record is present. */
export async function captureCitations(
  f: Fixture,
  linked: readonly CitedRecord[],
) {
  const chunks = await createLocalEvidenceData(f.database).loadCurrentChunks(
    linked,
  );
  const collection = await createVisitQuestionEvidenceCollection({
    repository: f.records,
    recordHits: chunks.map(chunk => ({
      chunk,
      score: 1,
      lexicalRank: 1,
      vectorRank: 1,
    })),
    transcriptHits: [],
    recordResultLimit: 20,
    transcriptResultLimit: 1,
    memoryResultLimit: 1,
    maxEvidenceItems: 20,
  });
  return { collection, chunks };
}
