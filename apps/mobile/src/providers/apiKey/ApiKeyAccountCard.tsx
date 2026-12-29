import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { AppSymbol } from '../../layout/AppSymbol';
import { appColors } from '../../layout/appColors';
import { appSpacing } from '../../layout/appSpacing';
import { providerSettingsStyles } from '../../layout/providerSettingsPresentation';
import { apiKeyPanelStyles as styles } from '../../voiceSettings/apiKeyPanelStyles';
import { APIAccountActions } from '../../voiceSettings/APIAccountActions';
import { ApiKeyAccountHeader } from './ApiKeyAccountHeader';
import { ApiKeyCardNotes } from './ApiKeyCardNotes';
import { ApiKeyEntryForm } from './ApiKeyEntryForm';
import {
  apiKeyCardStatus,
  type ApiKeyCardProvider,
} from './apiKeyCardProvider';
import type { ApiKeyAccountState } from './useApiKeyAccount';

/** The one Settings card for every API-key account. Providers differ only in the
 * description they pass and the storage behind `account`; layout, copy, controls and
 * disabled rules are shared, so a fix here reaches every provider at once. */
export function ApiKeyAccountCard({
  provider,
  account,
  hideHeading = false,
  connectedDetails,
}: {
  readonly provider: ApiKeyCardProvider;
  readonly account: ApiKeyAccountState;
  readonly hideHeading?: boolean;
  readonly connectedDetails?: ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const testID = `${provider.id}-account`;
  const name = provider.displayName;
  // Unreadable storage blocks writes so a hidden key is never replaced blindly.
  const disabled = account.busy || account.readFailed;
  // Only the initial status read is busy without an account action pending.
  const checkingConnection =
    account.busy && !account.pending && !account.readFailed;
  const formOpen = !checkingConnection && (!account.connected || editing);
  return (
    <View testID={testID} style={styles.section}>
      {hideHeading ? null : (
        <Text accessibilityRole="header" style={providerSettingsStyles.heading}>
          {name}
        </Text>
      )}
      <View style={styles.panel}>
        <ApiKeyAccountHeader
          provider={provider}
          status={
            checkingConnection
              ? t('apiKeyCard.checking')
              : apiKeyCardStatus(account, provider)
          }
          testID={testID}
          trailing={
            !checkingConnection && account.connected ? (
              <APIAccountActions
                disabled={disabled}
                busy={account.busy}
                editing={editing}
                testIDPrefix={provider.id}
                editLabel={t('apiKeyProvider.editKey', { provider: name })}
                removeLabel={t('apiKeyProvider.disconnect', { provider: name })}
                onEdit={() => {
                  if (disabled) return;
                  account.clearError();
                  setEditing(true);
                }}
                onRemove={() => {
                  setEditing(false);
                  account.disconnect();
                }}
              />
            ) : null
          }
        />
        {formOpen ? (
          <ApiKeyEntryForm
            provider={name}
            testID={provider.id}
            disabled={disabled}
            busy={account.pending}
            onSubmit={async key => {
              const result = await account.connect(key);
              if (result?.status === 'connected') setEditing(false);
            }}
            onCancel={
              account.connected
                ? () => {
                    account.clearError();
                    setEditing(false);
                  }
                : undefined
            }
          />
        ) : null}
        {account.error ? (
          <View style={errorStyles.line}>
            <AppSymbol
              name="exclamationmark.circle.fill"
              color={appColors.danger}
            />
            <Text
              accessibilityRole="alert"
              style={errorStyles.text}
              testID={`${provider.id}-error`}
            >
              {account.error}
            </Text>
          </View>
        ) : null}
      </View>
      {/* A pending key action is not a change of the stored account. */}
      {account.connected && !account.readFailed ? connectedDetails : null}
      <ApiKeyCardNotes provider={provider} testID={provider.id} />
    </View>
  );
}

const errorStyles = StyleSheet.create({
  // The symbol keeps the error distinguishable without relying on color alone.
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: appSpacing.sm },
  text: { flex: 1, color: appColors.danger },
});
