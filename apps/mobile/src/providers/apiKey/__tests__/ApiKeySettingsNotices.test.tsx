import { render } from '@testing-library/react-native';
import { mockKeychain } from '../testSupport/mockApiKeychain';
import { t } from '../../../i18n';
import { RegistryApiKeyAccountCard } from '../RegistryApiKeyAccountCard';
import { createApiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import type { ApiKeyProviderId } from '../apiKeyProviderTypes';

beforeEach(() => mockKeychain.items.clear());

test('settings cards list remaining unsupported features, issuance guides and Gemini privacy notices', async () => {
  const renderCard = (id: ApiKeyProviderId) =>
    render(
      <RegistryApiKeyAccountCard
        store={createApiKeyCredentialStore(apiKeyProviderDescriptor(id)!)}
      />,
    );
  const claude = await renderCard('anthropic-api');
  expect(claude.getByTestId('anthropic-api-unsupported')).toHaveTextContent(
    '음성 대화에는 아직 쓸 수 없어요.',
  );
  expect(
    claude.getAllByTestId('anthropic-api-notice').map(n => n.props.children),
  ).toEqual([
    t('apiKeyCard.existingKeyGuide'),
    t('apiKeyCard.linkedAccountGuide'),
    t('apiKeyCard.keyScopeGuide'),
    t('apiKeyCard.reportedCostGuide'),
  ]);
  await claude.unmount();
  const gemini = await renderCard('gemini-api');
  expect(gemini.getByTestId('gemini-api-unsupported')).toHaveTextContent(
    '음성 대화, 공개 웹 검색에는 아직 쓸 수 없어요.',
  );
  expect(
    gemini.getAllByTestId('gemini-api-notice').map(n => n.props.children),
  ).toEqual([
    t('apiKeyCard.billingProjectKeyIssuance'),
    t('apiKeyCard.billingProjectKeyUsage'),
    t('apiKeyCard.paidRegion'),
    t('apiKeyCard.freeTier'),
  ]);
  await gemini.unmount();
});
