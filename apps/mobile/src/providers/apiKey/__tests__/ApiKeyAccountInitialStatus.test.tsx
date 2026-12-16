import { act, render, screen } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { openAIApiKeyCardProvider } from '../../../voiceSettings/openAIApiKeyCardProvider';
import { ApiKeyAccountCard } from '../ApiKeyAccountCard';
import {
  useApiKeyAccountState,
  type ApiKeyAccountAdapter,
} from '../useApiKeyAccount';

it.each([true, false])(
  'waits for the initial status before rendering connected=%s',
  async connected => {
    let finishRead!: (status: { connected: boolean }) => void;
    const status = new Promise<{ connected: boolean }>(resolve => {
      finishRead = resolve;
    });
    const adapter: ApiKeyAccountAdapter = {
      status: jest.fn(() => status),
      connect: jest.fn(async () => ({
        status: 'connected' as const,
        modelCount: 0,
      })),
      disconnect: jest.fn(async () => ({ status: 'disconnected' as const })),
    };
    function Card() {
      const account = useApiKeyAccountState(adapter);
      return (
        <ApiKeyAccountCard
          account={account}
          provider={openAIApiKeyCardProvider}
        />
      );
    }
    await render(<Card />);

    const label = () => screen.getByTestId('openai-api-account-connection');
    expect(label()).toHaveTextContent(t('apiKeyCard.checking'));
    expect(label()).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(screen.queryByText(t('apiKeyCard.disconnected'))).toBeNull();
    expect(screen.queryByTestId('openai-api-key')).toBeNull();
    expect(screen.getAllByTestId('provider-account-help')).toHaveLength(1);
    expect(screen.getByTestId('openai-api-key-page')).toHaveProp(
      'accessibilityRole',
      'link',
    );

    await act(() => finishRead({ connected }));

    expect(label()).toHaveTextContent(
      t(connected ? 'apiKeyCard.connected' : 'apiKeyCard.disconnected'),
    );
    expect(Boolean(screen.queryByTestId('openai-api-key'))).toBe(!connected);
    expect(screen.getAllByTestId('provider-account-help')).toHaveLength(1);
    expect(screen.getByTestId('openai-api-key-page')).toHaveProp(
      'accessibilityRole',
      'link',
    );
    expect(adapter.connect).not.toHaveBeenCalled();
    expect(adapter.disconnect).not.toHaveBeenCalled();
  },
);
