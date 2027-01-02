import { render, screen, within } from '@testing-library/react-native';
import { openAIApiKeyCardProvider } from '../../../voiceSettings/openAIApiKeyCardProvider';
import { ApiKeyCardNotes } from '../ApiKeyCardNotes';
import { apiKeyCardProvider } from '../apiKeyCardProvider';
import { apiKeyProviders } from '../apiKeyProviderRegistry';

const providers = [
  openAIApiKeyCardProvider,
  ...apiKeyProviders.map(apiKeyCardProvider),
];
test.each(providers.map(provider => [provider.id, provider] as const))(
  '%s account help has only one accessible official link',
  async (_, provider) => {
    await render(<ApiKeyCardNotes provider={provider} testID={provider.id} />);
    const help = screen.getByTestId('provider-account-help');
    expect(help.props.accessible).not.toBe(true);
    expect(within(help).getAllByRole('link')).toEqual([
      screen.getByTestId(`${provider.id}-key-page`),
    ]);
    expect(
      within(help).queryAllByTestId(
        new RegExp(`^${provider.id}-(recipient|unsupported|notice|billing)$`),
      ),
    ).toEqual([]);
    for (const phrase of [
      /Admin API/i,
      /Admin key/i,
      /관리자 키/,
      /Linked account/i,
      /Scope/,
    ])
      expect(within(help).queryByText(phrase)).toBeNull();
  },
);
