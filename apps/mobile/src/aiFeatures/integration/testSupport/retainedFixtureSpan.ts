import {
  evidenceSpan,
  sourceRecord,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { retainedRecords } from '../retainedMaterial';

/** What a generation read of the only cited fixture record. */
export const retainedFixtureSpan = () =>
  retainedRecords([
    { kind: 'source_record', record: sourceRecord },
    { kind: 'evidence_span', record: evidenceSpan },
  ] as Parameters<typeof retainedRecords>[0]);
