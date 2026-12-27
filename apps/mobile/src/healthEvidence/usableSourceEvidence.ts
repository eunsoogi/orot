import type { RecordKind } from '@orot/storage';
import { defaultObservationEvidence } from './defaultObservationEvidence';

/** A symptom whose deletion was committed but whose row is not removed yet is
 * deleted for every reader. */
export const keptSymptom = (row: string) =>
  `NOT EXISTS (SELECT 1 FROM legacy_symptom_deleted deleted WHERE deleted.id = ${row}.id)`;

/** The rows `r` that may stand for a cited source. The read of a source row and
 * the search for the row that names a sample both use it, so that a source
 * counts as present only when the last check can use it too. */
export const usableSourceEvidence = (kind: RecordKind): string =>
  kind === 'symptom_entry'
    ? `AND ${keptSymptom('r')}`
    : defaultObservationEvidence(kind);
