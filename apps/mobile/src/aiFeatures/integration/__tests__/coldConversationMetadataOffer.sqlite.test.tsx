import '../../../../test-support/mocks/conversationExecution';
import '../testSupport/remoteConversationKeychain';
import '../../../../test-support/mocks/viewAnswerDatabase';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { apiKeyCredentialStore } from '../../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../../../providers/apiKey/apiKeySelectionOptions';
import { loadReportApiKeyOption } from '../../../providers/apiKey/reportApiKeySelection';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import { createFeatureSelectors } from '../selectReportSession';
import { selectionStore } from '../testSupport/featureServiceFixtures';
import { endedApp } from '../testSupport/endedApp';
import {
  askedBeforeFirstRequest,
  continueButton,
  restartedScreen,
} from '../testSupport/endedAppScreen';
import { viewAnswer } from '../testSupport/viewAnswerReplies';

afterEach(() => jest.restoreAllMocks());

test('mounted cold offer uses cached membership and only the actual Continue recovers the required model maximum', async () => {
  const f = await endedApp('cloud taking documents');
  try {
    const vendor = apiKeyProviderDescriptor('anthropic-api')!;
    const modelId = 'claude-synthetic';
    const choice = { providerId: vendor.id, modelId };
    await apiKeyCredentialStore(vendor).saveKey(syntheticAnthropicKey);
    const http = syntheticApiHttp(
      {
        status: 200,
        json: { data: [syntheticAnthropicModel(modelId)], has_more: false },
      },
      {
        status: 200,
        json: syntheticAnthropicModel(modelId, { max_tokens: 23456 }),
      },
    );
    await loadApiKeyCatalogOptions(vendor, {
      explicitRefreshProvider: vendor.id,
      transport: http.transport,
    });
    const { selectConversationDispatch } = createFeatureSelectors({
      selectionStore: selectionStore(choice),
      loadReportApiKeyOption: (descriptor, selected, options) =>
        loadReportApiKeyOption(descriptor, selected, {
          ...options,
          transport: http.transport,
        }),
    });
    const signals: (AbortSignal | undefined)[] = [];
    const { app, view } = await restartedScreen(
      f,
      askedBeforeFirstRequest(),
      'current',
      async () => {
        f.now.selectedAi = async signal => {
          signals.push(signal);
          const proof = await selectConversationDispatch(signal);
          expect(proof.selection).toEqual(choice);
          if (signal)
            expect(proof.provider.reportOutputMaximum?.(modelId)).toBe(23456);
          // Keep the existing real Claude adapter's deterministic model replies;
          // this read port exercises the shipping selected-model metadata owner.
          return f.dependencies().selectedAi();
        };
      },
    );
    await waitFor(() => expect(continueButton()).not.toBeNull());
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every(signal => signal === undefined)).toBe(true);
    expect(http.requests.map(r => [r.method, r.url, r.body])).toEqual([
      ['GET', 'https://api.anthropic.com/v1/models?limit=100', undefined],
    ]);
    expect(app.requests).toEqual([]);
    await fireEvent.press(continueButton()!);
    expect(await screen.findByText(new RegExp(viewAnswer))).toBeTruthy();
    expect(signals.some(signal => signal !== undefined)).toBe(true);
    expect(http.requests.map(r => [r.method, r.url, r.body])).toEqual([
      ['GET', 'https://api.anthropic.com/v1/models?limit=100', undefined],
      ['GET', 'https://api.anthropic.com/v1/models/' + modelId, undefined],
    ]);
    expect(app.requests).toHaveLength(1);
    await view.unmount();
  } finally {
    await f.close();
  }
});
