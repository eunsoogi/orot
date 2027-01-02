import '../../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Linking } from 'react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { RegistryApiKeyAccountCard } from '../RegistryApiKeyAccountCard';
import { connected } from '../testSupport/anthropicWorkspaceDispatchFixture';
import type { ApiHttpRequest, ApiHttpResponse } from '../apiKeyProviderTypes';

beforeEach(() => mockKeychain.items.clear());
afterEach(() => jest.restoreAllMocks());

test.each([false, true])(
  'ordinary and organization keys retain inference scope and key guidance (scoped=%s)',
  async scoped => {
    const { store, credential } = await connected(scoped);
    const transport = jest.fn(
      async (_request: ApiHttpRequest): Promise<ApiHttpResponse> => {
        throw Error('Unexpected API request');
      },
    );
    const open = jest
      .spyOn(Linking, 'openURL')
      .mockClear()
      .mockResolvedValue(undefined);
    await render(
      <RegistryApiKeyAccountCard
        store={store}
        transport={transport}
        hideHeading
      />,
    );
    expect(await screen.findByTestId('anthropic-api-edit')).toBeVisible();
    expect(screen.getByTestId('anthropic-api-remove')).toBeVisible();
    expect(screen.queryByTestId('provider-usage-section')).toBeNull();
    expect(screen.queryByRole('progressbar')).toBeNull();
    const text = screen
      .getAllByTestId('anthropic-api-notice')
      .map(line => String(line.props.children))
      .join('\n');
    expect(text).toContain('Linked account');
    expect(text).toContain('Scope');
    expect(text).toContain('그대로 쓸 수 있어요');
    expect(text).toContain('워크스페이스 전용 키');
    expect(text).toContain('조직 범위를 고를 수 없거나');
    await fireEvent.press(screen.getByTestId('anthropic-api-key-page'));
    expect(open.mock.calls).toEqual([
      ['https://platform.claude.com/keys/api-keys'],
    ]);
    expect(transport).not.toHaveBeenCalled();

    if (scoped) {
      await act(async () => store.saveKey('synthetic-workspace-key'));
      await waitFor(() =>
        expect(screen.getByTestId('anthropic-api-edit')).toBeEnabled(),
      );
      expect(
        (await store.consentCredential())?.anthropicWorkspace,
      ).toBeUndefined();
      expect(credential.isCurrent()).toBe(false);
      expect(transport).not.toHaveBeenCalled();
    }
  },
);
