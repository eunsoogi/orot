import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { canonicalHealthNumericInput } from '../../../conversationTools/healthContextToolInput';
import { guidedConversationPeriod } from '../../../conversationTools/guidedHealthPeriod';
import {
  healthContextFixture,
  window,
  signal,
} from '../testSupport/healthContextPersistenceFixture';
import { revalidateWithLocalDeletionGuard } from '../deletionAwareEvidence';
import { materialValues } from '../materialValues';

test('the tagged operation reads actual SQLite facts and retains the same source and permission boundaries', async () => {
  const f = await healthContextFixture(
    undefined,
    ':memory:',
    undefined,
    0,
    async repository => {
      for (const [index, amount] of [70, 72, 75, 77].entries())
        await repository.put('health_observation', {
          ...healthObservation(
            'body-' + index,
            'body_mass',
            '2026-10-0' + (index + 1) + 'T01:00:00Z',
          ),
          ingestedAt: window.toExclusive,
          value: { kind: 'quantity', amount, unit: 'kg' },
        });
    },
  );
  try {
    const original = createHealthContextTool(f.read, f.registry, 'rag');
    const typed = guidedConversationPeriod(original, false, true);
    const input = typed.parseInput({
      period: { mode: 'dates', fixedDates: window },
      topics: ['measurements'],
      numeric: {
        operation: 'both',
        comparison: {
          before: { fromDate: '2026-10-01', toDateExclusive: '2026-10-03' },
          after: { fromDate: '2026-10-03', toDateExclusive: '2026-10-05' },
        },
        threshold: {
          concept: 'body_mass',
          unit: 'kg',
          operator: 'gt',
          value: 73,
        },
      },
    });
    const compact = original.parseInput({
      window,
      topics: ['measurements'],
      numeric:
        'diff:2026-10-01,2026-10-03,2026-10-03,2026-10-05;count:body_mass,kg,gt,73',
    });
    expect(input).toBeDefined();
    expect(compact).toHaveProperty('numeric', expect.any(String));
    expect(input).toEqual(canonicalHealthNumericInput(compact));
    const request = {
      input: input!,
      operationRunId: 'synthetic',
      operationKey: 'measurement-calculation',
      allowedScope: { sourceKinds: ['personal_record' as const] },
      resultLimit: 8,
      maxPayloadBytes: 20_480,
      signal,
    };
    const result = await typed.search(request);
    const old = await original.search({ ...request, input: compact! });
    if ('status' in result || 'status' in old)
      throw Error('Expected real evidence');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.content).toBe(old.items[0]?.content);
    expect(
      JSON.parse(
        materialValues(result.items[0]!.content).replace(
          /^health_context: /u,
          '',
        ),
      ),
    ).toMatchObject({
      quantities: expect.arrayContaining([
        expect.objectContaining({
          concept: 'body_mass',
          unit: 'kg',
          requestedComparison: expect.objectContaining({
            before: expect.objectContaining({ mean: 71, recordedDays: 2 }),
            after: expect.objectContaining({ mean: 76, recordedDays: 2 }),
            difference: 5,
          }),
          thresholdDays: expect.objectContaining({
            matchingDays: 2,
            recordedDays: 4,
            operator: 'gt',
            value: 73,
            unit: 'kg',
          }),
        }),
      ]),
    });
    expect(
      await revalidateWithLocalDeletionGuard(
        result.items,
        signal,
        (refs, currentSignal) =>
          f.registry.revalidateEvidence(refs, currentSignal),
        ref => f.registry.resolve(ref),
      ),
    ).toBe(true);
    for (const scope of [
      {
        sourceKinds: ['personal_record' as const],
        sourceIds: ['not-authorized'],
      },
      { sourceKinds: ['external_medical' as const] },
    ]) {
      const rejected = await typed.search({ ...request, allowedScope: scope });
      if ('status' in rejected) throw Error('Expected rejected scope coverage');
      expect(rejected.items).toEqual([]);
    }
  } finally {
    f.close();
  }
});
