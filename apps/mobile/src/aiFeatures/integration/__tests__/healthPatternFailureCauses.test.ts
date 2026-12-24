import {
  providerFailure,
  providerSuccess,
  type LanguageModelResponse,
} from '@orot/model-runtime';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { t } from '../../../i18n';
import { getRagConversationFailureCopy } from '../../../ragConversation/copy';
import {
  modelReply,
  modelToolCall,
  observedHealthPatternTools,
} from '../testSupport/healthPatternToolsFixture';
import { selectedPatternServiceFixture } from '../testSupport/selectedPatternServiceFixture';

type Fixture = ReturnType<typeof selectedPatternServiceFixture>;
const chosen = { presentation: 'difference-first' };
const raw = (text: string) =>
  providerSuccess<LanguageModelResponse>({
    text,
    toolCalls: [],
    finishReason: 'complete',
  });
const recordsText = t('ragConversation.failureRetrieval');

async function run(
  remote: boolean,
  arrange: (f: Fixture) => void,
  tools = observedHealthPatternTools().source,
) {
  const f = selectedPatternServiceFixture(remote, { toolCalling: true, tools });
  arrange(f);
  expect(f.prepare()).toBe(true);
  return {
    f,
    outcome: await f.service.launch(f.question, {
      signal: f.signal,
      isCurrent: f.isCurrent,
    }),
  };
}

/** Each cause names itself. Only a failed read may blame the stored records,
 * and a model on the device and a remote one say the same. */
describe.each([false, true])('remote model: %s', remote => {
  const expectText = (
    outcome: Awaited<ReturnType<typeof run>>['outcome'],
    text: string,
  ) => {
    if (outcome.status !== 'failed') throw Error(outcome.status);
    expect(getRagConversationFailureCopy(outcome.kind)).toBe(text);
  };

  test('stored records that cannot be read', async () => {
    const failed = await run(remote, f =>
      f.reads.mockResolvedValue({ status: 'failed' } as never),
    );
    expectText(failed.outcome, recordsText);
    expect(failed.f.generate).not.toHaveBeenCalled();
    const threw = await run(remote, f =>
      f.reads.mockRejectedValue(new Error('synthetic')),
    );
    expectText(threw.outcome, recordsText);
  });

  test('a local tool store that cannot be opened', async () => {
    const { outcome } = await run(
      remote,
      () => {},
      async () => {
        throw new Error('synthetic');
      },
    );
    expectText(outcome, recordsText);
  });

  test('a record read of the model that failed', async () => {
    const observed = observedHealthPatternTools();
    const { outcome } = await run(
      remote,
      f =>
        f.generate.mockResolvedValue(
          modelToolCall(appDataReads.personal, 'synthetic'),
        ),
      async input => {
        const shared = await observed.source(input);
        return {
          ...shared,
          tools: shared.tools.map(tool => ({
            ...tool,
            search: async () => {
              throw new Error('synthetic');
            },
          })),
        };
      },
    );
    expectText(outcome, recordsText);
  });

  test('records that can no longer be checked are unread, not changed', async () => {
    const { outcome } = await run(remote, f => {
      const read = f.reads.getMockImplementation()!;
      f.reads.mockImplementation(async (plan, scope) => ({
        ...(await read(plan, scope)),
        reproveScope: async () => false,
        reproveSourceOwner: async () => false,
      }));
    });
    expectText(outcome, recordsText);
  });

  test('an answer the app cannot parse', async () => {
    const { outcome } = await run(remote, f =>
      f.generate.mockResolvedValue(raw('{"type":"result","value":')),
    );
    expectText(outcome, t('ragConversation.failureProviderResponseMalformed'));
  });

  test.each([
    [
      'an evidence ID of another source',
      { type: 'result', value: chosen, citations: ['other-owner-receipt'] },
    ],
    [
      'an added sentence',
      { type: 'result', value: { ...chosen, note: 'Synthetic sentence.' } },
    ],
    [
      'an unknown way of showing it',
      { type: 'result', value: { presentation: 'synthetic-chart' } },
    ],
  ])('an answer refused for %s', async (_name, answer) => {
    const { outcome } = await run(remote, f =>
      f.generate.mockResolvedValue(modelReply(answer)),
    );
    expectText(outcome, t('ragConversation.failureValidation'));
  });

  test('records that changed while the answer was made', async () => {
    const { f, outcome } = await run(remote, fixture =>
      fixture.generate.mockImplementation(async () => {
        fixture.revoke();
        return modelReply({ type: 'result', value: chosen });
      }),
    );
    expect(f.generate).toHaveBeenCalledTimes(1);
    expectText(outcome, t('ragConversation.failureStaleEvidence'));
  });

  test('an answer that stopped', async () => {
    const { outcome } = await run(remote, f =>
      f.generate.mockResolvedValue(
        providerFailure({
          code: 'response_stalled',
          message: 'synthetic',
          retryable: true,
        }),
      ),
    );
    expectText(outcome, t('ragConversation.failureAnswerStalled'));
  });

  test('a cause the app cannot tell', async () => {
    const { outcome } = await run(remote, f => {
      f.selectedAi
        .mockImplementationOnce(f.selectedAi.getMockImplementation()!)
        .mockRejectedValue(new Error('synthetic'));
    });
    expectText(outcome, t('ragConversation.failureValidation'));
  });
});

test.each([
  ['unavailable', 'ragConversation.failureValidation'],
  ['stale_evidence', 'ragConversation.failureStaleEvidence'],
] as const)('a result whose save ended with %s', async (saved, key) => {
  const f = selectedPatternServiceFixture();
  f.prepare();
  const outcome = await f.service.launch(f.question, {
    signal: f.signal,
    isCurrent: f.isCurrent,
    publish: async () => saved,
  });
  if (outcome.status !== 'failed') throw Error(outcome.status);
  expect(getRagConversationFailureCopy(outcome.kind)).toBe(t(key));
});
