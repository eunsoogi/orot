import { toolsFor } from '../featureServiceExecution';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  localData,
  memoryRecord,
  completeInventory,
  candidatesForInventory,
} from './featureServiceFixtures';

const at = '2026-11-01T00:00:00Z';
export function createPersonalSearchFixture(feature?: 'rag' | 'disease') {
  const source = localData(
    Array.from({ length: 100 }, (_, index) => memoryRecord(index)),
  );
  const record = {
    kind: 'symptom_entry' as const,
    record: {
      id: 'synthetic-personal-note',
      status: 'active' as const,
      description:
        'Synthetic note includes memory-private-0 and source-private-0.',
      effectiveAt: at,
      recordedAt: at,
      ingestedAt: at,
      provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' as const },
    },
  };
  source.data.readCandidates = jest.fn(async () =>
    candidatesForInventory({
      ...completeInventory,
      records: [record],
      recordCount: 1,
    }),
  );
  source.data.loadCurrentChunks = jest.fn(async () => [
    {
      id: 'synthetic-chunk',
      text: record.record.description,
      metadata: {
        recordType: 'symptom_entry' as const,
        sourceId: record.record.id,
        evidenceId: record.record.id,
        effectiveTime: at,
        sourceRecordIds: [],
        reviewState: { status: 'unreviewed' as const },
        evidenceLocator: {
          kind: 'structured_record' as const,
          recordId: record.record.id,
        },
      },
    },
  ]);
  const registry = new LocalEvidenceReferenceRegistry();
  const tools =
    feature === undefined
      ? toolsFor(undefined, source.data, registry)
      : toolsFor(undefined, source.data, registry, 8, true, feature);
  return { ...source, tools, registry, record: record.record };
}
export function personalSearchRequest() {
  return {
    operationRunId: 'synthetic-index-measurement',
    operationKey: 'local-tool',
    input: { query: 'synthetic note' },
    allowedScope: { sourceKinds: ['personal_record' as const] },
    resultLimit: 8,
    maxPayloadBytes: 65536,
    signal: new AbortController().signal,
  };
}
