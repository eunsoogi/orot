import { workflowFixture } from '../testSupport/publicWebWorkflowFixture';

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
