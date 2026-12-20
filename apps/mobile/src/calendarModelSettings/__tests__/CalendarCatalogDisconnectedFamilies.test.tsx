import { fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { t } from '../../i18n';
import {
  chooseSystemOption,
  systemChoices,
} from '../../layout/testSupport/systemSelectionTestSupport';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { CalendarModelCatalog } from '../CalendarModelCatalog';
import type { ProviderSelectionOption } from '../../providers/selection/types';

const providerBox = 'calendar-feature-model-provider';
const modelBox = 'calendar-feature-model-model';
const claude = apiKeyProviderDescriptor('anthropic-api')!;
const gemini = apiKeyProviderDescriptor('gemini-api')!;

function freshOption(
  descriptor: typeof claude,
  modelId: string,
): ProviderSelectionOption {
  return {
    provider: createApiKeyLanguageModelProvider({
      descriptor,
      modelId,
      modelDisplayName: modelId,
      requestKey: async () => null,
    }),
    modelId,
    displayName: modelId,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
    recipient: descriptor.recipient,
  };
}

test.each([320, 760])(
  'shows disconnected calendar providers and only stages actual catalog options at %i pt',
  async width => {
    const choose = jest.fn();
    const refresh = jest.fn();
    const openAiRefresh = jest.fn(async () => {});
    const currentClaude = freshOption(claude, 'claude-synthetic-model');
    const staleGemini = freshOption(gemini, 'gemini-stale-model');
    const fixture = (claudeConnected: boolean) => {
      const options = claudeConnected ? [currentClaude, staleGemini] : [];
      return (
        <View style={{ width }}>
          <CalendarModelCatalog
            data={{
              options,
              all: options,
              displayedApiOptions: [],
              apiOptions: [],
              allowsOpenAiChoice: option => options.includes(option),
              apiKeyCatalog: {
                refreshing: false,
                states: {
                  [claude.id]: {
                    status: claudeConnected ? 'ready' : 'disconnected',
                  },
                  [gemini.id]: { status: 'disconnected' },
                },
                refresh,
              },
              saved: null,
              pending: null,
              loading: false,
              saving: false,
              connected: false,
              refreshing: false,
            }}
            section={{ active: true, disabled: false, onEngage: jest.fn() }}
            refresh={openAiRefresh}
            choose={choose}
          />
        </View>
      );
    };
    const ui = await render(fixture(false));
    const choice = (name: string) =>
      systemChoices(providerBox).find(item => item.label === name);
    expect(choice('Anthropic API (Messages)')).toMatchObject({
      disabled: true,
    });
    expect(choice('Google Cloud API (Decisions)')).toMatchObject({
      disabled: true,
    });
    expect(systemChoices(modelBox)).toHaveLength(0);
    expect(choose).not.toHaveBeenCalled();
    await ui.rerender(fixture(true));
    expect(choice('Anthropic API (Messages)')).toMatchObject({
      disabled: false,
    });
    expect(choice('Google Cloud API (Decisions)')).toMatchObject({
      disabled: true,
    });
    await chooseSystemOption(providerBox, 'Anthropic API (Messages)');
    expect(choose).not.toHaveBeenCalled();
    expect(systemChoices(modelBox).map(item => item.label)).toEqual([
      currentClaude.modelId,
    ]);
    await fireEvent.press(
      screen.getByRole('button', {
        name: t('modelSettings.refreshProviderModels', {
          provider: 'Anthropic API (Messages)',
        }),
      }),
    );
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(openAiRefresh).not.toHaveBeenCalled();
    await chooseSystemOption(modelBox, currentClaude.modelId);
    expect(choose).toHaveBeenCalledTimes(1);
    expect(choose).toHaveBeenCalledWith(currentClaude);
  },
);
