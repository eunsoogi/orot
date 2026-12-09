import { render, screen } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { View } from 'react-native';
import SettingsAccountsPanels from '../SettingsAccountsPanels';
import { ProviderCatalogAccount } from '../ProviderCatalogAccount';
import { ApiCatalogAccount } from '../ApiCatalogAccount';
import { VoiceCatalogAccount } from '../../../voiceSettings/VoiceCatalogAccount';
import { openAIApiKeyCardProvider } from '../../../voiceSettings/openAIApiKeyCardProvider';
import { apiKeyProviders } from '../../apiKey/apiKeyProviderRegistry';
import type { ChatGPTAccountSetup } from '../types';

// #3359: providers are shown by name and the key icon, never a company logo
// (using a logo needs that company's permission). Synthetic fixtures only.
// NoProviderLogoFiles.test.js keeps logo artwork out of the source tree.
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

type HostNode = ReturnType<typeof screen.getByTestId>;
const hostNodes = (node: HostNode): HostNode[] => [
  node,
  ...node.children.flatMap(child =>
    typeof child === 'string' ? [] : hostNodes(child),
  ),
];

const surfaces: readonly [string, () => ReactElement, number][] = [
  // ChatGPT subscription row, the OpenAI API key card and every registry card.
  [
    'Settings accounts',
    () => <SettingsAccountsPanels setup={setup} />,
    2 + apiKeyProviders.length,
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
    const nodes = hostNodes(screen.getByTestId('surface'));
    expect(nodes.filter(node => node.type === 'Image')).toHaveLength(0);
    expect(
      nodes.filter(node => node.props.symbolName === 'key.fill'),
    ).toHaveLength(keyIcons);
  },
);
