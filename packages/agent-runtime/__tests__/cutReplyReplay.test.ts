import { callModelWithEvidenceFreshness } from '../src/multiAgent/modelCallFreshness';
import type { RuntimeContext } from '../src/multiAgent/runtimeContext';
import { delta, providerCut, finished, replyWorkflow, windowFull } from './replyOutputLimitFixture';
import { operationJournalFixture } from './workflow-operation-journal-fixture';

const request = { messages: [{ role: 'user' as const, content: 'Synthetic input.' }] };

/** One model step of a saved answer. `restart` opens the app again before its checkpoint. */
function savedStep(replies: Parameters<typeof replyWorkflow>[0], extra: object = {}) {
  const { journal, records } = operationJournalFixture();
  const workflow = replyWorkflow(replies);
  const authorize = jest.fn(async () => 'authorized' as const);
  const options = {
    ...workflow.options,
    consent: { authorize },
    operationJournal: journal,
    execution: { ...workflow.options.execution, remoteProcessing: true },
    ...extra,
  };
  const open = () =>
    ({
      options,
      signal: new AbortController().signal,
      currentEvidence: { items: [], coverage: [], conflicts: [] },
      activeModelOperation: { operationKey: 'model', callIndex: 0 },
    }) as unknown as RuntimeContext<unknown>;
  const send = (context = open()) => callModelWithEvidenceFreshness(context, request);
  return { ...workflow, authorize, open, records, send };
}
const status = (records: ReturnType<typeof savedStep>['records'], call: number) =>
  records.get(`model:call-${call}`)?.state.status;

test('a cut output reply closes its record, and the second request asks for consent again', async () => {
  const step = savedStep([providerCut('first'), finished('valid')]);
  expect(await step.send()).toMatchObject({ status: 'response' });
  expect([status(step.records, 1), status(step.records, 2)]).toEqual(['completed', 'completed']);
  expect(step.authorize).toHaveBeenCalledTimes(2);
  const saved = step.records.get('model:call-1')!.state;
  // The cause is kept, the partial text is not.
  expect(JSON.stringify(saved)).toContain('cutReply');
  expect(JSON.stringify(saved)).not.toMatch(/first|\{\\"type/u);
});

test('a context refusal during a reply closes its record without a second dispatch, including reopen', async () => {
  const step = savedStep([[delta('{"type":'), windowFull], finished('valid')]);
  const outcome = { status: 'unavailable', errorCode: 'context_limit' };
  expect(await step.send()).toMatchObject(outcome);
  expect(status(step.records, 1)).toBe('completed');
  expect(status(step.records, 2)).toBeUndefined();
  const saved = step.records.get('model:call-1')!.state;
  expect(JSON.stringify(saved)).toContain('cutReply');
  expect(JSON.stringify(saved)).not.toMatch(/\{\\"type/u);
  expect(await step.send()).toMatchObject(outcome);
  expect(step.requests).toHaveLength(1);
  expect(step.authorize).toHaveBeenCalledTimes(1);
});

test.each([{}, { journalVerifiedModelDecisions: true }])(
  'an answer opened again reuses both saved replies %j',
  async (extra) => {
    const step = savedStep([providerCut('first'), providerCut('second')], extra);
    const outcome = await step.send();
    expect(outcome).toMatchObject({ status: 'unavailable', errorCode: 'output_length_limit' });
    expect(await step.send()).toMatchObject({
      status: 'unavailable',
      errorCode: 'output_length_limit',
    });
    expect(step.requests).toHaveLength(2);
  },
);

test('an answer closed after its cut reply sends only the second request', async () => {
  const step = savedStep([providerCut('first'), finished('valid')]);
  const closed = step.open();
  // The app ended before the second request was sent.
  closed.extraReplyRequestUsed = true;
  await step.send(closed);
  expect(step.requests).toHaveLength(1);
  expect(await step.send()).toMatchObject({ status: 'response' });
  expect(step.requests).toHaveLength(2);
});

test('an auxiliary check of a preview has no reply limit', async () => {
  const step = savedStep([finished('valid')]);
  const context = step.open();
  context.modelCallPurpose = 'preview_review';
  await step.send(context);
  expect(step.executions[0]).not.toHaveProperty('conversationReply');
});

test('Stop during the first reply sends nothing more', async () => {
  const step = savedStep([providerCut('first'), finished('valid')]);
  const control = new AbortController();
  const context = { ...step.open(), signal: control.signal };
  const work = step.send(context as never);
  await new Promise(setImmediate);
  control.abort();
  expect(await work).not.toMatchObject({ status: 'response' });
  expect(step.requests.length).toBeLessThanOrEqual(1);
});
