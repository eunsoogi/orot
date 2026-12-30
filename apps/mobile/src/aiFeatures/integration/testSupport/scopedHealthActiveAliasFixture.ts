import { canonicalFixture } from '../../../storage/testSupport/scopedDerivedCounterFixture';
import { reportObservation } from './dailyReportFailureStageFixtures';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import type { EvidenceSearchRequest } from '@orot/agent-runtime';
const scope = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-02T00:00:00Z',
  timeZone: 'UTC',
};
export const inside = {
  ...reportObservation,
  id: 'synthetic-scope-inside',
  effectiveAt: '2026-10-01T01:00:00Z',
  recordedAt: '2026-10-01T01:00:00Z',
  ingestedAt: '2026-10-01T01:00:00Z',
};
export const outside = {
  ...inside,
  id: 'synthetic-scope-outside',
  effectiveAt: '2026-10-03T01:00:00Z',
  recordedAt: '2026-10-03T01:00:00Z',
  ingestedAt: '2026-10-03T01:00:00Z',
};
export const changed = {
  ...inside,
  value: { kind: 'quantity' as const, amount: 83, unit: 'count/min' },
};
export const request = (signal: AbortSignal): EvidenceSearchRequest => ({
  operationRunId: 'synthetic',
  operationKey: 'exact-period',
  input: { topics: ['measurements'], window: scope, detail: 'daily' },
  allowedScope: { sourceKinds: ['personal_record'] },
  resultLimit: 1,
  maxPayloadBytes: 32768,
  signal,
});
export async function fixture() {
  const f = await canonicalFixture();
  try {
    await f.repository.put('health_observation', inside);
    await f.repository.put('health_observation', outside);
    return {
      sqlite: f,
      repository: f.repository,
      read: createHealthContextReader(f.database),
    };
  } catch (error) {
    f.close();
    throw error;
  }
}
