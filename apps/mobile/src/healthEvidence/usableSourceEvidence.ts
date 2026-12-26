import type { RecordKind } from '@orot/storage';
import { recordMarkedDeleted } from '../storage/typedDeletionMarkers';
import { defaultObservationEvidence } from './defaultObservationEvidence';

/** A symptom whose deletion was committed but whose row is not removed yet is
 * deleted for every reader. */
export const keptSymptom = (row: string) =>
  `NOT EXISTS (SELECT 1 FROM legacy_symptom_deleted deleted WHERE deleted.id = ${row}.id)`;

/** The rows `r` that may stand for a cited source: not marked as deleted. The read of a source row and
 * the search for the row that names a sample both use it, so that a source
 * counts as present only when the last check can use it too. */
export const usableSourceEvidence = (kind: RecordKind): string =>
  `AND NOT (${recordMarkedDeleted('r.id', `'${kind}'`)}) ${
    kind === 'symptom_entry'
      ? `AND ${keptSymptom('r')}`
      : defaultObservationEvidence(kind)
  }`;
