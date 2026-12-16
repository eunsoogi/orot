import { apiKeyProvidersKo } from '../../../i18n/apiKeyProviders';
import { modelSettingsKo } from '../../../i18n/modelSettings';

it('does not bring back the removed account copy', () => {
  const removed = [
    'modelSettings.apiSaved',
    'modelSettings.apiDisconnected',
    'modelSettings.savingPrivacy',
    'modelSettings.apiBilling',
    'modelSettings.logoutApi',
    'modelSettings.apiConnected',
    'modelSettings.manageApi',
    'apiKeyProvider.savingPrivacy',
    'apiKeyProvider.supported',
    'apiKeyProvider.connected',
    'apiKeyProvider.disconnected',
    'apiKeyProvider.refresh',
    'apiKeyProvider.recipientNotice',
    'apiKeyProvider.billing',
    'apiKeyProvider.docs',
    'apiKeyProvider.paidRegionNotice',
  ];
  const catalog: Record<string, string> = {
    ...modelSettingsKo,
    ...apiKeyProvidersKo,
  };
  expect(removed.filter(key => key in catalog)).toEqual([]);
  // Every remaining card sentence uses the polite "~요" ending.
  const cardCopy = Object.entries(apiKeyProvidersKo).filter(([key]) =>
    key.startsWith('apiKeyCard.'),
  );
  expect(
    cardCopy.filter(([, text]) => /니다[.]?$/u.test(text)).map(([key]) => key),
  ).toEqual([]);
});
