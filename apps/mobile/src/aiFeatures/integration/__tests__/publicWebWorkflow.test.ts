import { runDiseaseHypothesisAnalysis } from '../../../diseaseHypotheses/task';
import { providerFailure, providerSuccess } from '@orot/model-runtime';
import type { ProviderError } from '@orot/model-runtime';
import { publicSearchNotice } from '../defaultPublicSearch';
import { workflowFixture } from '../testSupport/publicWebWorkflowFixture';
import {
  staySilent,
  throughSilence,
  useVirtualTime,
} from '../testSupport/silentReply';
import { publicResponse } from '../testSupport/publicWebEvidenceTestSupport';

afterEach(() => jest.useRealTimers());

test('a search that returns after ten minutes is used and cited in the answer', async () => {
  useVirtualTime();
  const run = workflowFixture();
  run.search.mockImplementationOnce(async () => {
    await staySilent('first', 'first');
    return providerSuccess(publicResponse);
  });
  const result = await throughSilence(
    run.services.sendRagMessage('Compare my record with public sources.', []),
  );
  if (result.status !== 'answer') throw new Error(JSON.stringify(result));
  expect(result.citations.map(reference => reference.sourceKind)).toEqual(
    expect.arrayContaining(['reviewed_memory', 'external_medical']),
  );
  expect(result.answer).not.toContain(publicSearchNotice('unavailable'));
  expect(run.search).toHaveBeenCalledTimes(1);
});

test.each<[string, Partial<ProviderError>]>([
  ['offline', { code: 'provider_unavailable', connectivity: 'offline' }],
  ['a refusal', { code: 'safety_refusal' }],
  ['an error of the provider', { code: 'internal_error' }],
])(
  'a slow search that fails by %s leaves its note and the answer goes on',
  async (_cause, error) => {
    useVirtualTime();
    const run = workflowFixture();
    run.search.mockImplementationOnce(async () => {
      await staySilent('first', 'first');
      return providerFailure({
        code: 'internal_error',
        message: 'synthetic',
        retryable: false,
        ...error,
      });
    });
    const result = await throughSilence(
      run.services.sendRagMessage('Compare my record with public sources.', []),
    );
    expect(result).toMatchObject({
      status: 'answer',
      answer: expect.stringContaining(publicSearchNotice('unavailable')),
    });
    expect(run.search).toHaveBeenCalledTimes(1);
  },
);

test('disease analysis executes the public lookup before its model workflow', async () => {
  const runner = jest.fn(
    async (options: Parameters<typeof runDiseaseHypothesisAnalysis>[0]) => {
      expect(options.initialEvidence.items[0]?.sourceId).toBe('public-web');
      return {
        status: 'incomplete_inventory' as const,
        reason: 'unavailable' as const,
      };
    },
  );
  const run = workflowFixture(true, runner);
  await run.services.generateDiseaseHypotheses();
  expect(run.search).toHaveBeenCalledTimes(1);
  expect(runner).toHaveBeenCalledTimes(1);
  const settings = run.settings!;
  expect(settings.readGrant.mock.calls).toEqual([
    ['conversation', 'public-web'],
    ['conversation', 'public-web'],
    ['conversation', 'public-web'],
  ]);
  const webRequests = settings.authorize.mock.calls
    .map(([request]) => request)
    .filter(request => request.consentScope?.purpose === 'public_web_search');
  expect(webRequests).toHaveLength(3);
  for (const request of webRequests) {
    expect(request).toMatchObject({
      providerId: settings.identity.providerId,
      modelId: settings.identity.modelId,
      recipient: settings.identity.recipient,
      allowedScope: {
        sourceKinds: ['external_medical'],
        sourceIds: ['public-web'],
      },
    });
    expect(settings.port.isAuthorizationCurrent?.(request)).toBe(true);
  }
  expect(run.search.mock.invocationCallOrder[0]).toBeLessThan(
    runner.mock.invocationCallOrder[0]!,
  );
});

test('denied search still returns the local analysis with a visible limitation', async () => {
  const runner = jest.fn(
    async (options: Parameters<typeof runDiseaseHypothesisAnalysis>[0]) => {
      expect(options.initialEvidence.items).toEqual([]);
      expect(
        options.tools.every(tool => tool.sourceKind !== 'external_medical'),
      ).toBe(true);
      return {
        status: 'workflow' as const,
        result: {
          status: 'result' as const,
          value: {
            hypotheses: [
              {
                title: '로컬 결과',
                summary: '기록 요약',
                uncertainty: '확인 필요',
                missingData: [],
                supportingEvidence: [],
                contraryEvidence: [],
              },
            ],
          },
          citations: [],
          coverage: [],
          checkpoint: {} as never,
        },
      };
    },
  );
  const run = workflowFixture(false, runner);
  const result = await run.services.generateDiseaseHypotheses();
  expect(run.search).not.toHaveBeenCalled();
  if (result.status !== 'workflow' || result.result.status !== 'result')
    throw new Error('Expected local result');
  expect(result.result.value.hypotheses[0]?.summary).toBe('기록 요약');
  expect(result.result.value.hypotheses[0]?.missingData.join(' ')).toContain(
    '동의를 확인하지 못해',
  );
});

test.each(['withdrawn', 'wrong-recipient'] as const)(
  'the Disease lookup sends nothing with a %s Settings grant',
  async grant => {
    const runner = jest.fn(
      async (options: Parameters<typeof runDiseaseHypothesisAnalysis>[0]) => {
        expect(options.initialEvidence.items).toEqual([]);
        expect(
          options.tools.some(tool => tool.id === 'public-web-search'),
        ).toBe(false);
        return {
          status: 'incomplete_inventory' as const,
          reason: 'unavailable' as const,
        };
      },
    );
    const run = workflowFixture(true, runner, grant);
    await run.services.generateDiseaseHypotheses();
    expect(runner).toHaveBeenCalledTimes(1);
    expect(run.settings!.readGrant).toHaveBeenCalledTimes(
      grant === 'withdrawn' ? 2 : 1,
    );
    expect(run.search).not.toHaveBeenCalled();
    expect(run.literature.search).not.toHaveBeenCalled();
  },
);

test('real feature orchestration combines default web search and a local tool within four model calls', async () => {
  const run = workflowFixture();
  const result = await run.services.sendRagMessage(
    'Compare my record with general public web sources.',
    [],
  );
  expect(result.status).toBe('answer');
  if (result.status !== 'answer')
    throw new Error('Expected a grounded workflow result');
  expect(result.answer).toContain('공개 웹자료를 바탕으로 AI가 정리한 설명');
  expect(result.citations.map(reference => reference.sourceKind)).toEqual(
    expect.arrayContaining(['reviewed_memory', 'external_medical']),
  );
  expect(run.generate).toHaveBeenCalledTimes(2);
  expect(run.search).toHaveBeenCalledTimes(1);
  expect(run.generate.mock.calls.length + run.search.mock.calls.length).toBe(3);
  expect(run.search).toHaveBeenCalledWith(
    {
      query:
        'General public health information about: general health. Guidelines, associations, possible explanations and limitations.',
    },
    { signal: expect.anything() },
  );
  expect(run.literature.search).not.toHaveBeenCalled();
  expect(
    run.authorize.mock.calls.filter(
      ([request]) => request.consentScope?.purpose === 'public_web_search',
    ),
  ).toHaveLength(1);
});

test('denied public-query permission preserves the local answer without switching destination or model', async () => {
  const run = workflowFixture(false);
  const result = await run.services.sendRagMessage(
    'Compare my record with public sources.',
    [],
  );
  expect(result.status).toBe('answer');
  if (result.status !== 'answer') throw new Error('Expected local answer');
  expect(result.answer).toContain('공개 웹검색 동의를 확인하지 못해');
  expect(run.search).not.toHaveBeenCalled();
  expect(run.literature.search).not.toHaveBeenCalled();
  expect(run.generate).toHaveBeenCalledTimes(2);
});

test('a failed public lookup does not alone interrupt the local conversation turn', async () => {
  const run = workflowFixture();
  run.search.mockRejectedValueOnce(
    new Error('Synthetic public lookup failure'),
  );
  const result = await run.services.sendRagMessage(
    'Compare my record with public sources.',
    [],
  );
  expect(result.status).toBe('answer');
  expect(run.search).toHaveBeenCalledTimes(1);
  expect(run.generate).toHaveBeenCalledTimes(2);
});
test('a failed Disease preflight retains web only with a current Settings grant', async () => {
  const runner = jest.fn(
    async (options: Parameters<typeof runDiseaseHypothesisAnalysis>[0]) => {
      expect(options.tools.some(tool => tool.id === 'public-web-search')).toBe(
        true,
      );
      expect(options.initialEvidence.items).toEqual([]);
      return {
        status: 'incomplete_inventory' as const,
        reason: 'unavailable' as const,
      };
    },
  );
  const run = workflowFixture(true, runner);
  run.search.mockRejectedValueOnce(Error('Synthetic preflight failure'));
  await run.services.generateDiseaseHypotheses();
  expect(runner).toHaveBeenCalledTimes(1);
  expect(run.search).toHaveBeenCalledTimes(1);
  expect(run.settings!.readGrant).toHaveBeenCalledTimes(3);
});

test.each(['withdrawn', 'changed-recipient', 'wrong-purpose'] as const)(
  'the next actual Disease model request omits web after a %s grant',
  async state => {
    const run = workflowFixture(
      true,
      runDiseaseHypothesisAnalysis,
      state,
      true,
    );
    const outcome = await run.services.generateDiseaseHypotheses();
    expect(run.generate.mock.calls).toHaveLength(2);
    expect(JSON.stringify(run.generate.mock.calls[1]?.[0].messages)).toContain(
      '101 mg/dL',
    );
    expect(outcome).toMatchObject({
      status: 'workflow',
      result: {
        status: 'result',
        citations: [expect.objectContaining({ sourceKind: 'personal_record' })],
      },
    });
    for (const [request] of run.generate.mock.calls)
      expect(
        request.tools?.some(tool => tool.name === 'public-web-search') ?? false,
      ).toBe(false);
    expect(run.settings!.readGrant).toHaveBeenCalledTimes(
      state === 'wrong-purpose' ? 1 : 2,
    );
    expect(run.search).not.toHaveBeenCalled();
    expect(run.literature.search).not.toHaveBeenCalled();
  },
);
test.each(['withdrawn', 'current'] as const)(
  'the final Disease offer rechecks web independently of Europe PMC (%s web grant)',
  async state => {
    const runner = jest.fn(
      async (options: Parameters<typeof runDiseaseHypothesisAnalysis>[0]) => {
        const ids = options.tools.map(tool => tool.id);
        expect(ids).toContain('europe-pmc-publication-search');
        expect(ids.includes('public-web-search')).toBe(state === 'current');
        return {
          status: 'incomplete_inventory' as const,
          reason: 'unavailable' as const,
        };
      },
    );
    const run = workflowFixture(true, runner, state, false, true);
    run.search.mockRejectedValueOnce(Error('Synthetic transient web error'));
    await run.services.generateDiseaseHypotheses();
    expect(runner).toHaveBeenCalledTimes(1);
    expect(run.search).toHaveBeenCalledTimes(state === 'current' ? 1 : 0);
    expect(run.literature.search).not.toHaveBeenCalled();
    expect(
      run.settings!.readGrant.mock.calls.filter(
        ([, domain]) => domain === 'medical-search',
      ),
    ).toHaveLength(2);
  },
);
