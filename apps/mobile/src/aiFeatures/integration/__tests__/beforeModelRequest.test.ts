import {
  providerSuccess,
  type LanguageModelProvider,
} from '@orot/model-runtime';
import { proposeConversationTemplate } from '../../../ragConversation/conversationTemplateProposal';
import { conversationReceiptSelection } from '../conversationReceiptSelection';
import type { SelectedAiResolution } from '../provider';
import { rememberHealthSummarySection } from '../rememberHealthSummarySection';
import {
  choice,
  fixture,
} from '../testSupport/conversationTemplateProposalFixture';

jest.mock('../conversationAnswerMemoryProviderOwner', () => ({
  conversationSaveOwner: () => ({ current: () => true }),
}));

/** What happened, in order: the question to the app and the model call. */
const events: string[] = [];
beforeEach(() => events.splice(0));
const ask = (answer: boolean) => () => {
  events.push('asked');
  return answer;
};
const reply = { text: '', toolCalls: [], finishReason: 'complete' as const };
const selected = () => {
  const provider = {
    kind: 'language-model',
    id: 'synthetic',
    capabilities: {},
    async generate() {
      events.push('model');
      return providerSuccess(reply);
    },
    async *stream() {
      events.push('model');
      yield providerSuccess({ type: 'completed', response: reply });
    },
    async searchPublicWeb() {
      events.push('model');
      return providerSuccess({});
    },
  } as unknown as LanguageModelProvider;
  return {
    status: 'ready',
    provider,
    option: { provider },
    modelId: 'synthetic',
    remoteProcessing: false,
  } as Extract<SelectedAiResolution, { status: 'ready' }>;
};

const calls = {
  generate: (provider: LanguageModelProvider) =>
    provider.generate({ messages: [] } as never),
  async stream(provider: LanguageModelProvider) {
    let last;
    for await (const result of provider.stream!({ messages: [] } as never))
      last = result;
    return last!;
  },
  searchPublicWeb: (provider: LanguageModelProvider) =>
    provider.searchPublicWeb!({} as never),
};
describe.each(Object.entries(calls))('%s', (_name, call) => {
  test('asks right before the request leaves', async () => {
    const { provider } = conversationReceiptSelection(selected(), {
      beforeModelRequest: ask(true),
    });
    await expect(call(provider)).resolves.toMatchObject({ ok: true });
    expect(events).toEqual(['asked', 'model']);
  });

  test('a refusal ends as a changed selection, without a request', async () => {
    const { provider } = conversationReceiptSelection(selected(), {
      beforeModelRequest: ask(false),
    });
    await expect(call(provider)).resolves.toMatchObject({
      ok: false,
      error: { code: 'invalid_provider' },
    });
    expect(events).toEqual(['asked']);
  });
});

test.each([true, false])(
  'the choice of a feature is a request too (allowed: %s)',
  async allowed => {
    const f = fixture(choice({ intent: 'ordinary' }));
    await proposeConversationTemplate({
      ...f.input,
      observer: { ...f.input.observer, beforeModelRequest: ask(allowed) },
    });
    expect(events).toEqual(['asked']);
    expect(f.generate).toHaveBeenCalledTimes(allowed ? 1 : 0);
  },
);

test('the choice of a part of a summary is a request too', async () => {
  const f = fixture(choice({ intent: 'ordinary' }));
  const lease = { id: 'synthetic', version: 1 };
  await rememberHealthSummarySection({
    question: 'Synthetic request',
    protectedRequest: false,
    signal: new AbortController().signal,
    loadData: jest.fn(),
    select: f.input.select as never,
    consent: f.input.consent,
    observer: {
      inputOrigin: 'composer',
      retentionRequestId: 'synthetic',
      retentionSession: lease,
      expectedConversationModel: {
        providerId: 'synthetic',
        modelId: 'synthetic',
      },
      reportBookmark: {
        lease,
        section: {
          current: () => true,
          signal: new AbortController().signal,
          confirmProtected: async () => true,
        },
      } as never,
      beforeModelRequest: ask(false),
    },
  });
  expect(events).toEqual(['asked']);
  expect(f.generate).not.toHaveBeenCalled();
});
