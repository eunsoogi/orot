import { useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { appColors } from '../../layout/appColors';
import { providerSettingsStyles } from '../../layout/providerSettingsPresentation';
import { apiKeyPanelStyles } from '../../voiceSettings/apiKeyPanelStyles';
import type { ApiKeyProviderDescriptor } from './apiKeyProviderTypes';
import { appSpacing } from '../../layout/appSpacing';

/** Names the exact recipient, the supported and explicitly unsupported features, vendor
 * terms, and the official documentation. Only the registry's public HTTPS URL crosses
 * the OS boundary; native link errors are not shown because they may carry context. */
export function ApiKeyProviderGuidance({
  descriptor,
  testID,
}: {
  readonly descriptor: ApiKeyProviderDescriptor;
  readonly testID: string;
}) {
  const [linkFailed, setLinkFailed] = useState(false);
  const unsupported = descriptor.unsupportedFeatures
    .map(feature => t(`apiKeyProvider.feature.${feature}`))
    .join(', ');
  return (
    <View style={apiKeyPanelStyles.guidance} testID={`${testID}-guidance`}>
      <Text
        style={providerSettingsStyles.detail}
        testID={`${testID}-recipient`}
      >
        {t('apiKeyProvider.recipientNotice', {
          recipient: descriptor.recipient,
        })}
      </Text>
      <Text style={providerSettingsStyles.detail}>
        {t('apiKeyProvider.supported')}
      </Text>
      <Text
        style={providerSettingsStyles.detail}
        testID={`${testID}-unsupported`}
      >
        {t('apiKeyProvider.unsupported', { features: unsupported })}
      </Text>
      {descriptor.connectionNotices.map(notice => (
        <Text
          key={notice}
          style={providerSettingsStyles.detail}
          testID={`${testID}-notice`}
        >
          {t(notice)}
        </Text>
      ))}
      <Text style={providerSettingsStyles.detail} testID={`${testID}-billing`}>
        {t('apiKeyProvider.billing', {
          product: descriptor.subscriptionProduct,
          billingEntity: descriptor.billingEntity,
        })}
      </Text>
      <Text style={providerSettingsStyles.detail}>
        {t('apiKeyProvider.savingPrivacy')}
      </Text>
      <Pressable
        accessibilityRole="link"
        style={styles.link}
        testID={`${testID}-docs`}
        onPress={() => {
          setLinkFailed(false);
          Linking.openURL(descriptor.documentationUrl).catch(() =>
            setLinkFailed(true),
          );
        }}
      >
        <Text style={styles.label}>
          {t('apiKeyProvider.docs', { provider: descriptor.displayName })}
        </Text>
      </Pressable>
      {linkFailed ? (
        <Text accessibilityRole="alert">
          {t('modelSettings.platformOpenFailed')}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  link: {
    minHeight: 44,
    justifyContent: 'center',
    paddingVertical: appSpacing.compact,
  },
  label: { color: appColors.primaryText, textDecorationLine: 'underline' },
});
