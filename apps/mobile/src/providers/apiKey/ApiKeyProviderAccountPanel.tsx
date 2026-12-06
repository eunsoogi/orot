import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { AppButton as Button } from '../../layout/AppButton';
import { AppSymbol } from '../../layout/AppSymbol';
import { appColors } from '../../layout/appColors';
import { providerSettingsStyles } from '../../layout/providerSettingsPresentation';
import { apiKeyPanelStyles as styles } from '../../voiceSettings/apiKeyPanelStyles';
import type { ApiHttpTransport } from './apiKeyProviderTypes';
import type { ApiKeyCredentialStore } from './apiKeyCredentialStore';
import { useApiKeyAccount } from './useApiKeyAccount';
import { ApiKeyProviderGuidance } from './ApiKeyProviderGuidance';

/** One registry-driven account panel serves every API-key vendor: connect with a
 * verified key, re-check, replace or disconnect. The stored key never enters the view;
 * only the draft typed by the user is held until submission and then cleared. */
export function ApiKeyProviderAccountPanel({
  store,
  transport,
}: {
  readonly store: ApiKeyCredentialStore;
  readonly transport?: ApiHttpTransport;
}) {
  const { descriptor } = store;
  const account = useApiKeyAccount(store, transport);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const testID = `${descriptor.id}-account`;
  const disabled = account.busy || account.readFailed;
  const submit = async () => {
    if (disabled || !draft.trim()) return;
    const result = await account.connect(draft);
    setDraft('');
    if (result?.status === 'connected') setEditing(false);
  };
  return (
    <View testID={testID} style={styles.section}>
      <Text accessibilityRole="header" style={providerSettingsStyles.heading}>
        {descriptor.displayName}
      </Text>
      <View style={styles.panel}>
        <View style={providerSettingsStyles.header}>
          <View style={providerSettingsStyles.icon}>
            <AppSymbol name="key.fill" color={appColors.primary} />
          </View>
          <View style={providerSettingsStyles.copy}>
            <Text
              style={providerSettingsStyles.secondary}
              testID={`${testID}-connection`}
            >
              {account.connected
                ? t('apiKeyProvider.keyConnected')
                : t('apiKeyProvider.keyDisconnected')}
            </Text>
          </View>
        </View>
        {account.connected && !editing ? (
          <View style={styles.field}>
            <Button
              title={t('apiKeyProvider.refresh')}
              disabled={disabled}
              testID={`${testID}-refresh`}
              onPress={() => {
                account.refresh();
              }}
            />
            <Button
              title={t('apiKeyProvider.replace')}
              disabled={disabled}
              testID={`${testID}-replace`}
              onPress={() => setEditing(true)}
            />
            <Button
              title={t('apiKeyProvider.disconnect')}
              variant="destructive"
              disabled={disabled}
              testID={`${testID}-disconnect`}
              onPress={() => {
                account.disconnect();
              }}
            />
          </View>
        ) : (
          <>
            <View style={styles.field}>
              <Text style={styles.label}>
                {t('apiKeyProvider.apiKey', {
                  provider: descriptor.displayName,
                })}
              </Text>
              <TextInput
                accessibilityLabel={t('apiKeyProvider.apiKey', {
                  provider: descriptor.displayName,
                })}
                testID={`${testID}-key`}
                value={draft}
                onChangeText={setDraft}
                editable={!disabled}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                textContentType="none"
                maxLength={4096}
                placeholder={
                  account.connected
                    ? t('apiKeyProvider.replaceKey')
                    : t('apiKeyProvider.enterKey')
                }
                placeholderTextColor={appColors.secondary}
                style={styles.input}
              />
            </View>
            <Button
              title={t('apiKeyProvider.connect')}
              busy={account.busy}
              disabled={disabled || !draft.trim()}
              testID={`${testID}-connect`}
              onPress={() => {
                submit();
              }}
            />
            {account.connected ? (
              <Button
                title={t('apiKeyProvider.cancel')}
                disabled={account.busy}
                testID={`${testID}-cancel`}
                onPress={() => {
                  setDraft('');
                  setEditing(false);
                }}
              />
            ) : null}
          </>
        )}
        {account.status ? (
          <Text
            accessibilityRole={account.status.isError ? 'alert' : undefined}
            style={
              account.status.isError ? { color: appColors.danger } : undefined
            }
            testID={`${testID}-status`}
          >
            {account.status.text}
          </Text>
        ) : null}
      </View>
      <ApiKeyProviderGuidance descriptor={descriptor} testID={testID} />
    </View>
  );
}
