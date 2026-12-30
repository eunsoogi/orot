import { runMultiAgentWorkflow } from '../src';
import { makeOptions } from './multiAgent-evidence-freshness-fixture';
import { operationJournalFixture } from './workflow-operation-journal-fixture';

describe('multi-agent cancellation at model boundaries', () => {
  it('does not call the model when consent resolves after cancellation', async () => {
    let authorizeLate!: (decision: 'authorized') => void;
    let markAuthorizationStarted!: () => void;
    const authorization = new Promise<'authorized'>((resolve) => {
      authorizeLate = resolve;
    });
    const authorizationStarted = new Promise<void>((resolve) => {
      markAuthorizationStarted = resolve;
    });
    const authorize = jest.fn(() => {
      markAuthorizationStarted();
      return authorization;
    });
    const { options, generate } = makeOptions(authorize);
    const controller = new AbortController();
    const pending = runMultiAgentWorkflow(options, { signal: controller.signal });

    await authorizationStarted;
    controller.abort();
    const result = await pending;
    authorizeLate('authorized');
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(result.status).toBe('cancelled');
    expect(generate).not.toHaveBeenCalled();
  });
});

test('a refused journal completion is not reported as a model setting problem', async () => {
  const { options, generate } = makeOptions(async () => 'authorized');
  const { journal, records } = operationJournalFixture();
  const complete = jest
    .fn<ReturnType<typeof journal.complete>, Parameters<typeof journal.complete>>()
    .mockResolvedValue(false);
  const acknowledge = jest.fn(async () => true);
  const result = await runMultiAgentWorkflow({
    ...options,
    operationJournal: {
      ...journal,
      complete,
      steering: {
        enqueue: async () => true,
        list: async () => [],
        bind: async (_operation, request) => request,
        acknowledge,
      },
    },
  });
  expect(result).toMatchObject({ status: 'unavailable', providerErrorCode: 'internal_error' });
  expect(generate).toHaveBeenCalledTimes(1);
  expect(complete).toHaveBeenCalledTimes(1);
  expect(acknowledge).not.toHaveBeenCalled();
  const rejected = complete.mock.calls[0]?.[0].operationId;
  expect(rejected).toEqual(expect.any(String));
  expect(records.get(rejected ?? '')?.state.status).toBe('pending');
  expect([...records.values()].some(({ state }) => state.status === 'completed')).toBe(false);
});
