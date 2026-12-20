import { apiKeyRecipientDisplayName } from './apiKeyProviderRegistry';
import { t } from '../../i18n';
import { ProviderAccountHelp } from '../ProviderAccountHelp';
import type { ApiKeyCardProvider } from './apiKeyCardProvider';

/** Render the routing descriptor's actual recipient, limits, terms and billing. */
export function ApiKeyCardNotes({
  provider,
  testID,
}: {
  readonly provider: ApiKeyCardProvider;
  readonly testID: string;
}) {
  const features = provider.unsupportedFeatures
    .map(feature => t(`apiKeyProvider.feature.${feature}`))
    .join(', ');
  return (
    <ProviderAccountHelp
      provider={provider.displayName}
      lines={[
        {
          key: 'recipient',
          text: t('apiKeyCard.recipient', {
            recipient: apiKeyRecipientDisplayName(provider.recipient),
          }),
          testID: `${testID}-recipient`,
        },
        ...(features
          ? [
              {
                key: 'unsupported',
                text: t('apiKeyCard.unsupported', { features }),
                testID: `${testID}-unsupported`,
              },
            ]
          : []),
        ...provider.notices.map(key => ({
          key,
          text: t(key),
          testID: `${testID}-notice`,
        })),
        {
          key: 'billing',
          text: t('apiKeyCard.billing', {
            product: provider.subscriptionProduct,
            billingEntity: provider.billingEntity,
          }),
          testID: `${testID}-billing`,
        },
      ]}
      link={{
        url: provider.keyPageUrl,
        label: t('apiKeyCard.keyPage'),
        testID: `${testID}-key-page`,
      }}
    />
  );
}
