import { render, within } from '@testing-library/react-native';
import { providerSuccess } from '@orot/model-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { ProviderSelectionChoices } from '../../selection/ProviderSelectionChoices';
import type { ProviderSelectionOption } from '../../selection/types';

const requirements = { inputTypes: ['text'] as const, toolCalling: true };
const option = (
  id: string,
  modelId: string,
  displayName: string,
  extra: Partial<ProviderSelectionOption> = {},
): ProviderSelectionOption => {
  const provider: LanguageModelProvider = {
    kind: 'language-model',
    id,
    displayName,
    capabilities: {
      inputTypes: ['text'],
      streaming: false,
      structuredOutput: true,
      toolCalling: true,
    },
    generate: async () =>
      providerSuccess({ text: '', toolCalls: [], finishReason: 'complete' }),
  };
  return {
    provider,
    modelId,
    displayName,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
    ...extra,
  };
};

it('shows each connected API vendor in its own panel, separate from ChatGPT', async () => {
  const options = [
    option(
      'apple-foundation-models',
      'apple-foundation-models-system-default',
      'Apple Intelligence',
      {
        privacyBoundary: 'on-device',
      },
    ),
    option(
      'chatgpt-plan:acct:gpt-synthetic',
      'gpt-synthetic',
      'ChatGPT Synthetic',
    ),
    option('anthropic-api', 'claude-synthetic', 'Claude Synthetic', {
      recipient: 'Anthropic Claude API',
      catalogGroup: { id: 'anthropic-api', title: 'Anthropic API' },
    }),
    option('gemini-api', 'gemini-synthetic', 'Gemini Synthetic', {
      recipient: 'Google Gemini API',
      catalogGroup: { id: 'gemini-api', title: 'Google Cloud API' },
    }),
  ];
  const view = await render(
    <ProviderSelectionChoices
      options={options}
      loading={false}
      saving={false}
      selectedOption={undefined}
      pendingOption={null}
      requirements={requirements}
      onChoose={() => undefined}
    />,
  );
  const chatgpt = within(
    view.getByTestId('provider-selection-connected-panel'),
  );
  expect(chatgpt.getByText('ChatGPT Synthetic')).toBeTruthy();
  expect(chatgpt.queryByText('Claude Synthetic')).toBeNull();
  const claude = within(
    view.getByTestId('provider-selection-api-panel-anthropic-api'),
  );
  expect(claude.getByText('Anthropic API')).toBeTruthy();
  expect(claude.getByText('Claude Synthetic')).toBeTruthy();
  const google = within(
    view.getByTestId('provider-selection-api-panel-gemini-api'),
  );
  expect(google.getByText('Gemini Synthetic')).toBeTruthy();
  expect(google.queryByText('Claude Synthetic')).toBeNull();
});
