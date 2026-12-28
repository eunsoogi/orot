import type {
  EvidenceItem,
  EvidenceReference,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import * as execution from '../featureServiceExecution';
import {
  latestEffectiveTime,
  providerObservationEvidence,
} from '../providerObservationEvidence';
import { createHealthPatternToolSource } from '../healthPatternSharedTools';
import { localData } from '../testSupport/featureServiceFixtures';
import type { LocalHealthEvidenceRecord } from '../../../healthEvidence/localEvidenceRepository';

afterEach(() => jest.restoreAllMocks());

const timeRange = {
  fromInclusive: '2035-01-01T00:00:00.000Z',
  toExclusive: '2035-01-29T00:00:00.000Z',
};
const reference = (
  evidenceId: string,
  effectiveTime: string | null,
): EvidenceReference => ({
  sourceKind: 'personal_record',
  sourceId: evidenceId,
  sourceRevision: '1',
  evidenceId,
  evidenceRevision: '1',
  effectiveTime,
  reviewState: 'unknown',
  locator: { kind: 'synthetic' },
});
const item = (id: string, effectiveTime: string | null): EvidenceItem => ({
  ...reference(id, effectiveTime),
  content: 'Synthetic record.',
});

test('an undated entry is left out of the selected period and named as a gap', async () => {
  const actual = execution.toolsFor;
  const items = [item('dated', '2035-01-02T00:00:00.000Z'), item('none', null)];
  jest.spyOn(execution, 'toolsFor').mockImplementation(
    (...args) =>
      actual(...args).map((tool: EvidenceSearchTool): EvidenceSearchTool => ({
        ...tool,
        search: async request => ({
          items,
          conflicts: [],
          coverage: [
            {
              sourceKind: 'personal_record',
              searchedSourceIds: ['dated', 'none'],
              requestedTimeRange: request.allowedScope.timeRange,
              gaps: [],
              truncated: false,
              resultLimit: request.resultLimit,
              returnedCount: 2,
            },
          ],
        }),
      })) as unknown as ReturnType<typeof actual>,
  );
  const { tools } = await createHealthPatternToolSource(
    async () => localData([]).data,
  )({
    selected: {
      provider: { id: 'synthetic', capabilities: { toolCalling: true } },
      remoteProcessing: true,
    },
    registry: new LocalEvidenceReferenceRegistry(),
  });
  const request = {
    operationRunId: 'synthetic',
    operationKey: 'synthetic',
    input: { query: 'synthetic' },
    resultLimit: 8,
    maxPayloadBytes: 1024,
    signal: new AbortController().signal,
  };
  const search = tools.find(tool => tool.id === 'local-personal-records')!;
  const bounded = await search.search({
    ...request,
    allowedScope: { sourceKinds: ['personal_record'], timeRange },
  });
  expect(bounded).toMatchObject({
    items: [{ evidenceId: 'dated' }],
    coverage: [
      {
        returnedCount: 1,
        searchedSourceIds: ['dated'],
        truncated: true,
        gaps: ['undated_entries_not_in_requested_period'],
      },
    ],
  });
  // Without a period the shared read is unchanged.
  const open = await search.search({
    ...request,
    allowedScope: { sourceKinds: ['personal_record'] },
  });
  expect(open).toMatchObject({ items, coverage: [{ returnedCount: 2 }] });
});

test('a sensor summary read inside a period is dated by its latest member', () => {
  const registry = new LocalEvidenceReferenceRegistry();
  const rows = new Map<string, LocalHealthEvidenceRecord>();
  const items = ['2035-01-03T01:00:00.000Z', '2035-01-02T01:00:00.000Z'].map(
    (effectiveAt, index) => {
      const added = registry.add({
        reference: reference(`sample-${index}`, effectiveAt),
        content: 'Synthetic sample.',
        validate: async () => true,
        readSource: async () => ({ status: 'unavailable' }),
      });
      rows.set(added.evidenceId, {
        kind: 'health_observation',
        record: {
          id: `sample-${index}`,
          effectiveAt,
          recordedAt: effectiveAt,
          ingestedAt: effectiveAt,
          provenance: { origin: 'healthkit', sourceRecordIds: [] },
          reviewState: { status: 'unreviewed' },
          observationKind: 'measurement',
          concept: 'heart_rate',
          value: { kind: 'quantity', amount: 70 + index, unit: 'count/min' },
        },
      } as unknown as LocalHealthEvidenceRecord);
      return added;
    },
  );
  const project = (bounded: boolean) =>
    providerObservationEvidence(items, rows, registry, undefined, bounded);
  expect(project(true)).toMatchObject([
    { effectiveTime: '2035-01-03T01:00:00.000Z' },
  ]);
  expect(project(false)).toMatchObject([{ effectiveTime: null }]);
  expect(latestEffectiveTime([...items, item('none', null)])).toBeNull();
});
