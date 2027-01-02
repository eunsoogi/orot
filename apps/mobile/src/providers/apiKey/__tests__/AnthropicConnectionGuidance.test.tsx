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
    expect(screen.queryAllByTestId('anthropic-api-notice')).toEqual([]);
    for (const phrase of [
      /Linked account/i,
      /Scope/,
      /관리자 키/,
      /Admin API/i,
    ])
      expect(screen.queryByText(phrase)).toBeNull();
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
