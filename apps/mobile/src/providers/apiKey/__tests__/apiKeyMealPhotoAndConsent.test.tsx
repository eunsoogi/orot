import { render } from '@testing-library/react-native';
import { conversationModelPhotoInput } from '../../../aiFeatures/integration/conversationModelPhotoInput';
import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createMealMenuRecognitionConsent } from '../../../diet/mealMenuRecognitionConsent';
import { DietMenuAnalysisConsent } from '../../../diet/DietMenuAnalysisConsent';
import {
  lookupFixture,
  sha256,
} from '../../../diet/testSupport/mealMenuRecognitionTestSupport';
import { t } from '../../../i18n';
import { createApiKeyLanguageModelProvider } from '../apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type { ApiHttpResponse, ApiKeyProviderId } from '../apiKeyProviderTypes';
import { syntheticApiHttp } from '../testSupport/syntheticApiHttp';

function photoSelection(
  id: ApiKeyProviderId,
  reply: ApiHttpResponse | 'offline',
  supported = true,
) {
  const descriptor = apiKeyProviderDescriptor(id)!;
  const catalog = descriptor.wire.parseModels(
    id === 'anthropic-api'
      ? {
          data: [
            {
              id: 'synthetic-photo-model',
              capabilities: { image_input: { supported } },
            },
          ],
        }
      : {
          models: [
            {
              name: supported
                ? 'models/gemini-4-hydrogen'
                : 'models/gemini-text-only',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        },
  );
  const model = catalog!.models[0]!;
  const http = syntheticApiHttp(reply);
  const provider = createApiKeyLanguageModelProvider({
    descriptor,
    catalogModel: model,
    modelId: model.id,
    modelDisplayName: model.displayName,
    requestKey: async () => 'synthetic-key',
    transport: http.transport,
  });
  const { input } = setupPhotoSend();
  return {
    descriptor,
    http,
    selected: {
      ...input.selected,
      provider,
      modelId: model.id,
      selection: { providerId: id, modelId: model.id },
      recipient: descriptor.recipient,
      option: {
        ...input.selected.option,
        provider,
        modelId: model.id,
        displayName: model.displayName,
        recipient: descriptor.recipient,
      },
    },
  };
}

const sendCall = () => ({
  jpegBase64s: [syntheticDirectJPEG],
  prompt: '메뉴 이름만 알려주세요',
  signal: new AbortController().signal,
  isCurrent: () => true,
});

describe.each(['anthropic-api', 'gemini-api'] as const)(
  'meal photo input for %s',
  id => {
    const okReply: ApiHttpResponse =
      id === 'anthropic-api'
        ? {
            status: 200,
            json: {
              type: 'message',
              stop_reason: 'end_turn',
              content: [{ type: 'text', text: '김치찌개' }],
            },
          }
        : {
            status: 200,
            json: {
              candidates: [
                {
                  finishReason: 'STOP',
                  content: { parts: [{ text: '김치찌개' }] },
                },
              ],
            },
          };

    it('resolves supported photo models and sends through the shared photo port', async () => {
      const unsupported = photoSelection(id, okReply, false);
      expect(conversationModelPhotoInput(unsupported.selected).status).toBe(
        'unsupported',
      );
      const { descriptor, http, selected } = photoSelection(id, okReply, true);
      expect(
        conversationModelPhotoInput({
          ...selected,
          recipient: 'Wrong recipient',
        }).status,
      ).toBe('unsupported');
      const photoInput = conversationModelPhotoInput(selected);
      expect(photoInput).toMatchObject({
        status: 'supported',
        providerId: id,
        recipient: descriptor.recipient,
      });
      if (photoInput.status !== 'supported') throw new Error('unsupported');
      await expect(photoInput.send(sendCall())).resolves.toEqual({
        status: 'text',
        text: '김치찌개',
      });
      expect(http.requests).toHaveLength(1);
    });

    it.each([
      [
        'auth',
        401,
        { error: { type: 'authentication_error' } },
        { error: { status: 'UNAUTHENTICATED' } },
      ],
      [
        'quota',
        429,
        { error: { type: 'rate_limit_error' } },
        { error: { status: 'RESOURCE_EXHAUSTED' } },
      ],
      [
        'refused',
        200,
        { type: 'message', stop_reason: 'refusal', content: [] },
        { candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] },
      ],
      ['unavailable', 0, undefined, undefined],
    ] as const)(
      'maps %s failure reason accurately',
      async (reason, status, cJson, gJson) => {
        const reply =
          status === 0
            ? ('offline' as const)
            : { status, json: id === 'anthropic-api' ? cJson : gJson };
        const { selected } = photoSelection(id, reply, true);
        const photoInput = conversationModelPhotoInput(selected);
        if (photoInput.status !== 'supported') throw new Error('unsupported');
        await expect(photoInput.send(sendCall())).resolves.toEqual({
          status: 'failed',
          reason,
        });
      },
    );
  },
);

test('meal consent binds API-key receipts to the active credential epoch', async () => {
  const fixture = await lookupFixture();
  try {
    let epoch: string | null | undefined = 'a'.repeat(64);
    const consent = createMealMenuRecognitionConsent({
      receipts: fixture.receipts,
      digest: sha256,
      credentialEpoch: async id => (id === 'gemini-api' ? epoch : undefined),
    });
    const target = {
      providerId: 'gemini-api',
      modelId: 'gemini-4-hydrogen',
      recipient: 'Google Gemini API',
    };
    expect(await consent.grant(target)).toMatch(/^[a-f0-9]{64}$/);
    expect(await consent.has(target)).toBe(true);
    epoch = 'b'.repeat(64);
    expect(await consent.has(target)).toBe(false);
    epoch = null;
    expect(await consent.has(target)).toBe(false);
    expect(await consent.grant(target)).toBeNull();
    // Non-registry providers keep their established key-agnostic receipt path.
    const planTarget = {
      ...target,
      providerId: 'chatgpt-plan:acct:gpt-6.2-sol',
    };
    expect(await consent.grant(planTarget)).toMatch(/^[a-f0-9]{64}$/);
    expect(await consent.has(planTarget)).toBe(true);
  } finally {
    fixture.close();
  }
});

test('meal consent screen displays Gemini free-tier caution with accessible label only for Gemini', async () => {
  const renderConsent = (providerId: string, recipient: string) =>
    render(
      <DietMenuAnalysisConsent
        input={{
          status: 'supported',
          providerId,
          modelId: 'synthetic-model',
          recipient,
          providerName: providerId,
          modelName: 'Synthetic model',
          send: jest.fn(),
        }}
        agreeing={false}
        failed={false}
        onAgree={jest.fn()}
        onSkip={jest.fn()}
      />,
    );
  const geminiView = await renderConsent('gemini-api', 'Google Gemini API');
  const box = geminiView.getByTestId('diet-analysis-consent-vendor-notice');
  expect(box).toHaveTextContent(t('apiKeyProvider.selectionFreeTier'));
  expect(box.props.accessibilityLabel).toBe(
    `${t('apiKeyProvider.noticeLabel')}, ${t('apiKeyProvider.selectionFreeTier')}`,
  );
  await geminiView.unmount();

  for (const [id, recipient] of [
    ['anthropic-api', 'Anthropic Claude API'],
    ['chatgpt-plan:acct:gpt-6.2-sol', t('nextVisit.recipient.chatgpt')],
  ] as const) {
    const view = await renderConsent(id, recipient);
    expect(
      view.queryByTestId('diet-analysis-consent-vendor-notice'),
    ).toBeNull();
    await view.unmount();
  }
});
