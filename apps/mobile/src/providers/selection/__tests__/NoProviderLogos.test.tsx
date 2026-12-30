import { render, screen } from '@testing-library/react-native';
import { ProviderSelectionChoices } from '../ProviderSelectionChoices';
import { SettingsAccountsRoute } from '../../../routes/SettingsAccountsRoute';
import type { ChatGPTAccountSetup } from '../types';
import {
  expectNoProviderArtwork,
  expectOnlyKeyTiles,
} from '../../../../test-support/providerKeyTiles';

// #3359: providers are shown by name and the key icon, never a company logo
// (using a logo needs that company's permission). Synthetic fixtures only.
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
