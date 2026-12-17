import { render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { View } from 'react-native';
import SettingsAccountsPanels from '../SettingsAccountsPanels';
import { ProviderCatalogAccount } from '../ProviderCatalogAccount';
import { ProviderSelectionChoices } from '../ProviderSelectionChoices';
import { ApiCatalogAccount } from '../ApiCatalogAccount';
import { VoiceCatalogAccount } from '../../../voiceSettings/VoiceCatalogAccount';
import { openAIApiKeyCardProvider } from '../../../voiceSettings/openAIApiKeyCardProvider';
import {
  SettingsAccountsRoute,
  SettingsApiAccountRoute,
} from '../../../routes/SettingsAccountsRoute';
import type { ChatGPTAccountSetup } from '../types';
import {
  expectNoProviderArtwork,
  expectOnlyKeyTiles,
} from '../../../../test-support/providerKeyTiles';

// #3359: providers are shown by name and the key icon, never a company logo
// (using a logo needs that company's permission). Synthetic fixtures only.
// NoProviderLogoFiles.test.js keeps logo artwork out of the app, and
// NoProviderLogoCallSites.test.tsx renders the real call sites.
const setup: ChatGPTAccountSetup = {
  presentation: 'settings-accounts',
  accounts: [
    {
      issuedClientID: 'synthetic-connected',
      requiresSignIn: false,
      hasDirectPlanAccess: true,
    },
  ],
  selectedAccountID: 'synthetic-connected',
  statusMessage: '',
  statusIsError: false,
  actionTitle: '로그인',
  busy: false,
  signingIn: false,
  signingOut: false,
  actionDisabled: false,
  onAccountSelected: jest.fn(),
  onAction: jest.fn(),
  onSignOut: jest.fn(),
  onCancelSignIn: jest.fn(),
};

const surfaces: readonly [string, () => ReactElement, number][] = [
  ['ChatGPT account detail', () => <SettingsAccountsPanels setup={setup} />, 1],
  [
    'OpenAI API account detail',
    () => <SettingsApiAccountRoute route="settings-account-openai-api" />,
    1,
  ],
  [
    'Claude API account detail',
    () => <SettingsApiAccountRoute route="settings-account-anthropic-api" />,
    1,
  ],
  [
    'Gemini API account detail',
    () => <SettingsApiAccountRoute route="settings-account-gemini-api" />,
    1,
  ],
  [
    'ChatGPT model-tab header',
    () => (
      <ProviderCatalogAccount setup={{ ...setup, presentation: 'feature' }} />
    ),
    1,
  ],
  [
    'Voice tab compact header',
    () => (
      <VoiceCatalogAccount
        catalog={{
          connected: true,
          busy: false,
          ids: [],
          toolIds: [],
          fresh: true,
          message: '',
          issue: undefined,
          revision: 1,
          refresh: async () => {},
        }}
      />
    ),
    1,
  ],
  [
    // The calendar tab passes no icon, like this call.
    'Compact header without an icon',
    () => (
      <ApiCatalogAccount
        provider={openAIApiKeyCardProvider}
        connected
        busy={false}
        refreshLabel="모델 새로고침"
        testIDPrefix="calendar"
      />
    ),
    1,
  ],
];

test.each(surfaces)(
  '%s shows the key icon and no logo image',
  async (_name, surface, keyIcons) => {
    await render(<View testID="surface">{surface()}</View>);
    expectOnlyKeyTiles('surface', keyIcons);
  },
);

test('the real ChatGPT choices panel shows only the decorative key tile', async () => {
  await render(
    <ProviderSelectionChoices
      options={[]}
      loading={false}
      saving={false}
      selectedOption={undefined}
      pendingOption={null}
      requirements={{ inputTypes: ['text'] }}
      onChoose={jest.fn()}
      chatGPTSetup={{ ...setup, presentation: 'feature' }}
    />,
  );
  expectOnlyKeyTiles('provider-selection-connected-panel', 1);
});

test('external provider list uses system symbols and no vendor artwork', async () => {
  await render(<SettingsAccountsRoute active={false} onOpen={jest.fn()} />);
  expect(screen.getAllByRole('button')).toHaveLength(4);
  expectNoProviderArtwork('settings-external-provider-list');
});
