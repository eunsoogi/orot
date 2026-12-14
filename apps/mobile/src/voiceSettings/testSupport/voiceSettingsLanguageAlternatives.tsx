import { providerSuccess } from '@orot/model-runtime';
import { render } from '@testing-library/react-native';
import { ModelSelectionTabs } from '../../providers/selection/ModelSelectionTabs';
import { ProviderSelectionChoices } from '../../providers/selection/ProviderSelectionChoices';
import type { ProviderSelectionOption } from '../../providers/selection/types';

const vendors = [
  ['anthropic-api', 'Claude API', 'synthetic-claude'],
  ['gemini-api', 'Gemini API', 'synthetic-gemini'],
] as const;

const options: readonly ProviderSelectionOption[] = vendors.map(
  ([id, title, modelId]) => ({
    provider: {
      kind: 'language-model',
      id,
      displayName: title,
      capabilities: {
        inputTypes: ['text'],
        streaming: false,
        structuredOutput: true,
        toolCalling: true,
      },
      generate: async () =>
        providerSuccess({ text: '', toolCalls: [], finishReason: 'complete' }),
    },
    modelId,
    displayName: modelId,
    privacyBoundary: 'selected-context-remote',
    availability: { status: 'available' },
    catalogGroup: { id, title },
  }),
);

export async function renderVoiceTabsWithLanguageAlternatives(
  onOpenAccounts: () => void,
) {
  const view = await render(
    <ModelSelectionTabs enabled locked={false} onOpenAccounts={onOpenAccounts}>
      <ProviderSelectionChoices
        options={options}
        loading={false}
        saving={false}
        selectedOption={undefined}
        pendingOption={null}
        requirements={{ inputTypes: ['text'] }}
        onChoose={jest.fn()}
        presentation="settings-provider"
        apiKeyCatalog={{ refreshing: false, refresh: jest.fn() }}
      />
    </ModelSelectionTabs>,
  );
  for (const [id, , modelId] of vendors) {
    expect(view.getByTestId(`${id}-account-details`)).toBeTruthy();
    expect(view.getAllByText(modelId).length).toBeGreaterThan(0);
  }
  return view;
}
