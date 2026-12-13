import { render } from '@testing-library/react-native';
import { providerSuccess } from '@orot/model-runtime';
import { View } from 'react-native';
import { CalendarApiCatalogChoices } from '../../../calendarModelSettings/CalendarApiCatalogChoices';
import { ProviderSelectionChoices } from '../ProviderSelectionChoices';
import type { ProviderSelectionOption } from '../types';
import ProviderSelectionConfirmation from '../ProviderSelectionConfirmation';
import {
  expectNoProviderArtwork,
  expectOnlyKeyTiles,
} from '../../../../test-helpers/providerKeyTiles';

// #3385: the real call sites of the compact API-key header, so a logo passed
// in by one of them (for example through a revived `icon` prop) fails here.
// Synthetic fixtures only.
const apiOption = (
  id: string,
  title: string,
  modelId: string,
): ProviderSelectionOption => ({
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
});

test('the Calendar tab OpenAI header shows only the key tile', async () => {
  const option = apiOption('openai-api', 'OpenAI API', 'synthetic-calendar');
  await render(
    <View testID="surface">
      <CalendarApiCatalogChoices
        connected
        busy={false}
        disabled={false}
        rowStart={0}
        displayed={[option]}
        fresh={[option]}
        refresh={jest.fn()}
        choose={jest.fn()}
      />
    </View>,
  );
  expectOnlyKeyTiles('surface', 1);
});

test('the Claude and Gemini model-tab panels show only key tiles', async () => {
  await render(
    <View testID="surface">
      <ProviderSelectionChoices
        options={[
          apiOption('anthropic-api', 'Claude API', 'synthetic-claude'),
          apiOption('gemini-api', 'Gemini API', 'synthetic-gemini'),
        ]}
        loading={false}
        saving={false}
        selectedOption={undefined}
        pendingOption={null}
        requirements={{ inputTypes: ['text'] }}
        onChoose={jest.fn()}
        apiKeyCatalog={{ refreshing: false, refresh: jest.fn() }}
      />
    </View>,
  );
  expectOnlyKeyTiles('surface', 2);
});

test('the selection confirmation has no provider artwork', async () => {
  await render(
    <ProviderSelectionConfirmation
      option={apiOption('gemini-api', 'Gemini API', 'synthetic-choice')}
      blockedMessage={null}
      canConfirm
      saving={false}
      onConfirm={jest.fn()}
      onCancel={jest.fn()}
    />,
  );
  expectNoProviderArtwork('provider-selection-confirmation');
});
