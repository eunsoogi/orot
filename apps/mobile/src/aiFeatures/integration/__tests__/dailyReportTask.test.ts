import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { createDailyReportTask } from '../dailyReportTask';
import { prepareDailyReportTaskEvidence } from '../dailyReportTaskEvidence';
import { runDailyReportTask } from '../dailyReportTaskRun';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';

test('the Daily writer returns existing indexes, and the app attaches exactly the corresponding sources', () => {
  const task = createDailyReportTask({
    reportContext: {
      localDate: '2035-01-01',
      timeZone: 'UTC',
      generationCutoff: '2035-01-01T12:00:00Z',
    },
    facts: () => [
      {
        fact: { role: 'evidence', text: 'Current measurement' },
        evidenceIds: ['daily-current'],
      },
      {
        fact: { role: 'evidence', text: 'Historical comparison' },
        evidenceIds: ['daily-history'],
      },
      { fact: { role: 'guidance', text: 'Uncited guidance' }, evidenceIds: [] },
      {
        fact: {
          role: 'evidence',
          text: 'Deferred document',
          undeliveredDocumentEvidence: true,
        },
        evidenceIds: [],
      },
    ],
    allowAnalysis: () => true,
  });
  const input = {
    request: 'Daily report',
    evidence: { items: [], coverage: [], conflicts: [] },
  };
  expect(task.validateResult({ indexes: [0], analysis: null }, input)).toEqual({
    status: 'valid',
    value: { indexes: [0], analysis: [] },
  });
  expect(
    task.embeddedResultCitationIds?.({ indexes: [0], analysis: null }),
  ).toEqual(['daily-current']);
  expect(task.embeddedResultCitationIds?.({ indexes: [1, 0] })).toEqual([
    'daily-history',
    'daily-current',
  ]);
  expect(task.validateResult({ indexes: [3] }, input).status).toBe('invalid');
  expect(task.embeddedResultCitationIds?.({ indexes: [5] })).toBeUndefined();
  expect(JSON.stringify(task.createMessages(input))).toContain('daily-current');
  expect(task.systemPrompt).toContain('Do not echo evidence IDs');
  expect(task.citationsCoverResult?.({ indexes: [0], analysis: [] }, [])).toBe(
    false,
  );
});

test.each(['local', 'mutated', 'remote', 'denied'] as const)(
  'the selected Daily graph attaches only current original sources (%s)',
  async mode => {
    const remote = mode === 'remote' || mode === 'denied';
    const first = {
      source: 'health_observation',
      recordId: 'current-measurement',
      revision: 'same-day-r1',
      occurrence: { startInclusive: '2035-01-01T03:20:00Z' },
      ingestedAt: '2035-01-01T03:20:00Z',
    };
    const second = {
      ...first,
      recordId: 'historical-measurement',
      occurrence: { startInclusive: '2034-12-29T03:20:00Z' },
      contextRole: 'personal_baseline' as const,
    };
    const snapshot = { revision: 'snapshot-1', records: [first, second] };
    let changed = false;
    const reprove = jest.fn(async () =>
      changed
        ? {
            ...snapshot,
            records: [{ ...first, revision: 'changed-after-offer' }, second],
          }
        : snapshot,
    );
    const seed = prepareDailyReportTaskEvidence({
      snapshot,
      facts: [
        {
          fact: { text: 'Current measurement: 70 kg.', role: 'evidence' },
          sources: [first],
        },
        {
          fact: {
            text: 'Prior compatible measurement: 68 kg.',
            role: 'evidence',
          },
          sources: [second],
        },
      ],
      current: () => true,
      reprove,
    });
    if (!seed) throw new Error('Missing checked fact mapping.');
    const provider = new InMemoryFakeLanguageModelProvider({
      capabilities: { streaming: false },
      response: {
        text: JSON.stringify({ type: 'result', value: { indexes: [0] } }),
        toolCalls: [],
        finishReason: 'complete',
      },
    });
    const send = provider.generate.bind(provider);
    const generate = jest
      .spyOn(provider, 'generate')
      .mockImplementation(async (...args) => {
        const response = await send(...args);
        changed = mode === 'mutated';
        return response;
      });
    const authorize = jest.fn(async () =>
      mode === 'denied'
        ? ('renewal_required' as const)
        : ('authorized' as const),
    );
    const result = await runDailyReportTask({
      selected: selectedTextProvider(provider, remote),
      runId: 'daily-indexed-fixture',
      signal: new AbortController().signal,
      reportContext: {
        localDate: '2035-01-01',
        timeZone: 'UTC',
        generationCutoff: '2035-01-01T12:00:00Z',
      },
      includesSystemCalendar: remote,
      includesMeals: remote,
      current: () => true,
      evidence: seed,
      allowAnalysis: () => true,
      tools: [],
      consent: { authorize },
    });
    if (!result)
      throw new Error('Daily report owner unexpectedly unavailable.');
    if (remote) {
      expect(authorize).toHaveBeenCalledTimes(1);
      expect(authorize).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: provider.id,
          modelId: 'synthetic',
          consentScope: expect.objectContaining({
            purpose: 'daily_report',
            dataCategories: expect.arrayContaining([
              'health_records',
              'calendar_plans',
              'meal_records',
            ]),
          }),
        }),
      );
    } else expect(authorize).not.toHaveBeenCalled();
    const selected = seed.facts[0]!.evidenceIds[0]!;
    if (mode === 'mutated') {
      expect(result.status).toBe('stale_evidence');
    } else if (mode === 'denied') {
      expect(result.status).toBe('consent_required');
    } else {
      expect(result).toMatchObject({
        status: 'result',
        value: { indexes: [0], analysis: [] },
        citations: [expect.objectContaining({ evidenceId: selected })],
      });
      expect(seed.sourcesByAlias.get(selected)).toEqual([first]);
    }
    expect(generate).toHaveBeenCalledTimes(mode === 'denied' ? 0 : 1);
    expect(reprove).toHaveBeenCalled();
  },
);
