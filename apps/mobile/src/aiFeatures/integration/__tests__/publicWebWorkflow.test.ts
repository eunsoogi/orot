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
