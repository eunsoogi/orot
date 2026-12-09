import { View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { ExternalLink } from '../../layout/ExternalLink';
import { providerSettingsStyles } from '../../layout/providerSettingsPresentation';
import { apiKeyPanelStyles as styles } from '../../voiceSettings/apiKeyPanelStyles';
import type { ApiKeyCardProvider } from './apiKeyCardProvider';

/** Disclosures shown before a key is connected, one line each. Every value is read
 * from the provider description that routing and consent also read, so the card
 * cannot promise a recipient, feature or billing party the request path does not use.
 * A line whose list is empty is not drawn. */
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
  const note = providerSettingsStyles.detail;
  return (
    <View style={styles.guidance}>
      <Text style={note} testID={`${testID}-recipient`}>
        {t('apiKeyCard.recipient', { recipient: provider.recipient })}
      </Text>
      {features ? (
        <Text style={note} testID={`${testID}-unsupported`}>
          {t('apiKeyCard.unsupported', { features })}
        </Text>
      ) : null}
      {provider.notices.map(key => (
        <Text key={key} style={note} testID={`${testID}-notice`}>
          {t(key)}
        </Text>
      ))}
      <Text style={note} testID={`${testID}-billing`}>
        {t('apiKeyCard.billing', {
          product: provider.subscriptionProduct,
          billingEntity: provider.billingEntity,
        })}
      </Text>
      <ExternalLink
        url={provider.keyPageUrl}
        label={t('apiKeyCard.keyPage')}
        hint={t('apiKeyCard.keyPageHint', { provider: provider.displayName })}
        testID={`${testID}-key-page`}
      />
    </View>
  );
}
