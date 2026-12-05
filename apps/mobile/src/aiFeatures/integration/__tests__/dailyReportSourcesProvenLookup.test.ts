import { createDailyReportIdentity } from '@orot/domain';
import { createDailyReportSourceResolver } from '../dailyReportSources';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { AiFeatureLocalData } from '../localData';
import type { createDailyReportFeature } from '../dailyReportFeature';

type Feature = ReturnType<typeof createDailyReportFeature>;
type Lookup = Awaited<ReturnType<Feature['lookup']>>;

const identity = createDailyReportIdentity('2035-01-01', 'UTC')!;
const source = {
  sourceKind: 'personal_record' as const,
  sourceId: 'synthetic-source',
  sourceRevision: 'r1',
  evidenceId: 'synthetic-source',
  evidenceRevision: 'r1',
  effectiveTime: null,
  reviewState: 'unreviewed' as const,
};
const saved = { status: 'saved', runId: 'run', revision: 1 } as Lookup;

function fixture(after: Lookup = saved) {
  const events: string[] = [];
  const lookup = jest.fn(async () => {
    events.push('lookup');
    return after;
  });
  const read = jest.fn(async () => {
    events.push('artifact');
    return {
      metadata: { type: 'daily_report' },
      sourceStatus: 'current',
      sources: [source],
      content: { hypotheses: [{ supportingEvidence: [source] }] },
    };
  });
  const data = {
    summaryArtifactDiscovery: async () => ({ read }),
  } as unknown as AiFeatureLocalData;
  const resolve = createDailyReportSourceResolver({
    data: async () => data,
    registry: new LocalEvidenceReferenceRegistry(),
    report: { lookup } as unknown as Feature,
  });
  return { resolve, events };
}

test('a just-proven saved revision replaces only the opening source proof', async () => {
  const { resolve, events } = fixture();
  const signal = new AbortController().signal;
  await expect(
    resolve(identity, 'run', 1, signal, undefined, saved),
  ).resolves.toEqual({ status: 'current', sources: [source] });
  // The artifact read is still followed by a fresh proof of the same revision.
  expect(events).toEqual(['artifact', 'lookup']);
});

test('without a proven revision the resolver keeps both proofs', async () => {
  const { resolve, events } = fixture();
  await resolve(identity, 'run', 1, new AbortController().signal);
  expect(events).toEqual(['lookup', 'artifact', 'lookup']);
});

test('a proven revision that is not the target stops before any read', async () => {
  const { resolve, events } = fixture();
  await expect(
    resolve(identity, 'run', 2, new AbortController().signal, undefined, saved),
  ).resolves.toEqual({ status: 'stale' });
  expect(events).toEqual([]);
});

test('a change after the artifact read is still rejected', async () => {
  const replaced = { status: 'saved', runId: 'other', revision: 2 } as Lookup;
  const { resolve } = fixture(replaced);
  await expect(
    resolve(identity, 'run', 1, new AbortController().signal, undefined, saved),
  ).resolves.toEqual({ status: 'stale' });
});
