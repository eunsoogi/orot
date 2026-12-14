import { fireEvent, render, screen } from '@testing-library/react-native';
import { providerSuccess } from '@orot/model-runtime';
import { View } from 'react-native';
import { CalendarApiCatalogChoices } from '../../../calendarModelSettings/CalendarApiCatalogChoices';
import { ProviderSelectionChoices } from '../ProviderSelectionChoices';
import type { ApiKeyCatalogState } from '../../apiKey/apiKeySelectionOptions';
import type { ChatGPTAccountSetup, ProviderSelectionOption } from '../types';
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

const languageStates: [
  ApiKeyCatalogState | undefined,
  boolean,
  string,
  boolean?,
][] = [
  [undefined, true, '확인 중…'],
  [undefined, false, '상태를 읽지 못했어요'],
  [{ status: 'ready' }, false, '연결됨'],
  [{ status: 'disconnected' }, false, '연결 안 됨'],
  [{ status: 'failed', kind: 'invalid-key' }, false, '연결 안 됨'],
  [{ status: 'failed', kind: 'network' }, false, '상태를 읽지 못했어요'],
  [{ status: 'ready' }, true, '연결됨'],
  [{ status: 'ready' }, false, '연결됨', true],
];

test.each(languageStates)(
  'Language catalog shows %p with refresh=%s',
  async (state, refreshing, copy, saving = false) => {
    const refresh = jest.fn();
    const manage = jest.fn();
    const setup: ChatGPTAccountSetup = {
      presentation: 'settings-provider',
      accounts: [],
      selectedAccountID: null,
      statusMessage: '',
      statusIsError: false,
      actionTitle: '모델 새로고침',
      busy: false,
      signingIn: false,
      signingOut: false,
      actionDisabled: false,
      onAccountSelected: jest.fn(),
      onAction: jest.fn(),
      onSignOut: jest.fn(),
      onCancelSignIn: jest.fn(),
      onOpenAccounts: manage,
    };
    await render(
      <ProviderSelectionChoices
        presentation="settings-provider"
        options={[apiOption('anthropic-api', 'Claude API', 'synthetic-claude')]}
        loading={false}
        saving={saving}
        selectedOption={undefined}
        pendingOption={null}
        requirements={{ inputTypes: ['text'] }}
        onChoose={jest.fn()}
        chatGPTSetup={setup}
        apiKeyCatalog={{
          states: state ? { 'anthropic-api': state } : undefined,
          refreshing,
          refresh,
        }}
      />,
    );
    expect(
      screen.getByTestId('anthropic-api-account-connection'),
    ).toHaveTextContent(copy);
    const reload = screen.getByTestId('anthropic-api-model-refresh');
    const blocked = refreshing || saving;
    expect(reload.props.accessibilityState).toEqual({
      busy: blocked,
      disabled: blocked,
    });
    await fireEvent.press(reload);
    expect(refresh).toHaveBeenCalledTimes(blocked ? 0 : 1);
    await fireEvent.press(screen.getByTestId('anthropic-api-account-details'));
    const openAccounts = screen.getByTestId('anthropic-api-open-accounts');
    if (saving) expect(openAccounts).toBeDisabled();
    else expect(openAccounts).toBeEnabled();
    await fireEvent.press(openAccounts);
    expect(manage).toHaveBeenCalledTimes(saving ? 0 : 1);
  },
);
