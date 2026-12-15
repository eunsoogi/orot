import { conversationSummaryRequest, createConversationSummarizer } from '../src';
import { syntheticTurns } from './conversationContext-fixtures';
import { makeProvider } from './multiAgent-external-evidence-fixtures';

function setup(outputs: string[], decision: 'authorized' | 'renewal_required' = 'authorized') {
  const { provider, generate, requests } = makeProvider(outputs);
  const consent = { authorize: jest.fn(async () => decision) };
  const execution = {
    operationRunId: 'synthetic-context-run',
    providerId: provider.id,
    modelId: 'selected-model',
    recipient: 'selected-account',
    remoteProcessing: true,
    allowedScope: { sourceKinds: [] },
    budget: {
      maxModelCalls: 1,
      maxToolCalls: 0,
      maxResearchCycles: 0,
      maxPayloadBytes: 64 * 1024,
      maxOutputTokens: 512,
      timeoutMs: 5000,
      maxEvidenceItems: 0,
    },
  };
  const summarize = createConversationSummarizer({ provider, execution, consent });
  return { summarize, generate, requests, consent };
}

const input = { turns: syntheticTurns(3) };

test('summarizes through the selected provider after per-call authorization', async () => {
  const f = setup(['  Synthetic summary.  ']);
  expect(await f.summarize(input, new AbortController().signal)).toEqual({
    status: 'summary',
    text: 'Synthetic summary.',
  });
  expect(f.consent.authorize).toHaveBeenCalledTimes(1);
  expect(f.generate).toHaveBeenCalledTimes(1);
  expect(f.requests[0]).toEqual(conversationSummaryRequest(input));
});

test('sends only eligible turn text and the route summary, with no tools or sources', () => {
  const request = conversationSummaryRequest({
    previousSummary: 'Earlier summary.',
    turns: input.turns,
  });
  expect(request.tools).toBeUndefined();
  const message = request.messages[1]!;
  expect(message.role).toBe('user');
  const data = JSON.parse('content' in message ? (message.content as string) : '');
  expect(Object.keys(data)).toEqual(['previousSummary', 'turns']);
  expect(data.turns[0]).toEqual({
    createdAt: input.turns[0]!.createdAt,
    question: input.turns[0]!.question,
    answer: input.turns[0]!.answer,
  });
});

test('a declined authorization sends no request', async () => {
  const f = setup(['unused'], 'renewal_required');
  expect(await f.summarize(input, new AbortController().signal)).toEqual({ status: 'declined' });
  expect(f.generate).not.toHaveBeenCalled();
});

test('a cancelled call sends no request', async () => {
  const f = setup(['unused']);
  const controller = new AbortController();
  controller.abort();
  expect(await f.summarize(input, controller.signal)).toEqual({ status: 'cancelled' });
  expect(f.generate).not.toHaveBeenCalled();
});

test('a failed or empty response is reported without its text', async () => {
  expect(await setup([]).summarize(input, new AbortController().signal)).toEqual({
    status: 'failed',
  });
  expect(await setup(['   ']).summarize(input, new AbortController().signal)).toEqual({
    status: 'unusable',
  });
});
