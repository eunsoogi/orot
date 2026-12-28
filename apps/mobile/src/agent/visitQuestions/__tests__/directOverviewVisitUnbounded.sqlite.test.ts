import { utf8ByteLength } from '@orot/agent-runtime';
import { medicationDefinition } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createExecutionConsentRegistry } from '../../execution/consentRegistry';
import { visitBaseConsentScope } from '../../execution/inferenceConsentScopes';
import { analysisWorkflowBudget } from '../../evidenceWorkflowBudget';
import { prepareDirectOverviewVisitEvidence } from '../directOverviewVisitEvidence';
import {
  createVisitQuestionTaskResponder,
  type VisitQuestionEvidenceItem,
} from '../taskContract';
import { visitHealthFixture } from '../testSupport/healthContextFixture';
import { makeProvider } from '../testSupport/workflowFixtures';
import { now } from '../testSupport/persistenceFixtures';

test('direct Visit prefetch keeps a dense material topic under the same unbounded report owner', async () => {
  jest.useFakeTimers({ now: new Date(now) });
  const f = await visitHealthFixture('sleep');
  try {
    const date = '2026-10-02T04:00:00.000Z';
    // Every schedule is material, not a catalog-only profile that the
    // shared projection may safely omit.
    for (let index = 0; index < 100; index++) {
      const id = 'synthetic-prefetch-medication-' + index;
      await f.records.put('medication_definition', {
        ...medicationDefinition(id, date),
        medicationConceptIdentifier: 'HKMedicationConceptIdentifier.' + id,
        displayText: '합성약품' + index + ' ' + '조사용'.repeat(80),
      });
    }
    const tool = f.prepared.overviewHealthContextTool!;
    const signal = new AbortController().signal;
    const budget = analysisWorkflowBudget({});
    const scope = { sourceKinds: ['personal_record'] as const };
    const input = tool.parseInput({ days: 30, detail: 'summary' })!;
    const bounded = await tool.search({
      operationRunId: 'synthetic-bounded-control',
      operationKey: 'overview-visit-health-period',
      allowedScope: scope,
      input,
      resultLimit: 5,
      maxPayloadBytes: budget.maxPayloadBytes,
      signal,
    });
    if ('status' in bounded) throw new Error('Expected bounded read');
    const isMedication = (item: { content: string }) =>
      item.content.includes('"topic":"medications"');
    expect(bounded.items.some(isMedication)).toBe(false);
    expect(bounded.coverage.flatMap(row => row.gaps)).toContain(
      'period_detail_exceeds_payload_limit_choose_fewer_topics_or_summary',
    );
    const search = jest.fn(tool.search);
    const { provider, requests } = makeProvider([]);
    const result = await prepareDirectOverviewVisitEvidence(
      {
        execution: {
          operationRunId: 'synthetic-unbounded-prefetch',
          providerId: provider.id,
          modelId: 'synthetic-model',
          recipient: 'on-device',
          remoteProcessing: false,
          consentScope: visitBaseConsentScope(false),
          allowedScope: scope,
          budget,
        },
        provider,
        request: '진료 질문을 만들어 주세요.',
        task: createVisitQuestionTaskResponder(),
        initialEvidence: { items: [], coverage: [], conflicts: [] },
        tools: [{ ...tool, search }],
        consent: createExecutionConsentRegistry(async () => false),
        revalidateEvidence: async references =>
          f.prepared.revalidateEvidence(
            references as readonly VisitQuestionEvidenceItem[],
          ),
      },
      signal,
    );
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') throw new Error('Expected direct prefetch');
    const medication = result.batch.items.find(isMedication);
    expect(medication).toBeDefined();
    expect(utf8ByteLength(medication!.content)).toBeGreaterThan(
      budget.maxPayloadBytes,
    );
    expect(result.batch.coverage.flatMap(row => row.gaps)).not.toContain(
      'period_detail_exceeds_payload_limit_choose_fewer_topics_or_summary',
    );
    expect(search).toHaveBeenCalledTimes(1);
    expect(search.mock.calls[0]![0]).toMatchObject({
      allowedScope: scope,
      executionLimits: 'unbounded',
      maxPayloadBytes: budget.maxPayloadBytes,
      resultLimit: 5,
    });
    expect(requests).toEqual([]);
  } finally {
    f.close();
    jest.useRealTimers();
  }
});

test.each([
  'missing_personal_record',
  'narrowed_source_ids',
  'narrowed_time_range',
  'missing_health_category',
] as const)(
  'skips direct Overview prefetch when scope or consent excludes general health records (%s)',
  async mode => {
    jest.useFakeTimers({ now: new Date(now) });
    const f = await visitHealthFixture('sleep');
    try {
      const search = jest.fn(f.prepared.overviewHealthContextTool!.search);
      const { provider } = makeProvider([]);
      const scopes = {
        missing_personal_record: { sourceKinds: ['reviewed_memory'] as const },
        narrowed_source_ids: {
          sourceKinds: ['personal_record'] as const,
          sourceIds: ['only-one'],
        },
        narrowed_time_range: {
          sourceKinds: ['personal_record'] as const,
          timeRange: {
            fromInclusive: '2026-10-01T00:00:00Z',
            toExclusive: '2026-10-02T00:00:00Z',
          },
        },
        missing_health_category: { sourceKinds: ['personal_record'] as const },
      };
      const consentScope =
        mode === 'missing_health_category'
          ? {
              ...visitBaseConsentScope(false),
              dataCategories: ['appointments'] as const,
            }
          : visitBaseConsentScope(false);
      const result = await prepareDirectOverviewVisitEvidence(
        {
          execution: {
            operationRunId: 'synthetic-scope-check',
            providerId: provider.id,
            modelId: 'synthetic-model',
            recipient: 'synthetic-remote',
            remoteProcessing: true,
            consentScope,
            allowedScope: scopes[mode],
            budget: analysisWorkflowBudget({}),
          },
          provider,
          request: '진료 질문을 만들어 주세요.',
          task: createVisitQuestionTaskResponder(),
          initialEvidence: { items: [], coverage: [], conflicts: [] },
          tools: [{ ...f.prepared.overviewHealthContextTool!, search }],
          consent: createExecutionConsentRegistry(async () => false),
          revalidateEvidence: async () => true,
        },
        new AbortController().signal,
      );
      expect(result).toEqual({ status: 'unavailable' });
      expect(search).not.toHaveBeenCalled();
    } finally {
      f.close();
      jest.useRealTimers();
    }
  },
);
