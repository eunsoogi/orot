import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { syntheticApiHttp } from '../../providers/apiKey/testSupport/syntheticApiHttp';
import { screen } from '@testing-library/react-native';
import {
  InMemoryFakeLanguageModelProvider,
  type LanguageModelProvider,
  type ProviderErrorCode,
} from '@orot/model-runtime';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { t } from '../../i18n';

import {
  failedTurn,
  question,
  opening,
  partial,
  tooLarge,
  general,
  oneShot,
  type SyntheticModel,
} from '../testSupport/contextLimitConversationFixture';

jest.mock('../../layout/AiResponseText', () => ({
  AiResponseText: require('react-native').Text,
}));

type Failure = Extract<ProviderErrorCode, 'context_limit' | 'internal_error'>;

/** The real on-device adapter with a synthetic native rejection. */
function onDevice(failure: Failure): SyntheticModel {
  const native = new FakeNativeBridge();
  const sent = jest.spyOn(native, 'generate').mockRejectedValue(
    Object.assign(new Error('Private native detail'), {
      code:
        failure === 'context_limit'
          ? 'CONTEXT_LIMIT_EXCEEDED'
          : 'GENERATION_FAILED',
    }),
  );
  const apple = new AppleFoundationModelsProvider(native);
  const provider: LanguageModelProvider = {
    id: apple.id,
    kind: apple.kind,
    displayName: apple.displayName,
    capabilities: { ...apple.capabilities, ...oneShot },
    generate: apple.generate.bind(apple),
  };
  return { provider, sent, remoteProcessing: false };
}

function cloud(failure: Failure): SyntheticModel {
  const provider = new InMemoryFakeLanguageModelProvider({
    id: 'synthetic-cloud',
    capabilities: { processing: 'remote', ...oneShot },
    error: {
      code: failure,
      message: 'Private provider detail',
      retryable: false,
    },
  });
  return {
    provider,
    sent: jest.spyOn(provider, 'generate'),
    remoteProcessing: true,
  };
}

const models = [
  ['on-device', onDevice],
  ['cloud', cloud],
] as const;

test.each(models)(
  'a question that is too large for the %s model says so',
  async (_kind, model) => {
    const { store, session, sent } = await failedTurn(model('context_limit'));
    expect(t('ragConversation.possibilityContextLimit')).toBe(tooLarge);
    expect(screen.getAllByText(tooLarge)).toHaveLength(1);
    expect(screen.queryByText(general)).toBeNull();
    // One request, the question back in the composer and no made-up answer.
    expect(sent).toHaveBeenCalledTimes(1);
    expect(session.draft).toBe(question);
    expect(session.messages).toEqual([
      expect.objectContaining({
        role: 'user',
        content: question,
        failed: true,
      }),
    ]);
    store.dispose();
  },
);

test.each(models)(
  'a first reply shown before the %s model ran out of room stays',
  async (_kind, model) => {
    const { store, session, sent, beforeFailure } = await failedTurn(
      model('context_limit'),
      { opening, partial },
    );
    expect(beforeFailure).toMatchObject({
      initialResponse: { callId: 'first', text: opening },
      content: partial,
    });
    expect(screen.getByText(opening)).toBeTruthy();
    expect(screen.getByText(partial)).toBeTruthy();
    expect(screen.getAllByText(tooLarge)).toHaveLength(1);
    expect(screen.queryByText(general)).toBeNull();
    expect(session.messages.at(-1)).toMatchObject({
      role: 'assistant',
      content: partial,
      initialResponse: { callId: 'first', text: opening },
      activity: tooLarge,
      incomplete: true,
    });
    expect(sent).toHaveBeenCalledTimes(1);
    store.dispose();
  },
);

test.each(models)(
  'another failure of the %s model keeps the internal error and the first reply',
  async (_kind, model) => {
    const { store } = await failedTurn(model('internal_error'), { opening });
    expect(screen.getByText(opening)).toBeTruthy();
    expect(
      screen.getAllByText(t('ragConversation.failureProviderInternal')),
    ).toHaveLength(1);
    expect(screen.queryByText(tooLarge)).toBeNull();
    store.dispose();
  },
);

test.each(['window', 'limited'] as const)(
  'actual Claude terminal %s retains the ordinary Conversation distinction',
  async finish => {
    const terminal = {
      status: 200,
      json: {
        type: 'message',
        stop_reason:
          finish === 'window' ? 'model_context_window_exceeded' : 'max_tokens',
        content: [{ type: 'text', text: partial }],
      },
    };
    // The existing output-length path may repeat once. Both responses are
    // scripted, so this control never turns queue exhaustion into a network error.
    const http = syntheticApiHttp(
      terminal,
      ...(finish === 'limited' ? [terminal] : []),
    );
    const actual = createApiKeyLanguageModelProvider({
      descriptor: apiKeyProviderDescriptor('anthropic-api')!,
      modelId: 'synthetic-claude',
      catalogModel: {
        id: 'synthetic-claude',
        displayName: 'Synthetic Claude',
        reportOutputMaximum: 23_456,
      },
      modelDisplayName: 'Synthetic Claude',
      requestKey: async () => 'synthetic-key',
      transport: http.transport,
    });
    const provider: LanguageModelProvider = {
      ...actual,
      capabilities: { ...actual.capabilities, ...oneShot },
      generate: actual.generate.bind(actual),
    };
    const sent = jest.spyOn(provider, 'generate');
    const { store } = await failedTurn(
      { provider, sent, remoteProcessing: true },
      { opening, partial },
    );
    expect(screen.getByText(opening)).toBeTruthy();
    const lengthMessage = t('ragConversation.failureOutputLength');
    if (finish === 'window') {
      expect(screen.getByText(partial)).toBeTruthy();
      expect(screen.getAllByText(tooLarge)).toHaveLength(1);
      expect(screen.queryByText(lengthMessage)).toBeNull();
    } else {
      // Baseline: a normal output-length cut follows the existing second
      // request path and displays its existing message, not a context refusal.
      expect(screen.queryByText(partial)).toBeNull();
      expect(screen.getAllByText(lengthMessage)).toHaveLength(1);
      expect(screen.queryByText(tooLarge)).toBeNull();
    }
    expect(http.requests).toHaveLength(finish === 'window' ? 1 : 2);
    store.dispose();
  },
);
