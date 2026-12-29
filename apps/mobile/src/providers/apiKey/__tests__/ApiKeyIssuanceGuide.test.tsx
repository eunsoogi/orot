import '../../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { OpenAIApiKeyAccountCard } from '../../../voiceSettings/OpenAIApiKeyAccountCard';
import { openAIApiKeyAccountAdapter } from '../../../voiceSettings/openAIApiKeyAccount';
import { RegistryApiKeyAccountCard } from '../RegistryApiKeyAccountCard';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';

const targets = [
  {
    id: 'openai-api',
    guide: [
      '키 발급 페이지에서 사용할 프로젝트의 일반 API 키를 발급해 주세요. Admin API 키는 AI에 사용할 수 없어요.',
      '일반 키로는 앱에서 조직 전체 사용량과 크레딧을 조회할 수 없어요.',
    ],
    keyPage: 'https://platform.openai.com/api-keys',
    usagePage: 'https://platform.openai.com/usage',
  },
  {
    id: 'gemini-api',
    guide: [
      '키 발급 페이지에서 사용할 결제 프로젝트에 연결된 모델 호출용 API 키를 발급해 주세요.',
      '이 키만으로는 앱에서 프로젝트 전체 사용량과 크레딧을 조회할 수 없어요.',
    ],
    keyPage: 'https://aistudio.google.com/apikey',
    usagePage: 'https://aistudio.google.com/usage',
  },
] as const;

/** The real account cards continue to own one ordinary key field and open only
 * public, provider-specific pages. Nothing in the guide requests a credential. */
function accountCard(id: (typeof targets)[number]['id'], connected: boolean) {
  if (id === 'openai-api') {
    jest
      .spyOn(openAIApiKeyAccountAdapter, 'status')
      .mockResolvedValue({ connected });
    return <OpenAIApiKeyAccountCard hideHeading />;
  }
  const store = apiKeyCredentialStore(apiKeyProviderDescriptor(id)!);
  jest.spyOn(store, 'status').mockResolvedValue({ connected });
  return <RegistryApiKeyAccountCard store={store} hideHeading />;
}

afterEach(() => jest.restoreAllMocks());

test.each(targets)(
  '$id issuance guide keeps one key field and its ordinary key page',
  async ({ id, guide, keyPage }) => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    open.mockClear();
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected request'));
    fetcher.mockClear();
    await render(accountCard(id, false));
    expect(await screen.findByTestId(`${id}-key`)).toBeVisible();
    expect(screen.getAllByPlaceholderText('API 키 입력')).toHaveLength(1);
    expect(screen.getByTestId(`${id}-key`)).toHaveProp('secureTextEntry', true);
    for (const line of guide) expect(screen.getByText(line)).toBeVisible();
    expect(screen.queryByTestId('provider-usage-section')).toBeNull();
    expect(open).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId(`${id}-key-page`));
    expect(open.mock.calls).toEqual([[keyPage]]);
    expect(fetcher).not.toHaveBeenCalled();
  },
);

test.each(targets)(
  '$id connected guide reports unavailable usage and links to the official scope',
  async ({ id, guide, usagePage }) => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    open.mockClear();
    const fetcher = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Unexpected request'));
    fetcher.mockClear();
    await render(accountCard(id, true));
    expect(await screen.findByTestId('provider-usage-billing')).toBeVisible();
    for (const line of guide) expect(screen.getByText(line)).toBeVisible();
    expect(screen.getByText('앱에서 사용량을 확인할 수 없어요.')).toBeVisible();
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryAllByPlaceholderText('API 키 입력')).toHaveLength(0);
    expect(open).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByTestId('provider-usage-official'));
    expect(open.mock.calls).toEqual([[usagePage]]);
    await fireEvent.press(screen.getByTestId(`${id}-edit`));
    expect(screen.getAllByPlaceholderText('API 키 입력')).toHaveLength(1);
    expect(fetcher).not.toHaveBeenCalled();
  },
);
